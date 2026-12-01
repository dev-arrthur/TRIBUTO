import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
import zen

CNPJ = "12345678000190"
OTHER = "00000000000191"
TOKEN = "header.payload.signature"
ORIGIN = "https://zen.example.test"


def job(cnpj=CNPJ, enabled=True):
    return {"companyCnpj": cnpj, "enabled": enabled, "source": "ZEN_EMPRESA"}


class ZenTests(unittest.TestCase):
    def test_origin_and_secret_are_not_portal_or_plain_http(self):
        self.assertEqual(zen.validate_origin(ORIGIN + "/"), ORIGIN)
        for invalid in ["http://zen.test", ORIGIN + "/empresa/inicio", "https://user:pass@zen.test",
                        ORIGIN + "/?token=test", ORIGIN + "#token", "https://foo\\@bar", "https://zen.test:0"]:
            with self.subTest(invalid=invalid), self.assertRaisesRegex(zen.ZenError, "CONFIG_INVALID"):
                zen.validate_origin(invalid)
        for invalid in ("office password", "valid\nheader.bad.jwt", "Bearer " + TOKEN):
            with self.assertRaisesRegex(zen.ZenError, "CONFIG_INVALID"):
                zen.validate_token(invalid)

    def test_published_success_envelopes_only_expose_verified_match(self):
        for payload in [
            {"sucesso": True, "dados": {"inscricaoFederal": CNPJ, "informacoesAdicionais": {"email": "private"}}},
            {"status": True, "data": [{"InscricaoFederal": "12.345.678/0001-90", "NomeEmpresa": "Empresa"}]},
        ]:
            with patch.object(zen, "_company_get", return_value=payload):
                self.assertEqual(zen.lookup_company(ORIGIN, TOKEN, CNPJ), {
                    "companyCnpj": CNPJ, "records": 1, "source": "ZEN_EMPRESA",
                })
        for rows, code in [([], "NOT_FOUND"), ([{"inscricaoFederal": CNPJ}] * 2, "AMBIGUOUS"),
                           ([{"inscricaoFederal": OTHER}], "MISMATCH"), ([{}], "INVALID_RESPONSE")]:
            with patch.object(zen, "_company_get", return_value={"sucesso": True, "dados": rows}):
                with self.assertRaisesRegex(zen.ZenError, code):
                    zen.lookup_company(ORIGIN, TOKEN, CNPJ)

    def test_network_origin_authorization_filter_and_redirects(self):
        with patch.object(zen.http.client, "HTTPSConnection") as http:
            conn = http.return_value
            resp = conn.getresponse.return_value
            resp.headers.get_content_type.return_value = "application/json"
            resp.status = 200
            resp.read1.side_effect = [b'{"status":true,"data":[]}', b'']
            self.assertEqual(zen._company_get(ORIGIN, TOKEN, CNPJ), {"status": True, "data": []})
            _, path = conn.request.call_args.args
            self.assertEqual(path, "/api/v2/Empresas?InscricaoFederal=12345678000190&Pagina=1&TotalRegistros=2")
            self.assertEqual(conn.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + TOKEN)
            for status, code in [(301, "UNAVAILABLE"), (401, "UNAUTHORIZED"), (403, "FORBIDDEN"), (429, "RATE_LIMIT")]:
                resp.status = status
                with self.assertRaisesRegex(zen.ZenError, code):
                    zen._company_get(ORIGIN, TOKEN, CNPJ)
            self.assertEqual(http.call_count, 5)
            self.assertEqual(conn.request.call_count, 5)

    def test_cycle_validates_before_queries_and_debounces_assignments(self):
        report = MagicMock()
        with patch.object(zen, "lookup_company") as lookup:
            output = zen.run_zen_cycle(ORIGIN, TOKEN, {"jobs":[job(), job(), job(OTHER, False)]}, report)
            self.assertEqual(output, {"checked":1, "failed":0})
            lookup.assert_called_once_with(ORIGIN, TOKEN, CNPJ)
            report.assert_called_once_with(CNPJ, "ZEN_EMPRESA", True, "ZEN_COMPANY_VERIFIED", 1)
            lookup.reset_mock()
            with self.assertRaisesRegex(zen.ZenError, "INVALID_RESPONSE"):
                zen.run_zen_cycle(ORIGIN, TOKEN, {"jobs":[job(), job("corrupt")]}, report)
            lookup.assert_not_called()
            zen.run_zen_cycle(ORIGIN, TOKEN, {"jobs":[job()]}, report, should_stop=lambda: True)
            lookup.assert_not_called()

    def test_expired_credential_only_tried_once_per_cycle_and_each_job_is_marked(self):
        reports = []
        with patch.object(zen, "lookup_company", side_effect=zen.ZenError("ZEN_UNAUTHORIZED")) as lookup:
            result = zen.run_zen_cycle(ORIGIN, TOKEN, {"jobs":[job(), job(OTHER)]}, lambda *row: reports.append(row))
            self.assertEqual(lookup.call_count, 1)
            self.assertEqual(result, {"checked":2, "failed":2})
            self.assertEqual({r[0] for r in reports}, {CNPJ, OTHER})
            self.assertTrue(all(r[1:] == ("ZEN_EMPRESA", False, "ZEN_UNAUTHORIZED", 0) for r in reports))


if __name__ == "__main__":
    unittest.main()
