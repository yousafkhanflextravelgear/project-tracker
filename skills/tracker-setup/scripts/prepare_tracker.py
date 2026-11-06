#!/usr/bin/env python3
"""Render the Delivery Tracker template for one project.

Reads Code.gs, Agent.gs and Index.html from the template folder, fills in the
project's values, refuses anything unsafe, and writes the three files to an
output folder. Standard library only.

    prepare_tracker.py --template DIR --out DIR --sheet-id ID --project-name NAME \
        --pm-name NAME --pm-email EMAIL [--pm-org ORG] [--key-dates JSON] [--team JSON]

--key-dates  JSON list of ["yyyy-mm-dd", "Label"] pairs (optional).
--team       JSON list of [name, role, organisation, email] for people other than the PM (optional).
"""
import argparse
import json
import os
import re
import sys

NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 .,()_:/-]{0,59}$")
SHEET_RE = re.compile(r"^[A-Za-z0-9_-]{25,60}$")
EMAIL_RE = re.compile(r"^[^@\s'\"<>\\]+@[^@\s'\"<>\\]+\.[^@\s'\"<>\\]+$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TEXT_RE = re.compile(r"^[^'\"<>\\\r\n{}]{0,80}$")
FILES = ("Code.gs", "Agent.gs", "Index.html")
TEAM_BEGIN, TEAM_END = "/*TEAM_SEED_BEGIN*/", "/*TEAM_SEED_END*/"


def fail(msg):
    sys.exit("prepare_tracker: " + msg)


def js(s):
    return "'" + s + "'"


def check_text(label, value):
    if not TEXT_RE.match(value):
        fail("%s contains a character that is not allowed (quotes, angle brackets, backslash, braces, line breaks) or is over 80 characters: %r" % (label, value))
    return value


def render(template_dir, sheet_id, project, pm_name, pm_email, pm_org, key_dates, team):
    if not NAME_RE.match(project):
        fail("project name must be 1 to 60 characters: letters, digits, spaces and . , ( ) _ : / - only (no quotes or ampersands)")
    if not SHEET_RE.match(sheet_id):
        fail("sheet id does not look like a Google Sheet id")
    if not EMAIL_RE.match(pm_email):
        fail("PM email is not a valid address")
    check_text("PM name", pm_name)
    check_text("PM organisation", pm_org)
    for d, label in key_dates:
        if not DATE_RE.match(d):
            fail("key date %r is not yyyy-mm-dd" % d)
        check_text("key date label", label)
    for row in team:
        if len(row) != 4:
            fail("each team member needs [name, role, organisation, email]")
        for v in row[:3]:
            check_text("team member field", v)
        if row[3] and not EMAIL_RE.match(row[3]):
            fail("team member email %r is not valid" % row[3])

    seed_rows = [[pm_name, "PM", pm_org, pm_email, "Yes", "Yes", ""]]
    for n, r, o, e in team:
        seed_rows.append([n, r, o, e, "Yes", "Yes", ""])
    seed = "[\n" + ",\n".join("      [" + ", ".join(js(x) for x in row) + "]" for row in seed_rows) + "\n    ]"
    # the PM row takes the signed-in owner's email when the editor can read it
    seed = seed.replace(js(pm_email), "myEmail || " + js(pm_email), 1)

    out = {}
    for name in FILES:
        with open(os.path.join(template_dir, name), encoding="utf-8", newline="") as f:
            text = f.read()
        if name == "Code.gs":
            if "'{{SHEET_ID}}'" not in text or TEAM_BEGIN not in text or "  KEY_DATES: [],\n" not in text and "  KEY_DATES: []," not in text:
                fail("Code.gs template is missing a marker; is this the right template?")
            text = re.sub(re.escape(TEAM_BEGIN) + r".*?" + re.escape(TEAM_END), lambda m: TEAM_BEGIN + seed + TEAM_END, text, count=1, flags=re.S)
            text = text.replace("{{SHEET_ID}}", sheet_id)
            kd = "[" + ", ".join("[" + js(d) + ", " + js(l) + "]" for d, l in key_dates) + "]"
            text = re.sub(r"  KEY_DATES: \[\],", lambda m: "  KEY_DATES: " + kd + ",", text, count=1)
        text = text.replace("{{PROJECT_NAME}}", project)
        left = re.findall(r"\{\{[A-Z_]+\}\}", text)
        if left:
            fail("%s still has unfilled placeholders: %s" % (name, sorted(set(left))))
        out[name] = text
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--template", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--sheet-id", required=True)
    p.add_argument("--project-name", required=True)
    p.add_argument("--pm-name", required=True)
    p.add_argument("--pm-email", required=True)
    p.add_argument("--pm-org", default="Project team")
    p.add_argument("--key-dates", default="[]")
    p.add_argument("--team", default="[]")
    a = p.parse_args()
    try:
        key_dates = json.loads(a.key_dates)
        team = json.loads(a.team)
    except ValueError as e:
        fail("--key-dates and --team must be JSON: %s" % e)
    files = render(a.template, a.sheet_id, a.project_name, a.pm_name, a.pm_email, a.pm_org, key_dates, team)
    os.makedirs(a.out, exist_ok=True)
    for name, text in files.items():
        with open(os.path.join(a.out, name), "w", encoding="utf-8", newline="") as f:
            f.write(text)
    print("wrote", ", ".join(sorted(files)), "to", a.out)


if __name__ == "__main__":
    main()
