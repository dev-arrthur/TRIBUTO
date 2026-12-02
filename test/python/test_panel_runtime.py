import http.client
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src/agent/python"))
import agente
from painel_config import PanelController
from questor_runner import collect_questor_jobs
from windows_agent import SetupError, single_instance, write_json


class MemoryStore(dict):
    def put(self, key, value):
        self[key] = value


class PanelRuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.store = MemoryStore()
        self.package = {"agentId": str(uuid4()), "profile": "zen", "apiBaseUrl": "https://central.example",
                        "name": "Agente ZEN", "schemaVersion": 1, "activationTicket": "t" * 43}
        self.config = ROOT / "config/questor.example.json"
        self.central = agente.Central(self.package["apiBaseUrl"])
        self.supervisor = agente.Supervisor(self.central, self.directory, self.store, self.config, "zen")

    def test_background_instance_opens_before_activation_and_reopens_without_starting_collection(self):
        connecting = threading.Event()
        allow_activation = threading.Event()

        def activate(*args):
            connecting.set()
            allow_activation.wait(5)
            raise agente.CentralError(403, "INVALID_TICKET")

        def run_owner():
            agente.run_agent(self.package, self.directory, self.store, self.config, False)

        def request(parsed, endpoint, payload=None):
            conn = http.client.HTTPConnection(parsed.hostname, parsed.port, timeout=2)
            try:
                route = "/api/" + endpoint
                token = parse_qs(parsed.fragment)["access"][0]
                headers = {"Authorization": "Bearer " + token}
                if payload is None:
                    conn.request("GET", route, headers=headers)
                else:
                    headers.update(Origin="http://" + parsed.netloc)
                    headers["Content-Type"] = "application/json"
                    conn.request("POST", route, json.dumps(payload), headers)
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                return json.loads(response.read())
            finally:
                conn.close()

        with patch("agente.logger"), patch("agente.activate", side_effect=activate) as attempt, \
                patch("agente.keep_panel_open") as terminal, patch("local_panel.webbrowser.open", return_value=True) as opened, \
                patch.object(agente.Supervisor, "run") as collect, patch.dict("os.environ", {}, clear=True):
            owner = threading.Thread(target=run_owner)
            owner.start()
            try:
                self.assertTrue(connecting.wait(2))
                opened.assert_not_called()
                self.assertEqual(agente.run_agent(self.package, self.directory, self.store, self.config, False), 0)
                opened.assert_not_called()
                self.assertEqual(agente.run_agent(self.package, self.directory, self.store, self.config, True), 0)
                opened.assert_called_once()
                address = urlsplit(opened.call_args.args[0])
                first = request(address, "state")
                self.assertEqual((first["profile"], first["centralStatus"], first["lastHeartbeat"]), ("zen", "connecting", None))
                secret = "first.secret.signature"
                request(address, "save", {"origin": "https://zen.example", "token": secret})
                saved = request(address, "state")
                self.assertTrue(saved["hasToken"])
                self.assertNotIn(secret, str(saved))
                self.assertEqual(agente.zen_credentials(self.directory, self.store), ("https://zen.example", secret))
            finally:
                allow_activation.set()
                owner.join(3)
            self.assertFalse(owner.is_alive())
            attempt.assert_called_once()
            terminal.assert_called_once()
            collect.assert_not_called()

    def test_transient_outage_retry_and_terminal_diagnostics(self):
        failures = [agente.CentralError(0, "CENTRAL_CONNECTION"), agente.CentralError(403, "INVALID_TICKET")]
        statuses = []
        def observe(*_):
            statuses.append(self.supervisor.runtime_status())
        with patch("agente.activate", side_effect=failures), patch("agente.time.sleep", side_effect=observe) as delay, \
                patch("agente.keep_panel_open", side_effect=observe), patch.object(self.supervisor, "run") as collect:
            agente.run_collection(self.package, self.directory / "id.json", self.store, self.supervisor)
        delay.assert_called_once_with(20)
        self.assertEqual([(s["centralStatus"], s["centralCode"]) for s in statuses],
                         [("offline", "CENTRAL_CONNECTION"), ("activation_error", "INVALID_TICKET")])
        collect.assert_not_called()

    def test_revoked_heartbeat_persists_identity_and_disables_further_activation(self):
        identity = self.directory / "identidade.json"
        calls = []
        def respond(path, *_, **kwargs):
            calls.append(path)
            if path == agente.ACTIVATE:
                return {"ok": True, "agentId": self.package["agentId"]}
            if path == agente.HEARTBEAT:
                return {"ok": True, "active": False}
            self.fail(path)
        self.central.call = respond
        with patch("agente.keep_panel_open") as remain, patch.dict("os.environ", {}, clear=True):
            agente.run_collection(self.package, identity, self.store, self.supervisor)
            self.assertEqual(self.supervisor.runtime_status()["centralStatus"], "revoked")
            self.assertIsNone(self.supervisor.runtime_status()["lastHeartbeat"])
            self.assertEqual(agente.identity_state(identity)["status"], "revoked")
            agent = agente.Supervisor(self.central, self.directory, self.store, self.config, "zen")
            agente.run_collection(self.package, identity, self.store, agent)
            self.assertEqual(agent.runtime_status()["centralStatus"], "revoked")
            self.assertEqual(remain.call_count, 2)
        self.assertEqual(calls, [agente.ACTIVATE, agente.HEARTBEAT])

    def test_real_save_wakes_the_single_zen_worker_and_refreshes_credentials(self):
        s = self.supervisor
        s.ready.set()
        saw_new_token = threading.Event()
        saw_first_token = threading.Event()
        tokens = []
        controller = PanelController(self.package, self.directory, self.store, self.config, s.runtime_status, s.config_changed.set)
        def collect(_origin, secret, *_args, **kwargs):
            tokens.append(secret)
            (saw_new_token if len(tokens) == 2 else saw_first_token).set()
        self.central.call = Mock(return_value={"jobs": [{"companyCnpj": "12345678000101", "source": "ZEN_EMPRESA", "enabled": True}],
                                              "pollEverySeconds": 3600})
        with patch("zen.run_zen_cycle", side_effect=collect), patch.dict("os.environ", {}, clear=True):
            controller.save({"origin": "https://zen.example", "token": "old.value.signature"})
            thread = threading.Thread(target=s.work)
            thread.start()
            try:
                self.assertTrue(saw_first_token.wait(2))
                controller.save({"token": "new.value.signature"})
                self.assertTrue(saw_new_token.wait(2))
                self.assertEqual(controller.state()["authorizedJobs"], 1)
            finally:
                s.stop.set()
                s.config_changed.set()
                thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(tokens, ["old.value.signature", "new.value.signature"])

    def test_collector_and_diagnostics_choose_the_same_effective_desktop_config(self):
        self.package["profile"] = "desktop"
        supervisor = agente.Supervisor(self.central, self.directory, self.store, self.config)
        job = {"notesProvider": "questor", "source": "NFE", "enabled": True}
        self.central.call = Mock(side_effect=[{"jobs": [job]}, {"jobs": [job]}, {"jobs": []}])
        supervisor.ready.set()
        with patch("questor_runner.collect_questor_jobs", return_value={}) as collect:
            supervisor.desktop_cycle()
            custom = json.loads(self.config.read_text())
            custom["desktop"]["baseUrl"] = "http://localhost:9123"
            write_json(self.directory / "questor.json", custom)
            supervisor.desktop_cycle()
            self.assertEqual(supervisor.runtime_status()["authorizedJobs"], 1)
            urls = [call.args[0]["desktop"]["baseUrl"] for call in collect.call_args_list]
            self.assertEqual(urls, ["http://127.0.0.1:8080", "http://localhost:9123"])
            supervisor.desktop_cycle()
            self.assertEqual(supervisor.runtime_status()["authorizedJobs"], 0)
        with patch("agente.load_package", return_value=self.package), patch("agente.state_directory", return_value=self.directory), \
                patch("questor_runner.discover_questor", return_value={}) as diagnostic, patch("builtins.print"):
            agente.main(["diagnosticar"])
            self.assertEqual(diagnostic.call_args.args[0], custom)

    def test_receipts_appear_only_when_accepted_and_old_replays_do_not_replace_newer_queries(self):
        s = self.supervisor
        self.central.call = Mock(return_value={"ok": True})
        s.heartbeat()
        self.assertEqual(self.central.call.call_args.args[2]["version"], "python-1.4.2")
        self.assertIsNotNone(s.runtime_status()["lastHeartbeat"])
        first = {"id": "one", "observedAt": "2026-01-12T13:15:00Z", "status": "error"}
        s.queue.record(first)
        self.central.call.side_effect = [agente.CentralError(503, "CENTRAL_DOWN"), {"ok": True, "accepted": 0},
                                        {"ok": True, "accepted": 1}, {"ok": True, "accepted": 1}]
        for _ in range(2):
            with self.assertRaises(agente.CentralError):
                s.queue.drain(self.central, s.query_received)
            self.assertIsNone(s.runtime_status()["lastQuery"])
        s.queue.drain(self.central, s.query_received)
        s.queue.record({**first, "id": "two", "observedAt": "2026-01-12T13:14:00.567Z", "status": "success"})
        s.queue.drain(self.central, s.query_received)
        confirmed = s.runtime_status()
        self.assertEqual((confirmed["lastQuery"], confirmed["lastQueryStatus"]), ("2026-01-12T13:15:00.000Z", "error"))

    def test_old_locked_agent_with_no_rendezvous_explains_how_to_upgrade(self):
        with single_instance(self.directory), patch("agente.time.monotonic", side_effect=[0, 8]), \
                patch("local_panel.reopen_panel", return_value=False) as reopen:
            with self.assertRaisesRegex(SetupError, "Agendador do Windows"):
                agente.run_agent(self.package, self.directory, self.store, self.config, True)
        reopen.assert_called_once_with(self.directory / "painel-zen", open_browser=True)

    def test_new_and_old_scheduler_and_interactive_launch_modes(self):
        with patch("agente.load_package", return_value=self.package), patch("agente.state_directory", return_value=self.directory), \
                patch("agente.run_agent", return_value=0) as run:
            for executable, stdout, flags, expected in [("python.exe", object(), [], True),
                                                       ("python.exe", object(), ["--background"], False),
                                                       ("pythonw.exe", object(), [], False),
                                                       ("python.exe", None, [], False)]:
                with patch("sys.executable", executable), patch("sys.stdout", stdout):
                    self.assertEqual(agente.main(["iniciar", *flags]), 0)
                    self.assertEqual(run.call_args.args[-1], expected)

    def test_revocation_between_desktop_pages_preserves_read_and_stops_new_reads(self):
        stopped = threading.Event()
        def read(_):
            stopped.set()
            return {"observedAt": "2026-02-02T10:00:00.000Z", "cursorAfter": "1", "complete": False, "documents": []}
        job = {"companyCnpj": "12345678000101", "provider": "desktop", "source": "NFE",
               "enabled": True, "inCollectionWindow": True, "cursor": None}
        request = Mock(return_value={"jobs": [job, {**job, "source": "CTE"}]})
        adapter = Mock()
        adapter.read_page.side_effect = read
        result = collect_questor_jobs({"provider": "desktop"}, self.directory, request, adapter=adapter, should_stop=stopped.is_set)
        self.assertEqual((result["added"], result["delivered"], result["queuedBatches"]), (1, 0, 1))
        adapter.read_page.assert_called_once()
        self.assertEqual(request.call_count, 1)
