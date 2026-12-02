"""Leituras paginadas de Q-Drive na API v1 do Questor ZEN antigo."""
import base64
from collections import deque
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import http.client
from io import BytesIO
import json
import logging
from pathlib import PurePosixPath
import re
import socket
import ssl
import threading
import time
import unicodedata
from urllib.parse import quote, urlsplit
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from zen_legacy import validate_origin, validate_token, ZenLegacyError
from zen_fiscal_docs import ZenFiscalDocumentError, normalize_qdrive_document
from zen_fiscal_review import Review, ReviewDelay

ROUTES = {"NFE": "obternfeporfiltro", "NFCE": "obternfceporfiltro", "CTE": "obtercteporfiltro", "NFSE": "nfse/filter"}
XML_ROUTE = "obterxmlporids"
PAGE = 20
EARLIEST = date(2000, 1, 1)
MAX_XML = 8 * 1024 * 1024
INVALID = "ZEN_FISCAL_INVALID_RESPONSE"
PARTIAL = "ZEN_FISCAL_INCOMPLETE_PAGE"
CURSOR = "ZEN_FISCAL_INVALID_CURSOR"
SCOPE = "ZEN_FISCAL_SCOPE_MISMATCH"
SCOPE_ERRORS = {SCOPE, "ZEN_LEGACY_FISCAL_SCOPE_MISMATCH"}
FILE_ID = re.compile(r"[A-Za-z0-9_.:-]{1,160}")
DIGEST = re.compile(r"[0-9a-f]{32}")


def _require(condition, code=INVALID):
    if not condition:
        raise ZenLegacyError(code)


def _fingerprint(value):
    data = json.dumps(value, ensure_ascii=True, separators=(",", ":")).encode("ascii")
    return hashlib.sha256(data).hexdigest()[:32]


def _published_cnpj(value):
    if isinstance(value, str) and re.fullmatch(r"(?:[0-9]{14}|[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2})", value):
        return re.sub(r"[./-]", "", value)
    return None


def _known_range_limit(raw):
    # Um erro genérico de validação ou autenticação nunca reduz o intervalo da consulta.
    words = unicodedata.normalize("NFKD", raw.decode("utf-8", errors="ignore").lower())
    text = "".join(c for c in words if not unicodedata.combining(c))
    return bool(re.search(r"(?:periodo|intervalo|date range|period).{0,100}?"
                          r"(?:maxim|exced|limite|maior|too long|exceed|cannot exceed|ate [0-9]+ dias)|"
                          r"(?:maxim|limite|limit).{0,70}?(?:dias|days|meses|months|periodo|date range)", text, re.S))


def _xml_bytes(raw):
    if not raw.startswith(b"PK"):
        return raw
    try:
        with ZipFile(BytesIO(raw)) as archive:
            files = [info for info in archive.infolist() if not info.is_dir()]
            _require(len(files) == 1, INVALID)
            entry = files[0]
            name = PurePosixPath(entry.filename)
            _require(name.suffix.lower() == ".xml" and not name.is_absolute() and ".." not in name.parts
                     and not entry.flag_bits & 1 and 0 < entry.file_size <= MAX_XML, INVALID)
            with archive.open(entry) as source:
                result = source.read(MAX_XML + 1)
                _require(0 < len(result) <= MAX_XML and len(result) == entry.file_size, INVALID)
                return result
    except (BadZipFile, OSError, EOFError, RuntimeError, NotImplementedError):
        raise ZenLegacyError(INVALID) from None


class _Transport:
    def __init__(self, origin, token):
        self.origin = urlsplit(origin)
        self.quoted_token = quote(token, safe="")

    def post(self, route, fields):
        _require(route in ROUTES.values() or route == XML_ROUTE)
        file_request = route == XML_ROUTE
        conn = http.client.HTTPSConnection(self.origin.hostname, self.origin.port or 443,
                                           timeout=10, context=ssl.create_default_context())
        sock = None
        expired = threading.Event()

        def expire():
            expired.set()
            if sock is not None:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

        timer = threading.Timer(30, expire)
        timer.daemon = True
        timer.start()
        try:
            conn.connect()
            sock = conn.sock
            _require(not expired.is_set(), "ZEN_LEGACY_API_UNAVAILABLE")
            path = "/api/v1/" + self.quoted_token + "/" + route
            headers = {"Content-Type": "application/json", "Accept-Encoding": "identity",
                       "Accept": "application/xml, text/xml, application/zip, application/octet-stream" if file_request else "application/json"}
            # As consultas do Q-Drive documentam a chave no caminho, sem outro cabeçalho de autenticação.
            conn.request("POST", path, body=json.dumps(fields, separators=(",", ":")).encode("ascii"), headers=headers)
            response = conn.getresponse()
            if response.status != 200:
                if not file_request and response.status in (400, 413, 422, 500) and _known_range_limit(response.read1(4096)):
                    raise ZenLegacyError("ZEN_FISCAL_RANGE_LIMIT")
                codes = {401: "ZEN_LEGACY_UNAUTHORIZED", 403: "ZEN_LEGACY_FORBIDDEN", 429: "ZEN_LEGACY_RATE_LIMIT"}
                if file_request and response.status == 404:
                    raise ZenLegacyError("ZEN_FISCAL_XML_NOT_FOUND")
                raise ZenLegacyError(codes.get(response.status, "ZEN_LEGACY_API_UNAVAILABLE"))
            content_type = response.headers.get_content_type()
            if file_request:
                _require(content_type in {"application/xml", "text/xml", "application/zip", "application/x-zip-compressed", "application/octet-stream"}
                         or content_type.endswith("+xml"))
            else:
                _require(content_type == "application/json")
            limit = MAX_XML if file_request else 2 * 1024 * 1024
            buf = bytearray()
            while len(buf) <= limit and not expired.is_set():
                chunk = response.read1(min(65536, limit - len(buf) + 1))
                if not chunk:
                    break
                buf.extend(chunk)
            _require(not expired.is_set(), "ZEN_LEGACY_API_UNAVAILABLE")
            _require(0 < len(buf) <= limit)
            if file_request:
                return _xml_bytes(bytes(buf))
            parsed = json.loads(buf.decode("utf-8-sig"), parse_float=Decimal)
            if (isinstance(parsed, dict) and not ("items" in parsed or "Items" in parsed)
                    and _known_range_limit(bytes(buf[:4096]))):
                raise ZenLegacyError("ZEN_FISCAL_RANGE_LIMIT")
            return parsed
        except (ValueError, UnicodeError, RecursionError):
            raise ZenLegacyError(INVALID) from None
        except (OSError, http.client.HTTPException):
            raise ZenLegacyError("ZEN_LEGACY_API_UNAVAILABLE") from None
        finally:
            timer.cancel()
            conn.close()


def _scan(scope, office, today, prior=None):
    last_full = date.fromisoformat(prior["fullAt"]) if prior and prior["fullAt"] else None
    history = last_full is None or today - last_full >= timedelta(days=7)
    low = EARLIEST if history else max(EARLIEST, min(today, date.fromisoformat(prior["through"])) - timedelta(days=30))
    return {"v": 1, "scope": scope, "office": office, "scan": uuid4().hex, "history": history, "floor": low.isoformat(),
            "through": today.isoformat(), "end": today.isoformat(), "span": 0, "offset": 0,
            "anchorSize": 0, "expectedTotal": 0, "seen": [], "fullAt": last_full.isoformat() if last_full else None, "done": False}


def _encode(cursor):
    # Pacotes 1.3 devem recusar uma posição com pendências que não sabem conservar.
    prefix = "zf2." if cursor.get("pending") or cursor.get("reviewPass") else "zf1."
    data = json.dumps(cursor, separators=(",", ":")).encode("ascii")
    return prefix + base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _decode(raw, scope):
    try:
        _require(isinstance(raw, str) and len(raw) <= 4096 and re.fullmatch(r"zf[12]\.[A-Za-z0-9_-]+", raw), CURSOR)
        data = raw[4:] + "=" * (-len(raw[4:]) % 4)
        cursor = json.loads(base64.b64decode(data, altchars=b"-_", validate=True))
        _require(isinstance(cursor, dict) and cursor["v"] == 1 and cursor["scope"] == scope
                 and DIGEST.fullmatch(cursor["office"]) and DIGEST.fullmatch(cursor["scan"]) and type(cursor["history"]) is bool and type(cursor["done"]) is bool, CURSOR)
        low, end, high = (date.fromisoformat(cursor[k]) for k in ("floor", "end", "through"))
        _require(EARLIEST <= low <= end <= high and (not cursor["history"] or low == EARLIEST or cursor.get("reviewPass") is True), CURSOR)
        _require(type(cursor.get("reviewPass", False)) is bool and type(cursor.get("notBefore", 0)) is int, CURSOR)
        _require(type(cursor.get("scopeGap", False)) is bool, CURSOR)
        _require(not cursor["done"] or not (cursor.get("pending") or cursor.get("reviewPass")), CURSOR)
        if cursor.get("lastReviewSweep"):
            _require(EARLIEST <= date.fromisoformat(cursor["lastReviewSweep"]), CURSOR)
        if cursor["fullAt"] is not None:
            _require(EARLIEST <= date.fromisoformat(cursor["fullAt"]), CURSOR)
        _require(type(cursor["offset"]) is int and 0 <= cursor["offset"] <= 9007199254740991
                 and type(cursor["span"]) is int and 0 <= cursor["span"] <= 366
                 and type(cursor["anchorSize"]) is int and 0 <= cursor["anchorSize"] <= min(PAGE, cursor["offset"])
                 and type(cursor["expectedTotal"]) is int and cursor["expectedTotal"] >= 0, CURSOR)
        seen = cursor["seen"]
        _require(isinstance(seen, list) and len(seen) <= 16 and all(isinstance(s, str) and DIGEST.fullmatch(s) for s in seen)
                 and bool(seen) == bool(cursor["anchorSize"]) == bool(cursor["offset"]), CURSOR)
        return cursor
    except (ValueError, TypeError, KeyError, RecursionError):
        raise ZenLegacyError(CURSOR) from None


def _window(cursor):
    end = date.fromisoformat(cursor["end"])
    lower = date.fromisoformat(cursor["floor"])
    start = end - timedelta(days=cursor["span"] - 1) if cursor["span"] else date(end.year, 1, 1)
    return max(start, lower), end


def _reset_page(cursor):
    cursor.update(offset=0, anchorSize=0, expectedTotal=0, seen=[])


def _page_payload(source, company, start, end, offset):
    args = {"Client": [company], "DateEmissionStart": start.strftime("%d/%m/%Y"),
            "DateEmissionEnd": end.strftime("%d/%m/%Y"), "Take": PAGE, "Skip": offset, "Json": True}
    if source == "NFSE":
        return {**args, "FileNfseXmlType": 0}
    return {"search": {**args, "Type": 2}}


def _read_rows(response, offset):
    _require(isinstance(response, dict))
    rows = response.get("items", response.get("Items"))
    meta = response.get("metaData", response.get("MetaData"))
    _require(isinstance(rows, list) and len(rows) <= PAGE and isinstance(meta, dict))
    ids = []
    for row in rows:
        key = row.get("Id") if isinstance(row, dict) else None
        _require(isinstance(key, str) and FILE_ID.fullmatch(key))
        ids.append(key)
    _require(len(ids) == len(set(ids)), PARTIAL)
    total, more = meta.get("TotalItemCount"), meta.get("HasNextPage")
    _require(type(total) is int and total >= 0 and type(more) is bool)
    after = offset + len(rows)
    if not rows:
        _require(not more and total <= offset and (meta.get("IsLastPage") is True or (total == 0 and meta.get("PageCount") == 0)), PARTIAL)
        return rows, ids, True, total
    # Uma resposta oficial de NF-e traz um item e total zero. Confirme o fim
    # com nova consulta na posição seguinte quando a contagem for incoerente.
    # Uma página cheia pode ser um teto da listagem mesmo quando o total coincide.
    # Confirme a posição seguinte antes de avançar para outro período.
    last = (len(rows) < PAGE and not more and total == after and meta.get("PageSize") == PAGE
            and meta.get("FirstItemOnPage") == offset + 1 and meta.get("LastItemOnPage") == after
            and meta.get("IsLastPage") is True)
    return rows, ids, last, total


def _row_scope(source, company, row, start, end):
    # Alguns papéis municipais e de transporte só aparecem no XML obtido
    # pelo filtro do CNPJ. A emissão só sai da memória após comprovar o vínculo.
    clients = [row[k] for k in ("CnpjClient", "CnjpClient") if row.get(k) not in (None, "")]
    _require(all(_published_cnpj(cnpj) == company for cnpj in clients), SCOPE)
    if source == "NFSE":
        direct = company in {_published_cnpj(row.get("TakerCPFCNPJ")), _published_cnpj(row.get("ProviderCPFCNPJ"))}
        _require(clients or direct or row.get("XmlStandardFileId") or row.get("XmlOriginalFileId"), SCOPE)
        value = row.get("EmissionDate")
    else:
        direct = any(_published_cnpj(row.get(k)) == company for k in ("CnpjIssuer", "CnjpIssuer", "CnpjRecipient", "CnjpRecipient"))
        key = row.get("Key")
        named_in_key = isinstance(key, str) and len(key) == 44 and key[6:20] == company
        _require(clients or direct or (row.get("File") and (source == "CTE" or named_in_key)), SCOPE)
        direct = direct or named_in_key
        value = row.get("DateEmission")
    try:
        _require(isinstance(value, str))
        if re.fullmatch(r"[0-9]{2}/[0-9]{2}/[0-9]{4}", value):
            emitted = datetime.strptime(value, "%d/%m/%Y").date()
        else:
            _require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:[T ].+)?", value))
            emitted = date.fromisoformat(value[:10])
        _require(start <= emitted <= end, SCOPE)
    except ValueError:
        raise ZenLegacyError(INVALID) from None
    return emitted, bool(clients), direct


class ZenFiscal:
    def __init__(self, origin, token, *, archive_xml=None, cached_xml=None, should_stop=None, today=None, state_directory=None, clock=time.time):
        origin = validate_origin(origin)
        self.origin = origin
        self.state_directory = state_directory
        self.clock = clock
        self.transport = _Transport(origin, validate_token(token))
        self.archive_xml = archive_xml
        self.cached_xml = cached_xml
        self.should_stop = should_stop or (lambda: False)
        self.today = today or (lambda: datetime.now(timezone(timedelta(hours=-3))).date())

    def _active(self):
        _require(not self.should_stop(), "ZEN_FISCAL_INTERRUPTED")

    def _list(self, source, company, start, end, offset):
        self._active()
        return _read_rows(self.transport.post(ROUTES[source], _page_payload(source, company, start, end, offset)), offset)

    def fetch_xml(self, file_id):
        self._active()
        _require(isinstance(file_id, str) and FILE_ID.fullmatch(file_id))
        return self.transport.post(XML_ROUTE, {"fileIds": [file_id]})

    def _documents(self, company, source, row):
        refs = [row.get(key) for key in (("XmlOriginalFileId", "XmlStandardFileId") if source == "NFSE" else ("File",))]
        cached = {}

        def load_xml(file_id):
            _require(file_id in refs, SCOPE)
            if file_id not in cached:
                self._active()
                local = self.cached_xml(company, source, file_id) if self.cached_xml else None
                cached[file_id] = local if local is not None else self.fetch_xml(file_id)
            return cached[file_id]

        unavailable = False
        try:
            docs = normalize_qdrive_document(source, company, row, load_xml)
        except ZenLegacyError as error:
            # Sem XML de um cancelamento, só a linha que comprovar sozinha todos os
            # dados obrigatórios e a participação pode ser sincronizada.
            if error.code != "ZEN_FISCAL_XML_NOT_FOUND" or source == "NFSE" or str(row.get("Canceled")).lower() != "true":
                raise
            docs = normalize_qdrive_document(source, company, row, None)
            unavailable = True
        _require(isinstance(docs, list) and docs and docs[0]["integrationRecordId"])
        if self.archive_xml:
            # O último XML solicitado foi o formato reconhecido pelo normalizador.
            file_id = next(reversed(cached), None) if cached else next((r for r in refs if r), None)
            if file_id and not unavailable:
                try:
                    raw = load_xml(file_id)
                except ZenLegacyError as exc:
                    cancelled = any(doc.get("status") == "cancelled" for doc in docs)
                    if exc.code != "ZEN_FISCAL_XML_NOT_FOUND" or not cancelled:
                        raise
                else:
                    self._active()
                    self.archive_xml(company, source, docs[0], raw, {**row, "_downloadedFileId": file_id})
                    return docs
            logging.getLogger("tributo").warning("XML de emissão indisponível no Q-Drive (%s, ZEN_FISCAL_XML_UNAVAILABLE).", source)
        return docs

    def read_page(self, job):
        _require(isinstance(job, dict), SCOPE)
        company, source = job.get("companyCnpj"), job.get("source")
        _require(job.get("provider") == "zen_legacy" and isinstance(source, str) and source in ROUTES and _published_cnpj(company) == company and company, SCOPE)
        today = self.today()
        scope = _fingerprint([company, source])
        office = _fingerprint(self.origin)
        cursor = _decode(job["cursor"], scope) if job.get("cursor") is not None else None
        if cursor is None or cursor["office"] != office:
            cursor = _scan(scope, office, today)
        elif cursor["done"]:
            cursor = _scan(scope, office, today, cursor)
        review = Review(office, scope, self.state_directory)
        pending = review.read(cursor)
        review.prune(cursor.get("pending"))
        not_before = cursor.pop("notBefore", 0)
        if not_before > self.clock():
            raise ReviewDelay(not_before)
        while True:
            start, end = _window(cursor)
            try:
                offset = cursor["offset"]
                previous_ids = []
                if offset:
                    anchor_size = cursor["anchorSize"]
                    _, anchor_ids, _, current_total = self._list(source, company, start, end, offset - anchor_size)
                    # Compare apenas os IDs já confirmados. Se uma página antes parcial
                    # cresceu por acréscimos, os novos IDs começam no offset atual.
                    previous_ids = anchor_ids[:anchor_size]
                    if (_fingerprint(previous_ids) != cursor["seen"][-1]
                            or current_total < cursor["expectedTotal"]):
                        _reset_page(cursor)
                        offset = 0
                        previous_ids = []
                rows, ids, last, total = self._list(source, company, start, end, offset)
                if cursor["expectedTotal"]:
                    _require(total >= cursor["expectedTotal"], PARTIAL)
                digest = _fingerprint(ids)
                if ids:
                    _require(digest not in cursor["seen"] and not set(ids).intersection(previous_ids), PARTIAL)
                break
            except ZenLegacyError as exc:
                # Quando o Q-Drive repete uma página cheia ou perde a continuação,
                # releia o mesmo intervalo em partes menores, sem pular datas.
                pagination_blocked = exc.code == PARTIAL and cursor["anchorSize"] == PAGE
                if start == end or not (pagination_blocked or exc.code == "ZEN_FISCAL_RANGE_LIMIT"):
                    raise
                cursor["span"] = max(1, ((end - start).days + 1) // 2)
                _reset_page(cursor)

        docs = []
        issues = []
        all_rows_confirm_client = True
        unproven_scope_failed = False
        for row in rows:
            self._active()
            bounds = [start.isoformat(), end.isoformat()]
            key = _fingerprint(row["Id"])
            try:
                emitted, confirms_client, lists_party = _row_scope(source, company, row, start, end)
                all_rows_confirm_client = all_rows_confirm_client and confirms_client
            except ZenLegacyError as error:
                all_rows_confirm_client = False
                pending[key] = bounds
                issues.append(error.code)
                continue
            # Alguns vínculos (p.ex. tomador do frete) só constam do XML. Se o
            # primeiro vínculo incerto divergir, não abra outros arquivos igualmente
            # incertos na mesma página. Linhas com participante explícito continuam.
            needs_scope_proof = not lists_party and (not confirms_client or cursor.get("scopeGap"))
            if needs_scope_proof and unproven_scope_failed:
                pending[key] = [emitted.isoformat(), emitted.isoformat()]
                issues.append(SCOPE)
                continue
            try:
                docs.extend(self._documents(company, source, row))
            except (ZenLegacyError, ZenFiscalDocumentError) as error:
                # Interrupção, credencial recusada e falha de rede atingem a consulta
                # como um todo. Só inconsistências do próprio documento ficam pendentes.
                if not isinstance(error, ZenFiscalDocumentError) and error.code not in (SCOPE, INVALID, "ZEN_FISCAL_XML_NOT_FOUND"):
                    raise
                if needs_scope_proof and error.code in SCOPE_ERRORS:
                    unproven_scope_failed = True
                pending[key] = [emitted.isoformat(), emitted.isoformat()]
                issues.append(error.code)
            else:
                pending.pop(key, None)
        if issues and not docs and any(code in SCOPE_ERRORS for code in issues):
            # O filtro enviado não prova o escopo da resposta. Só ultrapasse uma
            # página integralmente rejeitada se cada linha confirmar cliente e período.
            if not all_rows_confirm_client or cursor.get("scopeGap"):
                raise ZenLegacyError(SCOPE)
            cursor["scopeGap"] = True
        elif docs:
            cursor.pop("scopeGap", None)
        _require(len(docs) <= 100 and len({d["integrationRecordId"] for d in docs}) == len(docs), PARTIAL)
        self._active()
        if not last:
            previous = deque(cursor["seen"], maxlen=16)
            previous.append(digest)
            cursor.update(offset=offset+len(rows), anchorSize=len(rows), expectedTotal=total if total > offset + len(rows) else 0,
                          seen=list(previous))
        elif start > date.fromisoformat(cursor["floor"]):
            earlier = start - timedelta(days=1)
            cursor["end"] = earlier.isoformat()
            # Um único dia com muitos documentos não obriga a consultar cada
            # dia de todos os anos anteriores individualmente.
            if earlier.year < end.year:
                cursor["span"] = 0
            _reset_page(cursor)
        elif pending:
            # A nova leitura inclui as datas pendentes e novas emissões até hoje.
            # Um ID que a origem deixe de devolver continua pendente até ser confirmado.
            low = min(bounds[0] for bounds in pending.values())
            if cursor["floor"] == EARLIEST.isoformat():
                cursor["lastReviewSweep"] = today.isoformat()
            full_read = cursor.get("lastReviewSweep") or cursor.get("fullAt")
            retry_floor = max(EARLIEST.isoformat(), min(low, (today - timedelta(days=30)).isoformat()))
            if full_read is None or today - date.fromisoformat(full_read) >= timedelta(days=7):
                retry_floor = EARLIEST.isoformat()
                cursor["history"] = True
            cursor.update(reviewPass=True, floor=retry_floor, end=today.isoformat(), through=today.isoformat(),
                          span=0, notBefore=int(self.clock()) + 300)
            _reset_page(cursor)
        else:
            cursor["done"] = True
            cursor.pop("reviewPass", None)
            if cursor["history"]:
                cursor["fullAt"] = today.isoformat()
                cursor["floor"] = EARLIEST.isoformat()
            _reset_page(cursor)
        if pending:
            cursor["pending"] = review.write(pending)
        else:
            cursor.pop("pending", None)
        result = {"documents": docs, "cursorAfter": _encode(cursor), "complete": cursor["done"],
                  "observedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")}
        if issues or cursor.get("notBefore"):
            result["reviewCode"] = issues[0] if issues and len(set(issues)) == 1 else "ZEN_FISCAL_PARTIAL_DOCUMENTS"
        return result
