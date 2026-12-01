import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src/agent/python"))
from local_panel import PanelInputError
from painel_config import PanelController, effective_desktop_path
from test_questor import Fixture, QUERY
from windows_agent import secret_key


class MemoryStore:
    def __init__(self):
        self.values = {}

    def get(self, key):
        return self.values.get(key)

    def put(self, key, value):
        self.values[key] = value


class TestPanelConfig(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name) / "instalacao"
        self.directory.mkdir()
        self.original = Path(folder.name) / "questor.json"
        self.config = json.loads((ROOT / "config/questor.example.json").read_text())
        self.config["desktop"]["timeoutMs"] = 4750
        self.original.write_text(json.dumps(self.config))
        self.store = MemoryStore()
        self.saves = []

    def controller(self, profile="desktop"):
        return PanelController({"name": "Unidade teste", "agentId": "agente-teste", "profile": profile,
                                "apiBaseUrl": "https://central.example", "activationTicket": "ticket-interno"},
                               self.directory, self.store, self.original,
                               lambda: {"centralStatus": "online", "authorizedJobs": 2, "lastQueryStatus": "success",
                                        "lastHeartbeat": "2026-12-01T00:00:00Z", "secret": "restrito"},
                               lambda: self.saves.append("salvo"))

    def test_state_and_reopen_with_desktop_override(self):
        ctrl = self.controller()
        initial = ctrl.state()
        self.assertFalse(initial["hasToken"])
        self.assertEqual(initial["name"], "Unidade teste")
        self.assertTrue(initial["centralUrl"].endswith("/setor/tecnologia?painel=agentes-gerenciar"))
        self.assertEqual(initial["centralStatus"], "online")
        self.assertEqual(initial["authorizedJobs"], 2)
        self.assertNotIn("secret", initial)
        self.assertNotIn("activationTicket", initial)
        self.assertEqual(effective_desktop_path(self.directory, self.original), self.original)
        new_origin = "https://nweb.example"
        ctrl.save({"origin": new_origin + "/", "token": "token-do-nweb", "queries": [QUERY]})
        override = effective_desktop_path(self.directory, self.original)
        self.assertEqual(override, self.directory / "questor.json")
        saved = json.loads(override.read_text())
        self.assertEqual(saved["desktop"]["timeoutMs"], 4750)
        self.assertEqual(saved["desktop"]["baseUrl"], new_origin)
        self.assertEqual(json.loads(self.original.read_text()), self.config)
        self.assertNotIn("token-do-nweb", override.read_text())
        state = self.controller().state()
        self.assertEqual(state["queries"], [QUERY])
        self.assertTrue(state["hasToken"])
        self.assertNotIn("token-do-nweb", json.dumps(state))
        self.assertEqual(self.store.get(secret_key("desktop", new_origin)), "token-do-nweb")

    def test_desktop_reads_catalog_and_never_runs_query_or_persists(self):
        fixture = Fixture()
        self.addCleanup(fixture.close)
        result = self.controller().test({"origin": fixture.config["desktop"]["baseUrl"], "token": "apenas-teste",
                                         "queries": [QUERY]})
        self.assertEqual(result["queries"][0]["parameters"], [{"name": "Empresa", "required": True}])
        self.assertIn("ConsultaTeste", [entry["name"] for entry in result["actions"]])
        self.assertEqual([call[0] for call in fixture.calls],
                         ["/TnWebDMMenus/Pegar", "/TnWebDMMenus/Pegar", "/TnWebDMDadosObjetos/Pegar"])
        self.assertTrue(all(call[1]["TokenApi"] == ["apenas-teste"] for call in fixture.calls))
        self.assertNotIn("apenas-teste", json.dumps(result))
        self.assertNotIn("SENSIVEL", json.dumps(result))
        self.assertEqual(self.saves, [])
        self.assertFalse(self.store.values)
        self.assertFalse((self.directory / "questor.json").exists())

    def test_no_credential_reuse_across_origins_or_environment_override(self):
        ctrl = self.controller()
        first = ctrl.state()["origin"]
        ctrl.save({"origin": first, "token": "segredo-local"})
        for method in [ctrl.test, ctrl.save]:
            with self.assertRaisesRegex(PanelInputError, "Informe o token"):
                method({"origin": "https://outro.example", "token": ""})
        with patch.dict(os.environ, {"QUESTOR_DESKTOP_TOKEN": "segredo-ambiente"}):
            self.assertTrue(ctrl.state()["originLocked"])
            self.assertTrue(ctrl.state()["tokenLocked"])
            with self.assertRaisesRegex(PanelInputError, "ambiente"):
                ctrl.test({"origin": "https://outro.example"})
            with self.assertRaisesRegex(PanelInputError, "ambiente"):
                ctrl.save({"origin": first, "token": "novo"})
            ctrl.save({"origin": first, "token": "", "queries": []})
        self.assertNotIn("segredo-ambiente", list(self.store.values.values()))
        self.assertTrue((self.directory / "questor.json").exists())

    def test_first_save_migrates_legacy_settings_with_only_a_token(self):
        ctrl = self.controller()
        ctrl.save({"token": "local"})
        override = self.directory / "questor.json"
        self.assertEqual(json.loads(override.read_text()), self.config)
        ctrl.save({})
        self.assertEqual(len(self.saves), 1)
        self.original.unlink()
        self.assertTrue(self.controller().state()["hasToken"])
        with patch("painel_config.write_json", side_effect=OSError()):
            ctrl.save({"token": "rotacionado"})
        self.assertEqual(self.store.get(secret_key("desktop", self.config["desktop"]["baseUrl"])), "rotacionado")

    def test_browser_normalization_preserves_legacy_origin_and_protected_token(self):
        spelling = "https://NW.Escritorio.Example:443"
        self.config["desktop"]["baseUrl"] = spelling + "/"
        self.original.write_text(json.dumps(self.config))
        key = secret_key("desktop", spelling)
        self.store.put(key, "protegido")
        ctrl = self.controller()
        ctrl.save({"origin": "https://nw.escritorio.example", "queries": [QUERY]})
        saved = json.loads((self.directory / "questor.json").read_text())
        self.assertEqual(saved["desktop"]["baseUrl"], spelling + "/")
        self.assertTrue(ctrl.state()["hasToken"])
        self.assertEqual(list(self.store.values), [key])
        with self.assertRaisesRegex(PanelInputError, "Informe o token"):
            ctrl.save({"origin": "https://nw.escritorio.example:444"})

    def test_loopback_can_enable_environment_token_only_for_bound_origin(self):
        self.config["desktop"].update(tokenEnv=None, baseUrl="http://LOCALHOST:80")
        self.original.write_text(json.dumps(self.config))
        ctrl = self.controller()
        with patch.dict(os.environ, {"QUESTOR_DESKTOP_TOKEN": "gerenciado"}):
            state = ctrl.state()
            self.assertTrue(state["hasToken"])
            self.assertTrue(state["tokenLocked"])
            self.assertFalse(state["tokenRequired"])
            self.assertFalse(state["authModeLocked"])
            self.assertTrue(state["originLocked"])
            with self.assertRaisesRegex(PanelInputError, "ambiente"):
                ctrl.test({"tokenRequired": True, "origin": "https://outro.example"})
            ctrl.save({"origin": "http://localhost", "tokenRequired": True})
            self.assertTrue(ctrl.state()["authModeLocked"])
            self.assertTrue(ctrl.state()["tokenRequired"])
            self.assertEqual(self.store.values, {})
            self.assertNotIn("gerenciado", (self.directory / "questor.json").read_text())

    def test_invalid_payloads_leave_state_unchanged(self):
        ctrl = self.controller()
        for payload in [{"origin": "https://usuario:senha@example.com"}, {"origin": "https://api.example/x"},
                        {"origin": "https://api.example?token=privado"}, {"queries": [{}]},
                        {"queries": [{**QUERY, "filters": {"TokenApi": "segredo"}}]},
                        {"tokenRequired": "false"}, {"origin": "http://10.0.0.1:8080"},
                        {"origin": "http://10.0.0.1:8080", "allowPrivateHttp": True, "tokenRequired": False}]:
            with self.subTest(payload=list(payload)):
                with self.assertRaises(PanelInputError) as err:
                    ctrl.save({**payload, "token": "segredo"})
                self.assertNotIn("segredo", str(err.exception))
        self.assertFalse(self.saves)
        self.assertFalse(self.store.values)
        self.assertFalse((self.directory / "questor.json").exists())
        ctrl.save({"tokenRequired": False})
        self.assertFalse(ctrl.state()["tokenRequired"])
        ctrl.save({"origin": "http://10.0.0.1:8080", "allowPrivateHttp": True, "tokenRequired": True, "token": "local"})
        self.assertTrue(ctrl.state()["allowPrivateHttp"])

    def test_io_failure_preserves_credential_and_previous_override(self):
        ctrl = self.controller()
        origin = ctrl.state()["origin"]
        ctrl.save({"token": "anterior", "queries": [QUERY]})
        override = self.directory / "questor.json"
        original = override.read_bytes()
        with patch("painel_config.write_json", side_effect=OSError("dado privado")):
            with self.assertRaises(PanelInputError) as err:
                ctrl.save({"token": "novo", "queries": []})
        self.assertNotIn("dado privado", str(err.exception))
        self.assertEqual(self.store.get(secret_key("desktop", origin)), "anterior")
        with patch.object(self.store, "put", side_effect=OSError("dado privado")):
            with self.assertRaises(PanelInputError):
                ctrl.save({"token": "novo", "queries": []})
        self.assertEqual(override.read_bytes(), original)
        self.assertEqual(len(self.saves), 1)
        override.unlink()
        with patch.object(self.store, "put", side_effect=OSError()):
            with self.assertRaises(PanelInputError):
                ctrl.save({"token": "novo", "queries": [QUERY]})
        self.assertFalse(override.exists())

    def test_zen_requires_real_lookup_and_preserves_origin_binding(self):
        ctrl = self.controller("zen")
        self.assertEqual(ctrl.state()["origin"], "")
        origin = "https://api.zen.example"
        ctrl.save({"origin": origin, "token": "um.dois.tres"})
        self.assertEqual(json.loads((self.directory / "zen.json").read_text()), {"apiOrigin": origin})
        self.assertTrue(self.controller("zen").state()["hasToken"])
        self.assertEqual(self.store.get(secret_key("zen", origin)), "um.dois.tres")
        with patch("zen.lookup_company") as lookup:
            with self.assertRaisesRegex(PanelInputError, "CNPJ"):
                ctrl.test({"origin": origin})
            lookup.assert_not_called()
            ctrl.test({"origin": origin, "cnpj": "11.222.333/0001-81"})
            lookup.assert_called_once_with(origin, "um.dois.tres", "11222333000181")
        with self.assertRaisesRegex(PanelInputError, "Informe o token"):
            ctrl.test({"origin": "https://outro.example", "cnpj": "11222333000181"})
        with patch.dict(os.environ, {"QUESTOR_ZEN_API_ORIGIN": "https://ambiente.example", "QUESTOR_ZEN_TOKEN": "env.env.env"}):
            self.assertTrue(ctrl.state()["originLocked"])
            self.assertTrue(ctrl.state()["tokenLocked"])
            self.assertNotIn("env.env.env", json.dumps(ctrl.state()))
            with self.assertRaisesRegex(PanelInputError, "ambiente"):
                ctrl.test({"origin": origin})
            ctrl.save({"origin": "https://ambiente.example"})
        self.assertEqual(ctrl.state()["origin"], origin)
        self.assertEqual(len(self.store.values), 1)

    def test_unpaired_zen_env_token_is_ignored(self):
        ctrl = self.controller("zen")
        with patch.dict(os.environ, {"QUESTOR_ZEN_TOKEN": "ambiente.sem.origem"}):
            self.assertFalse(ctrl.state()["tokenLocked"])
            with self.assertRaisesRegex(PanelInputError, "Informe o token"):
                ctrl.save({"origin": "https://zen.example"})


if __name__ == "__main__":
    unittest.main()
