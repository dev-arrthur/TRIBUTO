"""Pendências verificáveis do Q-Drive: os IDs só são baixados do cursor depois do ACK da Central."""
from datetime import date
import hashlib
import json
from pathlib import Path
import re

from windows_agent import atomic_file
from zen_legacy import ZenLegacyError


STATE = "ZEN_FISCAL_REVIEW_STATE"
HASH = re.compile(r"[0-9a-f]{32}")


class ReviewDelay(Exception):
    def __init__(self, until):
        self.until = until
        super().__init__("ZEN_FISCAL_REVIEW_WAIT")


class Review:
    def __init__(self, office, scope, directory):
        self.folder = Path(directory) / "qdrive-pendencias" / office / scope if directory is not None else None

    def read(self, cursor):
        pending = cursor.get("pending", {})
        # Grandes conjuntos ficam no estado da instalação por seu digest imutável.
        # O cursor da Central aponta para o conjunto exato através de reinícios e reenvios.
        if isinstance(pending, str):
            if not self.folder or not HASH.fullmatch(pending):
                raise ZenLegacyError(STATE)
            try:
                raw = (self.folder / (pending + ".json")).read_bytes()
                if hashlib.sha256(raw).hexdigest()[:32] != pending:
                    raise ZenLegacyError(STATE)
                pending = json.loads(raw)
            except (OSError, ValueError):
                raise ZenLegacyError(STATE) from None
        if not isinstance(pending, dict):
            raise ZenLegacyError(STATE)
        for key, bounds in pending.items():
            try:
                if (not HASH.fullmatch(key) or not isinstance(bounds, list) or len(bounds) != 2
                        or date.fromisoformat(bounds[0]) > date.fromisoformat(bounds[1])):
                    raise ValueError
            except (TypeError, ValueError):
                raise ZenLegacyError(STATE) from None
        return pending

    def write(self, pending):
        if not pending:
            return None
        if len(pending) <= 16:
            return pending
        if self.folder is None:
            raise ZenLegacyError(STATE)
        raw = json.dumps(pending, sort_keys=True, separators=(",", ":")).encode("ascii")
        key = hashlib.sha256(raw).hexdigest()[:32]
        filename = self.folder / (key + ".json")
        try:
            if not filename.exists():
                atomic_file(filename, raw)
        except OSError:
            raise ZenLegacyError(STATE) from None
        return key

    def prune(self, acknowledged):
        # read_page só é chamado após o dreno da outbox por CNPJ/modelo, sob trava da instalação.
        # A versão ainda referenciada pela Central precisa sobreviver até o próximo ACK.
        if self.folder is None or not self.folder.is_dir():
            return
        try:
            for item in self.folder.glob("*.json"):
                if HASH.fullmatch(item.stem) and item.stem != acknowledged:
                    item.unlink(missing_ok=True)
        except OSError:
            pass
