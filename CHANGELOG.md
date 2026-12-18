# Changelog

## 0.2.1 (17 Dec 2026)

Bundled Delivery Tracker updated from v1.23.0 to v1.23.2. Only the link handling changed.

- **Links that open one item (tracker v1.23.1 and v1.23.2).** Add `?page=testing&ti=TI-057` to the web app address to open the Testing list with that issue open, or `?page=raid&id=A-066` to open the RAID log with that item open. `?page=testing` alone opens the Testing list. Page access rules still apply; an unknown ID opens the list only. Useful for status emails.
- Links must use the web app (`/exec`) address. A Google Sites page that embeds the tracker strips URL parameters, so a link to the Site opens the Overview. People who only use the Site may need to sign in once on the web app address.

## 0.2.0 (1 Dec 2026)

Bundled Delivery Tracker updated from v1.20.1 to v1.23.0, with project data removed as before.

- **Sortable tables (tracker v1.23.0).** Every table can be sorted by clicking a column heading: Documents, Testing issues and scenarios, RACI, Schedule, Admin and the agent changes list (Backlog and RAID log already could). Click once for ascending, again for descending, a third time to clear. Blanks go last, and each person's choice is saved with their other view settings. Sorting only changes the view, never the sheet. Rows in groups (scenario modules, RACI areas) sort inside their group, and sub-scenarios stay under their parent. On the Schedule, task order is part of the plan, so drag, indent and move are off while sorted and a banner offers "Back to plan order".
- **Testing page (tracker v1.21.0 and v1.22.0).** Under the Backlog menu. Report issues with steps, expected and actual results, severity and files (photos, videos, documents up to 25 MB, kept in a Drive folder the app creates on first upload). Track status and updates. Test scenarios with sub-scenarios, module grouping, linked stories, test cases and a side panel; an issue links to its scenario when its Test case field holds an ID like TS-04. Two new tabs: Test issues and Test scenarios. Same page access rules as the rest.
- **Schedule (tracker v1.20.2 and v1.20.3).** The sheet always holds the dates the page shows (roll-forward before display). An agent change that only edits notes or the task name keeps the stored dates.
- Test environments on the issue form are generic (Test system, Live system, Mock or prototype, Delivery Tracker, Other). The one-off scenario loader from the original project is not included.
- Tests and the publish-safety scan pass. The access-control suite now also covers the Testing functions.

## 0.1.0 (6 Nov 2026)

First public release.

- Two skills: `tracker-repo-setup` (blank private repo and empty Drive folders) and `tracker-setup` (sheet, code, install, deploy).
- Bundled Delivery Tracker v1.20.1 (Code.gs, Agent.gs, Index.html) with all project data removed and placeholders for the project name, sheet id, PM and team.
- Blank starter sheet (`template/sheet/Epics_and_Stories.csv`) so a new project needs no existing spreadsheet.
- `prepare_tracker.py` fills the placeholders, refuses unsafe values and fails on any placeholder left over.
- Tests: rendering, input checks, the access-control suite (every public function guarded; setup and password tools owner only) and a publish-safety scan.
- The PM agent API in Agent.gs ships switched off. Category value "Must Have (current MRP)" is now "Must Have (core)".
- Not ported: the agent API and scheduler test suites from the original project.
