---
name: tracker-setup
description: "Set up the Delivery Tracker for a new project end to end: create a Google Sheet backlog (or use one the person already has), customise the bundled tracker code, install it in Google Apps Script, create the tabs, seed the PM as owner, deploy the web app and optionally publish it on Google Sites. Use for a new project or client."
---

# Tracker setup (Delivery Tracker, Google Apps Script)

Gives a project a working Delivery Tracker: a Google Sheet as the database and a web app on top (Overview, Backlog, Schedule with Gantt and baseline, RAID log, Documents, Communications, Status Report, RACI, Admin). The code is bundled with this skill under `template/` (Code.gs, Agent.gs, Index.html). The person ends with a sheet, an installed script, a deployed web app link and sign-ins for the team.

Paths below are relative to the folder that holds this SKILL.md.

Best run after `tracker-repo-setup`, which creates a blank repo and empty Drive folders. The repo is optional: skip Step 4 if the person does not want one.

Style: plain, minimal language. Devil's advocate when an instruction could cause harm, then options with a recommendation. Never put secrets in chat, files or repos.

## Hard rules
1. Never type, generate, store or repeat a password. The PM creates every password from the sheet's Tracker menu and sends it privately.
2. If the person brought an existing sheet, back it up before changing anything (Drive connector copy_file, name "BACKUP before tracker setup (date)", into the project's `Backups` folder if it exists). Confirm the copy exists. A sheet created in Step 1 needs no backup.
3. Do not deploy or change live data without the person's approval. Show the pre-flight result and planned changes first, then ask once.
4. Do not share the sheet with the team. The app reads and writes the sheet as its owner.
5. The repo, if there is one, is private and holds no secrets: no passwords, tokens, Script Properties values, or Google credentials.
6. Do not run `setupAgentUser`. The PM agent API in Agent.gs ships switched off. See `docs/agent.md` in the plugin repo; only enable it when the person asks.

## Inputs to collect (ask only for what is missing, one short message)
- Project name (shown in the page title and sign-in screen). Letters, digits, spaces and `. , ( ) _ : / -` only, up to 60 characters. No quotes or ampersands.
- PM and owner: name and Google email. This person must be Team role "PM" with an email, because the first active PM becomes the owner (the only person who can add Admins). They must be the Google account that owns the sheet and will own the script.
- Organisation of the PM (default "Project team").
- Other team members: name, role, organisation, email. Optional; they can be typed in the Team tab later.
- Key dates for the Overview (optional; an empty list is fine).
- The sheet: a link or id of an existing Google Sheet shaped like the template (see Step 1), or nothing, in which case Step 1 creates a blank one.
- The project's repo (owner and name) and Drive folder from `tracker-repo-setup`, if any.
- Whether to publish on Google Sites (default: offer at the end).

## Step 0: Check the template
Run `python3 -I scripts/prepare_tracker.py --help` to confirm the script runs. Confirm `template/Code.gs`, `template/Agent.gs` and `template/Index.html` exist. Read APP_VERSION in Code.gs and PAGE_VERSION in Index.html. They must be equal; if not, stop and tell the person.
Work on copies in the scratchpad. Never edit the files in `template/`.
If there is a repo, attach it and confirm it is blank apart from default files: README.md, CLAUDE.md, .gitignore and `.gitkeep` placeholders. If it already contains tracker code or project data, stop and ask.

## Step 1: The sheet
### Option A: no sheet yet (create a blank one)
Read `template/sheet/Epics_and_Stories.csv`. With the Drive connector `create_file`, pass its text as `textContent`, `contentMimeType` `text/csv` (Drive converts it to a Google Sheet), the title "<Project name> - Epics and Stories", and the project's Drive folder as `parentId` if there is one. Record the file id from the result and read the sheet back to confirm the header row and two sample rows arrived. The two sample rows (E01, E01-S1) are marked "delete me"; tell the person they can overwrite or delete them. The tab must be named exactly `Epics and Stories`; if the new sheet's tab has another name (a CSV import usually names it after the file), stop and ask the person to rename the tab, or rename it for them if a connector tool can.
The sheet is owned by the Google account the connector is signed in as. That must be the PM's account; if it is not, say so and ask the person to open the sheet and File > Make a copy as the PM, then use the copy.

### Option B: the person has a sheet (read only pre-flight)
Download the sheet as xlsx with the Drive connector and parse it with openpyxl. Check and report as a short pass or fail list:
- Tab "Epics and Stories" exists, and one of its first 10 rows has "ID" in column A (the header row). Required headers: ID, Type, Parent epic, Stream, Module, Title, Description, Category, Phase 1 decision, Priority rank, Size, Owner, Status, Build status, Source, Open question. Type holds Epic or Story. IDs look like E01 and E01-S1 (the app generates the next id from these patterns).
- Allowed values in the data match what the app validates: Stream in S1, S2, S3, All; Status in Proposed, Defined, Ready for sprint, In build, In test, Done; Build status in Not started, Partly built, Built on test, Built on production, Decision needed, To verify; Phase 1 decision in Undecided, Include, Defer, Drop; Size in S, M, L, XL; Category in Must Have (core), Must Have (technical), Should Have (enhancement), Could Have (later), To confirm. List any rows that fail. If the sheet uses other values, offer two options with a recommendation: clean the data, or change the lists in the customised Code.gs (CATEGORIES, STREAMS and so on) and Index.html (CATS and the matching option lists) together.
- Other tabs with formulas are left alone. Setup never edits existing columns or formulas.
- Tabs that setup will add if missing: RAID, Documents, Team, Comms log, Change log, Schedule, RACI people, RACI, RACI points, Access, Status report, Baseline, Agent proposals, Agent change sets, Test issues, Test scenarios. Columns added to Epics and Stories: Stage, Updates, Last update, Planned start, Planned finish, Item links. If any of those tabs already exist with other headers, report it; setup only appends missing headers.
- Row counts (epics, stories). Cell limit warning if the sheet is near 10 million cells.
If the structure differs materially, stop and give the person the differences and options. Do not guess.

## Step 2: Prepare the code for this project (local copies only)
Run, with the real values (quote every value; team and key dates are JSON):
```
python3 -I scripts/prepare_tracker.py --template template --out <scratchpad>/rendered \
  --sheet-id <SHEET_ID> --project-name "<Project name>" \
  --pm-name "<PM name>" --pm-email "<PM email>" --pm-org "<Organisation>" \
  --key-dates '[["2027-03-01","Go live"]]' \
  --team '[["Sam Roe","Developer","Acme IT","sam@example.com"]]'
```
The script refuses unsafe values, fills the sheet id, project name, PM row, other team members and key dates, and fails if any placeholder is left. Do not hand-edit the output. Run a syntax check on each rendered file (`node --check` on Code.gs and Agent.gs saved as .js, and on the script block of Index.html). Compute SHA-256 (first 12 characters) of each of the three files and keep them; they are the reference for every later comparison.

## Step 3: Approval gate
Summarise in five lines or fewer: the sheet (new or existing), backup made if relevant, pre-flight result, what the customisation changed (project name, PM and team seed, key dates), what happens next (commit to the repo through a pull request if there is one, install code, run setup, deploy as Execute as Me, access Anyone). Include the devil's advocate note:
- The web app is open to Anyone and protected by sign-in only. Five failed sign-ins pause an email for 15 minutes. Use strong, unique passwords (the Tracker menu generates them).
- `setup`, `signOutEveryone` and `resetPasswordForSelected` are owner only in this version (they check the caller). Say so; it is a safeguard, not a reason to relax.
- The web app runs as the owner, so anyone who can sign in can read and change the sheet through the app within their page permissions. Recommend it for a small, known team.
Offer: proceed, or stop here. Ask once, then continue.

## Step 4: Connect the repo (only if there is one)
On a branch `tracker-setup` of the project repo (never straight to main):
1. Add the three rendered files under `tools/delivery-tracker/` (replace the `.gitkeep`).
2. Add `tools/delivery-tracker/README.md`: what the app is (Google Apps Script web app bound to the project sheet), the three files, the release rule (bump APP_VERSION and PAGE_VERSION together, test, Deploy > Manage deployments > Edit > New version, back up the sheet first), and a Change log, newest first, with one entry: date, upstream (this plugin, its version from `.claude-plugin/plugin.json`, tracker version), what was customised, hashes of the three files.
3. Commit with a plain-words message, push the branch and open a pull request with a short plain description. Do not merge it; tell the person to merge when happy. The code in the editor and the repo must match at the end (same hashes).
No sheet exports, Script Properties, passwords, tokens or user data go into the repo. The sheet id and web app URL are not secret and may appear in CLAUDE.md and the setup record.

## Step 5: Install the code in Apps Script
Use the built-in browser (the person's preferred browser); load the built-in-browser skill first. If Google is not signed in as the sheet owner, ask the person to sign in themselves, then continue.
1. Open the sheet, then Extensions > Apps Script (this creates a project bound to the sheet). Record the script id from the URL.
2. Make three files: Code.gs (exists by default), Agent.gs (a Script file) and an HTML file named exactly `Index` (capital I; Apps Script adds `.html`).
3. Put the code in. Reliable method: read the editor models with `monaco.editor.getModels()` (match each model to its file by name, not by order), call `setValue` with the full text, verify the SHA-256 prefix of the model text against the local file before and after, then focus the editor and press Ctrl+S. The file shown in the editor tab must be the one being changed, or Save stores nothing. Close any dialog before saving. Reload and compare hashes again.
4. Do not click the project title area (opens Rename Project; Escape closes it). Trust the page contents over lagging screenshots; click by element reference or page script and confirm by reading the page.
If the pane stops drawing, navigate back to the editor URL. Saved code survives, unsaved edits do not. If browser automation fails after 2 or 3 attempts, stop and give the person a short manual list (paste each file, create Index, save) instead of looping.
If the Drive `Project Tracker` folder exists, place copies of the three files there for the PM to paste from.

## Step 6: Run setup once
1. In the editor choose Code.gs, select `setup` in the function drop-down, Run.
2. The first run needs permission: Review permissions, the owner's account, Advanced, Go to project (unsafe), Allow. This is the person's own script. The person must approve this consent screen; do not attempt to approve it on their behalf if it asks for credentials.
3. Check the Execution log says "Execution completed" and the sheet now has all the tabs and extra columns listed in Step 1. For an existing sheet re-check with a fresh xlsx download: Stage has the dropdown and every story has a stage; Team has the seeded people; Access has one row with Admin = Owner for the PM; no existing column or formula changed (compare against the backup).
Setup is safe to re-run.

## Step 7: Sign-ins (the person does this)
Give the person these steps in plain words, and wait:
1. Reload the sheet; a Tracker menu appears after a few seconds.
2. In the Team tab, make sure every person has an email, and set Daily update to No for anyone who should not be ticked by default.
3. Click a cell in a person's row, then Tracker > Create or reset password for selected person. Copy the password (shown once, only a hash is stored). Send it privately and separately from the app link. Do this for the PM first.
New people and pages start with Edit access until an Admin changes it on the Admin page. Offer to explain the Admin page after go-live.

## Step 8: Deploy the web app
Deploy > New deployment > gear > Web app. Description `v1`. Execute as: Me. Who has access: Anyone. Deploy, authorise if asked, and copy the Web app URL. Read the dialog to confirm the settings before clicking Deploy. Record the URL.

## Step 9: Verify
- Open the Web app URL. It must show the sign-in screen with the project name, and a version matching APP_VERSION with no mismatch warning.
- Ask the person to sign in as the PM (you cannot, and the built-in browser shares one profile, so signing in as another user replaces the session for every tab). Ask them to check: Overview loads, Backlog shows the right counts, the Admin menu is visible to them, a test update on one story saves and appears in the Change log tab, then to undo the test update.
- Ask them also to click a column heading on Backlog, Documents, Testing and Schedule: an arrow appears and the order changes; a second click reverses it, a third clears it. On the Schedule a "Sorted view" banner shows with Back to plan order.
- Check the sheet afterwards for the Change log entries and that any original formulas still work.
- If there is a repo, confirm the pull request branch hashes equal the code deployed.

## Step 10: Optional Google Sites page
sites.google.com, Blank site named after the project, Insert > Embed > By URL with the Web app URL, full width and about 1,200 px tall, Publish. Send the team the Site link or the Web app URL for full-screen use.
Links to one item (`?page=testing&ti=TI-057`, `?page=raid&id=A-066`) only work on the Web app URL: a Sites embed strips URL parameters. Use the Web app URL in emails.

## Step 11: Record and hand over
If there is a repo: on the same pull request branch (or a follow-up commit), add `docs/setup/tracker-setup-<date>.md`: sheet id, script id, web app URL, deployed version number and description, APP_VERSION, hashes of the three files, plugin version, backup file name and folder (if any), date, what was customised, open items. No passwords, tokens or Script Properties values. Also fill the Core artifacts table in the repo's CLAUDE.md with the sheet link and id, Apps Script id, web app URL, repo and Drive folder (non-secret facts only). If there is no repo, give the person the same facts in the reply to keep.
Add a one-line release instruction: Deploy > Manage deployments > pencil > Version: New version > Deploy (the URL stays the same); take a sheet backup before every release.
Finish with: what is live, the link, the pull request to merge (if any), the three things the person must still do (create passwords, send them privately, check the sheet after the first day), and one next step.

## Failure handling
- Header row not found or tab missing: stop at Step 1 and report.
- Project repo not blank or not reachable: stop at Step 0; offer to run `tracker-repo-setup` or use a different repo, or carry on without a repo.
- Setup throws "Tab not found": the backlog tab name differs from `Epics and Stories`. Ask whether to rename the tab or change CONFIG.BACKLOG in the rendered Code.gs.
- `prepare_tracker.py` refuses a value: show its message and ask for a corrected value.
- Hash mismatch after save: do not deploy. Re-apply, reload, re-check.
- Deployment shows the old version: edit the deployment and choose New version.
- If anything changed an existing sheet unexpectedly, restore from the backup and tell the person.

## Known limits
- The tracker code is Delivery Tracker v1.23.2 as used on the author's own project, with that project's data removed. The blank-sheet flow (Step 1, Option A) and the packaging in this plugin have not yet been run end to end for a second project: treat the first real use as a test, report anything project specific you find beyond what `prepare_tracker.py` replaces, and update this skill afterwards.
- The sheet column "Phase 1 decision" keeps its name; it is part of the sheet structure.
- The automated tests cover the access rules and the rendering, using an in-memory stand-in for Apps Script. They do not exercise Google's servers.
