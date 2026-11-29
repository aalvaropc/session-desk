# Contributing to Session Desk

The application ships as a Python package with bundled TypeScript output. Use
Python 3.9 or later and uv. The frontend build uses Node.js 22 in CI.

## Run from a checkout

```sh
uv sync --locked --group dev
npm ci --ignore-scripts
npm run build
uv run session-desk --demo --serve --port 0
```

Open the URL printed in the terminal. The demo uses temporary synthetic
provider directories. Reloading it restores the sample data and discards
interactive changes made in the tab. To test against your local catalog, use
`uv run session-desk start --open`. Stop and restart the managed instance
after switching branches.

## Checks

```sh
uv run python -m unittest discover -s tests -v
uv run ruff check src tests
uv run ruff format --check src tests
uv run mypy src
npm run build
npm run format:check
npm run test:unit
npx playwright install chromium
npm run test:e2e
uv build --out-dir dist
uv run python scripts/check-wheel.py dist
```

Browser tests start an isolated demo on port 8766 and a temporary-file local
workspace on port 8768. Keep these ports free. Set `PYTHON` to the checkout's
Python executable when the test launcher should use it in place of the default
system interpreter. For example, on macOS or Linux run
`PYTHON=.venv/bin/python npm run test:e2e`.

For timing changes that affect discovery, search or project opening, record a
baseline and an updated run on the same machine. The script uses generated
histories and prints timings, response size and index size.

```sh
uv run python scripts/benchmark-projects.py 1000 10000
```

## Provider fixtures and screenshots

Build a minimal synthetic transcript with the same record types, nested fields
and timestamps as the format you're testing. Use invented request text, paths,
session IDs and provider metadata. Keep messages used for searching distinct
enough to target an exact source position. Add a case in the appropriate
provider or workspace test and use the browser fixture for behavior that
crosses the API and reader.

Capture screenshots from the synthetic demo and use the sample project
`atlas-web` to exercise the project sheet. The **Publish synthetic demo**
workflow builds the standalone version from `main`. Run it after the change
lands when the published demo needs to reflect a new feature.

## Code boundaries

Provider-specific parsing belongs in `src/session_desk/providers/`.
Catalog, indexing and persistence belong in `src/session_desk/services/`.
The HTTP server validates and transports requests. `frontend/app.ts`
coordinates interaction, `frontend/views.ts` renders the view and
`frontend/i18n.ts` owns interface strings.

Use descriptive names, focused functions and regression tests. Record tradeoffs
in [Architecture](docs/architecture.md). Add a failing regression test before
changing removal, restoration, keyboard behavior or persistence. Use the
existing convention of keeping explanations in the documentation.

Commit the rebuilt assets with TypeScript changes. CI tests the Python package
and wheel on Linux, macOS and Windows, and runs frontend checks and Chromium
tests on Linux.

## Pull requests

Use a Conventional Commits title. Describe the concrete behavior change, the
case it addresses, checks that passed and any known limitations. Keep AI co-authorship trailers out of commits.
