import json
import ssl
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
import zen
from zen_panel_test import check_zen_connection


ORIGIN = "https://zen.example.test"
TOKEN = "private.header.signature"
CNPJ = "00000000000191"


class ZenPanelTest(unittest.TestCase):
    def test_local_input_never_claims_a_successful_connection(self):
        with patch.object(zen, "lookup_company") as lookup:
            for origin, token, cnpj, hint in [
                ("http://zen.example.test", TOKEN, CNPJ, "HTTPS"),
                (ORIGIN + "/empresa/inicio", TOKEN, CNPJ, "HTTPS"),
                (ORIGIN + "?token=" + TOKEN, TOKEN, CNPJ, "HTTPS"),
                (ORIGIN, "Bearer " + TOKEN, CNPJ, "JWT"),
                (ORIGIN, "", CNPJ, "JWT"),
                (ORIGIN, TOKEN, None, "Informe o CNPJ"),
                (ORIGIN, TOKEN, "  ", "Informe o CNPJ"),
                (ORIGIN, TOKEN, "00/00/0000000191", "14 dígitos"),
                (ORIGIN, TOKEN, "０" * 14, "14 dígitos"),
            ]:
                with self.subTest(hint=hint, cnpj=cnpj):
                    ok, message = check_zen_connection(origin, token, cnpj)
                    self.assertFalse(ok)
                    self.assertIn(hint, message)
                    self.assertNotIn(TOKEN, message)
            lookup.assert_not_called()

    def test_reads_a_single_filtered_company_over_verified_https(self):
        with patch.object(zen.http.client, "HTTPSConnection") as https:
            response = https.return_value.getresponse.return_value
            response.status = 200
            response.headers.get_content_type.return_value = "application/json"
            company = {"inscricaoFederal": CNPJ, "nome": "Empresa reservada"}
            response.read1.side_effect = [json.dumps({"sucesso": True, "dados": [company]}).encode(), b""]
            ok, message = check_zen_connection(ORIGIN + "/", TOKEN, "00.000.000/0001-91")
            self.assertTrue(ok)
            self.assertIn("confirmou o cadastro", message)
            for private in (CNPJ, TOKEN, company["nome"]):
                self.assertNotIn(private, message)
            https.assert_called_once()
            self.assertEqual(https.call_args.args, ("zen.example.test", 443))
            self.assertEqual(https.call_args.kwargs["context"].verify_mode, ssl.CERT_REQUIRED)
            self.assertTrue(https.call_args.kwargs["context"].check_hostname)
            request = https.return_value.request
            request.assert_called_once()
            self.assertEqual(request.call_args.args, ("GET", "/api/v2/Empresas?InscricaoFederal=" + CNPJ + "&Pagina=1&TotalRegistros=2"))
            self.assertEqual(request.call_args.kwargs["headers"]["Authorization"], "Bearer " + TOKEN)
            https.return_value.close.assert_called_once()

    def test_redirect_and_provider_failures_do_not_leak_diagnostics(self):
        for status, hint in [(301, "origem HTTPS"), (307, "origem HTTPS"), (401, "token"), (403, "permissão"), (429, "Aguarde")]:
            with self.subTest(status=status), patch.object(zen.http.client, "HTTPSConnection") as https:
                response = https.return_value.getresponse.return_value
                response.status = status
                response.headers = {"Location": "https://other.example.test/?token=" + TOKEN}
                ok, message = check_zen_connection(ORIGIN, TOKEN, CNPJ)
                self.assertFalse(ok)
                self.assertIn(hint, message)
                self.assertNotIn(TOKEN, message)
                self.assertNotIn("other.example.test", message)
                https.assert_called_once()
                https.return_value.request.assert_called_once()
                response.read1.assert_not_called()

    def test_unconfirmed_or_unexpected_results_never_expose_input(self):
        for payload, hint in [
            ({"status": True, "data": []}, "não localizou"),
            ({"status": True, "data": [{"inscricaoFederal": "11111111111111"}]}, "não corresponde"),
            ({"status": True, "data": [{"inscricaoFederal": CNPJ}] * 2}, "mais de um"),
            ({"private": TOKEN}, "resposta"),
        ]:
            with self.subTest(hint=hint), patch.object(zen, "_company_get", return_value=payload):
                ok, message = check_zen_connection(ORIGIN, TOKEN, CNPJ)
                self.assertFalse(ok)
                self.assertIn(hint, message)
                self.assertNotIn(TOKEN, message)
        with patch.object(zen, "lookup_company", side_effect=OSError(TOKEN)):
            ok, message = check_zen_connection(ORIGIN, TOKEN, CNPJ)
            self.assertFalse(ok)
            self.assertNotIn(TOKEN, message)
