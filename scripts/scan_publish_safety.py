#!/usr/bin/env python3
"""Scan a folder for things that must never be published: the client this tool was
extracted from, real sheet or script ids, personal addresses, secrets and deployed URLs.

    scan_publish_safety.py [folder]        exit 1 if anything is found

Standard library only. Binary files are skipped.
"""
import os
import re
import sys

DENY_WORDS = [
    "melton", "fortero", "azam", "eisa ahmed", "steer technologies", "odoo",
    "1HFFRrzy0YZIQ9cw1wymWriBXLoLjIFzNHzf8V7qTPQo", "1ZG0QZa5CHro7I2rTCySLFNxMmr7GbAgt4kthkuk06vvUStHSMvgVPmX9",
    "yousafkhan.net",
]
PATTERNS = [
    ("deployed Apps Script URL", re.compile(r"script\.google\.com/macros/s/[A-Za-z0-9_-]{20,}")),
    ("Apps Script deployment id", re.compile(r"\bAKfycb[A-Za-z0-9_-]{20,}")),
    ("Google Sheet link with an id", re.compile(r"docs\.google\.com/spreadsheets/d/[A-Za-z0-9_-]{25,}")),
    ("private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}")),
    ("assigned secret", re.compile(r"(?i)\b(password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*['\"][^'\"\s]{8,}['\"]")),
]
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})")
OK_EMAIL_DOMAINS = {"example.com", "example.test", "example.org", "example.net", "users.noreply.github.com"}
SKIP_DIRS = {".git", "node_modules", "__pycache__"}
SKIP_FILES = {"scan_publish_safety.py", "test_scan.py"}   # these files hold the deny list on purpose


def scan(root):
    problems = []
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            if name in SKIP_FILES:
                continue
            path = os.path.join(base, name)
            try:
                with open(path, encoding="utf-8") as f:
                    text = f.read()
            except (UnicodeDecodeError, OSError):
                continue
            low = text.lower()
            rel = os.path.relpath(path, root)
            for w in DENY_WORDS:
                i = low.find(w.lower())
                if i >= 0:
                    problems.append("%s: contains %r (line %d)" % (rel, w, text.count("\n", 0, i) + 1))
            for label, rx in PATTERNS:
                m = rx.search(text)
                if m:
                    problems.append("%s: %s (line %d)" % (rel, label, text.count("\n", 0, m.start()) + 1))
            for m in EMAIL.finditer(text):
                if m.group(1).lower() not in OK_EMAIL_DOMAINS:
                    problems.append("%s: email address %s (line %d)" % (rel, m.group(0), text.count("\n", 0, m.start()) + 1))
    return problems


if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    found = scan(root)
    for p in found:
        print("FOUND", p)
    print("%d problem(s) in %s" % (len(found), os.path.abspath(root)))
    sys.exit(1 if found else 0)
