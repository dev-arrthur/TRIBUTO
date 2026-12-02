"""Transactional outbox, polling and receipt validation for the Questor collectors."""
import errno
import json
import os
import re
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlencode

from zen_fiscal_review import ReviewDelay
from questor_desktop import Desktop, MODELS, QuestorError, check, compact, integer, matches, parse_stamp, validate_document

JOBS = "/v1/agent/questor/jobs?provider=desktop"
JOB_ENDPOINTS = {"desktop": JOBS, "zen_legacy": "/v1/agent/questor/jobs?provider=zen_legacy"}
BATCHES = "/v1/agent/questor/batches"
BATCH_FIELDS = {"batchId", "provider", "companyCnpj", "source", "cursorBefore", "cursorAfter", "observedAt", "complete", "documents"}
SECRETS = {"token", "tokenapi", "apikey", "secret", "password", "senha"}
MINUTE = 60
HOUR = 3600


def _contains_secret(value):
    if isinstance(value, dict):
        return any(k.lower() in SECRETS or _contains_secret(v) for k,v in value.items())
    return isinstance(value, list) and any(_contains_secret(item) for item in value)


def load_questor_config(filename):
    path = Path(filename)
    check(path.is_absolute(), "QUESTOR_CONFIG_INVALID")
    try:
        with path.open("rb") as handle:
            raw = handle.read(1_000_001)
        check(len(raw) <= 1_000_000, "QUESTOR_CONFIG_INVALID")
        config = json.loads(raw.decode("utf-8-sig"))
        check(isinstance(config, dict) and config.get("version") == 1 and not _contains_secret(config)
              and config.keys() <= {"version", "provider", "pollEveryMs", "desktop"}, "QUESTOR_CONFIG_INVALID")
    except (OSError, ValueError, UnicodeError, RecursionError):
        raise QuestorError("QUESTOR_CONFIG_INVALID") from None
    check(config.get("provider") != "zen", "QUESTOR_ZEN_UNAVAILABLE")
    check(config.get("provider") == "desktop" and isinstance(config.get("desktop"), dict)
          and integer(config.get("pollEveryMs", 3600000), 60000, 86400000), "QUESTOR_CONFIG_INVALID")
    return config


def discover_questor(config, actions=(), env=None):
    check(config and config.get("provider") == "desktop", "QUESTOR_CONFIG_INVALID")
    return Desktop(config["desktop"], env=env).discover(actions)


def _scope(job):
    return job["provider"] + ":" + job["companyCnpj"] + ":" + job["source"]


def _valid_cursor(value):
    return matches(r"[^\x00-\x1f\x7f]{1,4096}", value)


def _jobs(response, provider):
    check(isinstance(response, dict) and isinstance(response.get("jobs"), list), "QUESTOR_JOBS_INVALID")
    result, seen = {}, set()
    for job in response["jobs"]:
        check(isinstance(job, dict) and job.get("provider") == provider and matches(r"[0-9]{14}",job.get("companyCnpj"))
              and job.get("source") in MODELS and type(job.get("inCollectionWindow")) is bool
              and type(job.get("enabled")) is bool and "cursor" in job
              and (job["cursor"] is None or _valid_cursor(job["cursor"])), "QUESTOR_JOBS_INVALID")
        scope = _scope(job)
        check(scope not in seen, "QUESTOR_JOBS_INVALID")
        seen.add(scope)
        if job["enabled"]:
            result[scope] = job
    return result


def _validate_batch(batch, provider):
    code = "QUESTOR_BATCH_INVALID"
    check(isinstance(batch,dict) and batch.keys() == BATCH_FIELDS and batch["provider"] == provider
          and matches(r"[a-zA-Z0-9_-]{8,80}",batch["batchId"]) and batch["source"] in MODELS
          and matches(r"\d{14}",batch["companyCnpj"]) and type(batch["complete"]) is bool
          and (batch["cursorBefore"] is None or _valid_cursor(batch["cursorBefore"]))
          and _valid_cursor(batch["cursorAfter"]) and batch["cursorBefore"] != batch["cursorAfter"], code)
    check(isinstance(batch["observedAt"], str) and batch["observedAt"].endswith("Z"), code)
    parse_stamp(batch["observedAt"])
    docs = batch["documents"]
    check(isinstance(docs, list) and len(docs) <= 100 and len(compact(batch)) <= 1_000_000, code)
    issued = set()
    for doc in docs:
        validate_document(doc, batch)
        identity = doc["documentKey"] if doc.get("documentKey") else (
            doc["providerCnpj"], doc["municipalityCode"], doc["providerDocumentId"])
        if doc["eventType"] == "issued":
            issued.add(identity)
        else:
            # The legacy reader emits a cancellation alongside its scoped issuance.
            check(identity in issued, code)
    check(len({doc["integrationRecordId"] for doc in docs}) == len(docs), code)
    return batch


@contextmanager
def _run_lock(folder):
    # OS lock ownership ends on process exit; a stale filename never blocks a restart.
    path = folder / "questor-python.lock"
    with path.open("a+b") as handle:
        if os.name == "nt":
            import msvcrt
            if os.fstat(handle.fileno()).st_size == 0:
                handle.write(b"0")
                handle.flush()
            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as exc:
                if exc.errno not in {errno.EACCES, errno.EAGAIN, errno.EDEADLK}:
                    raise
                yield False
                return
            try:
                yield True
            finally:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                yield False
                return
            try:
                yield True
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)


def _open_database(folder):
    file = folder / "questor-python.sqlite3"
    if not file.exists():
        try:
            os.close(os.open(file, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600))
        except FileExistsError:
            pass
    db = sqlite3.connect(file, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA synchronous=FULL")
    db.executescript("""
        CREATE TABLE IF NOT EXISTS outbox(scope TEXT PRIMARY KEY, batch_id TEXT NOT NULL UNIQUE, payload BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS receipts(scope TEXT PRIMARY KEY, cursor TEXT, last_complete REAL,
            failures INTEGER NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS quarantine(batch_id TEXT PRIMARY KEY, scope TEXT, payload BLOB, reason TEXT, saved_at REAL);
    """)
    return db


def _safe_code(error):
    code = getattr(error, "code", "")
    if matches(r"(?:QUESTOR|INVALID_QUESTOR|ZEN_FISCAL|ZEN_LEGACY)_[A-Z0-9_]{1,60}", code):
        return code
    return "QUESTOR_SYNC_FAILED"


def _collect(config, db, request, log, max_pages, clock, adapter_factory, should_stop, on_jobs):
    stats = {"failures":0, "quarantinedCount":0, "added":0, "delivered":0, "queuedBatches":0}
    failed = set()
    provider = config["provider"]
    jobs_path = JOB_ENDPOINTS[provider]
    adapter = None
    def load_jobs():
        current = _jobs(request(jobs_path), provider)
        if on_jobs:
            on_jobs(len(current))
        return current
    jobs = load_jobs()
    def skip(scope):
        receipt = db.execute("SELECT retry_at FROM receipts WHERE scope=?", (scope,)).fetchone()
        return scope in failed or (receipt and receipt["retry_at"] > clock())
    def fail(scope, job, exc, event):
        if getattr(exc, "status", None) == 401:
            raise exc
        if scope in failed:
            return
        failed.add(scope)
        stats["failures"] += 1
        with db:
            db.execute("INSERT OR IGNORE INTO receipts(scope) VALUES(?)", (scope,))
            attempts = db.execute("SELECT failures FROM receipts WHERE scope=?", (scope,)).fetchone()[0] + 1
            db.execute("UPDATE receipts SET failures=?, retry_at=? WHERE scope=?",
                       (min(attempts,8), clock()+min(HOUR, MINUTE * 2**min(attempts-1,7)), scope))
        log("error", "Consulta Questor pendente de sincronização.", {
            "companyCnpj":job["companyCnpj"], "provider":provider, "source":job["source"], "event":event, "code":_safe_code(exc)})
    def quarantine(row, reason):
        with db:
            db.execute("INSERT INTO quarantine VALUES(?,?,?,?,?)",
                       (row["batch_id"],row["scope"],row["payload"],reason,clock()))
            db.execute("DELETE FROM outbox WHERE batch_id=?", (row["batch_id"],))
        log("error", "Lote Questor preservado em quarentena.", {"code":reason})
    def deliver(scope, batch):
        details = {"provider":provider, "companyCnpj":batch["companyCnpj"], "source":batch["source"],
                   "batchId":batch["batchId"], "count":sum(doc["eventType"] == "issued" for doc in batch["documents"]),
                   "complete":batch["complete"], "observedAt":batch["observedAt"]}
        # A verified read remains visible when uploading is unavailable. Replay shares the exact telemetry identity.
        log("info", "Página Questor lida.", {**details, "event":"read"})
        ack = request(BATCHES, "POST", batch)
        check(isinstance(ack, dict) and ack.get("ok") is True and ack.get("batchId") == batch["batchId"]
              and ack.get("cursor") == batch["cursorAfter"], "QUESTOR_ACK_INVALID")
        log("info", "Lote Questor confirmado.", {**details, "event":"acknowledged"})
        # Receipts and removal are atomic. A crash after remote commit replays the same batchId.
        with db:
            db.execute("INSERT OR IGNORE INTO receipts(scope) VALUES(?)", (scope,))
            db.execute("UPDATE receipts SET cursor=?, last_complete=?, failures=0, retry_at=0 WHERE scope=?",
                       (ack["cursor"],clock() if batch["complete"] else None,scope))
            db.execute("DELETE FROM outbox WHERE scope=? AND batch_id=?", (scope,batch["batchId"]))
        stats["delivered"] += 1
    replayed = False
    provider_scopes = (provider + ":*",)
    for row in db.execute("SELECT scope,batch_id,payload FROM outbox WHERE scope GLOB ? ORDER BY scope", provider_scopes).fetchall():
        if should_stop():
            break
        scope, job = row["scope"], jobs.get(row["scope"])
        if not job or skip(scope):
            continue
        try:
            batch = _validate_batch(json.loads(row["payload"]), provider)
            check(_scope(batch) == scope and row["batch_id"] == batch["batchId"], "QUESTOR_BATCH_INVALID")
        except (ValueError, QuestorError, TypeError, KeyError):
            quarantine(row, "QUESTOR_BATCH_INVALID")
            continue
        try:
            deliver(scope, batch)
            replayed = True
        except Exception as exc:
            # Another authorized agent advanced the exact scope. Preserve the rejected page
            # and resume on the server's authoritative cursor rather than recycling its contents.
            if (getattr(exc, "status", None) == 409 and getattr(exc,"code",None) == "QUESTOR_CURSOR_CONFLICT"
                    and job["cursor"] != batch["cursorBefore"]):
                quarantine(row, "QUESTOR_CURSOR_CONFLICT")
                replayed = True
            else:
                fail(scope, job, exc, "delivery_failed")
    if replayed and not should_stop():
        jobs = load_jobs()
    for scope, job in jobs.items():
        if should_stop():
            break
        if not job["inCollectionWindow"] or skip(scope) or db.execute("SELECT 1 FROM outbox WHERE scope=?", (scope,)).fetchone():
            continue
        receipt = db.execute("SELECT * FROM receipts WHERE scope=?", (scope,)).fetchone()
        if (receipt and receipt["cursor"] == job["cursor"] and receipt["last_complete"] is not None
                and job.get("syncRequested") is not True
                and clock() < receipt["last_complete"] + config.get("pollEveryMs",3600000) / 1000):
            continue
        for page_number in range(max_pages):
            if should_stop():
                break
            try:
                # Other jobs may have spent several minutes reading XMLs since the full inventory.
                window = job.get("manualWindowUntil")
                if page_number or provider == "zen_legacy" or window:
                    scoped = jobs_path + "&" + urlencode({"companyCnpj":job["companyCnpj"], "source":job["source"]})
                    job = _jobs(request(scoped), provider).get(scope)
                    if not job or not job["inCollectionWindow"] or (window and job.get("manualWindowUntil") != window):
                        break
                    if page_number and job["cursor"] != batch["cursorAfter"]:
                        break
            except Exception as exc:
                fail(scope, jobs[scope], exc, "delivery_failed")
                break
            if should_stop():
                break
            if adapter is None:
                try:
                    adapter = adapter_factory()
                except Exception as exc:
                    # Legacy credentials are common to every fiscal model. A first-time setup
                    # must not create per-company retry delays before any XML request was made.
                    if provider == "zen_legacy":
                        raise
                    fail(scope, job, exc, "delivery_failed")
                    break
            try:
                page = adapter.read_page(job)
            except ReviewDelay as wait:
                with db:
                    db.execute("INSERT OR IGNORE INTO receipts(scope) VALUES(?)", (scope,))
                    db.execute("UPDATE receipts SET retry_at=? WHERE scope=?", (wait.until, scope))
                break
            except Exception as exc:
                if not should_stop():
                    fail(scope, job, exc, "failed")
                break
            try:
                batch = _validate_batch({"batchId":"questor_"+uuid.uuid4().hex, "companyCnpj":job["companyCnpj"],
                    "source":job["source"], "provider":provider, "cursorBefore":job["cursor"], "cursorAfter":page["cursorAfter"],
                    "observedAt":page["observedAt"], "complete":page["complete"], "documents":page["documents"]}, provider)
            except (ValueError, QuestorError, TypeError, KeyError) as exc:
                fail(scope, job, exc, "failed")
                break
            try:
                with db:
                    db.execute("INSERT INTO outbox VALUES(?,?,?)", (scope,batch["batchId"],compact(batch)))
                stats["added"] += 1
                if page.get("reviewCode") and provider == "zen_legacy":
                    log("warning", "Notas do Q-Drive aguardam nova tentativa.", {
                        "provider": provider, "source": job["source"], "companyCnpj": job["companyCnpj"],
                        "event": "failed", "code": page["reviewCode"]})
                if should_stop():
                    break
                deliver(scope, batch)
            except Exception as exc:
                fail(scope, job, exc, "delivery_failed")
                break
            if batch["complete"]:
                break
    stats["queuedBatches"] = db.execute("SELECT COUNT(*) FROM outbox WHERE scope GLOB ?", provider_scopes).fetchone()[0]
    stats["quarantinedCount"] = db.execute("SELECT COUNT(*) FROM quarantine WHERE scope GLOB ?", provider_scopes).fetchone()[0]
    return stats


def collect_questor_jobs(config, state_directory, request, *, env=None, log=None, max_pages=4, clock=time.time, adapter=None,
                         should_stop=None, adapter_factory=None, on_jobs=None):
    """Collect only explicitly authorized jobs; request(path, method='GET', body=None) is the Central transport."""
    check(isinstance(config,dict) and config.get("provider") in JOB_ENDPOINTS, "QUESTOR_CONFIG_INVALID")
    if adapter is not None:
        adapter_factory = lambda: adapter
    elif adapter_factory is None:
        check(config["provider"] == "desktop", "QUESTOR_CONFIG_INVALID")
        adapter_factory = lambda: Desktop(config["desktop"], env=env)
    folder = Path(state_directory)
    check(folder.is_absolute() and integer(max_pages,1,20), "QUESTOR_CONFIG_INVALID")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with _run_lock(folder) as owned:
        if not owned:
            return {"failures":0, "quarantinedCount":0, "added":0, "delivered":0, "queuedBatches":0, "busy":True}
        db = _open_database(folder)
        try:
            return _collect(config, db, request, log or (lambda *_:None), max_pages, clock, adapter_factory,
                            should_stop or (lambda:False), on_jobs)
        finally:
            db.close()
