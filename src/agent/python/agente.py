"""Agente individual da Central Maximum. Requer Python 3.10 ou mais recente."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
from getpass import getpass
import hashlib
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
from uuid import UUID, uuid4

from windows_agent import AlreadyRunning, SecretStore, SetupError, scheduled_task, secret_key, single_instance, state_directory, write_json

VERSION = "python-1.4.3"
BASE = Path(__file__).resolve().parent
HEARTBEAT = "/v1/agent/heartbeat"
ACTIVATE = "/v1/agent/activate"
EVENTS = "/v1/agent/monitor/events"
ZEN_JOBS = "/v1/agent/zen/jobs"
ZEN_PROFILES = ("zen", "zen_legacy")
JOBS = "/v1/agent/jobs"
VERSION_RE = re.compile(r"[A-Za-z0-9_-]{1,80}\Z")
TOKEN_RE = re.compile(r"[A-Za-z0-9._~-]{32,256}\Z")
CODE_RE = re.compile(r"[A-Z][A-Z0-9_]{0,63}\Z")
LOG = logging.getLogger("tributo")


class CentralError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code if isinstance(code, str) and CODE_RE.fullmatch(code) else "CENTRAL_RESPONSE"
        super().__init__(f"Central HTTP {status} ({self.code})." if status else f"Central indisponível ({self.code}).")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def load_package(path):
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    if raw.get("schemaVersion") != 1:
        raise SetupError("Versão do pacote inválida. Baixe o ZIP novamente.")
    profile = raw.get("profile", "desktop")
    if profile not in ("desktop", *ZEN_PROFILES):
        raise SetupError("Perfil do pacote não reconhecido. Baixe novamente o pacote deste agente.")
    agent_id = str(UUID(raw["agentId"]))
    origin = raw.get("apiBaseUrl", "")
    url = urlsplit(origin)
    local = url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")
    if (not url.hostname or url.username is not None or url.password is not None or url.path not in ("", "/")
            or url.query or url.fragment or (url.scheme != "https" and not local)
            or not origin.isascii() or any(c.isspace() for c in origin) or "\\" in origin):
        raise SetupError("O endereço da Central no pacote é inválido.")
    if not TOKEN_RE.fullmatch(raw.get("activationTicket", "")):
        raise SetupError("O código de ativação do pacote é inválido.")
    return {**raw, "agentId": agent_id, "apiBaseUrl": origin.rstrip("/"), "profile": profile}


class Central:
    def __init__(self, origin):
        self.origin = origin
        self.opener = build_opener(NoRedirect)
        self.revoked = threading.Event()
        self.token = None

    def call(self, path, method="GET", body=None, activation=False):
        if self.revoked.is_set() and not activation:
            raise CentralError(401, "UNAUTHORIZED")
        parsed = urlsplit(path)
        permit = {JOBS: "GET", ZEN_JOBS: "GET", HEARTBEAT: "POST", EVENTS: "POST", "/v1/agent/questor/jobs": "GET",
                  "/v1/agent/questor/batches": "POST", ACTIVATE: "POST"}
        if (parsed.scheme or parsed.netloc or parsed.fragment or permit.get(parsed.path) != method
                or (parsed.query and parsed.path != "/v1/agent/questor/jobs") or activation != (path == ACTIVATE)):
            raise SetupError("Operação da Central inválida.")
        headers = {"Accept": "application/json", "User-Agent": "Maximum-Tributo/" + VERSION}
        if not activation:
            headers["Authorization"] = "Bearer " + self.token
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = Request(self.origin + path, method=method, data=data, headers=headers)
        try:
            with self.opener.open(req, timeout=12) as response:
                if response.headers.get_content_type() != "application/json":
                    raise CentralError(response.status, "CENTRAL_JSON")
                data = response.read(4_000_001)
                if len(data) > 4_000_000:
                    raise CentralError(response.status, "CENTRAL_RESPONSE_SIZE")
                return json.loads(data)
        except HTTPError as error:
            try:
                code = json.loads(error.read(8192)).get("error")
            except (ValueError, AttributeError, OSError):
                code = None
            finally:
                error.close()
            if error.code == 401 and not activation:
                self.revoked.set()
            raise CentralError(error.code, code) from None
        except (URLError, TimeoutError, OSError, ValueError):
            raise CentralError(0, "CENTRAL_CONNECTION") from None


def identity_state(path):
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("status") not in ("pending", "active", "revoked"):
        raise SetupError("Registro local de ativação inválido.")
    return data


def activate(package, state_path, store, central, external=None):
    state = identity_state(state_path)
    digest = hashlib.sha256(package["activationTicket"].encode("ascii")).hexdigest()
    same_ticket = state.get("ticketHash") == digest
    if same_ticket and state.get("status") == "revoked":
        raise CentralError(401, "AGENT_REVOKED")
    token = external or store.get("central")
    if token and not TOKEN_RE.fullmatch(token):
        raise SetupError("Credencial local inválida.")
    if state.get("status") == "active" and token:
        central.token = token
        if same_ticket:
            return
        # A newly downloaded ZIP may be used only to update the program files.
        try:
            central.call(ZEN_JOBS if package.get("profile") in ZEN_PROFILES else JOBS)
            return
        except CentralError as error:
            if error.status != 401:
                raise
            central.revoked.clear()
    if not (token and state.get("status") == "pending" and same_ticket):
        token = external or secrets.token_urlsafe(32)
        if not external:
            store.put("central", token)
        write_json(state_path, {"status": "pending", "ticketHash": digest})
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise SetupError("A credencial de ativação deve conter 43 caracteres base64url.")
    response = central.call(ACTIVATE, "POST", {"agentId": package["agentId"], "ticket": package["activationTicket"], "token": token}, activation=True)
    if not isinstance(response, dict) or response.get("ok") is not True or response.get("agentId") != package["agentId"]:
        raise CentralError(200, "ACTIVATION_ACK")
    write_json(state_path, {"status": "active", "ticketHash": digest})
    central.token = token


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def telemetry(details):
    kind = details.get("event")
    company, source = details.get("companyCnpj", ""), details.get("source")
    provider = details.get("provider", "desktop")
    if (provider not in ("desktop", "zen_legacy") or not isinstance(company, str)
            or not re.fullmatch(r"[0-9]{14}", company) or source not in ("NFE", "NFCE", "NFSE", "CTE")):
        return None
    # No Q-Drive a leitura local precede o commit no Fiscal. O sinal de sucesso
    # precisa vir do recibo do mesmo lote, inclusive depois de um reenvio.
    allowed = ("acknowledged", "failed", "delivery_failed") if provider == "zen_legacy" else ("read", "acknowledged", "failed")
    if kind not in allowed:
        return None
    success = kind in ("read", "acknowledged")
    batch = details.get("batchId", "")
    if success and (not isinstance(batch, str) or not VERSION_RE.fullmatch(batch)):
        return None
    event = {"id": batch if success else str(uuid4()), "provider": provider, "companyCnpj": company, "source": source,
             "status": "success" if success else "error", "observedAt": details.get("observedAt") or stamp()}
    if success:
        event.update(batchId=batch, documents=details.get("count", 0))
    elif CODE_RE.fullmatch(str(details.get("code", ""))):
        event["code"] = details["code"]
    return event


class MonitorQueue:
    def __init__(self, directory):
        self.path = directory / "monitor.sqlite3"
        with self.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, body TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0)")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=8)
        try:
            with db:
                yield db
        finally:
            db.close()

    def record(self, event):
        with self.connect() as db:
            db.execute("INSERT OR IGNORE INTO events(id,body) VALUES(?,?)", (event["id"], json.dumps(event, separators=(",", ":"))))

    def drain(self, central, on_ack=None):
        with self.connect() as db:
            rows = db.execute("SELECT id,body FROM events WHERE blocked=0 ORDER BY rowid LIMIT 20").fetchall()
        for key, body in rows:
            try:
                event = json.loads(body)
                response = central.call(EVENTS, "POST", {"events": [event]})
                if not isinstance(response, dict) or response.get("ok") is not True or response.get("accepted") != 1:
                    raise CentralError(200, "MONITOR_ACK")
            except CentralError as error:
                if error.status not in (400, 403, 409):
                    raise
                LOG.warning("Evento retido para conferência (%s).", error.code)
                with self.connect() as db:
                    db.execute("UPDATE events SET blocked=1 WHERE id=?", (key,))
                continue
            with self.connect() as db:
                db.execute("DELETE FROM events WHERE id=?", (key,))
            if on_ack:
                on_ack(event)
        return len(rows)


def diagnostic_log(level, _message, details):
    code = str(details.get("code", ""))
    if CODE_RE.fullmatch(code):
        LOG.warning("Consulta Questor pendente (%s).", code)


def connector_env(config, store):
    # The connector receives only its own configured secret, never the Central token.
    key = config["desktop"].get("tokenEnv", "QUESTOR_DESKTOP_TOKEN")
    if not key:
        return {}
    if not re.fullmatch(r"QUESTOR_[A-Z0-9_]{1,72}", key) or key.startswith("QUESTOR_ZEN"):
        raise SetupError("Use uma variável exclusiva para o TokenApi do Questor.")
    value = os.environ.get(key) or store.get(secret_key("desktop", config["desktop"]["baseUrl"]))
    return {key: value} if value else {}


class Supervisor:
    def __init__(self, central, directory, store, config_path, profile="desktop"):
        self.central, self.directory, self.store = central, directory, store
        self.config_path = config_path
        self.profile = profile
        self.next_zen = 0
        self.stop = threading.Event()
        self.ready = threading.Event()
        self.config_changed = threading.Event()
        self.fiscal_config_changed = threading.Event()
        self.config_lock = threading.RLock()
        self.queue = MonitorQueue(directory)
        self.queued_batches = 0
        self.started = time.monotonic()
        self.status_lock = threading.Lock()
        self.status = {"version": VERSION, "centralStatus": "connecting", "centralCode": "", "lastHeartbeat": None,
                       "lastQuery": None, "lastQueryStatus": None, "authorizedJobs": None}
        if self.profile == "zen_legacy":
            self.status.update(authorizedFiscalJobs=None, authorizedRegistrationJobs=None, lastFiscalQuery=None, lastFiscalQueryStatus=None)

    def runtime_status(self):
        with self.status_lock:
            return self.status.copy()

    def connection(self, status, code="", **confirmed):
        with self.status_lock:
            self.status.update(centralStatus=status, centralCode=code, **confirmed)

    def jobs_received(self, count, *, fiscal=False):
        with self.status_lock:
            if self.profile == "zen_legacy":
                self.status["authorizedFiscalJobs" if fiscal else "authorizedRegistrationJobs"] = count
                count = (self.status["authorizedRegistrationJobs"] or 0) + (self.status["authorizedFiscalJobs"] or 0)
            self.status["authorizedJobs"] = count

    def query_received(self, event):
        # A retried outbox can confirm an older read after a newer one.
        observed = datetime.fromisoformat(event["observedAt"].replace("Z", "+00:00"))
        timestamp = observed.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        with self.status_lock:
            if self.status["lastQuery"] is None or timestamp >= self.status["lastQuery"]:
                self.status.update(lastQuery=timestamp, lastQueryStatus=event["status"])
            if (self.profile == "zen_legacy" and event.get("provider") == "zen_legacy"
                    and event.get("source") in ("NFE", "NFCE", "CTE", "NFSE")
                    and (self.status["lastFiscalQuery"] is None or timestamp >= self.status["lastFiscalQuery"])):
                self.status.update(lastFiscalQuery=timestamp, lastFiscalQueryStatus=event["status"])

    def settings_saved(self):
        self.config_changed.set()
        self.fiscal_config_changed.set()

    def should_pause(self):
        return self.stop.is_set() or self.central.revoked.is_set() or not self.ready.is_set()

    def log(self, level, message, details):
        event = telemetry(details)
        if event:
            self.queue.record(event)
        diagnostic_log(level, message, details)

    def heartbeat(self):
        response = self.central.call(HEARTBEAT, "POST", {"version": VERSION, "hostname": socket.gethostname()[:100] or "Windows",
            "queuedBatches": self.queued_batches, "processUptimeSeconds": int(time.monotonic() - self.started)})
        if not isinstance(response, dict) or response.get("ok") is not True:
            raise CentralError(200, "HEARTBEAT_ACK")
        if response.get("active") is False:
            self.central.revoked.set()
            raise CentralError(401, "AGENT_REVOKED")
        self.connection("online", lastHeartbeat=stamp())

    def zen_report(self, cnpj, source, ok, code, records):
        event = {"id": str(uuid4()), "companyCnpj": cnpj, "source": source, "provider": self.profile,
                 "status": "success" if ok else "error", "observedAt": stamp(), "code": code, "documents": records}
        self.queue.record(event)
        if not ok:
            LOG.warning("Consulta de cadastro ZEN pendente (%s).", code)

    def zen_cycle(self):
        if self.should_pause() or time.monotonic() < self.next_zen:
            return
        jobs = self.central.call(ZEN_JOBS)
        if not isinstance(jobs, dict) or not isinstance(jobs.get("jobs"), list):
            raise CentralError(200, "ZEN_JOBS_INVALID")
        companies = set()
        for job in jobs["jobs"]:
            if not isinstance(job, dict) or type(job.get("enabled")) is not bool:
                raise CentralError(200, "ZEN_JOBS_INVALID")
            if job["enabled"]:
                cnpj = job.get("companyCnpj")
                if job.get("source") != "ZEN_EMPRESA" or not isinstance(cnpj, str) or not re.fullmatch("[0-9]{14}", cnpj):
                    raise CentralError(200, "ZEN_JOBS_INVALID")
                companies.add(cnpj)
        self.jobs_received(len(companies))
        if companies and not self.should_pause():
            self.collect_zen(jobs)
        interval = jobs.get("pollEverySeconds", 3600)
        self.next_zen = time.monotonic() + (max(60, min(86400, interval)) if type(interval) is int else 3600)

    def collect_zen(self, jobs):
        if self.profile == "zen_legacy":
            from zen_legacy import run_zen_legacy_cycle as run_cycle
        else:
            from zen import run_zen_cycle as run_cycle
        with self.config_lock:
            origin, token = zen_credentials(self.directory, self.store, self.profile)
        if not self.should_pause():
            run_cycle(origin, token, jobs, self.zen_report, should_stop=self.should_pause)

    def desktop_cycle(self):
        from painel_config import effective_desktop_path
        from questor_runner import collect_questor_jobs, load_questor_config
        jobs = self.central.call(JOBS)["jobs"]
        count = sum(1 for job in jobs if job.get("enabled") is not False and job.get("source") in ("NFE", "NFCE", "CTE", "NFSE")
                    and (job.get("notesProvider") == "questor" or job.get("questorManaged")))
        self.jobs_received(count)
        if not count or self.should_pause():
            return
        with self.config_lock:
            config = load_questor_config(str(effective_desktop_path(self.directory, self.config_path)))
            environment = connector_env(config, self.store)
        stats = collect_questor_jobs(config, self.directory, self.central.call, env=environment,
                                     log=self.log, should_stop=self.should_pause)
        self.queued_batches = int(stats.get("queuedBatches", 0))

    def legacy_fiscal_cycle(self):
        from questor_runner import collect_questor_jobs
        if self.should_pause():
            return

        def adapter():
            from zen_fiscal import ZenFiscal
            from zen_fiscal_archive import XmlArchive
            with self.config_lock:
                origin, token = zen_credentials(self.directory, self.store, "zen_legacy")
            archive = XmlArchive(self.directory, origin=origin)
            return ZenFiscal(origin, token, archive_xml=archive.save, cached_xml=archive.cached, should_stop=self.should_pause,
                            state_directory=self.directory)

        stats = collect_questor_jobs({"provider": "zen_legacy"}, self.directory, self.central.call,
                                     log=self.log, adapter_factory=adapter, should_stop=self.should_pause,
                                     on_jobs=lambda count: self.jobs_received(count, fiscal=True))
        if not stats.get("busy"):
            self.queued_batches = stats["queuedBatches"]

    def drain_events(self):
        try:
            while not self.should_pause():
                processed = self.queue.drain(self.central, self.query_received)
                if processed < 20 or self.profile != "zen_legacy":
                    break
        except (CentralError, OSError, sqlite3.Error) as error:
            LOG.warning("Histórico de consultas aguarda confirmação (%s).", error.code if isinstance(error, CentralError) else "FILA_LOCAL")

    def monitor_work(self):
        # Registration or a fiscal read can last much longer than a heartbeat.
        while not self.stop.is_set() and not self.central.revoked.is_set():
            if self.ready.wait(timeout=1):
                self.drain_events()
                self.stop.wait(5)

    def work(self, fiscal=False):
        wake = self.fiscal_config_changed if fiscal else self.config_changed
        cycle = self.zen_cycle if self.profile in ZEN_PROFILES else self.desktop_cycle
        if fiscal:
            cycle = self.legacy_fiscal_cycle
        while not self.stop.is_set() and not self.central.revoked.is_set():
            if not self.ready.wait(timeout=1):
                continue
            if self.stop.is_set() or self.central.revoked.is_set():
                return
            if wake.is_set():
                wake.clear()
                if not fiscal:
                    self.next_zen = 0
            try:
                cycle()
            except Exception as error:
                if self.central.revoked.is_set():
                    return
                code = str(getattr(error, "code", "") or "")
                LOG.warning("Ciclo pendente (%s). Verifique a conexão e a configuração Questor.", code if CODE_RE.fullmatch(code) else "CONFIGURACAO_LOCAL")
            if self.profile != "zen_legacy":
                self.drain_events()
            wake.wait(20)

    def run(self, heartbeat_seconds=20):
        workers = [threading.Thread(target=self.work, name="questor", daemon=True)]
        if self.profile == "zen_legacy":
            workers.extend((threading.Thread(target=self.work, args=(True,), name="zen-fiscal", daemon=True),
                            threading.Thread(target=self.monitor_work, name="monitor", daemon=True)))
        for worker in workers:
            worker.start()
        online = False
        try:
            while not self.central.revoked.is_set():
                try:
                    self.heartbeat()
                    self.ready.set()
                    if not online:
                        LOG.info("Agente conectado. A Central recebe o estado a cada 20 segundos.")
                    online = True
                except CentralError as error:
                    self.ready.clear()
                    if self.central.revoked.is_set():
                        break
                    self.connection("offline", error.code)
                    online = False
                    LOG.warning("Sem confirmação da Central (%s). Nova tentativa em 20 segundos.", error.code)
                self.central.revoked.wait(heartbeat_seconds)
        finally:
            self.stop.set()
            self.ready.set()
            self.settings_saved()
            # Do not wait for a stalled nWeb call on revocation. SQLite recovers the outbox on the next authorized run.
            for worker in workers:
                worker.join(timeout=1)
        if self.central.revoked.is_set():
            self.connection("revoked", "AGENT_REVOKED")
        return self.central.revoked.is_set()


def zen_credentials(directory, store, profile="zen"):
    from painel_config import zen_adapter
    adapter = zen_adapter(profile)
    prefix = "QUESTOR_" + profile.upper()
    conf = directory / (profile + ".json")
    env_origin = os.environ.get(prefix + "_API_ORIGIN")
    if env_origin:
        raw = env_origin
    elif conf.exists():
        raw = json.loads(conf.read_text("utf-8"))["apiOrigin"]
    else:
        raise SetupError("Abra Iniciar.cmd para configurar o endereço e a credencial deste agente.")
    origin = adapter.validate_origin(raw)
    # Environment-issued tokens require an explicit paired origin.
    token = (os.environ.get(prefix + "_TOKEN") if env_origin else None) or store.get(secret_key(profile, origin))
    return origin, adapter.validate_token(token)


def configure(profile, directory, store, config_path):
    if profile in ZEN_PROFILES:
        from painel_config import zen_adapter
        adapter = zen_adapter(profile)
        label = "Novo ZEN" if profile == "zen" else "Questor ZEN antigo"
        print("Informe a origem HTTPS do " + label + " confirmada para a sua instalação.")
        origin = adapter.validate_origin(input("Origem HTTPS: ").strip())
        token = adapter.validate_token(getpass("Token de acesso do " + label + " (oculto): ").strip())
        store.put(secret_key(profile, origin), token)
        write_json(directory / (profile + ".json"), {"apiOrigin": origin})
    else:
        from questor_runner import load_questor_config
        from questor_desktop import Desktop
        config = load_questor_config(str(config_path))
        desktop = config["desktop"]
        print("Endereço do nWeb configurado em questor.json:", desktop["baseUrl"])
        key = desktop.get("tokenEnv", "QUESTOR_DESKTOP_TOKEN")
        if not key:
            Desktop(desktop, env={})
            print("O arquivo já configura o acesso local sem TokenApi.")
            return
        if not re.fullmatch(r"QUESTOR_[A-Z0-9_]{1,72}", key) or key.startswith("QUESTOR_ZEN"):
            raise SetupError("Use uma variável exclusiva QUESTOR_ para o TokenApi.")
        token = getpass("TokenApi do Questor Desktop (oculto): ").strip()
        Desktop(desktop, env={key: token})
        store.put(secret_key("desktop", desktop["baseUrl"]), token)
    print("Configuração salva para esta conta Windows.")


def logger(directory):
    LOG.setLevel(logging.INFO)
    file_handler = RotatingFileHandler(directory / "agente.log", maxBytes=1_000_000, backupCount=2, encoding="utf-8")
    file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.addHandler(file_handler)
    if sys.stdout is not None:
        LOG.addHandler(logging.StreamHandler(sys.stdout))


def keep_panel_open():
    LOG.info("Painel disponível sem coleta. Para usar um novo pacote, pressione Ctrl+C nesta janela "
             "ou encerre a tarefa Maximum TRIBUTO deste agente no Agendador do Windows.")
    while True:
        time.sleep(1)


def run_agent(package, directory, store, config_path, open_browser):
    from local_panel import reopen_panel, start_panel
    from painel_config import PanelController
    profile = package["profile"]
    # The collector and its old credentials stay bound to the same Central/agent.
    # A package for a different profile must never open this panel by mistake.
    panel_directory = directory / ("painel-" + profile)
    try:
        with single_instance(directory):
            logger(directory)
            panel_directory.mkdir(mode=0o700, exist_ok=True)
            central = Central(package["apiBaseUrl"])
            supervisor = Supervisor(central, directory, store, config_path, profile)
            controller = PanelController(package, directory, store, config_path,
                                         supervisor.runtime_status, supervisor.settings_saved, central.call)
            # A panel save can update both the credentials and the config file.
            supervisor.config_lock = controller.lock
            panel = start_panel(controller, panel_directory, open_browser=open_browser)
            try:
                LOG.info("Agente %s | Central %s | Perfil %s | Registro %s",
                         package["agentId"], package["apiBaseUrl"], profile, directory / "agente.log")
                run_collection(package, directory / "identidade.json", store, supervisor)
            finally:
                panel.close()
    except AlreadyRunning:
        if open_browser:
            # The owner can hold the lock for a moment before publishing the panel.
            deadline = time.monotonic() + 4
            while not reopen_panel(panel_directory, open_browser=True):
                if time.monotonic() >= deadline:
                    raise SetupError("Já existe uma execução deste agente sem um painel disponível. "
                                     "Encerre a versão anterior com Ctrl+C na janela que a iniciou ou use Encerrar "
                                     "na tarefa Maximum TRIBUTO deste agente no Agendador do Windows. "
                                     "Em seguida, abra Iniciar.cmd no pacote atualizado.") from None
                time.sleep(0.15)
    return 0


def run_collection(package, state, store, supervisor):
    central = supervisor.central
    while True:
        try:
            activate(package, state, store, central, os.environ.get("TRIBUTO_AGENT_TOKEN"))
            break
        except CentralError as error:
            if error.code == "AGENT_REVOKED":
                supervisor.connection("revoked", error.code)
                LOG.warning("Agente revogado. Coleta e heartbeat encerrados.")
            elif error.status in (0, 429) or error.status >= 500:
                supervisor.connection("offline", error.code)
                LOG.warning("Ativação pendente (%s). Nova tentativa em 20 segundos.", error.code)
                time.sleep(20)
                continue
            else:
                supervisor.connection("activation_error", error.code)
                LOG.error("Falha de ativação (%s). Baixe um pacote válido na Central.", error.code)
            return keep_panel_open()
        except (SetupError, OSError, ValueError):
            supervisor.connection("activation_error", "LOCAL_IDENTITY")
            LOG.error("Não foi possível ler ou registrar a identidade local. Confira a conta Windows e a pasta do agente.")
            return keep_panel_open()
    if supervisor.run():
        previous = identity_state(state)
        write_json(state, {**previous, "status": "revoked"})
        LOG.warning("Credencial revogada pela Central. Coleta e heartbeat encerrados.")
        keep_panel_open()


def main(argv=None):
    from painel_config import effective_desktop_path
    parser = argparse.ArgumentParser(description="Agente individual da Central Maximum")
    commands = ("iniciar", "instalar", "remover", "configurar", "configurar-zen", "configurar-zen-antigo", "diagnosticar")
    parser.add_argument("comando", choices=commands, default="iniciar", nargs="?")
    parser.add_argument("--configurar-zen", action="store_true")
    parser.add_argument("--background", action="store_true", help="Executar o agente sem abrir o navegador.")
    parser.add_argument("--consulta", help="Nome interno da consulta no catálogo do Questor Desktop")
    args = parser.parse_args(argv)
    package = load_package(BASE / "agent-package.json")
    directory = state_directory(package["agentId"], package["apiBaseUrl"])
    store = SecretStore(directory, package["apiBaseUrl"] + "/" + package["agentId"] + "/")
    config_path = BASE / "questor.json"
    profile = package["profile"]
    command = "configurar-zen" if args.configurar_zen else args.comando
    if command in ("configurar", "configurar-zen", "configurar-zen-antigo"):
        expected = {"configurar-zen": "zen", "configurar-zen-antigo": "zen_legacy"}.get(command)
        if expected and profile != expected:
            raise SetupError("Abra o pacote do perfil correspondente ou use Iniciar.cmd configurar.")
        configure(profile, directory, store, effective_desktop_path(directory, config_path) if profile == "desktop" else config_path)
        return 0
    if command == "diagnosticar":
        if profile in ZEN_PROFILES:
            zen_credentials(directory, store, profile)
            print("A origem HTTPS e a credencial estão configuradas nesta conta.")
        else:
            from questor_runner import discover_questor, load_questor_config
            cfg = load_questor_config(str(effective_desktop_path(directory, config_path)))
            result = discover_questor(cfg, [args.consulta] if args.consulta else [], env=connector_env(cfg, store))
            print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    if command in ("instalar", "remover"):
        scheduled_task(package["agentId"], Path(__file__).resolve(), remove=command == "remover")
        print("Tarefa removida." if command == "remover" else "Tarefa registrada e iniciada para esta conta Windows.")
        return 0
    # Installed tasks created by older versions used pythonw without --background.
    open_browser = not args.background and sys.stdout is not None and Path(sys.executable).name.lower() != "pythonw.exe"
    return run_agent(package, directory, store, config_path, open_browser)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        LOG.info("Agente encerrado no computador.")
    except Exception as error:
        # External exceptions may contain URL paths, credentials, local file names or document contents.
        code = str(getattr(error, "code", "") or "")
        message = "Não foi possível iniciar. Confira LEIA-ME.txt, o pacote e a conta Windows."
        if isinstance(error, SetupError):
            message = str(error)
        if CODE_RE.fullmatch(code):
            message += " (" + code + ")"
        if LOG.handlers:
            LOG.error(message)
        else:
            print(message, file=sys.stderr)
        sys.exit(2)
