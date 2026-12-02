import json
import sqlite3
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src/agent/python"))
from questor_desktop import Desktop, QuestorError, validate_document
from questor_runner import collect_questor_jobs, discover_questor, load_questor_config

CNPJ = "11222333000181"
SUPPLIER = "55666777000182"
FIELDS = {"documentKey":"k", "number":"n", "issuedAt":"d", "providerCnpj":"p", "recipientCnpj":"r", "amount":"v", "status":"s"}
QUERY = {"source":"NFE","action":"ConsultaTeste","companyFilter":"Empresa", "fields":FIELDS, "statusValues":{"active":["A"]}}
BASE_JOB = {"companyCnpj":CNPJ,"source":"NFE","provider":"desktop","enabled":True,"inCollectionWindow":True,"cursor":None}


def fiscal_row(i=1):
    key = "352612" + SUPPLIER + "55" + "001" + str(i).zfill(9) + "1" + "00000001" + "0"
    return [key,str(i),"2026-12-01T10:00:00-03:00",SUPPLIER,CNPJ,"1.234,56","A"]


class Fixture:
    def __init__(self):
        self.calls, self.rows = [], [fiscal_row(1),fiscal_row(2),fiscal_row(3)]
        self.mode = "normal"
        fixture = self
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                url = urlsplit(self.path)
                params = parse_qs(url.query)
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                fixture.calls.append((url.path,params,body))
                if url.path.endswith("Menus/Pegar"):
                    data = [{"Name":"ConsultaTeste","Text":"Consulta de teste"}] if params["_ATipo"] == ["2"] else []
                elif url.path.endswith("DadosObjetos/Pegar"):
                    data = {"Name":"ConsultaTeste","TipoObjeto":"ntoProcesso" if fixture.mode == "process" else "ntoConsulta",
                            "Fields":[{"Name":"Empresa","Required":True,"Value":"SENSIVEL"}]}
                elif url.path.endswith("Consulta/Pegar"):
                    start, size = (int(params[k][0]) for k in ("_AiDisplayStart","_AiDisplayLength"))
                    data = {"aoColumns":list(FIELDS.values()), "aaData": fixture.rows[start:start+size],
                            "iTotalDisplayRecords":len(fixture.rows)}
                else:
                    self.send_error(404)
                    return
                raw = json.dumps(data).encode()
                self.send_response(200)
                self.send_header("Content-Type","application/json; charset=utf-8")
                self.send_header("Content-Length",str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            def log_message(self,*args):
                pass
        self.server = ThreadingHTTPServer(("127.0.0.1",0),Handler)
        self.thread = threading.Thread(target=self.server.serve_forever,kwargs={"poll_interval":0.02},daemon=True)
        self.config = {"version":1,"provider":"desktop","pollEveryMs":60000,
                       "desktop":{"baseUrl":f"http://127.0.0.1:{self.server.server_port}","tokenEnv":"TEST_TOKEN",
                                  "queries":[QUERY],"pageSize":2}}
        self.env = {"TEST_TOKEN":"teste-segredo"}
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()


class Rejection(Exception):
    def __init__(self,status,code):
        self.status, self.code = status,code


class Central:
    def __init__(self):
        self.job = dict(BASE_JOB)
        self.batches, self.receipts = [], {}
        self.lose_ack = False

    def request(self,path,method="GET",body=None):
        if method == "GET":
            assert path.startswith("/v1/agent/questor/jobs?provider=desktop")
            return {"jobs":[dict(self.job)]}
        assert path == "/v1/agent/questor/batches"
        self.batches.append(body)
        if body["batchId"] not in self.receipts:
            if self.job["cursor"] != body["cursorBefore"]:
                raise Rejection(409,"QUESTOR_CURSOR_CONFLICT")
            self.job["cursor"] = body["cursorAfter"]
            self.receipts[body["batchId"]] = {"ok":True, "batchId":body["batchId"], "cursor":body["cursorAfter"]}
        if self.lose_ack:
            self.lose_ack = False
            raise TimeoutError("No ACK")
        return self.receipts[body["batchId"]]


class PythonQuestor(unittest.TestCase):
    def setUp(self):
        self.fixture = Fixture()
        self.addCleanup(self.fixture.close)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.now = 10000
        self.central = Central()
        self.events = []

    def run_sync(self, **opts):
        return collect_questor_jobs(self.fixture.config,self.root,self.central.request,env=self.fixture.env,
                                    clock=lambda:self.now,log=lambda level,text,details:self.events.append(details),**opts)

    def test_discovery_uses_only_read_endpoints_and_filters(self):
        report = discover_questor(self.fixture.config,env=self.fixture.env)
        self.assertEqual(report["queries"],[{"source":"NFE", "action":"ConsultaTeste","parameters":[{"name":"Empresa","required":True}]}])
        self.assertNotIn("SENSIVEL",json.dumps(report))
        self.assertNotIn("teste-segredo",json.dumps(report))
        result = self.run_sync()
        self.assertEqual((result["delivered"],result["added"],result["failures"]),(2,2,0))
        self.assertEqual([len(b["documents"]) for b in self.central.batches],[2,1])
        doc=self.central.batches[0]["documents"][0]
        self.assertEqual(doc["amountCents"],123456)
        self.assertEqual(doc["issuedAt"],"2026-12-01T13:00:00.000Z")
        self.assertEqual(doc["status"],"active")
        queries=[call for call in self.fixture.calls if call[0].endswith("Consulta/Pegar")]
        self.assertEqual([q[1]["_AiDisplayStart"][0] for q in queries],["0","1"])
        self.assertTrue(all(q[2] == {"Filter":{"Empresa":CNPJ}} for q in queries))
        self.assertTrue(all(c[1]["TokenApi"] == ["teste-segredo"] for c in self.fixture.calls))
        self.assertNotIn("teste-segredo",json.dumps(self.events))
        self.assertEqual(self.run_sync()["added"],0)
        self.now += 61
        self.assertEqual(self.run_sync()["added"],2)
        self.assertEqual(len(self.central.receipts),4)

    def test_manual_desktop_sync_rechecks_scope_then_repolls_after_recent_receipt(self):
        self.assertEqual(self.run_sync()["delivered"], 2)
        self.assertEqual(self.run_sync()["added"], 0)
        self.central.job.update(syncRequested=True, manualWindowUntil="2026-12-02T18:00:00.000Z")
        original = self.central.request
        seen = []
        def revoked(path, method="GET", body=None):
            seen.append(path)
            if "companyCnpj=" in path:
                return {"jobs":[]}
            return original(path, method, body)
        self.central.request = revoked
        self.assertEqual(self.run_sync()["added"], 0)
        self.assertTrue(any("companyCnpj=" in path for path in seen))
        self.central.request = original
        self.assertEqual(self.run_sync()["delivered"], 2)
        self.central.job.pop("syncRequested")
        self.assertEqual(self.run_sync()["added"], 0)

    def test_scope_changed_anchor_and_source_schema(self):
        adapter = Desktop(self.fixture.config["desktop"],self.fixture.env)
        first = adapter.read_page(BASE_JOB)
        self.fixture.rows = [fiscal_row(4),fiscal_row(1),fiscal_row(2)]
        second = adapter.read_page(dict(BASE_JOB,cursor=first["cursorAfter"]))
        self.assertEqual(second["documents"][0]["number"],"4")
        self.fixture.rows[0][4] = SUPPLIER
        with self.assertRaisesRegex(QuestorError,"SCOPE_UNVERIFIED"):
            adapter.read_page(BASE_JOB)
        self.fixture.mode = "process"
        with self.assertRaisesRegex(QuestorError,"ACTION_NOT_READ_ONLY"):
            adapter.discover()

    def test_lost_ack_and_restart_replay_same_batch_before_new_query(self):
        self.central.lose_ack=True
        failed = self.run_sync()
        self.assertEqual((failed["failures"],failed["queuedBatches"],failed["added"]),(1,1,1))
        self.assertEqual([e["event"] for e in self.events],["read","delivery_failed"])
        original_read = self.events[0]
        self.assertEqual(self.run_sync()["added"],0)
        self.now += 61
        retried = self.run_sync()
        self.assertEqual((retried["queuedBatches"],retried["added"],retried["delivered"]),(0,1,2))
        self.assertEqual(self.central.batches[0],self.central.batches[1])
        self.assertEqual(original_read,self.events[2])
        self.assertEqual({**original_read, "event":"acknowledged"},self.events[3])
        self.assertEqual(len(self.central.receipts),2)
        self.assertEqual(self.events[-1]["observedAt"],self.central.batches[-1]["observedAt"])

    def test_changed_scope_or_inactive_window_never_fetches_new_source(self):
        self.central.job["inCollectionWindow"] = False
        self.assertEqual(self.run_sync()["added"],0)
        self.assertEqual(self.fixture.calls,[])
        self.central.job["inCollectionWindow"] = True
        self.central.lose_ack=True
        self.run_sync()
        self.now+=61
        self.central.job["enabled"]=False
        self.assertEqual(self.run_sync()["queuedBatches"],1)
        self.assertEqual(len(self.central.batches),1)

    def test_unauthorized_ack_propagates_without_losing_outbox(self):
        real=self.central.request
        def reject(path,method="GET",body=None):
            if method=="POST":
                raise Rejection(401,"UNAUTHORIZED")
            return real(path,method,body)
        self.central.request=reject
        with self.assertRaises(Rejection):
            self.run_sync()
        with sqlite3.connect(self.root/"questor-python.sqlite3") as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM outbox").fetchone()[0],1)
        self.central.request=real
        self.assertEqual(self.run_sync()["delivered"],2)

    def test_bad_local_config_native_secret_and_no_unverified_mapping(self):
        filename=self.root/"questor.json"
        config=json.loads((ROOT/"config/questor.example.json").read_text())
        filename.write_text(json.dumps(config))
        self.assertEqual(load_questor_config(filename),config)
        config["desktop"]["token"]="nunca exibir"
        filename.write_text(json.dumps(config))
        with self.assertRaisesRegex(QuestorError,"CONFIG_INVALID"):
            load_questor_config(filename)
        del config["desktop"]["token"]
        config["desktop"].update(baseUrl=self.fixture.config["desktop"]["baseUrl"],tokenEnv=None,queries=[])
        with self.assertRaisesRegex(QuestorError,"QUERY_NOT_CONFIGURED"):
            Desktop(config["desktop"]).read_page(BASE_JOB)
        self.assertFalse(self.fixture.calls)
        config["desktop"]["baseUrl"]="http://example.org"
        with self.assertRaisesRegex(QuestorError,"CONFIGURATION"):
            Desktop(config["desktop"])

    def test_municipal_identity_and_party_validation(self):
        doc={"documentKey":None,"providerDocumentId":"local-002","integrationRecordId":"local-002","number":"2",
             "issuedAt":"2026-12-01T12:00:00.000Z","competence":"2026-12","providerCnpj":SUPPLIER,"recipientCnpj":CNPJ,
             "municipalityCode":"4205407","amountCents":1500,"eventType":"issued","status":"unknown"}
        job=dict(BASE_JOB,source="NFSE")
        self.assertIs(validate_document(doc,job),doc)
        for change in [{"recipientCnpj":SUPPLIER},{"municipalityCode":None},{"documentKey":"55"},{"amountCents":-1}]:
            with self.assertRaises(QuestorError):
                validate_document({**doc,**change},job)


if __name__ == "__main__":
    unittest.main()
