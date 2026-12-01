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

from windows_agent import SecretStore, SetupError, scheduled_task, single_instance, state_directory, write_json

VERSION = "python-1.0"
BASE = Path(__file__).resolve().parent
HEARTBEAT = "/v1/agent/heartbeat"
ACTIVATE = "/v1/agent/activate"
EVENTS = "/v1/agent/monitor/events"
ZEN_JOBS = "/v1/agent/zen/jobs"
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
    if profile not in ("desktop", "zen"):
        raise SetupError("Perfil do pacote não reconhecido. Baixe o agente Desktop ou ZEN.")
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
            central.call(JOBS)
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
    if not isinstance(company, str) or not re.fullmatch(r"[0-9]{14}", company) or source not in ("NFE", "NFCE", "NFSE", "CTE"):
        return None
    if kind not in ("read", "acknowledged", "failed"):
        return None
    success = kind in ("read", "acknowledged")
    batch = details.get("batchId", "")
    if success and (not isinstance(batch, str) or not VERSION_RE.fullmatch(batch)):
        return None
    event = {"id": batch if success else str(uuid4()), "provider": "desktop", "companyCnpj": company, "source": source,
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

    def drain(self, central):
        with self.connect() as db:
            rows = db.execute("SELECT id,body FROM events WHERE blocked=0 ORDER BY rowid LIMIT 20").fetchall()
        for key, body in rows:
            try:
                response = central.call(EVENTS, "POST", {"events": [json.loads(body)]})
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
        self.queue = MonitorQueue(directory)
        self.queued_batches = 0
        self.started = time.monotonic()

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

    def zen_report(self, cnpj, source, ok, code, records):
        event = {"id": str(uuid4()), "companyCnpj": cnpj, "source": source, "provider": "zen",
                 "status": "success" if ok else "error", "observedAt": stamp(), "code": code, "documents": records}
        self.queue.record(event)
        if not ok:
            LOG.warning("Consulta de cadastro ZEN pendente (%s).", code)

    def zen_cycle(self):
        from zen import run_zen_cycle
        if time.monotonic() < self.next_zen:
            return
        jobs = self.central.call(ZEN_JOBS)
        if jobs.get("jobs"):
            origin, token = zen_credentials(self.directory, self.store)
            run_zen_cycle(origin, token, jobs, self.zen_report,
                          should_stop=lambda: self.stop.is_set() or self.central.revoked.is_set() or not self.ready.is_set())
        interval = jobs.get("pollEverySeconds", 3600)
        self.next_zen = time.monotonic() + (max(60, min(86400, interval)) if type(interval) is int else 3600)

    def desktop_cycle(self):
        from questor_runner import collect_questor_jobs, load_questor_config
        jobs = self.central.call(JOBS)["jobs"]
        if not any(job.get("notesProvider") == "questor" or job.get("questorManaged") for job in jobs):
            return
        config = load_questor_config(str(self.config_path))
        stats = collect_questor_jobs(config, self.directory, self.central.call, env=connector_env(config, self.store), log=self.log)
        self.queued_batches = int(stats.get("queuedBatches", 0))

    def work(self):
        while not self.stop.is_set() and not self.central.revoked.is_set():
            if not self.ready.wait(timeout=1):
                continue
            if self.stop.is_set() or self.central.revoked.is_set():
                return
            try:
                if self.profile == "zen":
                    self.zen_cycle()
                else:
                    self.desktop_cycle()
                self.queue.drain(self.central)
            except Exception as error:
                if self.central.revoked.is_set():
                    return
                code = str(getattr(error, "code", "") or "")
                LOG.warning("Ciclo pendente (%s). Verifique a conexão e a configuração Questor.", code if CODE_RE.fullmatch(code) else "CONFIGURACAO_LOCAL")
                try:
                    self.queue.drain(self.central)
                except (CentralError, OSError, sqlite3.Error):
                    pass
            self.stop.wait(20)

    def run(self, heartbeat_seconds=20):
        worker = threading.Thread(target=self.work, name="questor", daemon=True)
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
                    online = False
                    LOG.warning("Sem confirmação da Central (%s). Nova tentativa em 20 segundos.", error.code)
                self.central.revoked.wait(heartbeat_seconds)
        finally:
            self.stop.set()
            self.ready.set()
            # Do not wait for a stalled nWeb call on revocation. SQLite recovers the outbox on the next authorized run.
            worker.join(timeout=1)
        return self.central.revoked.is_set()


def secret_key(product, origin):
    return product + "-" + hashlib.sha256(origin.rstrip("/").encode("utf-8")).hexdigest()[:20]


def zen_credentials(directory, store):
    from zen import validate_origin, validate_token
    env_origin = os.environ.get("QUESTOR_ZEN_API_ORIGIN")
    if env_origin:
        raw = env_origin
    elif (directory / "zen.json").exists():
        raw = json.loads((directory / "zen.json").read_text("utf-8"))["apiOrigin"]
    else:
        raise SetupError("Execute Iniciar.cmd configurar-zen para definir a origem da API e o token.")
    origin = validate_origin(raw)
    # Environment-issued tokens require an explicit paired origin.
    token = (os.environ.get("QUESTOR_ZEN_TOKEN") if env_origin else None) or store.get(secret_key("zen", origin))
    return origin, validate_token(token)


def configure(profile, directory, store, config_path):
    if profile == "zen":
        from zen import validate_origin, validate_token
        print("Informe a origem HTTPS da API do Novo ZEN confirmada para a sua instalação.")
        origin = validate_origin(input("Origem da API: ").strip())
        token = validate_token(getpass("Token de acesso ZEN (oculto): ").strip())
        store.put(secret_key("zen", origin), token)
        write_json(directory / "zen.json", {"apiOrigin": origin})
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


def main(argv=None):
    parser = argparse.ArgumentParser(description="Agente individual da Central Maximum")
    parser.add_argument("comando", choices=("iniciar", "instalar", "remover", "configurar", "configurar-zen", "diagnosticar"), default="iniciar", nargs="?")
    parser.add_argument("--configurar-zen", action="store_true")
    parser.add_argument("--consulta", help="Nome interno da consulta no catálogo do Questor Desktop")
    args = parser.parse_args(argv)
    package = load_package(BASE / "agent-package.json")
    directory = state_directory(package["agentId"], package["apiBaseUrl"])
    logger(directory)
    store = SecretStore(directory, package["apiBaseUrl"] + "/" + package["agentId"] + "/")
    config_path = BASE / "questor.json"
    profile = package["profile"]
    command = "configurar-zen" if args.configurar_zen else args.comando
    if command in ("configurar", "configurar-zen"):
        if command == "configurar-zen" and profile != "zen":
            raise SetupError("Abra o pacote de perfil Novo ZEN para configurar a API desse agente.")
        configure(profile, directory, store, config_path)
        return 0
    if command == "diagnosticar":
        if profile == "zen":
            zen_credentials(directory, store)
            print("A origem da API e o token estão configurados. A consulta aos CNPJs ocorre ao iniciar.")
        else:
            from questor_runner import discover_questor, load_questor_config
            cfg = load_questor_config(str(config_path))
            result = discover_questor(cfg, [args.consulta] if args.consulta else [], env=connector_env(cfg, store))
            print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    if command in ("instalar", "remover"):
        scheduled_task(package["agentId"], Path(__file__).resolve(), remove=command == "remover")
        print("Tarefa removida." if command == "remover" else "Tarefa registrada e iniciada para esta conta Windows.")
        return 0
    with single_instance(directory):
        state = directory / "identidade.json"
        central = Central(package["apiBaseUrl"])
        LOG.info("Agente %s | Central %s | Perfil %s | Registro %s", package["agentId"], package["apiBaseUrl"], profile, directory / "agente.log")
        while True:
            try:
                activate(package, state, store, central, os.environ.get("TRIBUTO_AGENT_TOKEN"))
                break
            except CentralError as error:
                if error.code == "AGENT_REVOKED":
                    LOG.warning("Agente revogado. Execução encerrada.")
                    return 0
                if error.status in (0, 429) or error.status >= 500:
                    LOG.warning("Ativação pendente (%s). Nova tentativa em 20 segundos.", error.code)
                    time.sleep(20)
                    continue
                LOG.error("Falha de ativação (%s). Confira o agente e baixe um pacote válido na Central.", error.code)
                return 2
        if Supervisor(central, directory, store, config_path, profile).run():
            previous = identity_state(state)
            write_json(state, {**previous, "status": "revoked"})
            LOG.warning("Credencial revogada pela Central. Coleta e heartbeat encerrados.")
    return 0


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
