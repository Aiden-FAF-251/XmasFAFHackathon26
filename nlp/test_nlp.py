"""Contract and regression tests. Never used as training or benchmark data."""
import tempfile
import unittest
from pathlib import Path
from time import perf_counter
from unittest.mock import patch

from . import normalize, prepare
from .disambiguator import CLASSES, corpus, load_extra, resolve, train
from .benchmark import audit_usage, measure
from .normalizer import MAX_CHUNK_CHARS, scanner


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

    def assert_normalized(self, pairs):
        for raw, expected in pairs:
            with self.subTest(raw=raw):
                self.assertEqual(normalize(raw)["normalized"], expected)

    def test_slow_patterns(self):
        # These took 0.8 s each when the time grew with the square of the length.
        for text in ("a." * 4000 + "@", "a." * 4000 + "xyz", "tel." + " " * 8000, "022-" * 2000):
            with self.subTest(text=text[:10]):
                start = perf_counter()
                normalize(text)
                self.assertLess(perf_counter() - start, 0.5)

    def test_thousands(self):
        self.assert_normalized([
            ("1.000.000", "un milion"), ("1.000.000%", "un milion la sută"),
            ("Sunt 1.000.000.", "Sunt un milion."),
            # Groups of three digits are read as a number, even if a version could look like this.
            ("10.100.200", normalize("10100200")["normalized"]),
        ])
        for text in ["1.2.3", "v1.2.3", "1.000.0000", "192.168.1.1", "192.168.100.200"]:
            with self.subTest(text=text):
                self.assertEqual(normalize(text)["changes"], [])

    def test_de_after_one(self):
        self.assert_normalized([
            ("21 MDL", "douăzeci și unu de lei moldovenești"),
            ("121 EUR", "o sută douăzeci și unu de euro"),
            ("1,21 EUR", "un euro și douăzeci și unu de cenți"),
            ("1 MDL", "un leu moldovenesc"),
        ])

    def test_roman_article(self):
        with patch("nlp.disambiguator.classify", side_effect=AssertionError("classifier used")):
            self.assert_normalized([
                ("art. IV", "articolul patru"),
                ("Conform art. IV din lege", "Conform articolul patru din lege"),
                ("Textul art. V", "Textul articolul cinci"),
                ("prevederile art. V", "prevederile articolului cinci"),
                ("Prin art. XVI și XXIV", "Prin articolele șaisprezece și douăzeci și patru"),
            ])

    def test_de_before_units(self):
        self.assert_normalized([
            ("5.000 m.", "cinci mii de metri"), ("1 000 m.", "o mie de metri"),
            ("25 min.", "douăzeci și cinci de minute"),
            ("1.015 m.", "o mie cincisprezece metri"), ("5 m.", "cinci metri"),
            ("2,50 m.", "doi virgulă cinci zero metri"),
        ])

    def test_roman_lists(self):
        self.assert_normalized([
            ("art. IV și V", "articolele patru și cinci"),
            ("art. I, II și IV", "articolele unu, doi și patru"),
            ("cap. II-IV", "capitolul doi-patru"),
            ("Articolul IV", "Articolul patru"), ("textul articolului V", "textul articolului cinci"),
            ("articolele IV și V", "articolele patru și cinci"),
            ("începutul secolului XX", "începutul secolului douăzeci"),
            ("un articol I. Popescu", "un articol I. Popescu"),
            # Without a cue such as "art." capital letters are not numerals.
            ("vitamina C și D", "vitamina C și D"), ("art. IV, M. Ion", "articolul patru, M. Ion"),
        ])

    def test_phones(self):
        home = "zero douăzeci și doi, o sută douăzeci și trei, patru sute cincizeci și șase"
        self.assert_normalized([
            ("tel. 022 123 456", "telefon " + home), ("Tel.: 022123456.", "Telefon: " + home + "."),
            ("la (022) 123-456", "la " + home), ("022.123.456", home),
            ("+373 69 123 456", "plus trei sute șaptezeci și trei, șaizeci și nouă, "
             "o sută douăzeci și trei, patru sute cincizeci și șase"),
            ("tel. 22-05-00", "telefon douăzeci și doi, zero cinci, zero zero"),
            ("tel./fax: (022) 25-01-01", "telefon/fax: zero douăzeci și doi, douăzeci și cinci, zero unu, zero unu"),
            ("sună la tel. 112", "sună la telefon o sută doisprezece"),
            # These are amounts, dates and addresses, not phones.
            ("telefonul costă 5 000 MDL", "telefonul costă cinci mii de lei moldovenești"),
            ("un telefon 10 000 de lei", "un telefon zece mii de lei"),
            ("telefon 12-03-2024", "telefon doisprezece martie două mii douăzeci și patru"),
            ("192.168.100.200", "192.168.100.200"),
        ])
        self.assertEqual(normalize("+37369123456")["normalized"], normalize("+373 69 123 456")["normalized"])

    def test_times(self):
        self.assert_normalized([
            ("ora 14:30", "ora paisprezece și treizeci"), ("ora 14.30", "ora paisprezece și treizeci"),
            ("la 9:05", "la nouă și cinci"), ("ora 12:00", "ora douăsprezece"),
            ("ora 22:02", "ora douăzeci și două și două"),
            ("orele 8.00-17.00", "orele opt-șaptesprezece"), ("8:00 – 17:30", "opt – șaptesprezece și treizeci"),
            # Not times: a Bible verse, a score, a decimal number and an impossible hour.
            ("Ioan 3:16", "Ioan trei:șaisprezece"), ("scor 2:1", "scor doi:unu"),
            ("14.30 la sută", "paisprezece virgulă trei zero la sută"), ("ora 25:30", "ora douăzeci și cinci:treizeci"),
        ])

    def test_addresses(self):
        self.assert_normalized([
            ("bl. 5, et. 2, sc. 1", "blocul cinci, etajul doi, scara unu"), ("bl. A, sc.B", "blocul A, scara B"),
            # Without a number or a letter these may mean something else.
            ("Sc. nr. 3", "Sc. numărul trei"), ("Ion et. Maria", "Ion et. Maria"),
        ])
        self.assertEqual(len(prepare("Stau la bl. 5, et. 2. Sun la tel. 022 123 456.")["chunks"]), 2)

    def test_and_without_diacritics(self):
        for word in ("și", "şi", "si"):
            self.assertEqual(normalize(f"secolelor XVIII {word} XIX")["normalized"].split()[-1], "nouăsprezece")
            self.assertTrue(normalize(f"art. 1 {word} 2")["normalized"].startswith("articolele unu "))

    def test_acronyms(self):
        self.assert_normalized([
            ("Firma S.R.L. Alfa", "Firma societate cu răspundere limitată Alfa"),
            ("S.R.L. Alfa a venit.", "Societate cu răspundere limitată Alfa a venit."),
            ("Este corect D.P.D.V.", "Este corect din punct de vedere."),
            ("(este corect D.P.D.V.)", "(este corect din punct de vedere.)"),
            ("S.R.L.", "Societate cu răspundere limitată"),
        ])

    def test_chunk_limit(self):
        for text in ("cuvant " * 1000, "a" * 7000):
            chunks = prepare(text)["chunks"]
            self.assertTrue(all(len(c["original"]) <= MAX_CHUNK_CHARS for c in chunks))
            self.assertEqual("".join(c["original"] for c in chunks).replace(" ", ""), text.replace(" ", ""))

    def test_old_diacritics_in_bad_words(self):
        with patch("nlp.normalizer.BAD", ["testșțword"]):
            scanner.cache_clear()
            self.addCleanup(scanner.cache_clear)
            for text in ("testșțword", "testşţword", "Testşţword"):
                self.assertEqual(normalize(text)["normalized"], "[cenzurat]")

    def test_extra_rules_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "ambiguous_rules.json"
            with patch("nlp.disambiguator.DATA", Path(folder)), patch("nlp.resources.DATA", Path(folder)):
                self.assertEqual(load_extra(), {})
                path.write_text(" \n", encoding="utf8")
                self.assertEqual(load_extra(), {})
                path.write_text("{broken", encoding="utf8")
                self.assertRaises(ValueError, load_extra)

    def test_assist(self):
        self.assertEqual(normalize("f*ck", assist=True)["normalized"], "[cenzurat]")
        self.assertEqual(normalize("Bună ziua", assist=True)["changes"], [])


if __name__ == "__main__":
    unittest.main()
