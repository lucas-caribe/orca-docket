# Orca Docket: working on the plugin's code

An Orca plugin (id `docket`): a board of cards for the work agents do, a Python CLI over it, and a
sidebar and kanban tab in Orca. Orca transpiles the TypeScript when it loads, so there is no build step.

## Layout

| Path | What it holds |
|---|---|
| `cli/docket` | The board CLI's entry point, a short Python file with no extension, run in isolated mode (`-I`). It adds only its own folder to `sys.path`. Boards live in its central store. |
| `cli/docket_cli/` | The CLI's package: `cli.py` (argument parsing, dispatch), `commands.py` (one function per command), `folders.py` (init, link, unlink, where), `storage.py` (store, registry, board files, lock, tab placeholder), `model.py` (statuses, cards, phases), `views.py` (list and show output), `texts.py` (help and PRIME texts). |
| `src/worker.ts` | The plugin's worker: finds boards, runs the CLI for the pages, sends cards to agents, watches the board file. It runs in Node with the user's access. |
| `src/agents.ts`, `src/send.ts` | The launcher and Claude skill written for agents; Send to agent. |
| `src/protocol.ts` | Types shared by the worker and the pages. |
| `ui/` | The sandboxed pages: the sidebar (`sidebar.html`) and the kanban tab (`docket.html`), with `app.ts`, `store.ts`, `view.ts`, `model.ts` and the fonts. |
| `scripts/` | `agent-checks.sh`, the live check with fresh Claude sessions; `preview.sh` and `preview/`, every page state rendered and screenshotted (`pages.ts` builds them, `pages.test.ts` keeps them in step with `ui/view.ts`). |
| `images/`, `icons/` | Store listing images and panel icons. |
| `.orca/`, `node_modules/` | Generated (`orca plugin types .`, `npm install`) and ignored. Dev tools only: the plugin needs neither at runtime. |

Tests sit beside the code as `*.test.ts`.

## Commands

Use the Orca CLI shim, `~/.config/orca/linux-orca-cli-shim/orca`. `/usr/bin/orca` is the GNOME screen
reader. `npm run test` and `npm run check` use the shim (`ORCA_CLI` overrides its path).

```sh
npm install              # dev tools and the pre-commit hook (husky, lint-staged)
npm run check            # lint, format check, types, shellcheck, orca plugin test .
npm run format           # Prettier and ruff format, in place
npm run lint:fix         # ESLint and ruff, with fixes
orca plugin test .       # the tests alone
scripts/agent-checks.sh  # live check, see below
npm run preview [name]   # every page state, as PNGs in .preview/ (gitignored)
```

`npm run check` needs `ruff` and `shellcheck` on PATH (`uv tool install ruff shellcheck-py`). Without
`shellcheck` the launcher test skips with a message.

`scripts/agent-checks.sh [--model haiku|sonnet|opus]` starts several real `claude` sessions in
throwaway repos, so it spends tokens and takes minutes. Run it after changing the skill, `docket prime`
or the launcher, not on every edit.

`npm run preview` renders every page state with the real markup and stylesheet and screenshots them with a
local Chromium (`PREVIEW_CHROME`, then Playwright's headless shell, then `chromium` or Chrome on PATH). The
optional argument keeps the states whose name contains it.

Tools: ESLint (flat config, typescript-eslint) and Prettier for `src/` and `ui/`, `tsc --noEmit`, ruff
for `cli/docket` and `cli/docket_cli/`, shellcheck for `scripts/*.sh`. The pre-commit hook fixes and checks the staged files.

CI runs `npm run check` and `orca plugin validate .` against Orca's desktop package on pull requests and on
pushes to `main` and version tags; its Orca version is pinned in `.github/workflows/ci.yml`. CodeQL, release-please
(`.github/workflows/release.yml`) and Dependabot run on GitHub.

## Conventions

- No dashes in prose (em or en); use a comma, colon, parentheses or a new sentence.
- Tests never touch `~/.claude/skills`, `~/.local/share/orca-docket`, real sessions or real terminals.
  They set `HOME` and `DOCKET_HOME` to temporary folders and use stand-ins for the host.
- Before calling a UI change done, run `npm run preview`, look at the shots of every state it touches,
  then delete `.preview/`.
- CodeRabbit's review is the review. Only text typed into a terminal or sent to an agent as a prompt,
  and file deletion, also get a second, independent review before they merge.

## Branches and pull requests

- Work goes on a branch off `main` named `<type>/<topic>`: `feat`, `fix`, `refactor`, `docs`, `ci` or `chore`, then
  two or three words in kebab case, such as `fix/search-padding` or `feat/optional-verdict`.
- Every branch lands through a pull request. CI and CodeQL must pass, and CodeRabbit reviews it.
- The title is `<type>: <imperative line>`, using the branch's type, for example `fix: Pad the search field`. The
  squash commit takes the PR title as its subject. `feat` and `fix` are what reach the changelog and the version;
  `feat!:` (or `fix!:`) marks a change that breaks existing boards or setups.
- The body says what changed and why in a few lines, then how it was checked. Leave out how the work went and any tool
  footers.

## Releases

release-please keeps a release PR open on `main` with the next version in `orca-plugin.json` and the `CHANGELOG.md`
entries since the last release. Merging it tags `vX.Y.Z` and publishes the GitHub release, and Orca's Git installs move
to that tag on `orca plugin update`. The version is never edited by hand.

The workflow needs the `RELEASE_PLEASE_TOKEN` secret: a fine-grained token for this repository only, with read and write
access to Contents and Pull requests. When it expires the workflow fails and the token is renewed.

## Loading the plugin in Orca

```sh
orca plugin dev watch .              # load this folder; prints logs and reloads
orca plugin dev reload .             # after a code edit; the approval stays
orca plugin dev reload . --approve   # when the manifest asks for new access
orca plugin validate . && orca plugin check .
```

Orca asks the user to approve the access first (fingerprints look like `ap1-...`). The manifest
(`orca-plugin.json`) holds seven grants:

| Grant | Used for |
|---|---|
| `trusted-worker` | The worker runs in Node with the user's access: it runs the CLI, reads and writes the store and the board's placeholder, and writes the launcher and skill. |
| `storage:own` | The plugin's own key-value storage, for instance whether the agent skill was removed on purpose. |
| `workspace:read` | `workspace.list` and `workspace.readContext`: the focused workspace and its folder, to find its board. |
| `workspace:write` | `editor.open` (opening the kanban tab on the board's placeholder file) and `terminal.focus` (showing an agent's terminal). |
| `agent:launch` | `agent.launch`: Send to agent starting a new agent with the card's prompt. |
| `agent:read` | `agents.list`: the terminal agents and their states, as Send to agent's targets. |
| `terminal:send` | `terminal.sendText`: typing the prompt into an idle agent's terminal. |

The sidebar panel and the kanban tab show the board of the focused workspace. The tab opens on
`.orca-docket/Orca Docket` in the focused workspace's own folder, a self-ignoring placeholder that
names the board's root.
