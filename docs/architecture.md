# Architecture

```
Google Sheet (database)  <--  Apps Script (Code.gs, Agent.gs)  <--  Index.html (page)  <--  people, by email and password
        ^                              ^
   tabs made by setup()        deployed once as a web app
```

- **Sheet.** `Epics and Stories` is the only tab you supply. `setup()` adds RAID, Documents, Team, Comms log, Change log, Schedule, RACI people, RACI, RACI points, Access, Status report, Baseline, Agent proposals, Agent change sets, Test issues and Test scenarios, and adds six columns to the backlog (Stage, Updates, Last update, Planned start, Planned finish, Item links).
- **Code.gs.** Server side: sign-in, access levels, one function per action, email sending, status report.
- **Agent.gs.** The schedule engine, the agent API (off by default) and agent guards that Code.gs calls.
- **Index.html.** The single-page front end.
- **Template and render.** `skills/tracker-setup/template/` holds the three files with `{{PLACEHOLDERS}}`. `scripts/prepare_tracker.py` fills them and writes the files the skill installs. The template is never edited in place.

## Placeholders
`{{PROJECT_NAME}}`, `{{SHEET_ID}}`, `{{PM_NAME}}`, `{{PM_ORGANISATION}}` and `{{PM_EMAIL}}`. Key dates and extra team members are written into marked lines (`KEY_DATES:` and the `TEAM_SEED_BEGIN` / `TEAM_SEED_END` markers).

## Adding a page
Add it to the `PAGES` list in Code.gs, guard every write with `authPage_(token, key, 'Edit')`, add the matching view in Index.html, make every table on it sortable (build each heading with `sHead(key, field, label)`, or `sAria` and `sBtn` inside a `<th>`, and pass the rows through `sSort(key, list, getters)`), bump APP_VERSION and PAGE_VERSION together, and run the tests. The guard test fails if a public function is unguarded.
