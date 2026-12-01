"""Arquivo local dos XMLs de emissão recebidos do Q-Drive."""
import hashlib
import re
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from questor_desktop import QuestorError
from windows_agent import atomic_file
from zen_fiscal_docs import verify_document_xml


class XmlArchive:
    def __init__(self, state_directory, origin=None):
        self.path = Path(state_directory) / "XML-Questor"
        self.index = Path(state_directory) / "zen-xml-index.sqlite3"
        self.origin = origin

    @contextmanager
    def _connect(self):
        db = sqlite3.connect(self.index, timeout=3)
        try:
            with db:
                db.execute("""CREATE TABLE IF NOT EXISTS files (
                    origin TEXT NOT NULL, company TEXT NOT NULL, model TEXT NOT NULL, file_id TEXT NOT NULL,
                    relative_path TEXT NOT NULL, sha TEXT NOT NULL, size INTEGER NOT NULL,
                    PRIMARY KEY(origin, company, model, file_id))""")
                yield db
        finally:
            db.close()

    def cached(self, company, source, file_id):
        """Recupera apenas os bytes integrais antes aceitos para esta origem, empresa e modelo."""
        if not self.origin or not self.index.is_file():
            return None
        try:
            with self._connect() as db:
                row = db.execute("SELECT relative_path, sha, size FROM files WHERE origin=? AND company=? AND model=? AND file_id=?",
                                 (self.origin, company, source, file_id)).fetchone()
            if row is None:
                return None
            rel, sha, size = row
            parts = Path(rel).parts
            if len(parts) != 4 or parts[:2] != (company, source):
                return None
            target = (self.path / rel).resolve()
            if not target.is_relative_to(self.path.resolve()) or target.stat().st_size != size:
                return None
            raw = target.read_bytes()
            return raw if hashlib.sha256(raw).hexdigest() == sha else None
        except (sqlite3.Error, OSError, ValueError):
            return None

    def save(self, company, source, document, raw_bytes, row=None):
        """Registra o original já descompactado, sem reserializar o XML."""
        verify_document_xml(source, company, document, raw_bytes)
        # Nunca use nomes de arquivo do Q-Drive, caminhos de ZIP ou IDs livres no disco.
        key = document.get("documentKey")
        competence = document.get("competence", "")
        if (not re.fullmatch(r"[0-9]{14}", company) or source not in ("NFE", "NFCE", "CTE", "NFSE")
                or not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", competence)):
            raise QuestorError("QUESTOR_ZEN_XML_ARCHIVE")
        if key is None and source == "NFSE":
            fiscal_id = str(document["municipalityCode"]) + "|" + document["providerCnpj"] + "|" + document["providerDocumentId"]
            name = "municipal-" + hashlib.sha256(fiscal_id.encode("utf-8")).hexdigest()[:24]
        elif isinstance(key, str) and re.fullmatch(r"[0-9]{44}|[0-9]{50}", key):
            name = key
        else:
            raise QuestorError("QUESTOR_ZEN_XML_ARCHIVE")
        digest = hashlib.sha256(raw_bytes).hexdigest()
        fingerprint = digest[:24]
        target = self.path / company / source / competence / (name + "-" + fingerprint + ".xml")
        try:
            if target.exists():
                if target.stat().st_size != len(raw_bytes) or target.read_bytes() != raw_bytes:
                    raise QuestorError("QUESTOR_ZEN_XML_ARCHIVE")
            else:
                atomic_file(target, raw_bytes)
        except OSError:
            raise QuestorError("QUESTOR_ZEN_XML_ARCHIVE") from None
        file_id = row.get("_downloadedFileId") if isinstance(row, dict) else None
        if self.origin and isinstance(file_id, str) and len(file_id) in range(1, 161):
            try:
                with self._connect() as db:
                    db.execute("INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?, ?, ?)",
                               (self.origin, company, source, file_id, str(target.relative_to(self.path)), digest, len(raw_bytes)))
            except sqlite3.Error:
                # A falta do índice só exige baixar o XML de novo na próxima consulta.
                pass
        return target
