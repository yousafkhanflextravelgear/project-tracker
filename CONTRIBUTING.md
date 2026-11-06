# Contributing

Issues and pull requests are welcome.

Before you open a pull request:

```bash
python3 -m unittest discover -s tests -v      # needs Node.js for the guard and syntax tests
python3 scripts/scan_publish_safety.py .      # must report 0 problems
```

Rules for changes to `skills/tracker-setup/template/`:

- Keep APP_VERSION (Code.gs) and PAGE_VERSION (Index.html) equal, and bump both on any change.
- Every public function that reads or writes the sheet must start with a guard (`authPage_`, `authAdmin_` or `guardOwner_`). `tests/js/guard.test.js` fails otherwise.
- Keep placeholders as `{{NAME}}` and teach `scripts/prepare_tracker.py` to fill them. Never commit a real sheet id, script id, address or team name.
