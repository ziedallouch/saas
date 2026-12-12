---
name: demo-video
description: Use when asked for an explanatory or demo video of the ERP project, a screen recording or walkthrough of the portals (staff portal :4200, tenant portal :4201), "vidéo explicative", "vidéo de démonstration", "enregistrer la navigation", or when the recorded tour must be updated after a page or menu changes.
---

# Demo video of the portals

The tour is a Playwright script in `tools/video/` that drives Microsoft Edge through both portals,
burns French captions into the page, and writes one `.webm` per portal. It is **read-only**: it never
clicks Save, Delete or Submit, so recording does not change the dev database.

| File | Role |
|---|---|
| `tools/video/scenario.mjs` | the tour: portals, steps, captions — edit this to change the video |
| `tools/video/record.mjs` | the engine: sign-in, caption overlay, highlight + click, video files |
| `tools/video/out/` | `01-plateforme.webm`, `02-client.webm` (gitignored) |

## Before recording

1. The stack is up (see `docs/CURRENT_STATE.md` → "Run locally"): Docker `dev-postgres-1`, `dev-keycloak-1`,
   `dev-redis-1`; core :3000, gateway :8081, `ng serve subscription` :4200, `ng serve main` :4201.
   Check: `Get-NetTCPConnection -State Listen -LocalPort 3000,8081,4200,4201,58080`.
2. Dependencies, once: `cd tools/video; npm install; npx playwright install ffmpeg` (the ffmpeg is
   Playwright's recorder; the browser is the installed Edge, no browser download).
3. **Credentials are typed by the user, never by the agent.** The passwords are not in the repo.
   - Default: run the script with no password set. A visible Edge window opens per portal on the Keycloak
     form (username pre-filled); tell the user to sign in there. The script waits up to 5 min, then records.
   - Or the user sets `$env:DEMO_STAFF_PASSWORD` / `$env:DEMO_TENANT_PASSWORD` in their own terminal.
   - Users default to `superadmin` and `acme-admin` (override: `DEMO_STAFF_USER` / `DEMO_TENANT_USER`).
   - The sign-in is kept in `out/.auth-N.json` (gitignored) and reused while the Keycloak session lives, so
     re-recording after a scenario fix asks for nothing. Delete those files to force a new sign-in.

## Recording

```powershell
cd tools/video
node record.mjs            # both portals, headless
node record.mjs --headed   # watch it run
node record.mjs --only=2   # one portal only (1 = plateforme, 2 = client)
```

Sign-in happens in a context that is **not** recorded; its Keycloak SSO cookie is handed to the recorded
context, so the videos start on the portal home, not on the login form. One context per portal because both
portals share one Keycloak session — a single context would switch identity.

## Changing the tour

Steps in `scenario.mjs`: `{ menu: 'Label' }` clicks a sidebar entry (exact label from the menu, as in
`projects/*/src/main.ts`, `module-menu.ts` or the module `manifest.json` navigation), `{ click: 'text' }`
clicks visible text, `{ goto: '/path' }` navigates directly, `{ say }` alone shows a caption. Each step
takes `say` (French caption) and `hold` (ms, default 2500). A menu entry missing for the user is logged
and skipped, not fatal. Keep every step read-only.

## Common failures

| Symptom | Cause |
|---|---|
| `DEMO_..._PASSWORD is not set` | the variable was set in another window — env vars are per-shell |
| `login failed for …` | wrong password, or the user does not fit that portal (staff vs tenant) |
| `Executable doesn't exist … ffmpeg` | run `npx playwright install ffmpeg` |
| timeout waiting for `.layout-menu` | that portal's `ng serve` is not running, or the gateway :8081 is down |
| `menu entry … skipped` | the label changed or the tenant's pack lacks the module — fix `scenario.mjs` |

Need an `.mp4` or one merged file: convert/concatenate with ffmpeg (not installed by default — ask first).
