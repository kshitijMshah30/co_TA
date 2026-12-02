# Contributing

The Human Interface team works in this repo together. Nobody needs to send files to anyone:
branch, push, open a pull request.

## Easiest: GitHub Codespaces (nothing to install)

On the repo page: green **Code** button > **Codespaces** > **Create codespace**. It installs
everything and starts the app; a browser tab opens with it (first time takes a couple of minutes).
Edit in the browser editor, then commit from its Source Control tab on your own branch.
Stop the codespace when you're done (Code > Codespaces > ... > Stop) to save your free hours.

For a tiny text edit, press `.` on the repo page for a browser editor that doesn't run the app.

## Setup on your own laptop

```bash
git clone https://github.com/egatuna/ai-ta-student-interface.git
cd ai-ta-student-interface
npm install
cp .env.example .env      # optional: local settings; never committed
npm run dev               # http://localhost:5173
```

Run npm commands from inside the project folder, not your home folder.

## Making a change

```bash
git checkout main && git pull            # start from the latest main
git checkout -b yourname/short-topic     # e.g. alex/lab3-steps
# ...edit...
npm run check                            # types + lint + tests; must pass
git add -A && git commit -m "Add Lab 3 steps to the catalog"
git push -u origin yourname/short-topic
```

Then open a pull request on GitHub into `main`. One teammate reviews and merges it.
Don't push straight to `main`.

Keep pull requests small and about one thing. If you change how the app talks to the backend,
update `docs/INTEGRATION.md` in the same pull request.

## Where things live

| You want to change | Look in |
| --- | --- |
| Labs, steps, bench equipment | `src/data/labCatalog.ts` (ids are what the backend sees; don't rename them casually) |
| Uploaded labs (Labs view) | `src/components/LabLibrary.tsx`, `LabEditor.tsx`, `src/store/useLabStore.ts`; manual reading in `src/lib/labManual.ts` |
| Mock TA replies | `src/services/mockClient.ts` (`LIBRARY`, first match wins) |
| Screens and components | `src/components/` |
| Colors and fonts | `src/index.css` (`@theme` tokens) |
| Backend contract | `src/types/intelligence.ts`, `src/lib/intelligenceAdapter.ts`, `docs/INTEGRATION.md` |
| Student sign-in | `src/auth/` and `docs/AUTH.md` |
| Student server, database | `server/student-server.mjs`, `server/db.mjs`, `docs/SERVER.md` (never commit `data/`) |
| Settings | `src/services/config.ts` and `.env.example` |

Tests live next to the code in `__tests__/` folders. Add one when you add logic.

## Rules

* **No secrets.** Never commit `.env`, API keys, passwords or tokens. `.env.example` holds
  placeholders only.
* **Never commit the database** (`data/`, `*.sqlite`). It is in `.gitignore`; keep it that way.
* **No real student data.** No real chat logs, names or emails in code, tests or fixtures.
  Use made-up ones (`jdoe@purdue.edu`). Instructor-facing features wait for the FERPA review.
* **Keep the API contract stable.** The Intelligence team builds against it. Discuss field or
  id changes with them first.
* **Lab manuals stay out of the repo** unless the course staff says they can be shared.
