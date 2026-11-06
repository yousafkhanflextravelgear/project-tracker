import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import scan_publish_safety as scan  # noqa: E402


class ScanTests(unittest.TestCase):
    def test_this_repository_is_clean(self):
        self.assertEqual(scan.scan(ROOT), [])

    def test_finds_planted_problems(self):
        plants = {
            "a.txt": "Built for Melton Plastics",
            "b.txt": "contact jo@gmail.com",
            "c.txt": "https://script.google.com/macros/s/AKfycbxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx/exec",
            "d.txt": "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/edit",
            "e.txt": "password = 'hunter2hunter2'",
        }
        with tempfile.TemporaryDirectory() as d:
            for n, t in plants.items():
                with open(os.path.join(d, n), "w", encoding="utf-8") as f:
                    f.write(t)
            found = scan.scan(d)
        for n in plants:
            self.assertTrue(any(p.startswith(n) for p in found), n)


if __name__ == "__main__":
    unittest.main()
