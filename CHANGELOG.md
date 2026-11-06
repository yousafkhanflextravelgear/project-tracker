# Changelog

## 0.1.0 (6 Nov 2026)

First public release.

- Two skills: `tracker-repo-setup` (blank private repo and empty Drive folders) and `tracker-setup` (sheet, code, install, deploy).
- Bundled Delivery Tracker v1.20.1 (Code.gs, Agent.gs, Index.html) with all project data removed and placeholders for the project name, sheet id, PM and team.
- Blank starter sheet (`template/sheet/Epics_and_Stories.csv`) so a new project needs no existing spreadsheet.
- `prepare_tracker.py` fills the placeholders, refuses unsafe values and fails on any placeholder left over.
- Tests: rendering, input checks, the access-control suite (every public function guarded; setup and password tools owner only) and a publish-safety scan.
- The PM agent API in Agent.gs ships switched off. Category value "Must Have (current MRP)" is now "Must Have (core)".
- Not ported: the agent API and scheduler test suites from the original project.
