# Agent Instructions

## Product & UX principles

RunNx makes PacBio Revio/SPRQ-Nx run scheduling and cell-reuse tracking fast and error-free for lab users who are not developers. Apply these to **every** user-facing change (bug fix or feature), not just when reminded:

- **Aligned with app goals**: prefer the fix that serves accurate, low-friction lab scheduling over a technically interesting detour. If a change touches scheduling rules, re-check the scheduling reference (below) so behaviour still matches vendor-documented instrument constraints.
- **Aligned with Revio ICS methodology**: scheduling emulates the Revio ICS — flag when a change goes against it.
- **Seamless**: extend the existing screen, don't bolt on. Reuse existing components/patterns (`ConfirmModal`, the shared `Badge`/`Note` tone maps, existing modal/drawer/table conventions) rather than inventing new ones for the same job.
- **Efficient**: minimize clicks/scrolling/context-switches for the common case; don't trade a rare edge case for friction on the everyday path. Same for implementation — no needless abstraction, no premature scope creep.
- **Transparent**: current state, why something is blocked/locked, and what an action will do should be obvious at a glance (status badges, tooltips, Help text) — never a silent state change or an error the user can't act on.
- **UX/UI first**: reason about the interaction from the lab user's perspective before writing code, and verify visually in the running app (the `run`/`verify` skills, or a manual dev-server check) — not type-checks or tests alone.
- **Leave code clean**: remove certified-redundant code and unused helpers; delete stale commented code. Keep only comments that help an AI agent; use human-readable names.

## App version

The version shows in the navbar (top-right, low-contrast grey — `frontend/src/components/layout/AppShell.tsx`, sourced from `frontend/package.json`'s `version` via Vite's `define` as `__APP_VERSION__`). **Bump `frontend/package.json`'s `version` as part of every change** (semver `MAJOR.MINOR.PATCH`), not as a separate step, so the deployed build is always identifiable at a glance:

- **PATCH** (`0.2.0`→`0.2.1`): bug fixes, copy/style tweaks, no-behaviour-change refactors, and small incremental upgrades to an already-existing feature.
- **MINOR** (`0.2.0`→`0.3.0`): a genuinely **new**, backwards-compatible user-facing feature or capability — not an enhancement to an existing one.
- **MAJOR** (`0.2.0`→`1.0.0`): breaking changes or a deliberate release milestone — only when explicitly intended.

### Tags and releases

Pushing a tag builds the frontend and backend container images and publishes them under the tag's version. Tags are plain semver, **never prefixed with `v`** (the navbar's "v" is display only):

- **Release — `X.Y.Z`, only on a commit already on `main`.** Publishes images tagged `X.Y.Z` and `latest`. Tag the merge commit after the PR lands, never a branch commit. A plain `X.Y.Z` tag off `main` is a mistake: delete it, don't publish from it.
- **Release candidate — `X.Y.Z-alpha.N` / `X.Y.Z-beta.N`, any branch.** Publishes images tagged with that exact version, never `latest`. Use the version it's heading to (`0.61.0-beta.0` before `0.61.0`).
- **A tag's `X.Y.Z` must equal `frontend/package.json`'s `version`** at the tagged commit, so the navbar shows what was published. This is not enforced; check before tagging.
- Never move or reuse a tag once pushed — cut the next version instead.

**Claude never creates or pushes tags unless explicitly asked.** When asked, first confirm the commit is on `main` (for a release) and that `package.json` matches the tag.

## Dependencies

**Never downgrade a package to dodge an error — fix forward against the declared version.** If a downgrade is genuinely the only correct fix (e.g. a release is actually broken), stop and flag it with the reason — never silently. Edit `package.json`/lockfiles in place, never regenerate them from memory, so pinned versions never drift backwards. Leave Dependabot upgrade PRs alone (a separate, human-reviewed workflow) unless explicitly asked.

**Backend deps** live in `backend/pyproject.toml` as version **ranges**; `backend/requirements.txt` (runtime) and `requirements-dev.txt` (+ dev) are the pinned, hash-verified locks that Docker and CI install — compiled from pyproject with pip-tools, resolved for **Python 3.14**. After changing a backend dependency, regenerate both with pip-tools (never by hand): install `pip-tools` and re-run the `pip-compile` command printed at the top of each file — or `make lock` from `backend/` if you have GNU make — then commit them with the pyproject edit. A stale lock fails CI on the hash check.

## Database migrations

Schema changes go through Alembic (`backend/alembic/versions/`). Production runs Postgres, while the integration tests build the schema from the models on SQLite, so `backend/tests/migrations` is the only place migrations actually run. A bare `pytest` leaves it out so the everyday run stays fast; CI runs `pytest tests` (everything) against a throwaway Postgres 18 on every push. To run it before pushing, use `pytest tests/migrations` in the devcontainer (it has its own throwaway Postgres, `migrations-db`); elsewhere it skips unless `MIGRATION_TEST_DATABASE_URL` points at a throwaway database whose name ends in `_migrations` (any other name fails, so a real database is never emptied).

- **Postgres 18 is the target, but older deployments still run 16** until they're replaced. Keep migrations to features Postgres 16 has; flag anything that needs 17 or 18 (e.g. `uuidv7()`, virtual generated columns) in the PR.
- `test_migrations.py` runs every migration on empty tables: one head, upgrade then `alembic check` (models must match the migrations), and every downgrade runs and upgrades again (it doesn't compare the schema it restores).
- **A migration that moves or transforms existing rows needs a data test** in `test_data_migrations.py`, written with the migration: upgrade to the revision before, insert rows with raw SQL, upgrade, assert, downgrade, assert, and add its id to `COVERED`. The docstring there has the pattern.
- `test_every_data_migration_has_a_data_test` catches most of these by scanning each migration for `op.execute`, `bulk_insert` or `get_bind()`. This is a heuristic, and a known cost: a migration that runs only DDL through `op.execute` is flagged too. Add such a migration to `DATA_TEST_EXEMPT` with the reason. Don't exempt a migration that really changes rows.

## Frontend tests

Vitest (it reads `vite.config.ts`, so the `@/` alias, `define` values and CSS modules work in tests as in the app) with jsdom for every test, and React Testing Library for components and hooks. Tests sit next to their source as `*.test.ts` (plain logic) or `*.test.tsx` (anything rendered). `npm test` runs them all; CI runs it on every push.

- **Rendering:** use `renderWithProviders` / `renderHookWithProviders` from `src/test/render.tsx`. They wrap the code in the app's providers from `main.tsx` (a fresh React Query client with retries off, a `MemoryRouter`, the toast region). Pass `route` (and `path` for `useParams`) to start on a URL. `renderWithProviders` returns a `user` from `@testing-library/user-event`: click and type through it rather than firing DOM events.
- **Find things as a user would:** `screen.getByRole("button", { name: "Save" })`, `getByLabelText`, `findByText` (waits). Use `data-testid` only when nothing visible identifies the element.
- **Backend:** mock the API module the component uses with `vi.mock("@/api/<module>")` and set what each call returns, including errors (`new ApiError(409, body, "detail")` from `@/api/client`). Tests of `src/api/*` themselves stub `fetch` (`vi.stubGlobal`) to check the URL, body and the `X-RunNx` headers. MSW isn't used: every request goes through the one `fetch` in `api/client.ts`.
- **Time:** `vi.useFakeTimers()`, and pass `fakeTimers: true` to `renderWithProviders` so `user` advances them. To pin only "today", fake just the date: `vi.useFakeTimers({ toFake: ["Date"] })`. CI runs in UTC, where local time and UTC agree, so a missing local ↔ UTC conversion can't fail there: for a test of one, call `inTimeZone("Europe/London")` (`src/test/timeZone.ts`) in its `describe` and use a summer (BST) date.
- `src/test/setup.ts` unmounts everything and clears the toast after each test; `unstubGlobals` undoes `vi.stubGlobal`.
- Drag and drop (`@dnd-kit`) isn't simulated in jsdom: test the drop logic as plain functions (`blockedDrop.ts`, `noteMove.ts`).

## Local dev

Native dev on local disk (`c:\Users\jw24\dev\sprq-nx-planner`): `npm run dev` (frontend, port 5173) + `uvicorn --reload` (backend, port 8000) against SQLite `backend/dev.db`. No Docker here. Use the `py` launcher or `backend/.venv/Scripts/python.exe` — **never bare `python`** (it resolves to a broken Windows Store stub). Process-hygiene, PATH, and Alembic-on-`dev.db` gotchas: read `docs/dev-notes.md` when a dev-env issue bites.

`docs/` is its own **private git repo**, gitignored here: on a new machine clone it into `docs/`, and commit edits to anything under `docs/` (roadmap, Help map, scheduling reference) in that repo, never in RunNx.

## Deployment

Deployed on a Hetzner VM (`37.27.2.77`, `http://37.27.2.77:8080/`), checked out at `/opt/sprq-nx-planner`, run via the root `docker-compose.yml` (nginx + FastAPI + Postgres — Postgres in prod, not SQLite). Redeploy after pushing: `cd /opt/sprq-nx-planner && git pull && docker compose up -d --build`. The frontend is on **8080** deliberately (the VM shares host port 80 with an unrelated service) — check `ss -tlnp` before ever changing published ports. Full runbook + gotchas: `docs/deployment-notes.md`.

## Scheduling domain reference

Before any change that draws from or affects scheduling — cell reuse, the 108-hour window, run/cycle batching — read `docs/pacbio-sprq-nx-scheduling-reference.md`. It maps this app's scheduling rules onto the source PacBio Revio/SPRQ-Nx technical document, with file:line references into the current code. Re-check it (and the source PacBio deck, held outside this repo) before changing `engine/constants.py`, the window/status logic in `services/cell_service.py`, the reuse-ordering sorts in `engine/packing.py` / `engine/slot_scheduling.py`, the cost tables in `engine/kpis.py`, or the cell/tray reassignment logic in `services/placement_service.py` (`move_sample`, `_move_sample_to_new_cell`, `_resolve_cell_choice`). Several of those constants/constraints (3-use cap, single 108h deadline from first use, reuse-before-new-cell priority, cost-per-use figures, a cell's fixed tray/well position for life) are direct implementations of vendor-documented instrument behaviour or this app's physical-cell invariants, not arbitrary choices.

## Help tab

The user-facing **Help** tab (`frontend/src/pages/HelpPage/`) documents every screen for non-technical lab users and is backfilled from the UI, so it silently goes stale unless updated alongside UI changes. **When you change a user-facing feature, interaction, alert/Note message, tooltip, or colour/badge meaning, update the matching Help section in the same change** — treat it as part of the definition of done. The page → Help-section map and the legend/tone rules are in `docs/help-tab-map.md`.

## Settings tab & dev tools

The **Settings** tab (`frontend/src/pages/SettingsPage/`) groups the lab-configurable settings (sample defaults, scheduling thresholds, movie scheduling, credit-email template) plus a read-only instrument/scheduling **facts** card (vendor-locked constants — never editable). Editable settings ride the validated, audit-logged `settings_service` → `/api/settings` path; the movie-time rules + default reach the DB-free engine as an `engine/constants.MovieRules` bundle via `settings_service.get_movie_rules`. Movie-time *values* (12/24/30) stay fixed by design — only the default and the per-length cell rules are editable.

The raw DB inspection/mutation tools (`DeveloperTools.tsx`, backed by `backend/app/api/admin.py`) live behind the sidebar's **"Show developer tools"** reveal. They bypass all normal business logic and service-layer invariants, and the app has no auth, so they are **switched by `DEV_TOOLS_ENABLED`** (`backend/app/config.py`, **default off**):

- Backend: a router-level dependency (`admin.require_dev_tools`) answers 404 on every `/api/admin` route while it's off, checked per request (not at import) so tests can switch it. `main.py` also leaves the router out of the OpenAPI schema when it starts off.
- Frontend: decided at **runtime** from `GET /api/settings/features` (`{"dev_tools": bool}`), never `import.meta.env` — the same images run in every deployment. `settingsSections.ts` decides what the sidebar lists; the reveal button shows only when the flag is on.
- On in `docker-compose.yml` (`${DEV_TOOLS_ENABLED:-true}`, so the devcontainer has it too) and `backend/.env.example`.
- Tests: `tests/integration/conftest.py` turns it off for every test whatever the environment; use the `dev_tools_on` fixture for anything that calls `/api/admin` (including reading `audit_log` through it). `test_dev_tools_gate.py` checks every admin route 404s when off — a new admin route is covered automatically.
- Anything new that edits data outside the service layer goes under `/api/admin`, so it follows the switch. With sign-in (jmtcsngr/sprq-nx-planner#71), this switch becomes a role check.

- "Clear table" = `DELETE FROM` (empties rows, keeps schema), not `DROP TABLE` — a deliberate choice so the table stays immediately usable without an Alembic re-migration.
- MLWH (Multi-LIMS Warehouse, MySQL) is read-only and configured by the deployment only (`MLWH_DATABASE_URL`, `MLWH_PASSWORD`, `MLWH_SSL_CA`, `MLWH_SSL_VERIFY`; `backend/app/services/mlwh.py`). Never accept connection details from a request. RunNx must keep working with MLWH unset or down: build the engine lazily via `mlwh.get_engine()`, keep the short timeouts, and turn failures into results the UI can show. TLS is always on.
- Admin actions do not write to the `AuditLog` — that trail models real domain actions via their service-layer invariants, which these tools deliberately bypass.
