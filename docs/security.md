# Security notes

Read this before you give the web app link to anyone.

## What the web app is
A Google Apps Script web app deployed as **Execute as: Me, Who has access: Anyone**. The script runs with the sheet owner's rights.
People reach it with an email and a password you create for them; there is no Google sign-in on the page.

## What protects it
- **Sign-in.** Passwords are created only from the sheet's Tracker menu (14 characters, shown once, only a hash is stored). Five failed sign-ins pause an email for 15 minutes.
- **Owner-only tools.** `setup`, `signOutEveryone` and `resetPasswordForSelected` refuse anyone who is not the tracker owner or the spreadsheet owner. Refusals are written to the Change log.
- **Page permissions.** Every function that reads or writes the sheet checks the person's level (None, View or Edit) for that page. The Admin page changes levels.
- **Tests.** `tests/js/guard.test.js` checks that every public function is guarded. It uses an in-memory stand-in for Apps Script, not Google's servers.

## What it does not protect against
- Anyone who has a valid email and password can use the app within their level. Treat passwords like any shared system login.
- The page is served to anyone with the link, so the sign-in screen is public.
- The owner's Google account is the weak point: whoever controls it controls the sheet and the script.
- Nothing here has had an independent security review.

## Recommendations
- Use it for a small, known team.
- Send passwords privately and separately from the link.
- Back up the sheet before every release (File > Make a copy).
- Keep the repo private if you have one, and never commit Script Properties, passwords or tokens.

Report security problems by opening a private security advisory on the repository.
