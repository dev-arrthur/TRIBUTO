from contextlib import redirect_stderr, redirect_stdout
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import StringIO
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src" / "agent" / "python"))
import local_panel
from local_panel import PanelInputError, reopen_panel, start_panel


class PanelHttpTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.controller = Mock()
        self.controller.state.return_value = {"status": "conectado"}
        self.controller.save.return_value = {"saved": True}
        self.controller.test.return_value = {"connected": True}
        self.panel = start_panel(self.controller, self.directory, open_browser=False)
        self.addCleanup(self.panel.close)
        url = urlsplit(self.panel.url)
        self.assertEqual((url.scheme, url.hostname, url.path, url.query), ("http", "127.0.0.1", "/", ""))
        self.port = url.port
        self.origin = f"http://127.0.0.1:{self.port}"
        self.auth = "Bearer " + parse_qs(url.fragment)["access"][0]

    def request(self, method, path, headers=None, body=None):
        connection = HTTPConnection("127.0.0.1", self.port, timeout=2)
        try:
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_dashboard_assets_and_public_paths(self):
        assets = self.directory / "assets"
        assets.mkdir()
        with patch.object(local_panel, "_ASSETS", assets):
            for route, name in [("/", "panel.html"), ("/panel.css", "panel.css"), ("/panel.js", "panel.js")]:
                (assets / name).write_text(name, encoding="utf-8")
                status, headers, body = self.request("GET", route)
                self.assertEqual((status, body), (200, name.encode()))
                self.assertEqual(headers["Cache-Control"], "no-store")
                self.assertEqual(headers["Referrer-Policy"], "no-referrer")
                self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
            for route in ["/agente.py", "/../identidade.json", "/painel-local.dpapi", "/panel.html?access=privado"]:
                self.assertEqual(self.request("GET", route)[0], 404)

    def test_origin_authorization_and_action_dispatch(self):
        headers = {"Authorization": self.auth}
        self.assertEqual(self.request("GET", "/api/state")[0], 401)
        self.assertEqual(self.request("GET", "/api/state", {"Authorization": "Bearer errado"})[0], 401)
        for extra in [{"Host": "localhost"}, {"Origin": "null"}, {"Origin": "http://invalido.test"},
                      {"Sec-Fetch-Site": "cross-site"}]:
            self.assertEqual(self.request("GET", "/api/state", {**headers, **extra})[0], 403)
        status, _, data = self.request("GET", "/api/state", headers)
        self.assertEqual((status, json.loads(data)), (200, {"status": "conectado"}))

        payload = b'{"campo":"exemplo"}'
        write = {**headers, "Content-Type": "application/json", "Origin": self.origin}
        for changed, status in [({"Origin": ""}, 403), ({"Content-Type": "text/plain"}, 415),
                                ({"Authorization": ""}, 401), ({"Content-Length": "65537"}, 413),
                                ({"Transfer-Encoding": "chunked"}, 400)]:
            self.assertEqual(self.request("POST", "/api/save", {**write, **changed}, payload)[0], status)
        self.assertEqual(self.request("POST", "/api/save", headers, payload)[0], 403)
        for bad in [b"[]", b"", b"not-json", b"null"]:
            self.assertEqual(self.request("POST", "/api/save", write, bad)[0], 400)
        self.controller.save.assert_not_called()
        for action, result in [("save", {"saved": True}), ("test", {"connected": True})]:
            status, _, data = self.request("POST", "/api/" + action, write, payload)
            self.assertEqual((status, json.loads(data)), (200, result))
            getattr(self.controller, action).assert_called_once_with({"campo": "exemplo"})

    def test_archive_download_requires_panel_access_and_returns_exact_attachment(self):
        headers = {"Authorization": self.auth, "Origin": self.origin, "Content-Type": "application/json"}
        payload = b'{"id":"example"}'
        for path in ["/api/xml/list", "/api/xml/download"]:
            self.assertEqual(self.request("POST", path, {**headers, "Authorization": ""}, payload)[0], 401)
            self.assertEqual(self.request("POST", path, {**headers, "Origin": "null"}, payload)[0], 403)
        self.controller.archived_xml.return_value = ("NFSE-19.xml", b"<?xml version='1.0'?><nota/>")
        status, fields, data = self.request("POST", "/api/xml/download", headers, payload)
        self.assertEqual((status, fields["Content-Type"], data), (200, "application/xml", self.controller.archived_xml.return_value[1]))
        self.assertEqual(fields["Content-Disposition"], 'attachment; filename="NFSE-19.xml"')
        self.assertEqual(fields["Cache-Control"], "no-store")
        self.controller.archived_xml.assert_called_once_with({"id": "example"}, download=True)

    def test_errors_separate_actionable_validation_from_internal_exceptions(self):
        write = {"Authorization": self.auth, "Origin": self.origin, "Content-Type": "application/json"}
        self.controller.test.side_effect = PanelInputError("Selecione a empresa.")
        status, _, data = self.request("POST", "/api/test", write, b"{}")
        self.assertEqual((status, json.loads(data)["error"]), (400, "Selecione a empresa."))
        log = StringIO()
        with redirect_stderr(log):
            self.controller.save.side_effect = ValueError("senha-privada")
            status, _, data = self.request("POST", "/api/save", write, b'{"password":"senha-privada"}')
            self.assertEqual(status, 500)
            self.assertNotIn(b"senha-privada", data)
            self.assertNotIn(self.auth.encode(), data)
            self.request("GET", "/senha-privada")
        self.assertEqual(log.getvalue(), "")

    def test_shortcut_reopens_verified_instance_and_closing_invalidates_its_record(self):
        if os.name != "nt":
            self.assertEqual((self.directory / "painel-local.sessao").stat().st_mode & 0o777, 0o600)
        with patch.object(local_panel.webbrowser, "open", return_value=True) as browser:
            self.assertTrue(reopen_panel(self.directory))
            browser.assert_called_once_with(self.panel.url, new=2)
            self.assertTrue(reopen_panel(self.directory, open_browser=False))
            self.panel.close()
            self.assertFalse(reopen_panel(self.directory))
            self.panel.close()

    def test_browser_failure_or_delay_preserves_collection_and_confines_fallback_to_console(self):
        class Console(StringIO):
            def isatty(self):
                return True

        console = Console()
        with patch.object(local_panel.webbrowser, "open", return_value=False), redirect_stdout(console), patch("sys.stdin", Console("\n")):
            second = start_panel(self.controller, self.directory / "segundo", open_browser=True)
            self.addCleanup(second.close)
            self.assertIn(second.url, console.getvalue())
            self.assertTrue(reopen_panel(self.directory / "segundo", open_browser=False))
            self.assertTrue(reopen_panel(self.directory))
        self.assertIn(self.panel.url, console.getvalue())
        self.assertEqual(console.getvalue().count("Pressione Enter"), 1)

        release = threading.Event()
        self.addCleanup(release.set)
        redirected = StringIO()
        started = time.monotonic()
        with patch.object(local_panel.webbrowser, "open", side_effect=lambda *args, **kwargs: release.wait(5)), redirect_stdout(redirected):
            self.assertTrue(reopen_panel(self.directory))
        release.set()
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(redirected.getvalue(), "")

    def test_stale_listener_never_receives_bootstrap_token(self):
        calls = []

        class OtherService(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                calls.append((self.path, list(self.headers.items())))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"proof": "outra-instancia"}')

        other = HTTPServer(("127.0.0.1", 0), OtherService)
        thread = threading.Thread(target=other.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(other.server_close)
        self.addCleanup(other.shutdown)
        local_panel._write_record(self.directory, other.server_port, self.auth.removeprefix("Bearer "))
        with patch.object(local_panel.webbrowser, "open") as browser:
            self.assertFalse(reopen_panel(self.directory))
            browser.assert_not_called()
        self.assertEqual(len(calls), 1)
        self.assertNotIn(self.auth.removeprefix("Bearer "), repr(calls))


if __name__ == "__main__":
    unittest.main()
