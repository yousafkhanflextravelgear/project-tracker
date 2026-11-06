---
name: tracker-repo-setup
description: "Create a blank GitHub repo and an empty Drive folder structure for a new project, ready for tracker-setup. Contains only default files, no code and no project data. Use at the start of a new project or client, before tracker-setup."
---

# Tracker repo and folder setup (blank)

Prepares empty places for a new project. Run this first, then `tracker-setup`, which creates the sheet, customises the bundled tracker code, installs it and commits it to this repo.

This skill puts NO tracker code and NO project data anywhere. The new repo holds only default files and empty folders. The repo is optional: if the person does not want one, skip to Step 4 (Drive folders) or skip this skill and go straight to `tracker-setup`.

Style: plain, minimal language. Devil's advocate when an instruction could cause harm, then options with a recommendation.

## Hard rules
1. Never overwrite an existing repo or folder.
2. The repo is private. No secrets, credentials, links to sheets or apps, names of people, dates or any project data in any file.
3. Ask once before creating anything visible (repo, Drive folders), with the full plan.
4. After the initial commit, all changes go through a branch and pull request, not straight to main.

## Inputs (ask only for what is missing, one short message)
- Project name and a short slug (lowercase, hyphens), for example `acme-rollout`.
- GitHub owner and repo name. Default owner: the signed-in GitHub user (look it up, do not guess); default name: the slug.
- Drive parent folder (name or link). Default: a new folder named after the project at the top of My Drive.

## Step 0: Check what is available
- Tools: a way to create a GitHub repo (the GitHub connector, or `gh` through the proxy) and the Google Drive connector. If something is missing, say which and what it blocks. Do not use workarounds that involve credentials.
- Confirm the repo does not exist (a 404 on a private repo can mean no access, so do not rely on a plain curl). Confirm the Drive folder name is free in the parent. If either exists, stop and offer: a different name, or continue inside the existing one without overwriting.

## Step 1: Approval gate
Show the plan in a short list: repo name and visibility (private), the layout below, the Drive folders, and what is deliberately not included (code, sheet link, team, dates, backups). Devil's advocate note: a blank repo means `tracker-setup` makes the first real commit, so keep the two steps close together; recommend running `tracker-setup` straight after. Ask once.

## Step 2: Create the repo
Create a private repo and clone it into the working directory. Layout (empty folders hold a `.gitkeep`):
```
<repo>/
  README.md
  CLAUDE.md
  .gitignore
  tools/delivery-tracker/.gitkeep
  docs/setup/.gitkeep
  docs/backlog/.gitkeep
```

### Default file contents (generic, no project data)
- **README.md**: the project name as the title, one line saying this repo holds the project's delivery tooling and notes, the layout above in a short list, and one line: "The tracker code is added by the tracker-setup skill." Nothing else.
- **CLAUDE.md**: a template with these headings and `TBC` or a one-line instruction under each. No names, ids, links or dates.
  - Project: client, sponsor, PM, developer (all TBC).
  - Core artifacts: a table with columns Artifact, Where, Notes and rows for Tracker sheet, Delivery Tracker web app, Tracker source (this repo, `tools/delivery-tracker/`), Drive folder. All "TBC, filled in by tracker-setup".
  - How each party reaches the sheet: the live app and the Apps Script editor change it; an AI assistant reads it through the Drive connector and cannot edit cells; changes to stories go through the tracker app so they reach the Change log.
  - Working rules: plain minimal language; no secrets in the repo or docs; passwords are only created by the PM from the sheet's Tracker menu; back up the sheet before any destructive change; do not deploy without the PM's approval; every tracker code change bumps APP_VERSION (Code.gs) and PAGE_VERSION (Index.html) together, then Deploy > Manage deployments > Edit > New version; new pages follow the new-page checklist (page in the PAGES list, every write guarded by authPage_).
- **.gitignore**: `*.xlsx`, `*.csv`, `.env`, `*.pem`, `*.key`, `.clasp.json`, `.clasprc.json`, `node_modules/`, `.DS_Store`. The clasp files are listed because they hold Google tokens, and the spreadsheet types because exports can hold project data.

## Step 3: First commit
One commit on the default branch with the files above. Plain-words message such as "Initial blank layout". No force push. Afterwards suggest, but do not apply without approval, protecting main (require a pull request; on a free private repo GitHub may not offer this).

## Step 4: Drive folders (empty)
With the Drive connector, create under the chosen parent:
```
<Project name>/
  Project Tracker/     (empty; tracker-setup puts copies of the code here for pasting)
  Backups/             (empty; tracker-setup puts sheet backups here; delete only when the PM says)
  Docs/                (empty; project documents, numbered "NN Title")
```
Do not create, copy or touch the tracker sheet: `tracker-setup` handles it.

## Step 5: Verify
- Repo: it is private; the tree is exactly the layout above; a search for `Code.gs`, `Index.html`, `docs.google.com`, `script.google.com`, `@` addresses, `password`, `token` and `secret` finds nothing except the generic words in the CLAUDE.md working rules.
- Drive: the four folders exist and are empty.
- Report anything unexpected and stop rather than patching around it.

## Step 6: Hand over
In five lines or fewer: repo link, Drive folder link, that both are empty, and the next step: run `tracker-setup` with the project name, PM name and email, team list and key dates, plus a sheet link if one exists. Give tracker-setup the repo owner and name, the Drive project folder, and the ids of `Project Tracker` and `Backups`.

## Failure handling
- Repo create refused (permission or policy): relay the exact reason, do not retry the same name, offer another owner or skipping the repo.
- Partial creation: list exactly what exists and ask before removing or reusing it.

## Known limits
Not yet run on a second project outside the author's own; treat the first real use as a test and update this skill afterwards.
