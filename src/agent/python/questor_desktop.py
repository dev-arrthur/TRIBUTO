"""Local read-only Questor Desktop/nWeb client. No third-party dependencies."""
import base64
import hashlib
import http.client
import ipaddress
import json
import os
import re
import socket
import threading
import time
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from urllib.parse import urlencode, urlsplit

MODELS = {"NFE": "55", "NFCE": "65", "CTE": "57", "NFSE": None}
STATUSES = {"active", "cancelled", "substituted", "unknown"}
FIELDS = {"integrationRecordId", "documentKey", "providerDocumentId", "number", "issuedAt",
          "competence", "providerCnpj", "recipientCnpj", "intermediaryCnpj", "amount", "amountCents",
          "status", "municipalityCode"}
CTE_PARTIES = {"freightPayerCnpj", "senderCnpj", "dispatcherCnpj", "receiverCnpj"}
ACTION = r"[A-Za-z][A-Za-z0-9_.]{0,159}"
COLUMN = r"[A-Za-z_][A-Za-z0-9_.]{0,127}"
UTC = timezone.utc
CONFIG = "QUESTOR_DESKTOP_CONFIGURATION"
INVALID = "QUESTOR_DESKTOP_INVALID_RESPONSE"
DOC = "QUESTOR_DESKTOP_INVALID_DOCUMENT"
SCOPE = "QUESTOR_DESKTOP_SCOPE_UNVERIFIED"
CURSOR = "QUESTOR_DESKTOP_INVALID_CURSOR"
ROUTES = {"menus": "/TnWebDMMenus/Pegar", "schema": "/TnWebDMDadosObjetos/Pegar", "query": "/TnWebDMConsulta/Pegar"}


class QuestorError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__("Coleta Questor: " + code)


def check(ok, code=CONFIG):
    if not ok:
        raise QuestorError(code)


def matches(pattern, value):
    return isinstance(value, str) and bool(re.fullmatch(pattern, value, flags=re.ASCII))


def integer(value, minimum=0, maximum=9007199254740991):
    return type(value) is int and minimum <= value <= maximum


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def digest(value):
    return hashlib.sha256(compact(value)).hexdigest()


def utc_stamp(instant=None):
    return (instant or datetime.now(UTC)).astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_stamp(value, fmt="iso"):
    try:
        if fmt != "iso":
            pattern = "%d/%m/%Y" if fmt == "br-date" else "%d/%m/%Y %H:%M:%S"
            stamp = datetime.strptime(value.strip().replace("T", " "), pattern)
            value = stamp.isoformat(timespec="seconds") + "-03:00"
        check(matches(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)", value), DOC)
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (ValueError, TypeError, OverflowError, AttributeError):
        raise QuestorError(DOC) from None


def amount(value, separator, is_cents):
    if is_cents:
        check(isinstance(value, (str, int)) and not isinstance(value, bool) and matches(r"\d{1,16}", str(value)), DOC)
        result = int(value)
    else:
        if type(value) in (int, float, Decimal):
            separator = "."
        check(type(value) in (str, int, float, Decimal), DOC)
        raw = re.sub(r"^R\$\s*", "", str(value).strip())
        pattern = r"(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?" if separator == "," else r"\d+(?:\.\d{1,2})?"
        check(len(raw) <= 35 and matches(pattern, raw), DOC)
        result = int(Decimal(raw.replace(".", "").replace(",", ".") if separator == "," else raw) * 100)
    check(integer(result), DOC)
    return result


def text_value(value):
    if value is None or value == "":
        return None
    check(type(value) in (str, int, float, Decimal, bool), DOC)
    if type(value) is bool:
        return "true" if value else "false"
    return str(value).strip()


def validate_document(doc, job):
    check(isinstance(doc, dict) and "documentKey" in doc, DOC)
    key = doc.get("documentKey")
    source, company = job["source"], job["companyCnpj"]
    freight_fields = CTE_PARTIES if job.get("provider") == "zen_legacy" and source == "CTE" else set()
    check(doc.keys() <= ((FIELDS - {"amount"}) | {"eventType"} | freight_fields), DOC)
    for name in ("integrationRecordId", "providerDocumentId"):
        if name == "integrationRecordId" or name in doc:
            value = doc.get(name)
            check(matches(r"[^\x00-\x1f\x7f]{1,160}", value) and value == value.strip(), DOC)
    issuer = doc.get("providerCnpj")
    if key is None:
        check(source == "NFSE" and doc.get("providerDocumentId") and matches(r"\d{14}", issuer)
              and matches(r"\d{7}", doc.get("municipalityCode")), DOC)
    else:
        check(matches(r"\d{50}" if source == "NFSE" else r"\d{44}", key), DOC)
        if source != "NFSE":
            check(key[20:22] == MODELS[source], DOC)
    if job.get("provider") == "zen_legacy" and doc.get("eventType") == "cancelled":
        fields = {"integrationRecordId", "documentKey", "providerDocumentId", "eventType", "status"}
        if key is None:
            fields.update(("providerCnpj", "municipalityCode"))
        check(doc.keys() <= fields and doc.get("status") == "cancelled", DOC)
        return doc
    check(doc.get("eventType") == "issued" and doc.get("status") in STATUSES, DOC)
    if source != "NFSE":
        check(isinstance(issuer, str) and key[6:20] == issuer.zfill(14), DOC)
    check(matches(r"\d{1,30}", doc.get("number")) and matches(r"\d{4}-(0[1-9]|1[012])", doc.get("competence")), DOC)
    parties = [doc.get(name) for name in ("providerCnpj", "recipientCnpj", "intermediaryCnpj")]
    check(all(x is None or matches(r"(?:\d{11}|\d{14})", x) for x in parties), DOC)
    freight = [doc[name] for name in freight_fields if name in doc]
    check(all(matches(r"(?:\d{11}|\d{14})", x) for x in freight), DOC)
    parties.extend(freight)
    check(company in parties and (source == "NFSE" or "intermediaryCnpj" not in doc), SCOPE)
    check(integer(doc.get("amountCents")) and (doc.get("municipalityCode") is None or matches(r"\d{7}", doc["municipalityCode"])), DOC)
    parse_stamp(doc.get("issuedAt"))
    return doc


def map_document(values, query, job):
    data = {k: values[v] for k, v in query["fields"].items()}
    def get(name):
        return text_value(data.get(name))
    def party(name):
        raw = get(name)
        return re.sub(r"[./-]", "", raw) if raw else None
    key, local = get("documentKey"), get("providerDocumentId")
    issued = parse_stamp(get("issuedAt"), query.get("issuedAtFormat", "iso"))
    amount_cents = "amountCents" in data
    record = {"integrationRecordId": get("integrationRecordId") or key or local,
              "documentKey": key, "number": get("number"), "issuedAt": utc_stamp(issued),
              "competence": get("competence") or issued.strftime("%Y-%m"),
              "providerCnpj": party("providerCnpj"), "recipientCnpj": party("recipientCnpj"),
              "amountCents": amount(data.get("amountCents" if amount_cents else "amount"), query.get("decimalSeparator", ","), amount_cents),
              "status": query["statusLookup"].get(get("status"), "unknown"),
              "municipalityCode": get("municipalityCode"), "eventType": "issued"}
    if local:
        record["providerDocumentId"] = local
    if party("intermediaryCnpj"):
        record["intermediaryCnpj"] = party("intermediaryCnpj")
    return validate_document(record, job)


def validate_query(raw):
    check(isinstance(raw, dict))
    query = dict(raw)
    check(query.get("source") in MODELS and matches(ACTION, query.get("action")) and matches(COLUMN, query.get("companyFilter")))
    fields = query.get("fields")
    check(isinstance(fields, dict) and {"providerCnpj", "number", "issuedAt"} <= fields.keys() <= FIELDS
          and bool({"amountCents", "amount"} & fields.keys()) and all(matches(COLUMN, v) for v in fields.values()))
    check("documentKey" in fields or (query["source"] == "NFSE" and {"providerDocumentId", "municipalityCode"} <= fields.keys()))
    filters = query.get("filters", {})
    check(isinstance(filters, dict) and query["companyFilter"] not in filters and all(
        matches(COLUMN, k) and type(v) in (str, int, float, bool) and len(str(v)) <= 512 for k, v in filters.items()))
    check(query.get("issuedAtFormat", "iso") in ("iso", "br-date", "br-datetime")
          and query.get("decimalSeparator", ",") in (",", ".") and integer(query.get("orderBy", 1), 1, 1000))
    statuses = query.get("statusValues", {})
    check(isinstance(statuses, dict) and statuses.keys() <= STATUSES)
    lookup = {}
    for status, values in statuses.items():
        check(isinstance(values, list) and len(values) <= 30)
        for value in values:
            check(type(value) in (str, int, bool, float))
            label = text_value(value)
            check(label is not None and label not in lookup)
            lookup[label] = status
    query["statusLookup"] = lookup
    return query


def menu_entries(response):
    stack = [(item, 0) for item in (response if isinstance(response, list) else [response])]
    items, count = [], 0
    while stack:
        item, depth = stack.pop()
        count += 1
        check(isinstance(item, dict) and count <= 50000 and depth < 25, INVALID)
        if item.get("Name"):
            name = item["Name"]
            check(matches(ACTION, name), INVALID)
            label = item.get("Text") or item.get("Caption") or name
            items.append({"name": name, "label": re.sub(r"[\x00-\x1f\x7f]", "", str(label))[:240]})
        children = item.get("Childs", [])
        check(isinstance(children, list), INVALID)
        stack.extend((child, depth + 1) for child in reversed(children))
    return items


def schema_fields(schema):
    safe = {}
    def walk(value, depth):
        if depth > 8:
            return
        if isinstance(value, list):
            for item in value[:1000]:
                walk(item, depth + 1)
        elif isinstance(value, dict):
            if matches(COLUMN, value.get("Name")):
                safe[value["Name"]] = {"name": value["Name"]}
                if type(value.get("Required")) is bool:
                    safe[value["Name"]]["required"] = value["Required"]
            for key, child in value.items():
                if key not in {"Value", "Default", "DefaultValue", "aaData", "Rows"}:
                    walk(child, depth + 1)
    walk(schema if isinstance(schema, list) else schema.get("Fields", []), 0)
    return list(safe.values())


def decode_cursor(raw, query_hash):
    if raw is None:
        return {"offset": 0}
    check(matches(r"[A-Za-z0-9_-]{1,2048}", raw), CURSOR)
    try:
        value = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode())
    except (ValueError, UnicodeError):
        raise QuestorError(CURSOR) from None
    check(isinstance(value, dict) and value.get("v") == 1 and matches(r"[a-f0-9]{64}", value.get("query"))
          and integer(value.get("offset")), CURSOR)
    if value["query"] != query_hash or value.get("complete") is True:
        return {"offset": 0}
    check(integer(value.get("total")) and matches(r"[0-9a-f]{64}", value.get("last"))
          and matches(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", value.get("scanId")), CURSOR)
    return value


class Desktop:
    def __init__(self, config, env=None):
        check(isinstance(config, dict) and isinstance(config.get("baseUrl"), str))
        try:
            url = urlsplit(config["baseUrl"])
            port, hostname = url.port, url.hostname
        except ValueError:
            raise QuestorError(CONFIG) from None
        check(url.scheme in ("http", "https") and hostname and url.path in ("", "/")
              and not (url.username or url.password or url.query or url.fragment))
        loopback = hostname in ("localhost", "127.0.0.1", "::1")
        private = False
        try:
            ip = ipaddress.ip_address(hostname)
            private = any(ip in ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))
        except ValueError:
            pass
        check(url.scheme == "https" or loopback or (config.get("allowPrivateHttp") is True and private))
        key = config.get("tokenEnv", "QUESTOR_DESKTOP_TOKEN")
        check((key is None and loopback) or matches(r"[A-Z_][A-Z0-9_]{0,79}", key))
        self.token = None if key is None else (os.environ if env is None else env).get(key)
        check(key is None or matches(r"[^\r\n\x00]{1,2048}", self.token), "QUESTOR_DESKTOP_NOT_CONFIGURED")
        self.scheme, self.host, self.port = url.scheme, hostname, port
        self.page_size = config.get("pageSize", 100)
        timeout = config.get("timeoutMs", 20000)
        check(integer(self.page_size, 1, 100) and integer(timeout, 100, 60000))
        self.timeout = timeout / 1000
        queries = config.get("queries", [])
        check(isinstance(queries, list) and len(queries) <= 16)
        self.queries = {query["source"]: query for query in map(validate_query, queries)}
        check(len(self.queries) == len(queries))
        self.discovered_at = None

    def _request(self, kind, parameters, filters=None):
        params = dict(parameters)
        if self.token:
            params["TokenApi"] = self.token
        body = compact({"Filter": filters or {}})
        connection_type = http.client.HTTPSConnection if self.scheme == "https" else http.client.HTTPConnection
        conn = connection_type(self.host, self.port, timeout=self.timeout)
        expired = threading.Event()
        def expire():
            expired.set()
            sock = conn.sock
            if sock is not None:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

        timer = threading.Timer(self.timeout, expire)
        timer.daemon = True
        timer.start()
        try:
            conn.connect()
            check(not expired.is_set(), "QUESTOR_DESKTOP_TIMEOUT")
            conn.request("GET", ROUTES[kind] + "?" + urlencode(params), body=body,
                         headers={"Content-Type": "application/json", "Accept": "application/json"})
            response = conn.getresponse()
            if response.status != 200:
                raise QuestorError({401: "QUESTOR_DESKTOP_ACCESS_DENIED", 403: "QUESTOR_DESKTOP_ACCESS_DENIED",
                                    429: "QUESTOR_DESKTOP_RATE_LIMITED"}.get(response.status, "QUESTOR_DESKTOP_UNAVAILABLE"))
            check(response.headers.get_content_type() == "application/json", INVALID)
            # HTTP/1.0 responses may have transferred the socket out of the connection;
            # read1 and a wall-clock deadline also bound a slow, trickling response.
            chunks = bytearray()
            while len(chunks) <= 8_000_000:
                check(not expired.is_set(), "QUESTOR_DESKTOP_TIMEOUT")
                chunk = response.read1(min(64_000, 8_000_001 - len(chunks)))
                if not chunk:
                    break
                chunks.extend(chunk)
            raw = chunks
            check(not expired.is_set(), "QUESTOR_DESKTOP_TIMEOUT")
            check(len(raw) <= 8_000_000, "QUESTOR_DESKTOP_RESPONSE_TOO_LARGE")
            return json.loads(raw.decode("utf-8-sig"), parse_float=Decimal)
        except (socket.timeout, TimeoutError):
            raise QuestorError("QUESTOR_DESKTOP_TIMEOUT") from None
        except (ValueError, RecursionError, UnicodeError):
            raise QuestorError(INVALID) from None
        except (OSError, http.client.HTTPException):
            code = "QUESTOR_DESKTOP_TIMEOUT" if expired.is_set() else "QUESTOR_DESKTOP_UNAVAILABLE"
            raise QuestorError(code) from None
        finally:
            timer.cancel()
            conn.close()

    def discover(self, actions=()):
        check(isinstance(actions, (list,tuple)) and len(actions) <= 16 and all(matches(ACTION, name) for name in actions))
        menus = [dict(entry, type=kind) for kind in (2,6)
                 for entry in menu_entries(self._request("menus", {"_ATipo": kind}))]
        names = {entry["name"] for entry in menus}
        selected = {q["action"]: q["source"] for q in self.queries.values()}
        for name in actions:
            selected.setdefault(name, None)
        queries = []
        for name, source in selected.items():
            check(name in names, "QUESTOR_DESKTOP_ACTION_NOT_FOUND")
            schema = self._request("schema", {"_AActionName": name})
            check(isinstance(schema, (list,dict)) and not (isinstance(schema,dict) and schema.get("TipoObjeto") == "ntoProcesso"),
                  "QUESTOR_DESKTOP_ACTION_NOT_READ_ONLY")
            entry = {"action": name, "parameters": schema_fields(schema)}
            if source:
                entry["source"] = source
            queries.append(entry)
        self.discovered_at = time.monotonic()
        return {"provider":"desktop", "actions":menus, "queries":queries}

    def read_page(self, job):
        check(isinstance(job, dict) and matches(r"\d{14}", job.get("companyCnpj")) and job.get("source") in MODELS, SCOPE)
        query = self.queries.get(job["source"])
        check(query, "QUESTOR_DESKTOP_QUERY_NOT_CONFIGURED")
        if self.discovered_at is None or time.monotonic() - self.discovered_at > 300:
            self.discover()
        filters = {**query.get("filters", {}), query["companyFilter"]: job["companyCnpj"]}
        # Keep Node's query signature/order for server cursors shared with previous versions.
        signature = {"action":query["action"], "filters":filters, "fields":query["fields"]}
        if "statusValues" in query:
            signature["statusValues"] = query["statusValues"]
        signature.update(issuedAtFormat=query.get("issuedAtFormat", "iso"), decimalSeparator=query.get("decimalSeparator", ","),
                         orderBy=query.get("orderBy", 1))
        query_hash = digest(signature)
        position = decode_cursor(job.get("cursor"), query_hash)
        offset = position["offset"]
        overlap = int(offset > 0)
        result = self._request("query", {"_AActionName":query["action"], "_AiDisplayStart":offset-overlap,
                               "_AiDisplayLength":self.page_size+overlap, "_AOrderBy":signature["orderBy"], "_AsEcho":"Desc"}, filters)
        check(isinstance(result, dict) and not result.get("Message"), INVALID)
        columns, rows, total = (result.get(k) for k in ("aoColumns", "aaData", "iTotalDisplayRecords"))
        check(isinstance(columns, list) and all(isinstance(c,str) for c in columns) and len(columns) == len(set(columns))
              and set(query["fields"].values()) <= set(columns), "QUESTOR_DESKTOP_COLUMNS_CHANGED")
        check(integer(total) and isinstance(rows, list) and len(rows) <= self.page_size + overlap and
              all(isinstance(row, list) and len(row) == len(columns) for row in rows), INVALID)
        if "total" in position and position["total"] != total:
            return self.read_page({**job, "cursor":None})
        check(offset - overlap + len(rows) <= total and (offset >= total or len(rows) > overlap), "QUESTOR_DESKTOP_INCOMPLETE_PAGE")
        docs = [map_document(dict(zip(columns,row)), query, job) for row in rows]
        ids = [digest([doc["integrationRecordId"], doc["documentKey"], doc.get("providerDocumentId")]) for doc in docs]
        check(len(ids) == len(set(ids)) and len({doc["integrationRecordId"] for doc in docs}) == len(docs), "QUESTOR_DESKTOP_SOURCE_CHANGED")
        if overlap and (not ids or ids[0] != position["last"]):
            return self.read_page({**job, "cursor":None})
        docs = docs[overlap:]
        complete = offset + len(docs) == total
        stamp = utc_stamp()
        after = {"v":1, "query":query_hash, "offset":0 if complete else offset+len(docs), "total":total,
                 "scanId":position.get("scanId") or str(uuid.uuid4()), "observedAt":stamp, "complete":complete}
        if docs:
            after["last"] = ids[-1]
        return {"documents":docs, "cursorAfter":base64.urlsafe_b64encode(compact(after)).decode().rstrip("="),
                "complete":complete, "observedAt":stamp, "total":total, "hasMore":not complete}
