# project-tracker

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Two Claude skills that give a project a Delivery Tracker: a Google Sheet backlog with a web app on top.**

You tell Claude your project name, who the PM is and who is on the team. The skill creates the sheet, customises the
tracker code, installs it in Google Apps Script, deploys it as a web app and hands you a link and sign-ins for the team.

The app covers an Overview, a Backlog of epics and stories, a Schedule with Gantt and baseline, a RAID log, Documents,
Communications, a weekly Status Report, a RACI chart, a Testing page (issues with files, and test scenarios) and an Admin
page for who can see and edit what. Every table can be sorted by clicking its column headings. Everything lives in
your own Google account.

> Independent project. Not affiliated with Google or Anthropic. See [NOTICE](NOTICE.md) and [security notes](docs/security.md).
> Nothing here has had an independent security review. Use it for a small, known team.

## Install

In Claude Code:

```
/plugin marketplace add yousafkhanflextravelgear/project-tracker
/plugin install project-tracker@project-tracker
```

Or copy `skills/tracker-repo-setup/` and `skills/tracker-setup/` into your Claude skills folder.

## Use

Ask, for example:

> Set up a Delivery Tracker for our project, "Acme Rollout". I'm the PM (pat@example.com).

What you need connected: Google Drive (to create the sheet). Optional: GitHub (a private repo for the code) and a browser
Claude can use (to install and deploy for you; otherwise you get short manual steps).

| Skill | What it does |
|---|---|
| `tracker-repo-setup` | Optional first step. Creates a blank private GitHub repo and empty Drive folders. No code, no project data. |
| `tracker-setup` | Creates a blank starter sheet (or uses yours), renders the code for your project, installs it in Apps Script, runs setup, deploys the web app, and optionally publishes it on Google Sites. Asks before anything visible or live. |

You always do three things yourself: approve Google's permission screen, create each person's password from the sheet's
Tracker menu, and send the passwords privately.

## What is in the box

```
skills/tracker-repo-setup/SKILL.md
skills/tracker-setup/
  SKILL.md                    the setup procedure Claude follows
  template/                   Code.gs, Agent.gs, Index.html with {{PLACEHOLDERS}}; sheet/Epics_and_Stories.csv (starter sheet)
  scripts/prepare_tracker.py  fills the placeholders, refuses unsafe values
tests/                        unit tests and the access-control suite (tests/js)
scripts/scan_publish_safety.py  scan for client names, ids, addresses and secrets
docs/                         architecture · security · the (off by default) PM agent
```

## Checks

```bash
python3 -m unittest discover -s tests -v      # needs Node.js
python3 scripts/scan_publish_safety.py .
```

CI runs both on every push. The tests use an in-memory stand-in for Apps Script, so they check rules and rendering, not Google's servers.

## Status

Version 0.2.0 (Delivery Tracker v1.23.0). The tracker code has run in production on the author's own project. This packaging, and the blank-sheet
starter flow, have not yet been run end to end for a second project: expect rough edges and please open an issue.

## Licence

[MIT](LICENSE). See [NOTICE](NOTICE.md), [changelog](CHANGELOG.md) and [contributing](CONTRIBUTING.md).
