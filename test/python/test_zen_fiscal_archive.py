import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src/agent/python"))

from questor_desktop import QuestorError
from zen_fiscal_archive import XmlArchive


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
