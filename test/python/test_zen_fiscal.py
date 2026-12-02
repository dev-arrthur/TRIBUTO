import base64
from datetime import date
from io import BytesIO
import json
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
import zen_fiscal as q
from zen_legacy import ZenLegacyError
from zen_fiscal_docs import normalize_qdrive_document

COMPANY = "11222333000181"
OTHER = "00000000000191"
TODAY = date(2026, 2, 5)


def row(key, company=COMPANY, emission="2026-01-25"):
    return {"Id": str(key), "CnjpClient": company, "DateEmission": emission, "File": "file" + str(key)}


def listed(rows, total=None, offset=0, last=True):
    return {"items": rows, "metaData": {"TotalItemCount": len(rows) if total is None else total, "HasNextPage": not last,
            "PageSize": q.PAGE, "PageNumber": offset // q.PAGE + 1, "IsLastPage": last,
            "FirstItemOnPage": offset + 1, "LastItemOnPage": offset + len(rows)}}


def normalize(source, company, item, _load):
    return [{"integrationRecordId": item["Id"], "status": "active"}]


def job(source="NFE", cursor=None):
    return {"provider": "zen_legacy", "source": source, "companyCnpj": COMPANY, "cursor": cursor}


def position(page):
    data = page["cursorAfter"][4:]
    return json.loads(base64.urlsafe_b64decode(data + "="*(-len(data) % 4)))


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.zen = q.ZenFiscal("https://office.example", "token+teste=", today=lambda: TODAY)
        self.post = self.zen.transport.post = Mock()
        self.norm = patch.object(q, "normalize_qdrive_document", side_effect=normalize).start()
        self.addCleanup(patch.stopall)

    def test_documented_filters_cover_both_directions_and_nfse_xml_types(self):
        self.post.return_value = listed([])
        for source, route in q.ROUTES.items():
            with self.subTest(source=source):
                result = self.zen.read_page(job(source))
                actual_route, payload = self.post.call_args.args
                self.assertEqual(actual_route, route)
                search = payload if source == "NFSE" else payload["search"]
                self.assertEqual(search["Client"], [COMPANY])
                self.assertEqual((search["DateEmissionStart"], search["DateEmissionEnd"]), ("01/01/2026", "05/02/2026"))
                self.assertEqual((search["Json"], search["Take"], search["Skip"]), (True, q.PAGE, 0))
                self.assertEqual(search.get("FileNfseXmlType") if source == "NFSE" else search.get("Type"), 0 if source == "NFSE" else 2)
                self.assertFalse(result["complete"])
                self.assertEqual(position(result)["end"], "2025-12-31")

    def test_durable_cursor_advances_across_empty_years_then_incremental_and_weekly_rescan(self):
        self.post.return_value = listed([])
        cursor = None
        for year in range(TODAY.year, 1999, -1):
            p = self.zen.read_page(job(cursor=cursor))
            self.assertEqual(self.post.call_args.args[1]["search"]["DateEmissionStart"], f"01/01/{year}")
            self.assertNotEqual(p["cursorAfter"], cursor)
            self.assertEqual(p["complete"], year == 2000)
            cursor = p["cursorAfter"]
        self.zen.today = lambda: date(2026, 2, 7)
        inc = self.zen.read_page(job(cursor=cursor))
        self.assertTrue(inc["complete"])
        self.assertFalse(position(inc)["history"])
        self.assertEqual(self.post.call_args.args[1]["search"]["DateEmissionStart"], "06/01/2026")
        self.zen.today = lambda: date(2026, 2, 12)
        rescan = self.zen.read_page(job(cursor=inc["cursorAfter"]))
        self.assertTrue(position(rescan)["history"])
        self.assertFalse(rescan["complete"])

    def test_inconsistent_total_never_drops_valid_rows_and_requires_follow_up_probe(self):
        sample = listed([row(1)], total=0)
        self.post.side_effect = [sample, sample, listed([], offset=1)]
        partial = self.zen.read_page(job())
        self.assertEqual([d["integrationRecordId"] for d in partial["documents"]], ["1"])
        self.assertEqual(position(partial)["offset"], 1)
        next_page = self.zen.read_page(job(cursor=partial["cursorAfter"]))
        self.assertEqual(next_page["documents"], [])
        self.assertEqual(position(next_page)["end"], "2025-12-31")
        self.assertEqual([c.args[1]["search"]["Skip"] for c in self.post.call_args_list], [0, 0, 1])

    def test_ignored_skip_blank_before_total_and_malformed_metadata_do_not_certify_coverage(self):
        sample = listed([row(1)], total=3, last=False)
        self.post.return_value = sample
        first = self.zen.read_page(job())
        with self.assertRaisesRegex(ZenLegacyError,"INCOMPLETE_PAGE"):
            self.zen.read_page(job(cursor=first["cursorAfter"]))
        for malformed in [listed([], total=4, last=False), {"items": {}, "metaData": {}},
                          {"items":[row(1),row(1)], "metaData":sample["metaData"]}]:
            self.post.return_value = malformed
            with self.assertRaises(ZenLegacyError):
                self.zen.read_page(job())

    def test_previous_known_total_cannot_collapse_to_a_false_empty_page(self):
        anchor = listed([row(1)], total=4, last=False)
        self.post.side_effect = [anchor, anchor, listed([],total=0,offset=1)]
        first = self.zen.read_page(job())
        with self.assertRaisesRegex(ZenLegacyError, "INCOMPLETE_PAGE"):
            self.zen.read_page(job(cursor=first["cursorAfter"]))

    def test_missing_client_column_allows_xml_to_prove_additional_parties(self):
        for source, item in [("NFSE", {"Id":"id", "ProviderCPFCNPJ":OTHER, "TakerCPFCNPJ":OTHER,
                                      "EmissionDate":"01/02/2026", "XmlOriginalFileId":"x"}),
                             ("CTE", {"Id":"id", "DateEmission":"2026-02-01", "File":"x"})]:
            self.post.return_value = listed([item])
            self.norm.side_effect = ZenLegacyError("ZEN_FISCAL_SCOPE_MISMATCH")
            with self.assertRaisesRegex(ZenLegacyError,"SCOPE_MISMATCH"):
                self.zen.read_page(job(source))
            self.assertEqual(self.norm.call_args.args[:3], (source,COMPANY,item))

    def test_full_page_reported_as_last_still_reads_the_next_offset(self):
        capped = listed([row(i) for i in range(q.PAGE)])
        self.post.side_effect = [capped, capped, listed([row("extra")], offset=q.PAGE, total=q.PAGE + 1)]
        first = self.zen.read_page(job())
        self.assertEqual(position(first)["offset"], q.PAGE)
        next_page = self.zen.read_page(job(cursor=first["cursorAfter"]))
        self.assertEqual([doc["integrationRecordId"] for doc in next_page["documents"]], ["extra"])
        self.assertEqual(position(next_page)["end"], "2025-12-31")
        self.assertEqual([call.args[1]["search"]["Skip"] for call in self.post.call_args_list], [0, 0, q.PAGE])

    def test_anchor_of_short_page_can_grow_without_restarting_or_reemitting_its_prefix(self):
        self.post.side_effect = [listed([row(1)], total=2, last=False), listed([row(1), row(2)]),
                                 listed([row(2)], offset=1, total=2)]
        first = self.zen.read_page(job())
        second = self.zen.read_page(job(cursor=first["cursorAfter"]))
        self.assertEqual([d["integrationRecordId"] for d in second["documents"]], ["2"])
        self.assertEqual(self.post.call_args.args[1]["search"]["Skip"], 1)

    def test_repeated_full_page_splits_dates_and_stops_if_one_day_cannot_paginate(self):
        scope_job = job()
        latest = [row(i, emission="2026-02-01") for i in range(q.PAGE)]
        capped = listed(latest)
        self.post.side_effect = [capped, capped, capped, listed([latest[0]])]
        first = self.zen.read_page(scope_job)
        second = self.zen.read_page(job(cursor=first["cursorAfter"]))
        self.assertEqual(self.post.call_args.args[1]["search"]["DateEmissionStart"], "19/01/2026")
        self.assertEqual(position(second)["end"], "2026-01-18")
        self.assertFalse(second["complete"])
        # A resposta que repete a mesma página num único dia continua pendente.
        cursor = position(first)
        cursor.update(span=1, end="2026-02-01")
        self.post.side_effect = [capped, capped]
        with self.assertRaisesRegex(ZenLegacyError, "INCOMPLETE_PAGE"):
            self.zen.read_page(job(cursor=q._encode(cursor)))

    def test_new_rows_at_the_end_do_not_starve_the_backfill(self):
        first = listed([row(1)], total=2, last=False)
        stable_anchor = listed([row(1)], total=3, last=False)
        next_row = listed([row(2)], total=3, offset=1, last=False)
        self.post.side_effect = [first, stable_anchor, next_row]
        cursor = self.zen.read_page(job())["cursorAfter"]
        page = self.zen.read_page(job(cursor=cursor))
        self.assertEqual(self.post.call_args.args[1]["search"]["Skip"], 1)
        self.assertEqual(page["documents"][0]["integrationRecordId"], "2")
        self.assertEqual(position(page)["expectedTotal"], 3)

    def test_changed_previous_page_restarts_window_and_origin_changes_restart_history(self):
        self.post.side_effect = [listed([row(1)], total=2, last=False), listed([row(2)]), listed([row(2)])]
        p = self.zen.read_page(job())
        resumed = self.zen.read_page(job(cursor=p["cursorAfter"]))
        self.assertEqual([d["integrationRecordId"] for d in resumed["documents"]], ["2"])
        self.assertEqual(self.post.call_args.args[1]["search"]["Skip"], 0)
        fresh = q.ZenFiscal("https://new-office.example", "test", today=lambda: TODAY)
        fresh.transport.post = Mock(return_value=listed([]))
        fresh.read_page(job(cursor=resumed["cursorAfter"]))
        self.assertEqual(fresh.transport.post.call_args.args[1]["search"]["DateEmissionEnd"], "05/02/2026")
        with self.assertRaisesRegex(ZenLegacyError, "INVALID_CURSOR"):
            fresh.read_page(job("CTE", p["cursorAfter"]))

    def test_confirmed_limit_subdivides_without_losing_earlier_dates_other_failures_do_not(self):
        self.post.side_effect = [ZenLegacyError("ZEN_FISCAL_RANGE_LIMIT"), listed([])]
        first = self.zen.read_page(job())
        first_start = self.post.call_args.args[1]["search"]["DateEmissionStart"]
        self.assertEqual(first_start, "19/01/2026")
        self.assertEqual(position(first)["end"], "2026-01-18")
        self.post.side_effect = ZenLegacyError("ZEN_LEGACY_RATE_LIMIT")
        with self.assertRaisesRegex(ZenLegacyError,"RATE_LIMIT"):
            self.zen.read_page(job(cursor=first["cursorAfter"]))
        self.assertEqual(self.post.call_count, 3)

    def test_foreign_scope_or_out_of_period_is_rejected_before_document_or_xml_reads(self):
        for source, item in [("NFE", row(1, OTHER)), ("NFCE", row(2, emission="2025-12-25")),
                             ("NFSE", {"Id":"id", "EmissionDate":"2026-01-01", "TakerCPFCNPJ":OTHER,
                                       "ProviderCPFCNPJ":OTHER, "CnpjClient": OTHER, "XmlOriginalFileId":"file"})]:
            self.post.return_value = listed([item])
            with self.assertRaisesRegex(ZenLegacyError, "SCOPE_MISMATCH"):
                self.zen.read_page(job(source))
        self.norm.assert_not_called()
        self.assertEqual(self.post.call_count, 3)

    def test_one_explicitly_filtered_scope_gap_can_reach_verified_incoming_invoice(self):
        self.zen.today = lambda: date(2026, 7, 9)
        self.norm.side_effect = normalize_qdrive_document
        self.zen.archive_xml = Mock()
        key = "43260511222333000181550010000000171123456788"
        issued = {"Id": "incoming", "CnpjClient": OTHER, "CnpjIssuer": COMPANY, "Key": key, "File": "rightFile",
                  "CnpjRecipient": None, "DateEmission": "2026-05-12", "Value": "20.21"}
        foreign = {**issued, "Id": "foreign-record", "File": "foreignFile", "CnpjRecipient": "12345678000195"}
        first_response = listed([foreign], total=2, last=False)
        xml = (f'<NFe><infNFe Id="NFe{key}"><ide><mod>55</mod><nNF>17</nNF></ide>'
               f'<emit><CNPJ>{COMPANY}</CNPJ></emit><dest><CNPJ>{OTHER}</CNPJ></dest></infNFe></NFe>').encode()
        self.post.side_effect = [first_response, first_response, listed([issued], offset=1, total=2), xml]
        task = {**job(), "companyCnpj": OTHER}
        first = self.zen.read_page(task)
        self.assertEqual(self.post.call_args.args[1]["search"]["Client"], [OTHER])
        self.assertEqual(first["documents"], [])
        self.assertFalse(first["complete"])
        state = position(first)
        self.assertTrue(state["scopeGap"])
        self.assertEqual(state["pending"], {q._fingerprint(foreign["Id"]): ["2026-05-12", "2026-05-12"]})
        self.assertNotIn(foreign["Id"], repr(state))
        self.assertNotIn(foreign["CnpjRecipient"], repr(state))
        self.zen.archive_xml.assert_not_called()
        resumed = {**task, "cursor": first["cursorAfter"]}
        next_page = self.zen.read_page(resumed)
        self.assertEqual([doc["recipientCnpj"] for doc in next_page["documents"]], [OTHER])
        self.assertNotIn("scopeGap", position(next_page))
        self.assertIn(q._fingerprint(foreign["Id"]), position(next_page)["pending"])
        self.assertFalse(next_page["complete"])
        self.assertEqual([call.args[1] for call in self.post.call_args_list if call.args[0] == q.XML_ROUTE],
                         [{"fileIds": ["rightFile"]}])
        self.assertEqual(self.zen.archive_xml.call_args.args[:2], (OTHER, "NFE"))
        self.assertEqual(self.zen.archive_xml.call_count, 1)
        self.post.reset_mock()
        self.post.side_effect = [first_response, listed([{**foreign, "Id": "foreign-two"}], total=2, offset=1)]
        with self.assertRaisesRegex(ZenLegacyError, "SCOPE_MISMATCH"):
            self.zen.read_page(resumed)
        self.assertTrue(all(call.args[0] != q.XML_ROUTE for call in self.post.call_args_list))
        self.assertEqual(self.zen.archive_xml.call_count, 1)
        for client in (None, "12345678000195"):
            self.post.reset_mock()
            self.post.side_effect = [listed([{**foreign, "CnpjClient": client}], total=2, last=False)]
            with self.subTest(client=client), self.assertRaisesRegex(ZenLegacyError, "SCOPE_MISMATCH"):
                self.zen.read_page(task)
            self.assertEqual(self.post.call_count, 1)

    def test_unbound_xml_scope_failure_stops_blind_reads_but_keeps_verified_siblings(self):
        def scope_from_xml(source, company, item, fetch):
            fetch(item["File"])
            if item["Id"] != "confirmed":
                raise q.ZenFiscalDocumentError("ZEN_LEGACY_FISCAL_SCOPE_MISMATCH")
            return normalize(source, company, item, fetch)
        self.norm.side_effect = scope_from_xml
        unbound = {"Id": "unbound", "File": "xml-unknown", "DateEmission": "2026-02-01"}
        later = {**unbound, "Id": "also-unbound", "File": "skip"}
        confirmed = {**row("confirmed", emission="2026-02-01"), "CnpjRecipient": COMPANY}
        self.post.side_effect = [listed([unbound, later, confirmed]), b"<xml/>", b"<xml/>"]
        first = self.zen.read_page(job("CTE"))
        self.assertEqual([doc["integrationRecordId"] for doc in first["documents"]], ["confirmed"])
        self.assertEqual(len(position(first)["pending"]), 2)
        self.assertFalse(first["complete"])
        self.assertEqual([call.args[1]["fileIds"] for call in self.post.call_args_list if call.args[0] == q.XML_ROUTE],
                         [["xml-unknown"], [confirmed["File"]]])
        self.post.reset_mock()
        self.post.side_effect = [listed([unbound, later]), b"<xml/>"]
        with self.assertRaisesRegex(ZenLegacyError, "SCOPE_MISMATCH"):
            self.zen.read_page(job("CTE"))
        self.assertEqual(sum(call.args[0] == q.XML_ROUTE for call in self.post.call_args_list), 1)

    def test_xml_cache_validated_by_archive_and_missing_or_transient_xml_are_distinct(self):
        self.zen.archive_xml = Mock()
        self.zen.cached_xml = Mock(return_value=b"<xml/>")
        self.post.return_value = listed([row(1)])
        self.zen.read_page(job())
        company, source, doc, xml, metadata = self.zen.archive_xml.call_args.args
        self.assertEqual((company,source,doc["integrationRecordId"],xml,metadata["_downloadedFileId"]), (COMPANY,"NFE","1",b"<xml/>","file1"))
        self.assertEqual(self.post.call_count, 1)
        self.zen.cached_xml = Mock(return_value=None)
        self.post.side_effect = [listed([row(1)]), ZenLegacyError("ZEN_LEGACY_API_UNAVAILABLE")]
        with self.assertRaisesRegex(ZenLegacyError,"API_UNAVAILABLE"):
            self.zen.read_page(job())
        self.norm.side_effect = lambda *args: [{"integrationRecordId":"1","status":"cancelled"}]
        self.post.side_effect = [listed([row(1)]), ZenLegacyError("ZEN_FISCAL_XML_NOT_FOUND")]
        with self.assertLogs("tributo", level="WARNING") as log:
            self.assertEqual(len(self.zen.read_page(job())["documents"]), 1)
        self.assertNotIn(COMPANY, str(log.output))

    def test_partial_page_delivers_good_siblings_and_later_periods_before_retry(self):
        today = date(2001, 2, 5)
        self.zen.today = lambda: today
        self.zen.clock = lambda: 123456
        broken = row("bad", emission="2001-02-01")
        good = row("good", emission="2001-02-01")
        old = row("old", emission="2000-10-12")
        def verify(source, company, item, load):
            if item["Id"] == "bad":
                raise q.ZenFiscalDocumentError("ZEN_LEGACY_FISCAL_INVALID_XML")
            return normalize(source, company, item, load)
        self.norm.side_effect = verify
        self.post.side_effect = [listed([broken, good]), listed([old]), listed([good]), listed([broken])]
        first = self.zen.read_page(job())
        self.assertEqual([d["integrationRecordId"] for d in first["documents"]], ["good"])
        self.assertEqual(first["reviewCode"], "ZEN_LEGACY_FISCAL_INVALID_XML")
        self.assertTrue(first["cursorAfter"].startswith("zf2."))
        self.assertFalse(first["complete"])
        second = self.zen.read_page(job(cursor=first["cursorAfter"]))
        self.assertEqual([d["integrationRecordId"] for d in second["documents"]], ["old"])
        self.assertFalse(second["complete"])
        with self.assertRaises(q.ReviewDelay):
            self.zen.read_page(job(cursor=second["cursorAfter"]))
        self.zen.clock = lambda: 123760
        absent = self.zen.read_page(job(cursor=second["cursorAfter"]))
        self.assertFalse(absent["complete"])
        self.assertEqual(len(position(absent)["pending"]), 1)
        self.norm.side_effect = normalize
        self.zen.clock = lambda: 124065
        fixed = self.zen.read_page(job(cursor=absent["cursorAfter"]))
        self.assertTrue(fixed["complete"])
        self.assertNotIn("pending", position(fixed))
        self.assertEqual(fixed["documents"][0]["integrationRecordId"], "bad")

    def test_zero_page_count_without_last_page_flag_advances_only_an_empty_window(self):
        self.post.return_value = listed([])
        self.post.return_value["metaData"].update(PageCount=0, IsLastPage=False)
        p = self.zen.read_page(job())
        self.assertEqual(position(p)["end"], "2025-12-31")
        self.post.return_value["metaData"]["TotalItemCount"] = 4
        with self.assertRaisesRegex(ZenLegacyError, "INCOMPLETE_PAGE"):
            self.zen.read_page(job())

    def test_large_pending_set_survives_new_instance_and_is_bound_to_exact_cursor(self):
        self.norm.side_effect = q.ZenFiscalDocumentError("ZEN_LEGACY_FISCAL_INVALID_XML")
        self.post.return_value = listed([row(i) for i in range(q.PAGE)])
        with tempfile.TemporaryDirectory() as folder:
            self.zen.state_directory = folder
            first = self.zen.read_page(job())
            state = position(first)
            self.assertLessEqual(len(first["cursorAfter"]), 4096)
            self.assertIsInstance(state["pending"], str)
            reopened = q.ZenFiscal("https://office.example", "token", today=lambda: TODAY, state_directory=folder)
            reopened.transport.post = Mock(return_value=listed([]))
            p = reopened.read_page(job(cursor=first["cursorAfter"]))
            self.assertEqual(position(p)["pending"], state["pending"])
            path = next(Path(folder).rglob(state["pending"] + ".json"))
            path.unlink()
            with self.assertRaisesRegex(ZenLegacyError, "REVIEW_STATE"):
                reopened.read_page(job(cursor=p["cursorAfter"]))

    def test_stopping_suppresses_every_subsequent_query_and_archive(self):
        self.post.return_value = listed([row(1)])
        self.zen.should_stop = lambda: self.post.called
        self.zen.archive_xml = Mock()
        with self.assertRaisesRegex(ZenLegacyError, "INTERRUPTED"):
            self.zen.read_page(job())
        self.norm.assert_not_called()
        self.zen.archive_xml.assert_not_called()


class TransportTests(unittest.TestCase):
    def test_fixed_paths_encoded_office_token_tls_and_no_credential_redirect(self):
        transport = q._Transport("https://office.example:9443","a+b=")
        with patch.object(q.http.client, "HTTPSConnection") as https:
            response = https.return_value.getresponse.return_value
            response.status = 200
            response.headers.get_content_type.return_value = "application/json"
            response.read1.side_effect = [b'{"items":[]}',b""]
            self.assertEqual(transport.post("nfse/filter", {"Client":[COMPANY]}), {"items":[]})
            self.assertTrue(https.call_args.kwargs["context"].check_hostname)
            self.assertEqual(https.call_args.kwargs["context"].verify_mode, ssl.CERT_REQUIRED)
            call = https.return_value.request.call_args
            self.assertEqual(call.args, ("POST","/api/v1/a%2Bb%3D/nfse/filter"))
            self.assertEqual(json.loads(call.kwargs["body"]), {"Client":[COMPANY]})
            response.status = 302
            with self.assertRaisesRegex(ZenLegacyError, "API_UNAVAILABLE") as exc:
                transport.post(q.XML_ROUTE, {"fileIds":["exemplo"]})
            self.assertNotIn("a+b",str(exc.exception))
            self.assertEqual(https.return_value.request.call_count, 2)

    def test_one_xml_per_download_and_never_extract_to_disk(self):
        def zipped(files):
            stream = BytesIO()
            with ZipFile(stream, "w") as archive:
                for name in files:
                    archive.writestr(name,b"<nota/>")
            return stream.getvalue()
        self.assertEqual(q._xml_bytes(b"<nota/>"), b"<nota/>")
        self.assertEqual(q._xml_bytes(zipped(["notas/nota.xml"])), b"<nota/>")
        for files in [["a.xml","b.xml"], ["../x.xml"], ["a.txt"]]:
            with self.assertRaises(ZenLegacyError):
                q._xml_bytes(zipped(files))

    def test_translates_only_confirmed_period_error_and_sanitizes_provider_body(self):
        transport = q._Transport("https://office.example","test")
        with patch.object(q.http.client,"HTTPSConnection") as https:
            response = https.return_value.getresponse.return_value
            response.status = 422
            for text, code in [("Período máximo de 31 dias","RANGE_LIMIT"),("credencial bloqueada","API_UNAVAILABLE")]:
                response.read1.return_value = text.encode()
                with self.assertRaisesRegex(ZenLegacyError,code) as exc:
                    transport.post(q.ROUTES["NFCE"],{})
                self.assertNotIn(text,str(exc.exception))
