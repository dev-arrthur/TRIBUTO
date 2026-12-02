from datetime import date
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
import agente
from painel_config import PanelController
from questor_desktop import QuestorError
from questor_runner import BATCHES, collect_questor_jobs
from windows_agent import secret_key, write_json
from zen_fiscal import ZenFiscal
from zen_fiscal_archive import XmlArchive

JOBS = "/v1/agent/questor/jobs?provider=zen_legacy"
CNPJ = "11222333000181"
NOW = "2026-07-09T13:00:00.000Z"


class FiscalCentral:
    def __init__(self):
        self.job = {"companyCnpj": CNPJ, "source": "NFE", "provider": "zen_legacy", "enabled": True,
                    "inCollectionWindow": True, "cursor": None}
        self.posts = []
        self.receipts = {}
        self.drop_ack = False

    def call(self, path, method="GET", body=None):
        if method == "GET" and (path == JOBS or path == JOBS + "&companyCnpj=" + CNPJ + "&source=" + self.job["source"]):
            return {"jobs": [dict(self.job)]}
        if method != "POST" or path != BATCHES:
            raise AssertionError("Rota fiscal inesperada: " + path)
        self.posts.append(body)
        if body["batchId"] not in self.receipts:
            if body["cursorBefore"] != self.job["cursor"]:
                raise agente.CentralError(409, "QUESTOR_CURSOR_CONFLICT")
            self.job["cursor"] = body["cursorAfter"]
            self.receipts[body["batchId"]] = {"ok": True, "batchId": body["batchId"], "cursor": body["cursorAfter"]}
        if self.drop_ack:
            self.drop_ack = False
            raise agente.CentralError(0, "CENTRAL_CONNECTION")
        return self.receipts[body["batchId"]]


class ZenFiscalRuntimeTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.directory = Path(folder.name)
        self.central = FiscalCentral()
        self.adapter = Mock()
        self.adapter.read_page.return_value = {"documents": [], "observedAt": NOW, "complete": True, "cursorAfter": "A"}
        self.clock = 10000
        self.log = []

    def cycle(self, **opts):
        return collect_questor_jobs({"provider": "zen_legacy"}, self.directory, self.central.call,
                                    clock=lambda: self.clock, log=lambda _level, _message, data: self.log.append(data), **opts)

    def test_operator_request_releases_completed_poll_delay_only_in_enabled_window(self):
        self.assertEqual(self.cycle(adapter=self.adapter)["delivered"], 1)
        self.adapter.read_page.return_value["cursorAfter"] = "B"
        self.assertEqual(self.cycle(adapter=self.adapter)["delivered"], 0)
        self.central.job.update(syncRequested=True, inCollectionWindow=False)
        self.assertEqual(self.cycle(adapter=self.adapter)["delivered"], 0)
        self.central.job["inCollectionWindow"] = True
        self.assertEqual(self.cycle(adapter=self.adapter)["delivered"], 1)

    def test_restart_delivers_same_accepted_batch_without_reopening_the_provider(self):
        self.central.drop_ack = True
        result = self.cycle(adapter=self.adapter)
        self.assertEqual((result["queuedBatches"], result["failures"]), (1, 1))
        self.clock += 61
        result = self.cycle(adapter_factory=lambda: self.fail("A entrega da fila independe do token de cadastro/nWeb"))
        self.assertEqual((result["added"], result["delivered"], result["queuedBatches"]), (0, 1, 0))
        self.assertEqual(len(self.central.receipts), 1)
        self.assertEqual(self.central.posts[0], self.central.posts[1])
        self.assertEqual(self.central.posts[0]["provider"], "zen_legacy")
        self.adapter.read_page.assert_called_once()
        events = [agente.telemetry(details) for details in self.log]
        self.assertEqual([e["status"] for e in events if e is not None], ["error", "success"])
        confirmed = [e for e in events if e is not None and e["status"] == "success"]
        self.assertEqual((confirmed[0]["provider"], confirmed[0]["source"], confirmed[0]["batchId"]),
                         ("zen_legacy", "NFE", self.central.posts[0]["batchId"]))

    def test_mixed_page_archives_valid_xml_and_replays_without_falsely_completing(self):
        origin = "https://escritorio.example"
        archive = XmlArchive(self.directory, origin)
        adapter = ZenFiscal(origin, "token-teste", archive_xml=archive.save, cached_xml=archive.cached,
                            today=lambda: date(2026, 7, 9), state_directory=self.directory)
        key = "43260511222333000181550010000000171123456788"
        xml = (f'<nfeProc><NFe><infNFe Id="NFe{key}"><ide><mod>55</mod><nNF>17</nNF></ide>'
               f'<emit><CNPJ>{CNPJ}</CNPJ></emit><dest><CNPJ>00000000000191</CNPJ></dest>'
               '</infNFe></NFe></nfeProc>').encode()
        row = {"Id": "ok", "File": "xml-ok", "Key": key, "CnjpClient": CNPJ, "CnjpIssuer": CNPJ,
               "CnpjRecipient": "00000000000191", "DateEmission": "2026-05-12", "Value": "20,21", "Canceled": "False"}
        listing = {"items": [{**row, "Id": "pendente", "Key": key[:-1] + "9"}, row], "metaData": {
            "TotalItemCount": 2, "HasNextPage": False, "PageSize": 20, "FirstItemOnPage": 1,
            "LastItemOnPage": 2, "IsLastPage": True}}
        adapter.transport.post = Mock(side_effect=[listing, xml])
        self.central.drop_ack = True
        result = self.cycle(adapter=adapter, max_pages=1)
        self.assertEqual((result["queuedBatches"], result["failures"]), (1, 1))
        batch, = self.central.posts
        self.assertFalse(batch["complete"])
        self.assertTrue(batch["cursorAfter"].startswith("zf2."))
        self.assertEqual([doc["integrationRecordId"] for doc in batch["documents"]], ["ok"])
        saved, = archive.path.rglob("*.xml")
        self.assertEqual(saved.read_bytes(), xml)
        self.assertFalse(any(e and e["status"] == "success" for e in map(agente.telemetry, self.log)))
        self.clock += 61
        self.central.job["inCollectionWindow"] = False
        self.assertEqual(self.cycle(adapter_factory=lambda: self.fail("Reenvio deve usar o lote salvo"))["delivered"], 1)
        self.assertEqual(self.central.posts, [batch, batch])
        self.assertEqual(len(self.central.receipts), 1)
        self.assertEqual(agente.telemetry(self.log[-1])["documents"], 1)

    def test_cursor_conflict_preserves_page_and_resumes_at_current_authoritative_cursor(self):
        send = self.central.call
        def unavailable(path, method="GET", body=None):
            if method == "POST":
                raise agente.CentralError(503, "CENTRAL_DOWN")
            return send(path, method, body)
        self.central.call = unavailable
        self.assertEqual(self.cycle(adapter=self.adapter)["queuedBatches"], 1)
        self.clock += 61
        self.central.call = send
        self.central.job["cursor"] = "another-agent"
        self.adapter.read_page.return_value = {**self.adapter.read_page.return_value, "cursorAfter": "B"}
        result = self.cycle(adapter=self.adapter)
        self.assertEqual((result["quarantinedCount"], result["queuedBatches"], result["delivered"]), (1, 0, 1))
        self.assertEqual(self.adapter.read_page.call_args.args[0]["cursor"], "another-agent")
        with sqlite3.connect(self.directory / "questor-python.sqlite3") as db:
            scope, payload, reason = db.execute("SELECT scope,payload,reason FROM quarantine").fetchone()
            self.assertEqual((scope, reason), ("zen_legacy:" + CNPJ + ":NFE", "QUESTOR_CURSOR_CONFLICT"))
            self.assertEqual(json.loads(payload)["cursorAfter"], "A")

    def test_revoked_assignment_or_closed_window_on_recheck_prevents_source_read(self):
        send = self.central.call
        for response in ({"jobs": []}, {"jobs": [{**self.central.job, "inCollectionWindow": False}]}):
            with self.subTest(response=response):
                self.central.call = lambda path, *args: send(path, *args) if path == JOBS else response
                self.assertEqual(self.cycle(adapter=self.adapter)["added"], 0)
                self.adapter.read_page.assert_not_called()
        self.central.call = lambda *_: {"jobs": [{**self.central.job, "provider": "desktop"}]}
        with self.assertRaisesRegex(QuestorError, "JOBS_INVALID"):
            self.cycle(adapter=self.adapter)
        self.adapter.read_page.assert_not_called()

    def test_archive_failure_records_fiscal_error_and_does_not_advance_checkpoint(self):
        self.adapter.read_page.side_effect = QuestorError("QUESTOR_ZEN_XML_ARCHIVE")
        stats = self.cycle(adapter=self.adapter)
        self.assertEqual((stats["added"], stats["delivered"], stats["failures"]), (0, 0, 1))
        self.assertEqual(self.central.posts, [])
        error = agente.telemetry(self.log[0])
        self.assertEqual((error["status"], error["code"], error["source"], error["provider"]),
                         ("error", "QUESTOR_ZEN_XML_ARCHIVE", "NFE", "zen_legacy"))

    def test_cte_by_freight_payer_persists_cancellation_and_counts_one_document(self):
        issuer = "55666777000182"
        key = "352607" + issuer + "57" + "0" * 22
        self.central.job["source"] = "CTE"
        issue = {"documentKey": key, "number": "1", "providerCnpj": issuer, "recipientCnpj": None,
                 "freightPayerCnpj": CNPJ, "municipalityCode": None, "integrationRecordId": "provider_42",
                 "eventType": "issued", "status": "cancelled", "issuedAt": NOW, "competence": "2026-07", "amountCents": 1500}
        cancellation = {"documentKey": key, "eventType": "cancelled", "status": "cancelled", "integrationRecordId": "cancelled:provider_42"}
        self.adapter.read_page.return_value["documents"] = [issue, cancellation]
        self.assertEqual(self.cycle(adapter=self.adapter)["delivered"], 1)
        self.assertEqual(self.central.posts[0]["documents"], [issue, cancellation])
        self.assertIsNone(agente.telemetry(self.log[0]))
        self.assertEqual(agente.telemetry(self.log[1])["documents"], 1)
        self.clock += 3700
        self.adapter.read_page.return_value.update(documents=[issue, {**cancellation, "documentKey": key[:-1] + "1"}], cursorAfter="B")
        self.assertEqual(self.cycle(adapter=self.adapter)["failures"], 1)
        self.assertEqual(len(self.central.posts), 1)

    def test_pending_setup_does_not_back_off_jobs_or_prevent_first_save_from_applying(self):
        def missing():
            raise agente.SetupError("Configure a origem HTTPS.")
        with self.assertRaises(agente.SetupError):
            self.cycle(adapter_factory=missing)
        self.assertEqual(self.log, [])
        self.assertEqual(self.cycle(adapter=self.adapter)["delivered"], 1)

    def test_parallel_collection_reuses_legacy_credentials_and_keeps_registration_and_fiscal_counts(self):
        origin = "https://escritorio.example"
        write_json(self.directory / "zen_legacy.json", {"apiOrigin": origin})
        store = {secret_key("zen_legacy", origin): "token-opaco"}
        central = agente.Central("https://central.example")
        supervisor = agente.Supervisor(central, self.directory, store, self.directory / "unused.json", "zen_legacy")
        registration_started = threading.Event()
        batch_sent = threading.Event()
        heartbeat_count = 0
        def registration(_jobs):
            registration_started.set()
            supervisor.stop.wait(3)
        def dispatch(path, method="GET", body=None):
            nonlocal heartbeat_count
            if path == agente.HEARTBEAT:
                heartbeat_count += 1
                if heartbeat_count > 1:
                    self.assertTrue(batch_sent.wait(2))
                    return {"ok": True, "active": False}
                return {"ok": True}
            if path == agente.ZEN_JOBS:
                return {"jobs": [{"source": "ZEN_EMPRESA", "enabled": True, "companyCnpj": CNPJ}]}
            if path == agente.EVENTS:
                return {"ok": True, "accepted": 1}
            if path == BATCHES:
                self.assertTrue(registration_started.wait(2))
                result = self.central.call(path, method, body)
                batch_sent.set()
                return result
            return self.central.call(path, method, body)
        central.call = dispatch
        supervisor.collect_zen = registration
        with patch.dict("os.environ", {}, clear=True), patch("zen_fiscal.ZenFiscal", return_value=self.adapter) as factory:
            self.assertTrue(supervisor.run(heartbeat_seconds=0.02))
        factory.assert_called_once()
        args, kwargs = factory.call_args
        self.assertEqual(args, (origin, "token-opaco"))
        self.assertEqual(kwargs["archive_xml"].__self__.path, self.directory / "XML-Questor")
        self.assertIs(kwargs["cached_xml"].__self__, kwargs["archive_xml"].__self__)
        self.assertTrue(kwargs["should_stop"]())
        # A previously queued event is acknowledged on the next authorized run.
        supervisor.queue.drain(central, supervisor.query_received)
        panel = PanelController({"agentId": "test", "profile": "zen_legacy", "apiBaseUrl": central.origin}, self.directory,
                                store, self.directory / "unused.json", supervisor.runtime_status, supervisor.settings_saved, central.call)
        state = panel.state()
        self.assertEqual((state["authorizedRegistrationJobs"], state["authorizedFiscalJobs"], state["authorizedJobs"]), (1, 1, 2))
        self.assertEqual((state["lastFiscalQuery"], state["lastFiscalQueryStatus"]), (NOW, "success"))
        self.assertEqual(state["xmlArchivePath"], str(self.directory / "XML-Questor"))
        self.assertEqual(state["version"], "python-1.4.3")
        self.assertNotIn("token-opaco", json.dumps(state))
