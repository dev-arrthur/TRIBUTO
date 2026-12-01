from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src" / "agent" / "python"))
from agente import ACTIVATE, EVENTS, HEARTBEAT, JOBS, ZEN_JOBS, Central, CentralError, MonitorQueue, Supervisor, activate, connector_env, identity_state, load_package, telemetry
from windows_agent import SetupError, single_instance, write_json


class MemorySecrets(dict):
    def put(self, key, value):
        self[key] = value


class SupervisorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.package = {"schemaVersion": 1, "agentId": str(uuid4()), "apiBaseUrl": "https://maximum.example", "name": "Desktop", "activationTicket": "t" * 43}
        self.identity = self.directory / "identity.json"
        self.secrets = MemorySecrets()

    def test_retry_registration_with_original_saved_credential_and_recognize_revocation(self):
        seen = []
        client = Central(self.package["apiBaseUrl"])
        def exchange(path, method, body, activation):
            self.assertTrue(activation)
            self.assertEqual(path, ACTIVATE)
            self.assertEqual(body["token"], self.secrets["central"])
            self.assertEqual(identity_state(self.identity)["status"], "pending")
            seen.append(body["token"])
            if len(seen) == 1:
                raise CentralError(0, "CENTRAL_CONNECTION")
            return {"ok":True,"agentId": self.package["agentId"]}
        client.call = exchange
        with self.assertRaises(CentralError):
            activate(self.package, self.identity, self.secrets, client)
        activate(self.package, self.identity, self.secrets, client)
        self.assertEqual(seen[0], seen[1])
        self.assertNotIn(seen[1], self.identity.read_text())
        activate(self.package, self.identity, self.secrets, client)
        self.assertEqual(len(seen), 2)
        write_json(self.identity, {**identity_state(self.identity), "status": "revoked"})
        with self.assertRaisesRegex(CentralError, "AGENT_REVOKED"):
            activate(self.package, self.identity, self.secrets, client)
        self.assertEqual(len(seen), 2)

    def test_download_update_keeps_valid_installed_credential(self):
        client = Central(self.package["apiBaseUrl"])
        client.call = Mock(return_value={"ok":True,"agentId": self.package["agentId"]})
        activate(self.package, self.identity, self.secrets, client)
        token = client.token
        client.call.reset_mock()
        self.package["activationTicket"] = "u"*43
        activate(self.package, self.identity, self.secrets, client)
        self.assertEqual(client.token, token)
        client.call.assert_called_once_with(JOBS)

    def test_installation_singleton_and_package_profiles(self):
        with single_instance(self.directory), self.assertRaises(SetupError), single_instance(self.directory):
            pass
        file = self.directory / "agent-package.json"
        write_json(file, self.package)
        self.assertEqual(load_package(file)["profile"], "desktop")
        write_json(file, {**self.package, "profile":"zen"})
        self.assertEqual(load_package(file)["profile"], "zen")
        for origin in ["http://office.example", "https://host.example@evil.test", "https://host.example/secret"]:
            write_json(file, {**self.package,"apiBaseUrl":origin})
            with self.assertRaises(SetupError):
                load_package(file)

    def test_http_refuses_redirect_and_distinguishes_scope_errors_from_revocation(self):
        class Server(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass
            def do_GET(self):
                if self.path.startswith("/v1/agent/questor"):
                    self.send_response(403)
                else:
                    self.send_response(302)
                    self.send_header("Location", "/leaked")
                self.end_headers()
            def do_POST(self):
                self.send_response(401)
                self.end_headers()
        server = ThreadingHTTPServer(("127.0.0.1",0), Server)
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        client = Central("http://127.0.0.1:"+str(server.server_port))
        client.token = "a"*43
        for path, code in [(JOBS,302),("/v1/agent/questor/jobs?provider=desktop",403)]:
            with self.assertRaises(CentralError) as err:
                client.call(path)
            self.assertEqual(err.exception.status,code)
            self.assertFalse(client.revoked.is_set())
        with self.assertRaises(CentralError):
            client.call(HEARTBEAT,"POST",{})
        self.assertTrue(client.revoked.is_set())
        with self.assertRaises(CentralError):
            client.call(JOBS)

    def test_heartbeat_continues_during_collection_and_halts_on_revocation(self):
        client = Central(self.package["apiBaseUrl"])
        started, finished = threading.Event(), threading.Event()
        pulses = []
        def beat(path, method, payload):
            self.assertEqual(path, HEARTBEAT)
            self.assertIsInstance(payload["processUptimeSeconds"], int)
            pulses.append(payload)
            if len(pulses) > 1:
                self.assertTrue(started.wait(1))
                return {"ok": True, "active":False}
            return {"ok":True}
        client.call = beat
        supervisor = Supervisor(client,self.directory,self.secrets,self.directory/"config.json")
        def slow_collection():
            started.set()
            supervisor.stop.wait(2)
            finished.set()
        supervisor.desktop_cycle = slow_collection
        self.assertTrue(supervisor.run(heartbeat_seconds=0.02))
        self.assertTrue(finished.is_set())
        self.assertEqual(len(pulses),2)

    def test_zen_runs_assigned_jobs_with_daily_metadata_and_bound_credentials(self):
        client = Central(self.package["apiBaseUrl"])
        jobs = {"jobs":[{"companyCnpj":"01234567000101","source":"ZEN_EMPRESA","enabled":True}],"pollEverySeconds":3600}
        token = "a"*20+"."+"b"*20+"."+"c"*20
        calls = []
        def transport(path, *data):
            calls.append((path,data))
            return jobs if path == ZEN_JOBS else {"ok": True,"accepted":1}
        client.call = transport
        supervisor = Supervisor(client, self.directory, self.secrets, self.directory/"config.json", "zen")
        supervisor.ready.set()
        def fake(origin, secret, scope, report, should_stop):
            self.assertEqual(scope, jobs)
            self.assertFalse(should_stop())
            report("01234567000101","ZEN_EMPRESA",True,"ZEN_COMPANY_VERIFIED",1)
        with patch("agente.zen_credentials", return_value=("https://test.example",token)), patch("zen.run_zen_cycle", side_effect=fake):
            supervisor.zen_cycle()
            supervisor.zen_cycle()
        supervisor.queue.drain(client)
        self.assertEqual([path for path, _ in calls], [ZEN_JOBS,EVENTS])
        event = calls[-1][1][1]["events"][0]
        self.assertEqual(event["code"],"ZEN_COMPANY_VERIFIED")
        self.assertNotIn(token,str(event))
        self.assertNotIn("batchId",event)

    def test_receipts_outbox_survives_failed_upload_and_ignores_transport_errors(self):
        details = {"event":"acknowledged","companyCnpj":"12345678000101","source":"NFE","count":2,
                   "observedAt":"2026-08-03T13:15:00.000Z","batchId":"questor_12345","private":"never sent"}
        event = telemetry(details)
        self.assertNotIn("private",event)
        self.assertEqual(event, telemetry({**details, "event":"read"}))
        self.assertIsNone(telemetry({**details,"event":"delivery_failed"}))
        q = MonitorQueue(self.directory)
        q.record(event)
        q.record(event)
        client = Mock()
        client.call.side_effect = [CentralError(503,"MAINTENANCE"),{"ok":True,"accepted":1}]
        with self.assertRaises(CentralError):
            q.drain(client)
        MonitorQueue(self.directory).drain(client)
        q.drain(client)
        self.assertEqual(client.call.call_count,2)
        self.assertEqual(client.call.call_args_list[0],client.call.call_args_list[1])

    def test_connector_cannot_use_central_environment_secret(self):
        with self.assertRaises(SetupError):
            connector_env({"desktop":{"tokenEnv":"TRIBUTO_AGENT_TOKEN","baseUrl":"http://127.0.0.1"}}, self.secrets)
        with self.assertRaises(SetupError):
            connector_env({"desktop":{"tokenEnv":"SOME_OTHER_SECRET","baseUrl":"http://127.0.0.1"}}, self.secrets)


if __name__ == "__main__":
    unittest.main()
