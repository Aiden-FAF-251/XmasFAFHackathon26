"""Contract and regression tests. Never used as training or benchmark data."""
import unittest
from unittest.mock import patch

from . import normalize, prepare
from .disambiguator import CLASSES, corpus, resolve, train
from .benchmark import audit_usage, measure
from .normalizer import scanner


class ReaderTests(unittest.TestCase):
    def test_plan(self):
        text = "Conform art. 1, mun. Chișinău alocă 500 MDL."
        self.assertEqual(prepare(text), {"chunks": [{
            "id": 0, "original": text,
            "normalized": "Conform articolul unu, municipiul Chișinău alocă cinci sute de lei moldovenești.",
            "changes": [
                {"from": "art. 1", "to": "articolul unu", "source": "context_ai"},
                {"from": "mun.", "to": "municipiul", "source": "rule"},
                {"from": "500 MDL", "to": "cinci sute de lei moldovenești", "source": "rule"},
            ],
        }]})

    def test_guards(self):
        for text in ["legis.md", "https://servicii.gov.md/art.3?x=4", "v2.0", "v1.2.3",
                     "01.02.2026@a.md", "M. Eminescu", "S. Florești", "500 mg", "1,2 mg/ml", "a@art.3.com",
                     "https://a.md/şţ/10", "str.Ion.Creanga.docx", "A. B. C.", "20 ml"]:
            with self.subTest(text=text):
                self.assertEqual(normalize(text)["changes"], [])

    def test_context(self):
        for raw, expected in [
            ("În s. Chiștelnița", "În satul Chiștelnița"),
            ("în sec. Botanica", "în sectorul Botanica"),
            ("sec. XXI", "secolul douăzeci și unu"),
            ("la dr.", "la dreapta"), ("dr. Popescu", "doctor Popescu"),
            ("Primăria mun. Chișinău", "Primăria municipiului Chișinău"),
            ("art. modernă", "art. modernă"), ("str.Ion", "strada Ion"),
            ("art. 2 și 3", "articolele doi și trei"),
            ("20 min.", "douăzeci de minute"), ("cap. IV", "capitolul patru"),
            ("în şos. Hînceşti", "în șoseaua Hîncești"),
        ]:
            with self.subTest(raw=raw):
                self.assertEqual(normalize(raw)["normalized"], expected)

    def test_numbers(self):
        for raw, expected in [
            ("1.000.000 MDL", "un milion de lei moldovenești"),
            ("1,01 EUR", "un euro și un cent"), ("USD 20", "douăzeci de dolari americani"),
            ("25%", "douăzeci și cinci la sută"), ("0", "zero"),
            ("01.01.2025", "întâi ianuarie două mii douăzeci și cinci"),
            ("2025-01-01", "întâi ianuarie două mii douăzeci și cinci"),
            ("31.02.2025", "31.02.2025"),
        ]:
            with self.subTest(raw=raw):
                self.assertEqual(normalize(raw)["normalized"], expected)

    def test_chunks(self):
        self.assertEqual(prepare("  "), {"chunks": []})
        self.assertEqual(len(prepare("10 min. Apoi 20 sec.")["chunks"]), 2)
        result = prepare("M. Eminescu, str. Ion. Şi 500 mg!\nAlt text?")["chunks"]
        self.assertEqual([r["id"] for r in result], [0, 1, 2])
        self.assertEqual(result[1]["normalized"], "Și 500 mg!")

    def test_filter(self):
        with patch("nlp.normalizer.BAD", ["testword"]):
            scanner.cache_clear()
            self.addCleanup(scanner.cache_clear)
            self.assertEqual(normalize("Testword, testwords")["normalized"], "[cenzurat], testwords")
            self.assertEqual(prepare("Testword", False)["chunks"][0]["normalized"], "Testword")

    def test_classifier(self):
        self.assertGreaterEqual(len(CLASSES), 10)
        for key, labels in CLASSES.items():
            self.assertEqual(set(train(key).classes_), set(labels))
        self.assertTrue(any(test for _, _, test in corpus()))
        with patch("nlp.disambiguator.train", wraps=train) as use:
            resolve("vol.", "Acest ", " are multe pagini")
            use.assert_called_once_with("vol.")

    def test_metrics(self):
        result = measure("stub", str.upper, [("abc", "ABC", False), ("def", "def", True)], 2)
        self.assertEqual((result["accuracy"], result["fer"]), (50, 100))

    def test_classifier_accounting(self):
        usage = audit_usage([("500 mg", "500 mg", True)])
        self.assertEqual(usage, {"model_calls": 0, "changed_rows": 0, "rules_only_correct": 1})
        self.assertEqual(audit_usage([("Acest vol. are pagini", "", False)])["model_calls"], 1)

    def test_long_pdf(self):
        text = "M. Eminescu la mun. Chișinău, 500 mg.\n" * 1500
        self.assertEqual(len(prepare(text)["chunks"]), 1500)
        self.assertEqual(normalize("a"*30000)["changes"], [])


if __name__ == "__main__":
    unittest.main()
