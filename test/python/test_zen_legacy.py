import json
from pathlib import Path
import ssl
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
import zen_legacy as legacy


# Fixtures locais: nenhum identificador nem credencial copiados da coleção publicada.
ORIGIN = "https://escritorio.example.test:9443"
TOKEN = "exemplo+local/dados="
CN = "11222333000181"
OTHER = "00000000000191"


def job(cnpj=CN, enabled=True, source="ZEN_EMPRESA"):
    return {"companyCnpj": cnpj, "enabled": enabled, "source": source}


class LegacyTest(unittest.TestCase):
    def test_only_the_documented_get_and_no_saved_or_returned_provider_data(self):
        with patch.object(legacy.http.client, "HTTPSConnection") as https:
            conn = https.return_value
            response = conn.getresponse.return_value
            response.status = 200
            response.headers.get_content_type.return_value = "application/json"
            response.read1.side_effect = [json.dumps({"InscricaoFederal": CN, "Nome": "Restrito",
                                                     "Email": "reservado@example.test"}).encode(), b""]
            result = legacy.lookup_company(ORIGIN + "/", TOKEN, CN)
            self.assertEqual(result, {"source": "ZEN_EMPRESA", "companyCnpj": CN, "records": 1})
            self.assertEqual(https.call_args.args, ("escritorio.example.test", 9443))
            context = https.call_args.kwargs["context"]
            self.assertTrue(context.check_hostname)
            self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
            self.assertEqual(conn.request.call_args.args, ("GET", "/api/v1/exemplo%2Blocal%2Fdados%3D/clientes/" + CN))
            headers = conn.request.call_args.kwargs["headers"]
            self.assertEqual(headers["Authorization"], "Bearer " + TOKEN)
            self.assertEqual(headers["Accept"], "application/json")
            conn.close.assert_called_once()

    def test_credentials_are_opaque_but_must_be_safe_for_single_segment_and_header(self):
        self.assertEqual(legacy.validate_token(TOKEN), TOKEN)
        self.assertEqual(legacy.validate_token("sem-pontos"), "sem-pontos")
        for value in ("", None, "Bearer token", "token\r\nX-Test: extra", ".", "../foo", "x/../y",
                      "%2E%2E", "https://host.example", "a"*2049):
            with self.subTest(value=value), self.assertRaisesRegex(legacy.ZenLegacyError, "INVALID_TOKEN"):
                legacy.validate_token(value)
        for origin in ("http://host.example", "https://user:pass@host.example", ORIGIN + "/empresa/inicio",
                       ORIGIN + "/?token=exemplo", ORIGIN + "#item", "https://x\\@host.example"):
            with self.subTest(origin=origin), self.assertRaisesRegex(legacy.ZenLegacyError, "INVALID_ORIGIN"):
                legacy.lookup_company(origin, TOKEN, CN)

    def test_200_requires_direct_matching_inscricao_federal_and_never_accepts_v2(self):
        cases = [
            ({"InscricaoFederal": OTHER}, "SCOPE_MISMATCH"),
            ({"InscricaoFederal": 11222333000181}, "INVALID_RESPONSE"),
            ({"InscricaoFederal": "xx" + CN}, "INVALID_RESPONSE"),
            ([{"InscricaoFederal": CN}], "INVALID_RESPONSE"),
            ({"sucesso": True, "dados": [{"InscricaoFederal": CN}]}, "INVALID_RESPONSE"),
            ({"status": True, "data": [{"inscricaoFederal": CN}]}, "INVALID_RESPONSE"),
        ]
        for payload, error in cases:
            with self.subTest(error=error), patch.object(legacy, "_company_get", return_value=payload):
                with self.assertRaisesRegex(legacy.ZenLegacyError, error):
                    legacy.lookup_company(ORIGIN, TOKEN, CN)
        with patch.object(legacy, "_company_get", return_value={"InscricaoFederal": "11.222.333/0001-81"}):
            self.assertEqual(legacy.lookup_company(ORIGIN, TOKEN, CN)["records"], 1)

    def test_redirects_are_never_followed_and_errors_do_not_expose_provider_secrets(self):
        for status, code in ((301, "API_UNAVAILABLE"), (307, "API_UNAVAILABLE"), (401, "UNAUTHORIZED"),
                             (403, "FORBIDDEN"), (404, "COMPANY_NOT_FOUND"), (429, "RATE_LIMIT"), (500, "API_UNAVAILABLE")):
            with self.subTest(status=status), patch.object(legacy.http.client, "HTTPSConnection") as https:
                response = https.return_value.getresponse.return_value
                response.status = status
                with self.assertRaisesRegex(legacy.ZenLegacyError, code) as failure:
                    legacy.lookup_company(ORIGIN, TOKEN, CN)
                https.return_value.request.assert_called_once()
                response.read1.assert_not_called()
                self.assertNotIn(TOKEN, str(failure.exception))
        with patch.object(legacy.http.client, "HTTPSConnection") as https:
            https.return_value.request.side_effect = OSError("private/path/" + TOKEN)
            ok, message = legacy.check_zen_legacy_connection(ORIGIN, TOKEN, CN)
            self.assertFalse(ok)
            for value in (TOKEN, CN, "private/path", ORIGIN):
                self.assertNotIn(value, message)

    def test_rejects_html_invalid_or_oversized_response(self):
        for content_type, data in [("text/html", b"<html>"), ("application/json", b"{"),
                                   ("application/json", b" "*(256*1024+1))]:
            with self.subTest(content_type=content_type), patch.object(legacy.http.client, "HTTPSConnection") as https:
                response = https.return_value.getresponse.return_value
                response.status = 200
                response.headers.get_content_type.return_value = content_type
                response.read1.side_effect = [data, b""]
                with self.assertRaisesRegex(legacy.ZenLegacyError, "INVALID_RESPONSE"):
                    legacy.lookup_company(ORIGIN, TOKEN, CN)

    def test_cycle_validates_entire_scope_before_read_reports_only_real_requests(self):
        report = Mock()
        with patch.object(legacy, "lookup_company") as lookup:
            with self.assertRaisesRegex(legacy.ZenLegacyError, "INVALID_JOBS"):
                legacy.run_zen_legacy_cycle(ORIGIN, TOKEN, {"jobs":[job(), job(OTHER, source="NFSE")]}, report)
            legacy.run_zen_legacy_cycle(ORIGIN, TOKEN, {"jobs":[job()]}, report, should_stop=lambda: True)
            lookup.assert_not_called()
            report.assert_not_called()
            result = legacy.run_zen_legacy_cycle(ORIGIN, TOKEN, {"jobs":[job(), job(), job(OTHER, False)]}, report)
            lookup.assert_called_once_with(ORIGIN, TOKEN, CN)
            report.assert_called_once_with(CN, "ZEN_EMPRESA", True, "ZEN_COMPANY_VERIFIED", 1)
            self.assertEqual(result, {"checked": 1, "failed": 0})
            report.reset_mock()
            lookup.side_effect = legacy.ZenLegacyError("ZEN_LEGACY_RATE_LIMIT")
            result = legacy.run_zen_legacy_cycle(ORIGIN, TOKEN, {"jobs":[job(), job(OTHER)]}, report)
            self.assertEqual(report.call_count, 1)
            self.assertEqual(report.call_args.args[1:], ("ZEN_EMPRESA", False, "ZEN_LEGACY_RATE_LIMIT", 0))
            self.assertEqual(result, {"checked": 1, "failed": 1})

    def test_manual_test_accepts_only_a_cnpj_and_does_not_send_telemetry(self):
        with patch.object(legacy, "_company_get", return_value={"InscricaoFederal": CN}) as read:
            for cnpj in (None, {}, "foo", "", "1"*15, "\uff11"*14):
                self.assertFalse(legacy.check_zen_legacy_connection(ORIGIN, TOKEN, cnpj)[0])
            read.assert_not_called()
            ok, message = legacy.check_zen_legacy_connection(ORIGIN, TOKEN, "11.222.333/0001-81")
            self.assertTrue(ok)
            self.assertIn("ZEN Antigo", message)
            self.assertNotIn(CN, message)
            read.assert_called_once_with(ORIGIN, TOKEN, CN)


if __name__ == "__main__":
    unittest.main()
