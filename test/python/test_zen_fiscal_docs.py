import sys
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))
from zen_fiscal_docs import normalize_qdrive_document, verify_document_xml, ZenFiscalDocumentError

ISSUER = "11222333000181"
CUSTOMER = "00000000000191"
OTHER = "12345678000195"
PF = "52998224725"
CITY = "4304606"


def access_key(model, number=17):
    body = "432605" + ISSUER + model + "001" + str(number).zfill(9) + "112345678"
    rem = sum(int(char) * (2 + i % 8) for i, char in enumerate(body[::-1])) % 11
    return body + str(0 if rem < 2 else 11 - rem)


def listing(model="55"):
    return {"Id":"abc123", "File":"file1", "Key":access_key(model), "CnjpIssuer":ISSUER,
            "CnpjRecipient":CUSTOMER, "CnjpClient":CUSTOMER, "Value":"20,21",
            "DateEmission":"2026-05-12", "Canceled":"False"}


def issuance_xml(model="55", transport="", payer=""):
    cte = model == "57"
    name, proc, info, num = ("CTe","cteProc","infCte","nCT") if cte else ("NFe","nfeProc","infNFe","nNF")
    return (f'<{proc} xmlns="urn:fixture"><{name}><{info} Id="{name}{access_key(model)}">'
            f'<ide><mod>{model}</mod><{num}>17</{num}>{payer}</ide>'
            f'<emit><CNPJ>{ISSUER}</CNPJ></emit><dest><CNPJ>{CUSTOMER}</CNPJ></dest>{transport}'
            f'</{info}></{name}></{proc}>').encode()


def service_row():
    return {"Id":"service17", "Code":"00017", "ProviderCPFCNPJ":ISSUER, "TakerCPFCNPJ":CUSTOMER,
            "EmissionDate":"2026-05-10", "CompetenceDate":"2026-04-20", "LiquidValue":1040.4000244140625,
            "CityHall":"Nome ilustrativo", "XmlOriginalFileId":"xml-original", "XmlStandardFileId":"xml-standard",
            "Canceled":"True"}


def municipal_xml():
    return f"""<CompNfse xmlns="urn:abrasf"><Nfse><InfNfse Id="nf17"><Numero>17</Numero>
    <PrestadorServico><IdentificacaoPrestador><CpfCnpj><Cnpj>{ISSUER}</Cnpj></CpfCnpj></IdentificacaoPrestador></PrestadorServico>
    <TomadorServico><IdentificacaoTomador><CpfCnpj><Cnpj>{CUSTOMER}</Cnpj></CpfCnpj></IdentificacaoTomador></TomadorServico>
    <OrgaoGerador><CodigoMunicipio>{CITY}</CodigoMunicipio></OrgaoGerador><ValoresNfse><ValorLiquidoNfse>1040.40</ValorLiquidoNfse></ValoresNfse>
    </InfNfse></Nfse></CompNfse>""".encode()


def national_xml(key):
    return f"""<NFSe xmlns="urn:nacional"><infNFSe Id="NFS{key}"><cLocEmi>{CITY}</cLocEmi><nNFSe>17</nNFSe>
    <emit><CNPJ>{ISSUER}</CNPJ></emit><DPS><infDPS><toma><CNPJ>{CUSTOMER}</CNPJ></toma></infDPS></DPS>
    <valores><vLiq>1040.40</vLiq></valores></infNFSe></NFSe>""".encode()


class DocTests(unittest.TestCase):
    def test_each_electronic_model_and_cancel_snapshot(self):
        for model, source in (("55","NFE"),("65","NFCE"),("57","CTE")):
            row = listing(model)
            doc, = normalize_qdrive_document(source,CUSTOMER,row)
            self.assertEqual((doc["number"],doc["providerCnpj"],doc["amountCents"]),("17",ISSUER,2021))
            self.assertEqual(doc["issuedAt"], "2026-05-12T00:00:00-03:00")
            self.assertEqual(doc["status"], "active")
            verify_document_xml(source, CUSTOMER, doc, issuance_xml(model))
            row.update(Canceled="True", Events="irrelevant")
            invoice, event = normalize_qdrive_document(source,CUSTOMER,row)
            self.assertEqual(invoice["status"], "cancelled")
            self.assertEqual(event, {"integrationRecordId":"cancelled:abc123","documentKey":access_key(model),
                                     "eventType":"cancelled","status":"cancelled"})
            row.update(Canceled=None, Manifestacao="4", Events="110111")
            self.assertEqual(normalize_qdrive_document(source,CUSTOMER,row)[0]["status"], "unknown")

    def test_recover_list_issuer_from_bound_xml_and_fail_closed(self):
        row = dict(listing(), CnjpIssuer=OTHER)
        xml = issuance_xml()
        doc, = normalize_qdrive_document("NFE", CUSTOMER, row, lambda _:xml)
        self.assertEqual(doc["providerCnpj"],ISSUER)
        for value in [xml.replace(ISSUER.encode()+b"</CNPJ>",OTHER.encode()+b"</CNPJ>"),
                      xml.replace(CUSTOMER.encode()+b"</CNPJ>",OTHER.encode()+b"</CNPJ>"),
                      xml.replace(access_key("55").encode(),access_key("55",18).encode()),b"<evento/>"]:
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFE", CUSTOMER, row, lambda _:value)

    def test_incoming_nfe_missing_recipient_requires_matching_client_and_same_issuance_xml(self):
        row = dict(listing(), CnpjRecipient=None)
        xml = issuance_xml()
        load = Mock(return_value=xml)
        invoice, = normalize_qdrive_document("NFE", CUSTOMER, row, load)
        self.assertEqual((invoice["documentKey"], invoice["providerCnpj"], invoice["recipientCnpj"]),
                         (row["Key"], ISSUER, CUSTOMER))
        load.assert_called_once_with(row["File"])
        for changes in ({"CnjpClient": None}, {"CnjpClient": OTHER}, {"CnpjClient": OTHER},
                        {"CnjpIssuer": OTHER}, {"CnjpRecipient": OTHER}, {"CnpjRecipient": PF},
                        {"Code": "18"}, {"File": None}):
            load.reset_mock()
            with self.subTest(changes=changes), self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFE", CUSTOMER, {**row, **changes}, load)
            load.assert_not_called()
        for wrong in (xml.replace(CUSTOMER.encode(), OTHER.encode()),
                      xml.replace(f"<dest><CNPJ>{CUSTOMER}</CNPJ></dest>".encode(), b""),
                      xml.replace(access_key("55").encode(), access_key("55", 18).encode()),
                      xml.replace(b"<nNF>17</nNF>", b"<nNF>18</nNF>"),
                      xml.replace(b"<mod>55</mod>", b"<mod>65</mod>"),
                      xml.replace(f"<emit><CNPJ>{ISSUER}".encode(), f"<emit><CNPJ>{OTHER}".encode())):
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFE", CUSTOMER, row, lambda _file: wrong)

    def test_nfce_unidentified_consumer_is_absent_and_cannot_authorize_access(self):
        row = dict(listing("65"), CnjpClient=ISSUER)
        xml = issuance_xml("65")
        dest = f"<dest><CNPJ>{CUSTOMER}</CNPJ></dest>".encode()
        for field, value, node in [("CNPJ",None,b""), ("CPF","",b"<dest/>"), ("CPF","0"*11,None), ("CNPJ","0"*14,None)]:
            raw = xml.replace(dest, node if node is not None else f"<dest><{field}>{value}</{field}></dest>".encode())
            doc, = normalize_qdrive_document("NFCE", ISSUER, {**row,"CnpjRecipient":value}, lambda _:raw)
            self.assertIsNone(doc["recipientCnpj"])
            verify_document_xml("NFCE", ISSUER, doc, raw)
        recovered, = normalize_qdrive_document("NFCE", ISSUER, {**row,"CnpjRecipient":"0"*11}, lambda _:xml)
        self.assertEqual(recovered["recipientCnpj"], CUSTOMER)
        for company, changes in [(ISSUER,{"CnpjRecipient":OTHER}), (ISSUER,{"CnjpIssuer":"0"*14}),
                                 ("0"*14,{"CnjpClient":"0"*14,"CnpjRecipient":"0"*14})]:
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFCE", company, {**row, **changes}, lambda _:xml)

    def test_cte_requires_xml_when_cnpj_is_only_a_freight_participant(self):
        row = dict(listing("57"), CnjpClient=OTHER)
        for tag, role, code in [("rem","senderCnpj","0"),("exped","dispatcherCnpj","1"),("receb","receiverCnpj","2")]:
            xml = issuance_xml("57",f"<{tag}><CNPJ>{OTHER}</CNPJ></{tag}>",f"<toma3><toma>{code}</toma></toma3>")
            doc, = normalize_qdrive_document("CTE",OTHER,row,lambda _:xml)
            self.assertEqual(doc[role],OTHER)
            self.assertEqual(doc["freightPayerCnpj"],OTHER)
            verify_document_xml("CTE",OTHER,doc,xml)
        xml = issuance_xml("57", payer=f"<toma4><toma>4</toma><CNPJ>{OTHER}</CNPJ></toma4>")
        doc, = normalize_qdrive_document("CTE",OTHER,row,lambda _:xml)
        self.assertEqual(doc["freightPayerCnpj"], OTHER)
        with self.assertRaises(ZenFiscalDocumentError):
            normalize_qdrive_document("CTE",OTHER,row,lambda _:issuance_xml("57"))
        with self.assertRaises(ZenFiscalDocumentError):
            verify_document_xml("CTE",OTHER,doc,issuance_xml("57"))

    def test_scope_keys_amounts_parties_and_dates(self):
        for changes in [dict(Key=access_key("65")),dict(Key=access_key("55")[:-1]+"x"),dict(CnjpClient=OTHER),
                        dict(CnjpIssuer="12345678000190"),dict(CnpjRecipient=PF),dict(NfeNumber="18"),
                        dict(Value="1.021"),dict(Value=-1),dict(Value=90071992547410),
                        dict(DateEmission="2026-02-31"),dict(CnpjIssuer=OTHER)]:
            with self.subTest(changes=changes), self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFE",CUSTOMER,{**listing(),**changes})

    def test_cancelled_cte_without_xml_requires_verified_list_participant(self):
        row = dict(listing("57"), File=None, Canceled=True)
        fetch = Mock(side_effect=AssertionError("No XML id"))
        doc, event = normalize_qdrive_document("CTE", CUSTOMER, row, fetch)
        self.assertEqual((doc["status"], event["eventType"]), ("cancelled", "cancelled"))
        for actor, item in [(OTHER, dict(row, CnjpClient=OTHER)), (CUSTOMER, dict(row, CnjpIssuer=OTHER))]:
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("CTE", actor, item, fetch)
        fetch.assert_not_called()

    def test_national_and_municipal_service_with_centavos_and_competence(self):
        for key,xml in [(None,municipal_xml()),("8"*50,national_xml("8"*50))]:
            fetch = Mock(return_value=xml)
            doc, event = normalize_qdrive_document("NFSE", CUSTOMER, service_row(), fetch)
            fetch.assert_called_once_with("xml-original")
            self.assertEqual((doc["competence"],doc["amountCents"],doc["documentKey"]),("2026-04",104040,key))
            self.assertEqual(doc["municipalityCode"],CITY)
            if key is None:
                self.assertEqual(event["providerDocumentId"],"service17")
                self.assertEqual(event["providerCnpj"],ISSUER)
            verify_document_xml("NFSE",CUSTOMER,doc,xml)
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFSE",CUSTOMER,dict(service_row(),LiquidValue=1040.42),fetch)

    def test_service_fallback_only_for_unsupported_layout(self):
        original = service_row()
        fetch = Mock(side_effect=[b"<NotaFiscalMunicipal/>",municipal_xml()])
        normalize_qdrive_document("NFSE",CUSTOMER,original,fetch)
        self.assertEqual([c.args[0] for c in fetch.call_args_list],["xml-original","xml-standard"])
        for bad in [b"<broken",municipal_xml().replace(CUSTOMER.encode(),OTHER.encode()),
                    b'<!DOCTYPE NFSe [<!ENTITY a "notafiscal">]><NFSe>&a;</NFSe>']:
            fetch = Mock(side_effect=[bad,municipal_xml()])
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFSE",CUSTOMER,original,fetch)
            fetch.assert_called_once()
        with self.assertRaises(TimeoutError):
            normalize_qdrive_document("NFSE",CUSTOMER,original,Mock(side_effect=TimeoutError()))

    def test_service_missing_list_fields_use_dated_individual_xml(self):
        national = national_xml("8"*50).replace(b"<cLocEmi>", b"<dhProc>2026-05-10T11:11:11-03:00</dhProc><cLocEmi>").replace(
            b"<infDPS>", b"<infDPS><dCompet>2026-04-10</dCompet>")
        municipal = municipal_xml().replace(b"<Numero>", b"<DataEmissao>2026-05-10T11:11:11</DataEmissao>"
            b"<DeclaracaoPrestacaoServico><InfDeclaracaoPrestacaoServico><Competencia>2026-04-10</Competencia>"
            b"</InfDeclaracaoPrestacaoServico></DeclaracaoPrestacaoServico><Numero>")
        row = dict(service_row(), Code=None, CompetenceDate=None)
        for xml in (national, municipal):
            doc, event = normalize_qdrive_document("NFSE", CUSTOMER, row, lambda _:xml)
            self.assertEqual((doc["number"], doc["competence"]), ("17", "2026-04"))
            self.assertFalse({"netAmount", "emissionDate", "competenceDate"}.intersection(doc))
            verify_document_xml("NFSE", CUSTOMER, doc, xml)
            for changes in ({"Code":"123"}, {"CompetenceDate":"2026-05-01"}, {"EmissionDate":"2026-05-09"},
                            {"ProviderCPFCNPJ":OTHER}, {"ProviderCPFCNPJ":None,"TakerCPFCNPJ":None}):
                with self.subTest(changes=changes), self.assertRaises(ZenFiscalDocumentError):
                    normalize_qdrive_document("NFSE", CUSTOMER, {**row, **changes}, lambda _:xml)
        with self.assertRaises(ZenFiscalDocumentError):
            normalize_qdrive_document("NFSE", CUSTOMER, dict(service_row(), CompetenceDate=None), lambda _:municipal_xml())

    def test_explicit_timezone_fractional_seconds_remain_on_local_day(self):
        for suffix in ("Z", "-03:00"):
            stamp = "2026-05-31T23:59:59.9999999" + suffix
            doc, = normalize_qdrive_document("NFE", CUSTOMER, dict(listing(),DateEmission=stamp))
            self.assertEqual((doc["issuedAt"], doc["competence"]), ("2026-05-31T23:59:59.999" + suffix, "2026-05"))
        for stamp in ("2026-05-31T23:59:59.999999", "2026-05-31T23:59:59.999999-03:99"):
            with self.assertRaises(ZenFiscalDocumentError):
                normalize_qdrive_document("NFE", CUSTOMER, dict(listing(), DateEmission=stamp))

    def test_missing_original_xml_uses_verified_standard_copy_but_respects_provider_denials(self):
        from zen_legacy import ZenLegacyError
        for error_code in ["ZEN_LEGACY_UNAUTHORIZED", "ZEN_LEGACY_RATE_LIMIT", "ZEN_LEGACY_API_UNAVAILABLE"]:
            fetch = Mock(side_effect=[ZenLegacyError(error_code), municipal_xml()])
            with self.assertRaisesRegex(ZenLegacyError, error_code):
                normalize_qdrive_document("NFSE", CUSTOMER, service_row(), fetch)
            fetch.assert_called_once_with("xml-original")
        fetch = Mock(side_effect=[ZenLegacyError("ZEN_FISCAL_XML_NOT_FOUND"), municipal_xml()])
        invoice = normalize_qdrive_document("NFSE", CUSTOMER, service_row(), fetch)[0]
        self.assertEqual(invoice["number"], "17")
        self.assertEqual([call.args[0] for call in fetch.call_args_list], ["xml-original", "xml-standard"])

    def test_unambiguous_brazilian_group_and_decimal_separators(self):
        invoice = normalize_qdrive_document("NFE", CUSTOMER, dict(listing(), Value="1.234,56"))[0]
        self.assertEqual(invoice["amountCents"], 123456)

    def test_service_amount_is_net_of_withholdings_and_large_xml_cents_are_exact(self):
        for xml in [national_xml("8"*50).replace(b"<infDPS>", b"<infDPS><valores><vServPrest><vServ>1200</vServ></vServPrest></valores>"),
                    municipal_xml().replace(b"<ValoresNfse>", b"<Servico><Valores><ValorServicos>1200</ValorServicos></Valores></Servico><ValoresNfse>")]:
            doc = normalize_qdrive_document("NFSE", CUSTOMER, service_row(), lambda _:xml)[0]
            self.assertEqual(doc["amountCents"],104040)
        precise = municipal_xml().replace(b"1040.40", b"140000.02")
        row = dict(service_row(), LiquidValue=Decimal("140000.015625"))
        self.assertEqual(normalize_qdrive_document("NFSE", CUSTOMER, row, lambda _:precise)[0]["amountCents"],14000002)
        no_net = precise.replace(b"<ValorLiquidoNfse>140000.02</ValorLiquidoNfse>", b"<ValorServicos>140000.02</ValorServicos>")
        with self.assertRaises(ZenFiscalDocumentError):
            normalize_qdrive_document("NFSE", CUSTOMER, row, lambda _:no_net)

    def test_only_bounded_single_issuances_can_be_archived(self):
        doc, = normalize_qdrive_document("NFE",CUSTOMER,listing())
        xml = issuance_xml()
        for bad in [b"<evento/>", xml[:-5], xml.replace(b"<NFe>",b"<NFe><infNFe/>"),
                    xml.replace(b"<emit>", b'<emit xmlns="">'),
                    b'<!DOCTYPE x SYSTEM "https://example.invalid"><x/>',
                    '<!DOCTYPE x [<!ENTITY y "z">]><x/>'.encode("utf-16"),
                    b"<a>"*81+b"</a>"*81, b"x"*(8*1024*1024+1),xml.replace(b"<nNF>17",b"<nNF>18")]:
            with self.assertRaises(ZenFiscalDocumentError):
                verify_document_xml("NFE",CUSTOMER,doc,bad)
