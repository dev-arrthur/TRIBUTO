"""Normalize Q-Drive invoices and check individual XML files before local retention."""
import re
import struct
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from itertools import cycle
from xml.etree import ElementTree as ET

from zen_legacy import ZenLegacyError


MODELS = {"NFE": "55", "NFCE": "65", "CTE": "57"}
INVALID = "ZEN_LEGACY_FISCAL_INVALID_DOCUMENT"
SCOPE = "ZEN_LEGACY_FISCAL_SCOPE_MISMATCH"
XML_ERROR = "ZEN_LEGACY_FISCAL_INVALID_XML"
UNSUPPORTED_XML = "ZEN_LEGACY_FISCAL_UNSUPPORTED_XML"
MAX_XML_BYTES = 8 * 1024 * 1024
MAX_CENTS = 9007199254740991


class ZenFiscalDocumentError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def _require(condition, code=INVALID):
    if not condition:
        raise ZenFiscalDocumentError(code)


def _digits(value, pattern):
    return isinstance(value, str) and re.fullmatch(pattern, value, re.ASCII) is not None


def _party(value, anonymous_consumer=False):
    if anonymous_consumer and isinstance(value, str):
        value = value.strip()
    if value is None or value == "":
        return None
    _require(isinstance(value, str))
    _require(_digits(value, r"(?:\d{11}|\d{14}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2})"))
    digits = re.sub(r"[./-]", "", value)
    if anonymous_consumer and not digits.strip("0"):
        return None
    _require(len(set(digits)) > 1)
    body = digits[:-2]
    for _ in range(2):
        weights = cycle(range(2, 10)) if len(digits) == 14 else range(2, len(body) + 2)
        remainder = sum(int(char) * weight for char, weight in zip(reversed(body), weights)) % 11
        body += str(0 if remainder < 2 else 11 - remainder)
    _require(body == digits)
    return digits


def _aliases(row, names, anonymous_consumer=False):
    # The public collection spells the same field CnpjIssuer and CnjpIssuer.
    supplied = {_party(row.get(n), anonymous_consumer) for n in names}
    supplied.discard(None)
    _require(len(supplied) <= 1, SCOPE)
    return next(iter(supplied), None)


def _number(raw):
    _require(isinstance(raw, str) or type(raw) is int)
    number = str(raw)
    _require(_digits(number, r"\d{1,30}"))
    return number.lstrip("0") or "0"


def _money(value, allow_single_precision=False):
    _require(type(value) in (str, Decimal, float, int))
    raw = str(value)
    _require(len(raw) <= 40)
    if type(value) is str and _digits(raw, r"\d{1,3}(?:\.\d{3})+,\d{1,2}"):
        raw = raw.replace(".", "")
    _require(_digits(raw, r"\d+(?:[.,]\d+)?"))
    try:
        amount = Decimal(raw.replace(",", "."))
        _require(0 <= amount <= Decimal(MAX_CENTS) / 100)
        cents = (amount * 100).to_integral_value()
        if amount * 100 != cents:
            # The published LiquidValue includes the exact decimal expansion of
            # a binary32 (1040.4000244140625 for 1040.40). Accept that encoding
            # only when a single cent amount can produce the reported value.
            _require(allow_single_precision and type(value) is not str and amount < 131072)
            stored = struct.unpack(">f", struct.pack(">f", float(cents / 100)))[0]
            _require(amount == Decimal(str(stored)))
        return int(cents)
    except (ValueError, InvalidOperation, OverflowError):
        raise ZenFiscalDocumentError(INVALID) from None


def _service_amount(listed, xml_net):
    # Fiscal uses the net amount for NFS-e in the ADN connector as well.
    if xml_net is None:
        return _money(listed, allow_single_precision=True)
    cents = _money(xml_net)
    if listed is not None:
        # The original XML preserves cents even when Questor stores a large
        # LiquidValue in binary32 and several cent amounts round to that float.
        if type(listed) in (float, Decimal, int):
            rounded = struct.unpack(">f", struct.pack(">f", float(Decimal(cents) / 100)))[0]
            if Decimal(str(listed)) == Decimal(str(rounded)):
                return cents
        _require(_money(listed) == cents)
    return cents


def _stamp(value):
    _require(isinstance(value, str))
    try:
        if _digits(value, r"\d{4}-\d{2}-\d{2}"):
            return date.fromisoformat(value).isoformat() + "T00:00:00-03:00"
        if _digits(value, r"\d{2}/\d{2}/\d{4}"):
            return datetime.strptime(value, "%d/%m/%Y").date().isoformat() + "T00:00:00-03:00"
        _require(_digits(value, r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:[0-5]\d)"))
        # The Central stores milliseconds. Keep the local date and original offset.
        stamp = re.sub(r"(\.\d{3})\d+", r"\1", value)
        datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        return stamp
    except (ValueError, OverflowError):
        raise ZenFiscalDocumentError(INVALID) from None


def _access_key(key, source):
    _require(_digits(key, r"\d{44}") and key[20:22] == MODELS[source])
    checksum = sum(int(digit) * (2 + index % 8) for index, digit in enumerate(reversed(key[:-1]))) % 11
    _require(int(key[-1]) == (0 if checksum < 2 else 11 - checksum))
    return key


def _civil_date(value):
    # Municipal XML can carry wall-clock time without a timezone. Only its date
    # is used for matching the listed emission or reading the competence month.
    if _digits(value, r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?"):
        try:
            return datetime.fromisoformat(value).date().isoformat()
        except ValueError:
            raise ZenFiscalDocumentError(INVALID) from None
    return _stamp(value)[:10]


def _status(value):
    if value is True or (isinstance(value, str) and value.lower() == "true"):
        return "cancelled"
    if value is False or (isinstance(value, str) and value.lower() == "false"):
        return "active"
    return "unknown"


class _LimitedTree(ET.TreeBuilder):
    def __init__(self):
        super().__init__()
        self.depth = self.nodes = 0

    def doctype(self, name, pubid, system):
        raise ZenFiscalDocumentError(XML_ERROR)

    def start(self, tag, attrs):
        self.depth += 1
        self.nodes += 1
        _require(self.depth <= 80 and self.nodes <= 100000 and len(attrs) <= 64, XML_ERROR)
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)


def _xml_root(xml_bytes):
    _require(isinstance(xml_bytes, bytes) and 0 < len(xml_bytes) <= MAX_XML_BYTES, XML_ERROR)
    try:
        root = ET.fromstring(xml_bytes, parser=ET.XMLParser(target=_LimitedTree()))
    except (ET.ParseError, ValueError, LookupError, UnicodeError):
        raise ZenFiscalDocumentError(XML_ERROR) from None
    prefix = root.tag.rpartition("}")[0] + "}" if root.tag.startswith("{") else ""
    invoice_nodes = 0
    for elem in root.iter():
        if (prefix and elem.tag.startswith(prefix)) or (not prefix and "}" not in elem.tag):
            elem.tag = elem.tag[len(prefix):]
        elif prefix and "}" not in elem.tag:
            elem.tag = "{}" + elem.tag
        if elem.tag.rsplit("}", 1)[-1] in ("infNFe", "infCte", "InfNfse", "infNFSe"):
            invoice_nodes += 1
    _require(invoice_nodes <= 1, XML_ERROR)
    return root


def _text(root, *paths):
    # Alias paths are used only for different standard schemas of the same field.
    for path in paths:
        nodes = root.findall(path)
        _require(len(nodes) <= 1, XML_ERROR)
        if nodes and nodes[0].text and nodes[0].text.strip():
            return nodes[0].text.strip()
    return None


def _xml_party(root, paths, anonymous_consumer=False):
    values = {_party(_text(root, base + "/" + tag), anonymous_consumer) for base in paths for tag in ("CNPJ", "CPF", "Cnpj", "Cpf")}
    values.discard(None)
    _require(len(values) <= 1, XML_ERROR)
    return next(iter(values), None)


def _nfse_xml(root):
    if root.tag == "NFSe" and root.find("infNFSe") is not None:
        info = root.find("infNFSe")
        key = info.get("Id", "")
        _require(_digits(key, r"NFS\d{50}"), XML_ERROR)
        dps = "DPS/infDPS/"
        provider = _xml_party(info, [dps + "prest"])
        taker = _xml_party(info, [dps + "toma"])
        intermediary = _xml_party(info, [dps + "interm"])
        issuer = _xml_party(info, ["emit"])
        role = _text(info, dps + "tpEmit") or "1"
        _require(role in ("1", "2", "3"), XML_ERROR)
        if role == "1":
            provider = provider or issuer
        elif role == "2":
            taker = taker or issuer
        else:
            intermediary = intermediary or issuer
        return {"documentKey": key[3:], "number": _number(_text(info, "nNFSe")), "providerCnpj": provider,
                "recipientCnpj": taker, "intermediaryCnpj": intermediary, "municipalityCode": _text(info, "cLocEmi", dps + "cLocEmi"),
                "netAmount": _text(info, "valores/vLiq"), "competenceDate": _text(info, dps + "dCompet"),
                "emissionDate": _text(info, "dhProc")}
    if root.tag not in ("CompNfse", "Nfse"):
        if root.tag in ("NFSe", "nfeProc", "NFe", "cteProc", "CTe") or "evento" in root.tag.lower():
            raise ZenFiscalDocumentError(XML_ERROR)
        raise ZenFiscalDocumentError(UNSUPPORTED_XML)
    info = root.find("Nfse/InfNfse" if root.tag == "CompNfse" else "InfNfse")
    _require(info is not None, XML_ERROR)
    declaration = "DeclaracaoPrestacaoServico/InfDeclaracaoPrestacaoServico/"
    provider = _xml_party(info, ["PrestadorServico/IdentificacaoPrestador/CpfCnpj", "PrestadorServico/IdentificacaoPrestador",
                                 declaration + "Prestador/CpfCnpj"])
    taker = _xml_party(info, [declaration + "TomadorServico/IdentificacaoTomador/CpfCnpj",
                              "TomadorServico/IdentificacaoTomador/CpfCnpj"])
    intermediary = _xml_party(info, [declaration + "Intermediario/IdentificacaoIntermediario/CpfCnpj",
                                      "IntermediarioServico/CpfCnpj"])
    municipality = _text(info, "OrgaoGerador/CodigoMunicipio")
    _require(_digits(municipality, r"\d{7}") and _digits(provider, r"\d{14}"), XML_ERROR)
    return {"documentKey": None, "number": _number(_text(info, "Numero")), "providerCnpj": provider,
            "recipientCnpj": taker, "intermediaryCnpj": intermediary, "municipalityCode": municipality,
            "netAmount": _text(info, "ValoresNfse/ValorLiquidoNfse", "Servico/Valores/ValorLiquidoNfse"),
            "competenceDate": _text(info, declaration + "Competencia", "Competencia"),
            "emissionDate": _text(info, "DataEmissao")}


def _electronic_xml(root, source):
    cte = source == "CTE"
    name, proc, tag = ("CTe", "cteProc", "infCte") if cte else ("NFe", "nfeProc", "infNFe")
    _require(root.tag in (name, proc), XML_ERROR)
    info = root.find(name + "/" + tag if root.tag == proc else tag)
    _require(info is not None and _text(info, "ide/mod") == MODELS[source], XML_ERROR)
    key = info.get("Id", "")
    _require(key.startswith(name), XML_ERROR)
    key = _access_key(key[len(name):], source)
    provider = _xml_party(info, ["emit"])
    number = _number(_text(info, "ide/nCT" if cte else "ide/nNF"))
    _require(provider and provider.zfill(14) == key[6:20] and number == _number(key[25:34]), SCOPE)
    identity = {"documentKey": key, "number": number, "providerCnpj": provider,
                "recipientCnpj": _xml_party(info, ["dest"], anonymous_consumer=source == "NFCE")}
    if cte:
        for field, tag in (("senderCnpj", "rem"), ("dispatcherCnpj", "exped"), ("receiverCnpj", "receb")):
            party = _xml_party(info, [tag])
            if party:
                identity[field] = party
        known_role = _text(info, "ide/toma3/toma", "ide/toma03/toma")
        other_role = _text(info, "ide/toma4/toma")
        if known_role is not None:
            fields = {"0":"senderCnpj", "1":"dispatcherCnpj", "2":"receiverCnpj", "3":"recipientCnpj"}
            _require(known_role in fields and other_role is None, XML_ERROR)
            payer = identity.get(fields[known_role])
        else:
            _require(other_role is None or other_role == "4", XML_ERROR)
            payer = _xml_party(info, ["ide/toma4"]) if other_role else None
        if payer:
            identity["freightPayerCnpj"] = payer
    return identity


PARTIES = ("providerCnpj", "recipientCnpj", "intermediaryCnpj", "senderCnpj", "dispatcherCnpj", "receiverCnpj", "freightPayerCnpj")


def _match_xml(source, company, document, identity):
    _require("documentKey" in document and identity["documentKey"] == document["documentKey"]
             and identity["number"] == document.get("number"), SCOPE)
    for field in PARTIES:
        if document.get(field) is not None:
            _require(document[field] == identity.get(field), SCOPE)
    _require(company in [identity.get(k) for k in PARTIES], SCOPE)
    if source == "NFSE" and not document["documentKey"]:
        _require(document.get("municipalityCode") == identity["municipalityCode"], SCOPE)


def archived_identity(source, company, raw):
    root = _xml_root(raw)
    identity = _nfse_xml(root) if source == "NFSE" else _electronic_xml(root, source)
    _require(company in [identity.get(field) for field in PARTIES], SCOPE)
    return identity


def verify_document_xml(source, company_cnpj, document, xml_bytes):
    """Raise if this individual XML is not the issued invoice being archived."""
    _require(source in (*MODELS, "NFSE") and _digits(company_cnpj, r"\d{14}") and isinstance(document, dict))
    _require(document.get("eventType") == "issued", XML_ERROR)
    identity = archived_identity(source, company_cnpj, xml_bytes)
    _match_xml(source, company_cnpj, document, identity)


def _service_identity(row, load_xml):
    original = row.get("XmlOriginalFileId")
    standard = row.get("XmlStandardFileId")
    file_id = original or standard
    _require(_digits(file_id, r"[A-Za-z0-9_-]{1,100}") and callable(load_xml), XML_ERROR)
    try:
        return _nfse_xml(_xml_root(load_xml(file_id)))
    except (ZenFiscalDocumentError, ZenLegacyError) as error:
        if error.code not in (UNSUPPORTED_XML, "ZEN_FISCAL_XML_NOT_FOUND") or not original or not standard or original == standard:
            raise
    _require(_digits(standard, r"[A-Za-z0-9_-]{1,100}"), XML_ERROR)
    return _nfse_xml(_xml_root(load_xml(standard)))


def normalize_qdrive_document(source, company_cnpj, row, load_xml=None):
    """Return issuance and any confirmed cancellation. Use the standard NFS-e XML if the original municipal layout is unsupported."""
    _require(source in (*MODELS, "NFSE") and isinstance(row, dict) and _digits(company_cnpj, r"\d{14}"))
    row_id = row.get("Id")
    _require(_digits(row_id, r"[a-zA-Z0-9_-]{1,100}"))
    client = _aliases(row, ("CnjpClient", "CnpjClient"))
    _require(not client or client == company_cnpj, SCOPE)
    status = _status(row.get("Canceled"))
    if source == "NFSE":
        identity = _service_identity(row, load_xml)
        key = identity["documentKey"]
        code = row.get("Code")
        provider, recipient = _party(row.get("ProviderCPFCNPJ")), _party(row.get("TakerCPFCNPJ"))
        issued_at = _stamp(row.get("EmissionDate"))
        xml_emission = identity.pop("emissionDate")
        if _digits(code, r"\d{50}"):
            _require(code == key, SCOPE)
        elif code is None or code == "":
            _require((provider or recipient) and xml_emission and _civil_date(xml_emission) == issued_at[:10], SCOPE)
        else:
            _require(_number(code) == identity["number"], SCOPE)
        if provider:
            _require(provider == identity["providerCnpj"], SCOPE)
        if recipient:
            _require(recipient == identity["recipientCnpj"], SCOPE)
        amount = _service_amount(row.get("LiquidValue"), identity.pop("netAmount"))
        xml_competence = identity.pop("competenceDate")
        listed_competence = row.get("CompetenceDate")
        if listed_competence in (None, ""):
            competence = _civil_date(xml_competence)[:7]
        else:
            competence = _civil_date(listed_competence)[:7]
            if xml_competence:
                _require(_civil_date(xml_competence)[:7] == competence)
        document = {k: v for k, v in identity.items() if k != "intermediaryCnpj" or v}
        if not key:
            document["providerDocumentId"] = row_id
    else:
        key = _access_key(row.get("Key"), source)
        number = _number(key[25:34])
        provider = _aliases(row, ("CnjpIssuer", "CnpjIssuer"))
        recipient = _aliases(row, ("CnpjRecipient", "CnjpRecipient"), anonymous_consumer=source == "NFCE")
        issuer_in_key = key[6:20]
        inconsistent_issuer = provider is None or provider.zfill(14) != issuer_in_key
        incoming_goods = source in ("NFE", "NFCE") and issuer_in_key != company_cnpj
        if incoming_goods and recipient is not None:
            _require(recipient == company_cnpj, SCOPE)
        missing_nfe_recipient = source == "NFE" and incoming_goods and recipient is None
        if missing_nfe_recipient:
            # O destinatário ausente só pode ser pesquisado no arquivo de uma linha
            # vinculada explicitamente ao estabelecimento, sem emitente contraditório.
            _require(client == company_cnpj and (provider is None or not inconsistent_issuer), SCOPE)
        for value in (row.get("Code"), row.get("NfeNumber")):
            if value not in (None, "") and value != key:
                _require(_number(value) == number, SCOPE)
        document = {"documentKey":key, "number":number, "providerCnpj":provider, "recipientCnpj":recipient,
                    "municipalityCode":None}
        listed_cancelled_scope = status == "cancelled" and company_cnpj in (provider, recipient)
        check_recipient = source == "NFCE" and callable(load_xml) and row.get("File") and status != "cancelled"
        if inconsistent_issuer or missing_nfe_recipient or check_recipient or (source == "CTE" and load_xml is not None and not listed_cancelled_scope):
            _require(callable(load_xml) and _digits(row.get("File"), r"[A-Za-z0-9_-]{1,100}"), SCOPE)
            xml_identity = _electronic_xml(_xml_root(load_xml(row["File"])), source)
            _require(xml_identity["documentKey"] == key and xml_identity["number"] == number, SCOPE)
            if recipient:
                _require(recipient == xml_identity["recipientCnpj"], SCOPE)
            document.update(xml_identity)
        issued_at = _stamp(row.get("DateEmission"))
        competence = issued_at[:7]
        amount = _money(row.get("Value"))
    _require(company_cnpj in [document.get(k) for k in PARTIES], SCOPE)
    _require(document.get("municipalityCode") is None or _digits(document["municipalityCode"], r"\d{7}"))
    document.update(integrationRecordId=row_id, eventType="issued", status=status, issuedAt=issued_at,
                    competence=competence, amountCents=amount)
    documents = [document]
    if status == "cancelled":
        event = {"integrationRecordId":"cancelled:" + row_id, "documentKey":key, "eventType":"cancelled", "status":"cancelled"}
        if key is None:
            for k in ("providerDocumentId", "providerCnpj", "municipalityCode"):
                event[k] = document[k]
        documents.append(event)
    return documents
