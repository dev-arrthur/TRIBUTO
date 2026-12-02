"""Painel HTTP da instância local do agente TRIBUTO."""
import hashlib
import hmac
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import sys
import threading
import webbrowser

from windows_agent import SecretStore, atomic_file


class PanelInputError(ValueError):
    """Mensagem de validação que o controlador pode mostrar sem revelar credenciais."""


_ASSETS = Path(__file__).resolve().parent
_FILES = {
    "/": ("panel.html", "text/html; charset=utf-8"),
    "/panel.html": ("panel.html", "text/html; charset=utf-8"),
    "/panel.css": ("panel.css", "text/css; charset=utf-8"),
    "/panel.js": ("panel.js", "text/javascript; charset=utf-8"),
}
_NONCE = re.compile(r"/api/instance/([A-Za-z0-9_-]{43})")
_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
_MAX_BODY = 64 * 1024


def _proof(token, challenge):
    return hmac.new(token.encode("ascii"), b"TRIBUTO painel local\0" + challenge.encode("ascii"), hashlib.sha256).hexdigest()


def _url(port, token):
    return f"http://127.0.0.1:{port}/#access={token}"


def _record_path(directory):
    return directory / ("painel-local.dpapi" if os.name == "nt" else "painel-local.sessao")


def _secrets(directory):
    return SecretStore(directory, str(directory.resolve()) + "/painel/")


def _write_record(directory, port, token):
    value = json.dumps({"port": port, "token": token}, separators=(",", ":"))
    if os.name == "nt":
        _secrets(directory).put("painel-local", value)
    else:
        atomic_file(_record_path(directory), value.encode("ascii"))


def _read_record(directory):
    try:
        if os.name == "nt":
            value = _secrets(directory).get("painel-local")
        else:
            path = _record_path(directory)
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                return None
            with path.open("rb") as file:
                value = file.read(257)
            if len(value) > 256:
                return None
        data = json.loads(value)
        port, token = data["port"], data["token"]
        if type(port) is int and 1 <= port <= 65535 and isinstance(token, str) and _TOKEN.fullmatch(token):
            return port, token
    except (OSError, ValueError, KeyError, TypeError, RuntimeError):
        pass
    return None


class _LocalServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def handle_error(self, *_):
        # O traceback padrão de socketserver não é um canal de diagnóstico seguro.
        pass


class _Handler(BaseHTTPRequestHandler):
    timeout = 8

    def log_message(self, *_):
        pass

    def _reply(self, status, content_type, content, filename=None):
        self.send_response_only(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; "
                         "connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)
        self.close_connection = True

    def _json(self, status, data):
        content = json.dumps(data, allow_nan=False, separators=(",", ":")).encode("utf-8")
        self._reply(status, "application/json; charset=utf-8", content)

    def _error(self, status, message):
        self._json(status, {"error": message})

    def send_error(self, code, message=None, explain=None):
        # Não repetir métodos, caminhos ou cabeçalhos da requisição na resposta.
        self._error(405 if code == 501 else code, "Requisição inválida para o painel.")

    def _local_request(self, *, write=False):
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get_all("Host", []) != [host]:
            self._error(403, "Endereço local inválido.")
            return False
        origins = self.headers.get_all("Origin", [])
        sites = self.headers.get_all("Sec-Fetch-Site", [])
        if ((write or origins) and origins != ["http://" + host]) or (sites and sites not in (["none"], ["same-origin"])):
            self._error(403, "Origem não autorizada.")
            return False
        return True

    def _authorized(self):
        values = self.headers.get_all("Authorization", [])
        expected = ("Bearer " + self.server.token).encode("ascii")
        if len(values) == 1 and hmac.compare_digest(values[0].encode("latin-1"), expected):
            return True
        self._error(401, "Abra o painel novamente pelo atalho do agente.")
        return False

    def _controller(self, operation, *args):
        try:
            result = operation(*args)
            self._json(200, result)
        except PanelInputError as error:
            self._error(400, str(error))
        except Exception:
            self._error(500, "Não foi possível concluir a operação local.")

    def do_GET(self):
        if not self._local_request():
            return
        if self.path in _FILES:
            filename, content_type = _FILES[self.path]
            try:
                content = (_ASSETS / filename).read_bytes()
            except OSError:
                self._error(404, "Arquivo do painel indisponível.")
                return
            return self._reply(200, content_type, content)
        instance = _NONCE.fullmatch(self.path)
        if instance:
            return self._json(200, {"proof": _proof(self.server.token, instance[1])})
        if self.path == "/api/state":
            if self._authorized():
                self._controller(self.server.controller.state)
            return
        self._error(404, "Recurso não encontrado.")

    def do_POST(self):
        if not self._local_request(write=True) or not self._authorized():
            return
        if self.path not in ("/api/save", "/api/test", "/api/xml/list", "/api/xml/download"):
            return self._error(404, "Recurso não encontrado.")
        types = self.headers.get_all("Content-Type", [])
        if len(types) != 1 or types[0].split(";", 1)[0].strip().lower() != "application/json":
            return self._error(415, "Envie os dados em JSON.")
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get_all("Transfer-Encoding") or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,10}", lengths[0]):
            return self._error(400, "Tamanho da requisição inválido.")
        length = int(lengths[0])
        if length > _MAX_BODY:
            return self._error(413, "Configuração acima do tamanho permitido.")
        try:
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError
            payload = json.loads(data.decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError
        except (ValueError, OSError, RecursionError):
            return self._error(400, "O corpo da requisição deve ser um objeto JSON.")
        if self.path.startswith("/api/xml/"):
            with self.server.actions:
                if self.server.stopping.is_set():
                    return self._error(503, "O painel está encerrando.")
                if self.path == "/api/xml/list":
                    return self._controller(self.server.controller.archived_xml, payload)
                try:
                    filename, content = self.server.controller.archived_xml(payload, download=True)
                    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}\.xml", filename):
                        raise ValueError
                except PanelInputError as error:
                    return self._error(400, str(error))
                except Exception:
                    return self._error(500, "Não foi possível baixar o XML local.")
                return self._reply(200, "application/xml", content, filename)
        operation = self.server.controller.save if self.path == "/api/save" else self.server.controller.test
        with self.server.actions:
            if self.server.stopping.is_set():
                return self._error(503, "O painel está encerrando.")
            self._controller(operation, payload)


class _Panel:
    def __init__(self, server, directory):
        self.server = server
        self.directory = directory
        self.url = _url(server.server_port, server.token)
        self.thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1},
                                       name="tributo-painel", daemon=True)
        self.closed = False

    def close(self):
        if self.closed:
            return
        self.closed = True
        self.server.stopping.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        # Finalize gravações já admitidas antes de liberar o lock do agente.
        with self.server.actions:
            pass
        if _read_record(self.directory) == (self.server.server_port, self.server.token):
            _record_path(self.directory).unlink(missing_ok=True)


def _open(url, *, keep_console=False):
    opened = threading.Event()

    def launch():
        try:
            if webbrowser.open(url, new=2):
                opened.set()
        except Exception:
            pass

    worker = threading.Thread(target=launch, name="tributo-navegador", daemon=True)
    try:
        worker.start()
        worker.join(timeout=0.35)
    except RuntimeError:
        pass
    if not opened.is_set():
        # Um shell ou serviço que redireciona a saída não recebe a chave da sessão.
        try:
            if sys.stdout is not None and sys.stdout.isatty():
                print("Se o navegador não abriu, cole este endereço no navegador deste computador:",
                      url, sep="\n", file=sys.stdout, flush=True)
                if keep_console and sys.stdin is not None and sys.stdin.isatty():
                    input("Pressione Enter para fechar esta janela.")
        except (OSError, ValueError, EOFError, KeyboardInterrupt):
            pass


def start_panel(controller, directory, *, open_browser=True):
    """Inicia o painel após obter o lock de instância do agente."""
    directory = Path(directory)
    server = _LocalServer(("127.0.0.1", 0), _Handler)
    server.controller = controller
    server.token = secrets.token_urlsafe(32)
    server.actions = threading.Lock()
    server.stopping = threading.Event()
    handle = _Panel(server, directory)
    try:
        _write_record(directory, server.server_port, server.token)
        handle.thread.start()
        if open_browser:
            _open(handle.url)
        return handle
    except BaseException:
        if handle.thread.is_alive():
            handle.close()
        else:
            server.server_close()
        raise


def reopen_panel(directory, *, open_browser=True):
    """Reabre a instância identificada pela conta local, sem enviar seu token na sondagem."""
    record = _read_record(Path(directory))
    if not record:
        return False
    port, token = record
    challenge = secrets.token_urlsafe(32)
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=1.5)
    try:
        connection.request("GET", "/api/instance/" + challenge)
        response = connection.getresponse()
        if response.status != 200:
            return False
        data = json.loads(response.read(256))
        if not isinstance(data, dict) or data.get("proof") != _proof(token, challenge):
            return False
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        connection.close()
    if open_browser:
        _open(_url(port, token), keep_console=True)
    return True
