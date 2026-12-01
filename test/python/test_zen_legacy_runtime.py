import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
import agente
from local_panel import PanelInputError
from painel_config import PanelController
from windows_agent import SetupError, secret_key, write_json


class MemoryStore(dict):
    def put(self, key, value):
        self[key] = value


class LegacyRuntimeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name)
        self.package = {"schemaVersion": 1, "agentId": str(uuid4()), "apiBaseUrl": "https://central.example",
                        "name": "ZEN antigo", "activationTicket": "x" * 43, "profile": "zen_legacy"}
        self.store = MemoryStore()
        self.central = agente.Central(self.package["apiBaseUrl"])
        self.supervisor = agente.Supervisor(self.central, self.directory, self.store, self.directory / "questor.json", "zen_legacy")
        self.supervisor.ready.set()
        self.job = {"companyCnpj": "11222333000181", "source": "ZEN_EMPRESA", "enabled": True}
        self.origin = "https://escritorio.example"
        self.secret = "token-opaco-do-escritorio"
        self.form = PanelController(self.package, self.directory, self.store, self.directory / "questor.json",
                                    self.supervisor.runtime_status, self.supervisor.config_changed.set)

    def test_package_identity_preserves_the_three_profiles_and_desktop_default(self):
        path = self.directory / "agent-package.json"
        for profile in ["zen_legacy", "zen", "desktop"]:
            write_json(path, {**self.package, "profile": profile})
            self.assertEqual(agente.load_package(path)["profile"], profile)
        write_json(path, {k: v for k, v in self.package.items() if k != "profile"})
        self.assertEqual(agente.load_package(path)["profile"], "desktop")
        write_json(path, {**self.package, "profile": "other"})
        with self.assertRaises(SetupError):
            agente.load_package(path)

    def test_invalid_assignments_disabled_jobs_and_revocation_do_not_start_a_read(self):
        reader = Mock()
        self.supervisor.collect_zen = reader
        for invalid in [{"source": "NFE"}, {"companyCnpj": "x"}, {"enabled": 1}]:
            self.central.call = Mock(return_value={"jobs": [self.job, {**self.job, **invalid}]})
            with self.assertRaises(agente.CentralError):
                self.supervisor.zen_cycle()
            reader.assert_not_called()
        self.central.call = Mock(return_value={"jobs": [{**self.job, "enabled": False}]})
        self.supervisor.zen_cycle()
        self.assertEqual(self.supervisor.runtime_status()["authorizedJobs"], 0)
        reader.assert_not_called()
        self.supervisor.next_zen = 0
        def revoked_after_scope(path):
            self.assertEqual(path, agente.ZEN_JOBS)
            self.central.revoked.set()
            return {"jobs": [self.job]}
        self.central.call = Mock(side_effect=revoked_after_scope)
        self.supervisor.zen_cycle()
        self.supervisor.zen_cycle()
        self.central.call.assert_called_once()
        reader.assert_not_called()

    def test_same_office_origin_keeps_new_and_legacy_secrets_independent(self):
        jwt = "new.office.signature"
        with patch.dict("os.environ", {}, clear=True):
            self.store.put(secret_key("zen", self.origin), jwt)
            write_json(self.directory / "zen.json", {"apiOrigin": self.origin})
            with self.assertRaises(SetupError):
                agente.zen_credentials(self.directory, self.store, "zen_legacy")
            with self.assertRaises(PanelInputError):
                self.form.save({"origin": self.origin})
            self.form.save({"origin": self.origin, "token": self.secret})
            self.assertEqual(agente.zen_credentials(self.directory, self.store, "zen_legacy"), (self.origin, self.secret))
            self.assertEqual(agente.zen_credentials(self.directory, self.store, "zen"), (self.origin, jwt))
            self.assertEqual(json.loads((self.directory / "zen_legacy.json").read_text()), {"apiOrigin": self.origin})
            redacted = self.form.state()
            self.assertTrue(redacted["hasToken"])
            self.assertNotIn(self.secret, str(redacted))
            self.assertNotIn(jwt, str(redacted))
            with self.assertRaises(PanelInputError):
                self.form.save({"origin": "https://outro.example"})
            with self.assertRaises(PanelInputError):
                self.form.save({"origin": "http://escritorio.example", "token": self.secret})

    def test_legacy_environment_token_requires_its_paired_origin(self):
        paired = {"QUESTOR_ZEN_API_ORIGIN": self.origin, "QUESTOR_ZEN_TOKEN": "new.office.signature",
                  "QUESTOR_ZEN_LEGACY_TOKEN": "unguarded-test-token"}
        with patch.dict("os.environ", paired, clear=True):
            self.assertEqual(self.form.state()["origin"], "")
            self.form.save({"origin": self.origin, "token": self.secret})
            self.assertEqual(agente.zen_credentials(self.directory, self.store, "zen_legacy")[1], self.secret)
            paired["QUESTOR_ZEN_LEGACY_API_ORIGIN"] = "https://outro.example"
            with patch.dict("os.environ", paired):
                self.assertEqual(agente.zen_credentials(self.directory, self.store, "zen_legacy"),
                                 (paired["QUESTOR_ZEN_LEGACY_API_ORIGIN"], paired["QUESTOR_ZEN_LEGACY_TOKEN"]))
                state = self.form.state()
                self.assertTrue(state["originLocked"] and state["tokenLocked"])
                with self.assertRaises(PanelInputError):
                    self.form.save({"origin": self.origin})

    def test_local_lookup_and_scheduled_assignments_use_legacy_adapter_and_ack_history(self):
        other = "12345678000195"
        disabled = "11111111000111"
        scope = {"jobs": [self.job, self.job, {**self.job, "companyCnpj": other},
                          {**self.job, "companyCnpj": disabled, "enabled": False}], "pollEverySeconds": 3600}
        received = []
        def central(path, *args):
            if path == agente.ZEN_JOBS:
                return scope
            self.assertEqual(path, agente.EVENTS)
            self.assertEqual(args[0], "POST")
            received.extend(args[1]["events"])
            return {"ok": True, "accepted": 1}
        def office(origin, token, cnpj):
            self.assertEqual((origin, token), (self.origin, self.secret))
            return {"InscricaoFederal": cnpj if cnpj != other else disabled}
        self.central.call = Mock(side_effect=central)
        with patch.dict("os.environ", {}, clear=True), patch("zen_legacy._company_get", side_effect=office) as read, \
             patch("zen._company_get", side_effect=AssertionError("transporte do Novo ZEN indevido")):
            self.form.save({"origin": self.origin, "token": self.secret})
            result = self.form.test({"cnpj": self.job["companyCnpj"]})
            self.assertTrue(result["message"])
            self.central.call.assert_not_called()
            self.assertIsNone(self.form.state()["lastQuery"])
            read.reset_mock()
            self.supervisor.zen_cycle()
            self.supervisor.zen_cycle()
            self.central.call.assert_called_once_with(agente.ZEN_JOBS)
            self.assertEqual(sorted(call.args[2] for call in read.call_args_list), sorted([other, self.job["companyCnpj"]]))
            self.assertEqual(self.form.state()["authorizedJobs"], 2)
            self.assertIsNone(self.form.state()["lastQuery"])
            self.supervisor.queue.drain(self.central, self.supervisor.query_received)
            self.assertIsNotNone(self.form.state()["lastQuery"])
        self.assertEqual({e["provider"] for e in received}, {"zen_legacy"})
        self.assertEqual({e["source"] for e in received}, {"ZEN_EMPRESA"})
        self.assertEqual({e["companyCnpj"]: (e["status"], e["documents"]) for e in received},
                         {self.job["companyCnpj"]: ("success", 1), other: ("error", 0)})
        self.assertNotIn(self.secret, str(received))
        self.assertNotIn(disabled, str(received))

    def test_cli_configures_only_the_profile_in_the_package(self):
        with patch("agente.load_package", return_value=self.package), patch("agente.state_directory", return_value=self.directory), \
                patch("agente.SecretStore", return_value=self.store), patch("agente.getpass", return_value=self.secret), \
                patch("builtins.input", return_value=self.origin), patch("builtins.print") as output, patch.dict("os.environ", {}, clear=True):
            self.assertEqual(agente.main(["configurar-zen-antigo"]), 0)
            self.assertEqual(agente.main(["diagnosticar"]), 0)
            self.assertEqual(self.store[secret_key("zen_legacy", self.origin)], self.secret)
            self.assertNotIn(self.secret, str(output.call_args_list))
            with self.assertRaises(SetupError):
                agente.main(["configurar-zen"])
