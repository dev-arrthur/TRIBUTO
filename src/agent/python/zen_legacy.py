"""Conferência cadastral do Questor ZEN antigo."""
import http.client
import json
import re
import socket
import ssl
import threading
from urllib.parse import quote, urlsplit

from zen import ZenError, validate_origin as validate_https_origin


_CNPJ = re.compile(r"(?:[0-9]{14}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2})")
_MAX_BYTES = 256 * 1024
_UNAVAILABLE = "Não foi possível consultar o ZEN Antigo. Confira a origem do escritório, a conexão e o certificado HTTPS."
_MESSAGES = {
    "ZEN_LEGACY_INVALID_ORIGIN": "Informe a origem HTTPS do escritório no ZEN Antigo, sem caminho ou parâmetros.",
    "ZEN_LEGACY_INVALID_TOKEN": "Informe o Token API Questor Zen do escritório, sem espaços ou prefixo.",
    "ZEN_LEGACY_SCOPE_MISMATCH": "O cadastro devolvido pelo ZEN Antigo não corresponde ao CNPJ solicitado.",
    "ZEN_LEGACY_COMPANY_NOT_FOUND": "O ZEN Antigo não encontrou o cadastro para este CNPJ.",
    "ZEN_LEGACY_UNAUTHORIZED": "O ZEN Antigo recusou o token. Confira a credencial do escritório.",
    "ZEN_LEGACY_FORBIDDEN": "O ZEN Antigo negou a consulta. Confira a permissão de leitura de clientes.",
    "ZEN_LEGACY_RATE_LIMIT": "O ZEN Antigo limitou as consultas. Aguarde antes de tentar novamente.",
    "ZEN_LEGACY_INVALID_RESPONSE": "A resposta não corresponde ao cadastro de cliente do ZEN Antigo.",
    "ZEN_LEGACY_API_UNAVAILABLE": _UNAVAILABLE,
}


class ZenLegacyError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def validate_origin(raw):
    try:
        return validate_https_origin(raw)
    except ZenError:
        raise ZenLegacyError("ZEN_LEGACY_INVALID_ORIGIN") from None


def validate_token(raw):
    # Token opaco do escritório. Codificamos o segmento, inclusive +, / e =.
    if (not isinstance(raw, str) or not re.fullmatch(r"[A-Za-z0-9._~+/=-]{1,2048}", raw)
            or any(part in (".", "..") for part in raw.split("/"))):
        raise ZenLegacyError("ZEN_LEGACY_INVALID_TOKEN")
    return raw


def _company_get(origin, token, cnpj):
    # CRM > Clientes > Consultar Cliente é exclusivamente GET. O contrato v1 inclui
    # a credencial no caminho: erros da biblioteca, cabeçalhos e URL nunca saem daqui.
    parsed = urlsplit(origin)
    conn = http.client.HTTPSConnection(parsed.hostname, parsed.port or 443, timeout=10,
                                       context=ssl.create_default_context())
    connected_socket = None
    expired = threading.Event()

    def expire():
        expired.set()
        if connected_socket is not None:
            try:
                connected_socket.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    timer = threading.Timer(20, expire)
    timer.daemon = True
    timer.start()
    try:
        conn.connect()
        connected_socket = conn.sock
        if expired.is_set():
            raise ZenLegacyError("ZEN_LEGACY_API_UNAVAILABLE")
        path = "/api/v1/" + quote(token, safe="") + "/clientes/" + cnpj
        conn.request("GET", path, headers={"Accept": "application/json", "Accept-Encoding": "identity",
                                          "Authorization": "Bearer " + token})
        response = conn.getresponse()
        if response.status != 200:
            codes = {401: "ZEN_LEGACY_UNAUTHORIZED", 403: "ZEN_LEGACY_FORBIDDEN",
                     404: "ZEN_LEGACY_COMPANY_NOT_FOUND", 429: "ZEN_LEGACY_RATE_LIMIT"}
            raise ZenLegacyError(codes.get(response.status, "ZEN_LEGACY_API_UNAVAILABLE"))
        if response.headers.get_content_type() != "application/json":
            raise ZenLegacyError("ZEN_LEGACY_INVALID_RESPONSE")
        data = bytearray()
        while len(data) <= _MAX_BYTES and not expired.is_set():
            chunk = response.read1(min(8192, _MAX_BYTES + 1 - len(data)))
            if not chunk:
                break
            data.extend(chunk)
        if expired.is_set():
            raise ZenLegacyError("ZEN_LEGACY_API_UNAVAILABLE")
        if len(data) > _MAX_BYTES:
            raise ZenLegacyError("ZEN_LEGACY_INVALID_RESPONSE")
        return json.loads(data.decode("utf-8-sig"))
    except (ValueError, UnicodeError, RecursionError):
        raise ZenLegacyError("ZEN_LEGACY_INVALID_RESPONSE") from None
    except (OSError, http.client.HTTPException):
        raise ZenLegacyError("ZEN_LEGACY_API_UNAVAILABLE") from None
    finally:
        timer.cancel()
        conn.close()


def lookup_company(origin, token, cnpj):
    origin = validate_origin(origin)
    token = validate_token(token)
    if not isinstance(cnpj, str) or not re.fullmatch(r"[0-9]{14}", cnpj):
        raise ZenLegacyError("ZEN_LEGACY_SCOPE_MISMATCH")
    record = _company_get(origin, token, cnpj)
    document = record.get("InscricaoFederal") if isinstance(record, dict) else None
    if not isinstance(document, str) or not _CNPJ.fullmatch(document):
        raise ZenLegacyError("ZEN_LEGACY_INVALID_RESPONSE")
    if re.sub(r"[./-]", "", document) != cnpj:
        raise ZenLegacyError("ZEN_LEGACY_SCOPE_MISMATCH")
    return {"companyCnpj": cnpj, "source": "ZEN_EMPRESA", "records": 1}


def check_zen_legacy_connection(origin, token, cnpj=None):
    if not isinstance(cnpj, str) or not _CNPJ.fullmatch(cnpj.strip()):
        return False, "Informe um CNPJ de teste com 14 dígitos, com ou sem máscara."
    try:
        lookup_company(origin, token, re.sub(r"[./-]", "", cnpj.strip()))
    except ZenLegacyError as error:
        return False, _MESSAGES.get(error.code, _UNAVAILABLE)
    return True, "O ZEN Antigo confirmou o cadastro do CNPJ informado."


def _assigned_companies(response):
    if not isinstance(response, dict) or not isinstance(response.get("jobs"), list):
        raise ZenLegacyError("ZEN_LEGACY_INVALID_JOBS")
    assigned = set()
    for job in response["jobs"]:
        if not isinstance(job, dict) or type(job.get("enabled")) is not bool:
            raise ZenLegacyError("ZEN_LEGACY_INVALID_JOBS")
        if not job["enabled"]:
            continue
        cnpj = job.get("companyCnpj")
        if job.get("source") != "ZEN_EMPRESA" or not isinstance(cnpj, str) or not re.fullmatch(r"[0-9]{14}", cnpj):
            raise ZenLegacyError("ZEN_LEGACY_INVALID_JOBS")
        assigned.add(cnpj)
    return sorted(assigned)


def run_zen_legacy_cycle(origin, token, jobs, report, should_stop=None):
    origin = validate_origin(origin)
    token = validate_token(token)
    companies = _assigned_companies(jobs)
    checked = failed = 0
    for cnpj in companies:
        if should_stop and should_stop():
            break
        try:
            lookup_company(origin, token, cnpj)
        except ZenLegacyError as error:
            report(cnpj, "ZEN_EMPRESA", False, error.code, 0)
            failed += 1
            checked += 1
            if error.code in ("ZEN_LEGACY_RATE_LIMIT", "ZEN_LEGACY_UNAUTHORIZED"):
                break
        else:
            report(cnpj, "ZEN_EMPRESA", True, "ZEN_COMPANY_VERIFIED", 1)
            checked += 1
    return {"checked": checked, "failed": failed}
