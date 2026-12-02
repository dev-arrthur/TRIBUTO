import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))

from questor_desktop import QuestorError
from zen_fiscal_archive import XmlArchive
from zen_fiscal_docs import normalize_qdrive_document
from test_zen_fiscal_docs import CUSTOMER, service_row, municipal_xml
from local_panel import PanelInputError
from painel_config import PanelController


class XmlArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.archive = XmlArchive(Path(temp.name), origin="https://office.invalid")
        self.cnpj = "12345678000195"
        self.key = "1" * 44
        self.document = {"documentKey": self.key, "competence": "2025-07"}
        self.source = "NFE"
        self.raw = b'<?xml version="1.0"?><emissao/>'

    def save(self, xml=None):
        return self.archive.save(self.cnpj, self.source, self.document, xml or self.raw)

    def test_panel_reads_existing_index_after_authorization_and_rechecks_download(self):
        row, raw = service_row(), municipal_xml()
        doc = normalize_qdrive_document("NFSE", CUSTOMER, row, lambda _: raw)[0]
        file_path = self.archive.save(CUSTOMER, "NFSE", doc, raw, {"_downloadedFileId": "existing"})
        folder = self.archive.path.parent
        package = {"profile":"zen_legacy","agentId":"test","apiBaseUrl":"https://central.invalid"}
        central = Mock()
        panel = PanelController(package, folder, None, None, Mock(), Mock(), central)
        (folder / "zen_legacy.json").write_text('{"apiOrigin":"https://office.invalid"}')
        params = {"companyCnpj":CUSTOMER, "source":"NFSE", "competence":"2026-04"}
        job = {"companyCnpj":CUSTOMER, "source":"NFSE", "enabled":True, "provider":"zen_legacy"}
        central.return_value = {"jobs":[job]}
        result = panel.archived_xml(params)
        self.assertEqual(len(result["documents"]), 1)
        item, = result["documents"]
        self.assertEqual((item["number"],item["documentKey"]), ("17",None))
        download = {**params, "id":item["id"]}
        self.assertEqual(panel.archived_xml(download, download=True), (item["fileName"],raw))
        self.assertEqual(panel.archived_xml({**params,"competence":"2026-05"})["documents"], [])
        self.assertEqual(self.archive.list_verified(CUSTOMER, "NFSE", "2026-04", 2)["documents"], [])
        other = XmlArchive(folder, origin="https://different.invalid")
        self.assertFalse(other.list_verified(CUSTOMER, "NFSE", "2026-04", 1)["documents"])
        central.return_value = {"jobs":[{**job,"companyCnpj":"12345678000195"}]}
        with self.assertRaises(PanelInputError):
            panel.archived_xml(download, download=True)
        central.return_value = {"jobs":[job]}
        file_path.write_bytes(b"X" * len(raw))
        self.assertEqual(panel.archived_xml(params)["unavailable"], 1)
        with self.assertRaises(PanelInputError):
            panel.archived_xml(download, download=True)
        with self.assertRaises(PanelInputError):
            panel.archived_xml({**params,"id":"../file.xml"}, download=True)

    @patch("zen_fiscal_archive.verify_document_xml")
    def test_retry_deduplicates_without_overwriting_another_version(self, verify):
        first = self.save()
        self.assertEqual(first, self.save())
        self.assertEqual(first.parent, self.archive.path / self.cnpj / "NFE/2025-07")
        self.assertEqual(len(list(first.parent.iterdir())), 1)
        other = self.save(self.raw + b"\n")
        self.assertNotEqual(first, other)
        self.assertEqual(first.read_bytes(), self.raw)
        verify.assert_any_call("NFE", self.cnpj, self.document, self.raw)

    @patch("zen_fiscal_archive.verify_document_xml")
    def test_cache_checks_source_scope_and_content(self, _verify):
        self.assertIsNone(self.archive.cached(self.cnpj, self.source, "file1"))
        saved = self.archive.save(self.cnpj, self.source, self.document, self.raw, {"_downloadedFileId": "file1"})
        self.assertEqual(self.archive.cached(self.cnpj, self.source, "file1"), self.raw)
        self.assertIsNone(self.archive.cached(self.cnpj, "CTE", "file1"))
        self.assertIsNone(self.archive.cached("11111111000122", self.source, "file1"))
        other_office = XmlArchive(self.archive.path.parent, origin="https://other.invalid")
        self.assertIsNone(other_office.cached(self.cnpj, self.source, "file1"))
        saved.write_bytes(b"X" * len(self.raw))
        self.assertIsNone(self.archive.cached(self.cnpj, self.source, "file1"))

    @patch("zen_fiscal_archive.verify_document_xml", side_effect=ValueError("different"))
    def test_verification_precedes_any_write(self, _verify):
        with self.assertRaises(ValueError):
            self.save()
        self.assertFalse(self.archive.path.exists())

    @patch("zen_fiscal_archive.verify_document_xml")
    def test_municipal_identifier_cannot_escape_archive(self, _verify):
        self.source = "NFSE"
        self.document.update(documentKey=None, municipalityCode="3550308", providerCnpj=self.cnpj,
                             providerDocumentId="../documento/ntfs:teste")
        path = self.save()
        self.assertEqual(path.parent, self.archive.path / self.cnpj / "NFSE/2025-07")
        self.assertRegex(path.name, r"^municipal-[a-f0-9]{24}-[a-f0-9]{24}\.xml$")

    @patch("zen_fiscal_archive.verify_document_xml")
    def test_damaged_file_is_not_silently_replaced(self, _verify):
        stored = self.save()
        stored.write_bytes(b"unexpected")
        with self.assertRaisesRegex(QuestorError, "QUESTOR_ZEN_XML_ARCHIVE"):
            self.save()
        self.assertEqual(stored.read_bytes(), b"unexpected")
