"""Verificação cadastral por CNPJ na API v2 do Novo ZEN."""
import http.client
import json
import re
import ssl
from time import monotonic
from urllib.parse import urlencode, urlsplit


class ZenError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def validate_origin(raw):
    """Exige a origem HTTPS da API confirmada localmente para o escritório."""
    if not isinstance(raw, str) or re.search(r"[\x00-\x20\x7f\\?#@]", raw):
        raise ZenError("ZEN_CONFIG_INVALID")
    try:
        url = urlsplit(raw)
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.path not in ("", "/") or not 0 < (url.port or 443) <= 65535
                or not re.fullmatch(r"[a-zA-Z0-9.-]+(?::[1-9][0-9]{0,4})?", url.netloc)):
            raise ZenError("ZEN_CONFIG_INVALID")
    except ValueError:
        raise ZenError("ZEN_CONFIG_INVALID") from None
    return "https://" + url.netloc.lower()


def validate_token(raw):
    # The API verifies the JWT and its expiry. Credentials are never included in URLs or exceptions.
    if not isinstance(raw, str) or len(raw) > 16384 or not re.fullmatch(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}", raw):
        raise ZenError("ZEN_CONFIG_INVALID")
    return raw


def _company_get(origin, token, cnpj):
    target = urlsplit(origin)
    deadline = monotonic() + 20
    conn = http.client.HTTPSConnection(target.hostname, target.port or 443, timeout=10,
                                       context=ssl.create_default_context())
    query = urlencode({"InscricaoFederal": cnpj, "Pagina": 1, "TotalRegistros": 2})
    try:
        conn.request("GET", "/api/v2/Empresas?" + query, headers={
            "Authorization": "Bearer " + token, "Accept": "application/json", "Accept-Encoding": "identity",
        })
        response = conn.getresponse()
        if response.status != 200:
            # Never echo provider error content or follow a redirect carrying the office token.
            errors = {401: "ZEN_UNAUTHORIZED", 403: "ZEN_FORBIDDEN", 429: "ZEN_RATE_LIMIT"}
            raise ZenError(errors.get(response.status, "ZEN_API_UNAVAILABLE"))
        if response.headers.get_content_type() != "application/json":
            raise ZenError("ZEN_INVALID_RESPONSE")
        data = bytearray()
        while len(data) <= 256 * 1024:
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise ZenError("ZEN_API_UNAVAILABLE")
            if conn.sock is not None:
                conn.sock.settimeout(min(remaining, 10))
            chunk = response.read1(8192)
            if not chunk:
                break
            data.extend(chunk)
        if len(data) > 256 * 1024:
            raise ZenError("ZEN_INVALID_RESPONSE")
        try:
            return json.loads(data.decode("utf-8-sig"))
        except (ValueError, UnicodeError, RecursionError):
            raise ZenError("ZEN_INVALID_RESPONSE") from None
    except (OSError, http.client.HTTPException):
        raise ZenError("ZEN_API_UNAVAILABLE") from None
    finally:
        conn.close()


def _confirmed_cnpj(row):
    raw = row.get("inscricaoFederal", row.get("InscricaoFederal")) if isinstance(row, dict) else None
    if not isinstance(raw, str) or not re.fullmatch(r"(?:[0-9]{14}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2})", raw):
        raise ZenError("ZEN_INVALID_RESPONSE")
    return re.sub(r"[^0-9]", "", raw)


def lookup_company(base_url, token, cnpj):
    origin = validate_origin(base_url)
    token = validate_token(token)
    if not isinstance(cnpj, str) or not re.fullmatch(r"[0-9]{14}", cnpj):
        raise ZenError("ZEN_SCOPE_MISMATCH")
    payload = _company_get(origin, token, cnpj)
    # The published schema uses sucesso/dados and its example uses status/data.
    if not isinstance(payload, dict):
        raise ZenError("ZEN_INVALID_RESPONSE")
    if "sucesso" in payload:
        success, key = payload["sucesso"], "dados"
    else:
        success, key = payload.get("status"), "data"
    if success is not True or key not in payload:
        raise ZenError("ZEN_INVALID_RESPONSE")
    rows = payload[key]
    if isinstance(rows, dict):
        rows = [rows]
    if not isinstance(rows, list):
        raise ZenError("ZEN_INVALID_RESPONSE")
    if not rows:
        raise ZenError("ZEN_COMPANY_NOT_FOUND")
    if any(_confirmed_cnpj(row) != cnpj for row in rows):
        raise ZenError("ZEN_SCOPE_MISMATCH")
    if len(rows) != 1:
        raise ZenError("ZEN_COMPANY_AMBIGUOUS")
    # Record only evidence of the exact match; never relay shareholders, contacts or provider payloads.
    return {"companyCnpj": cnpj, "source": "ZEN_EMPRESA", "records": 1}


def run_zen_cycle(base_url, token, jobs, report, should_stop=None):
    origin = validate_origin(base_url)
    token = validate_token(token)
    if not isinstance(jobs, dict) or not isinstance(jobs.get("jobs"), list):
        raise ZenError("ZEN_INVALID_RESPONSE")
    assigned = set()
    for job in jobs["jobs"]:
        if not isinstance(job, dict) or type(job.get("enabled")) is not bool:
            raise ZenError("ZEN_INVALID_RESPONSE")
        if not job["enabled"]:
            continue
        cnpj = job.get("companyCnpj")
        if job.get("source") != "ZEN_EMPRESA" or not isinstance(cnpj, str) or not re.fullmatch(r"[0-9]{14}", cnpj):
            raise ZenError("ZEN_INVALID_RESPONSE")
        assigned.add(cnpj)
    checked = failed = 0
    blocked = None
    for cnpj in sorted(assigned):
        if should_stop and should_stop():
            break
        code = blocked
        if code is None:
            try:
                lookup_company(origin, token, cnpj)
            except ZenError as error:
                code = error.code
                if code in ("ZEN_UNAUTHORIZED", "ZEN_RATE_LIMIT"):
                    # This credential cannot make further requests during the current cycle.
                    blocked = code
        ok = code is None
        report(cnpj, "ZEN_EMPRESA", ok, code or "ZEN_COMPANY_VERIFIED", int(ok))
        checked += 1
        if not ok:
            failed += 1
    return {"checked": checked, "failed": failed}
