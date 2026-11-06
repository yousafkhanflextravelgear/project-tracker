import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "skills", "tracker-setup", "scripts"))
import prepare_tracker as pt  # noqa: E402

TEMPLATE = os.path.join(ROOT, "skills", "tracker-setup", "template")
SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg"


def render(**kw):
    args = dict(sheet_id=SHEET, project="Acme Rollout", pm_name="Pat Lee", pm_email="pat@example.com", pm_org="Acme PMO", key_dates=[], team=[])
    args.update(kw)
    return pt.render(TEMPLATE, args["sheet_id"], args["project"], args["pm_name"], args["pm_email"], args["pm_org"], args["key_dates"], args["team"])


class RenderTests(unittest.TestCase):
    def test_fills_every_placeholder(self):
        for name, text in render().items():
            self.assertNotIn("{{", text, name)

    def test_project_name_and_sheet_id_land_where_expected(self):
        out = render()
        self.assertIn("SHEET_ID: '%s'" % SHEET, out["Code.gs"])
        self.assertIn(".setTitle('Acme Rollout')", out["Code.gs"])
        self.assertIn("<title>Acme Rollout</title>", out["Index.html"])
        self.assertIn("'Acme Rollout tracker v'", out["Index.html"])

    def test_pm_row_is_first_and_is_role_pm(self):
        out = render(team=[["Sam Roe", "Developer", "Acme IT", "sam@example.com"]])["Code.gs"]
        a = out.index("['Pat Lee', 'PM', 'Acme PMO', myEmail || 'pat@example.com'")
        b = out.index("['Sam Roe', 'Developer'")
        self.assertLess(a, b)

    def test_key_dates_are_written(self):
        out = render(key_dates=[["2027-03-01", "Go live"]])["Code.gs"]
        self.assertIn("KEY_DATES: [['2027-03-01', 'Go live']],", out)

    def test_versions_stay_equal(self):
        out = render()
        import re
        a = re.search(r"var APP_VERSION = '([^']+)'", out["Code.gs"]).group(1)
        b = re.search(r"var PAGE_VERSION = '([^']+)'", out["Index.html"]).group(1)
        self.assertEqual(a, b)

    def test_rejects_unsafe_input(self):
        bad = [
            dict(project="Bob's tracker"), dict(project='Say "hi"'), dict(project="A<b>"), dict(project=""), dict(project="x" * 61),
            dict(sheet_id="short"), dict(sheet_id="bad id with spaces 0123456789"), dict(pm_email="not-an-email"),
            dict(pm_email="a'b@example.com"), dict(pm_name="O'Brien"), dict(pm_name="x\ny"), dict(pm_org="Acme {{X}}"),
            dict(key_dates=[["03/01/2027", "Go live"]]), dict(key_dates=[["2027-03-01", "it's"]]),
            dict(team=[["Sam", "Dev", "Org"]]), dict(team=[["Sam", "Dev", "Org", "nope"]]),
        ]
        for kw in bad:
            with self.subTest(kw=kw):
                with self.assertRaises(SystemExit):
                    render(**kw)

    def test_rendered_scripts_pass_node_syntax_check(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")
        out = render()
        with tempfile.TemporaryDirectory() as d:
            for name in ("Code.gs", "Agent.gs"):
                p = os.path.join(d, name.replace(".gs", ".js"))
                with open(p, "w", encoding="utf-8") as f:
                    f.write(out[name])
                r = subprocess.run([node, "--check", p], capture_output=True, text=True)
                self.assertEqual(r.returncode, 0, r.stderr)
            import re
            body = "\n".join(re.findall(r"<script[^>]*>(.*?)</script>", out["Index.html"], re.S))
            p = os.path.join(d, "index.js")
            with open(p, "w", encoding="utf-8") as f:
                f.write(body)
            r = subprocess.run([node, "--check", p], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_cli_writes_three_files(self):
        with tempfile.TemporaryDirectory() as d:
            script = os.path.join(ROOT, "skills", "tracker-setup", "scripts", "prepare_tracker.py")
            r = subprocess.run([sys.executable, "-I", script, "--template", TEMPLATE, "--out", d, "--sheet-id", SHEET,
                                "--project-name", "Acme Rollout", "--pm-name", "Pat Lee", "--pm-email", "pat@example.com"], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(sorted(os.listdir(d)), ["Agent.gs", "Code.gs", "Index.html"])


class TemplateTests(unittest.TestCase):
    def test_blank_sheet_csv_has_every_required_header(self):
        required = ["ID", "Type", "Parent epic", "Stream", "Module", "Title", "Description", "Category", "Phase 1 decision",
                    "Priority rank", "Size", "Owner", "Status", "Build status", "Source", "Open question"]
        with open(os.path.join(TEMPLATE, "sheet", "Epics_and_Stories.csv"), encoding="utf-8") as f:
            import csv
            rows = list(csv.reader(f))
        self.assertEqual(rows[0], required)
        self.assertTrue(all(len(r) == len(required) for r in rows))

    def test_sample_rows_use_allowed_values(self):
        import csv
        with open(os.path.join(TEMPLATE, "sheet", "Epics_and_Stories.csv"), encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        with open(os.path.join(TEMPLATE, "Code.gs"), encoding="utf-8") as cf:
            code = cf.read()
        for r in rows:
            for field, const in (("Category", "CATEGORIES"), ("Phase 1 decision", "DECISIONS"), ("Stream", "STREAMS")):
                line = [l for l in code.splitlines() if l.startswith("var %s = " % const)][0]
                self.assertIn("'%s'" % r[field], line, "%s %s" % (r["ID"], field))
            self.assertIn(r["Size"], ("S", "M", "L", "XL"))


if __name__ == "__main__":
    unittest.main()
