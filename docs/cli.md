# The docket CLI

`cli/docket` is the board's command line tool: Python 3, standard library only. Agents call it through the launcher, `~/.local/share/orca-docket/bin/docket`, which runs the copy inside the loaded plugin. To call it yourself, link the launcher onto your `PATH` as `docket`. `docket -h` lists every command and its options; this page covers what the help leaves out.

## Quick start

```sh
cd ~/code/my-app
docket init                                # register this folder with a new board
docket phase app add Prototype             # phase 1 of the project "app"
docket add app "Sign-in page" --model sonnet
docket move app-1 progress
docket note app-1 "Form and validation done"
docket close app-1 "Merged"                # adds the verdict and moves the card to done
docket -h                                  # every command
```

## Where boards live

Boards live outside the workspaces, in `~/.local/share/orca-docket` (`$DOCKET_HOME` overrides it). Each board file has a `.lock` beside it.

`docket link <name>` lets a folder outside the board's first one use it too, such as another repo or a worktree elsewhere. `link` refuses what `init` refuses: a folder already registered, and one under a registered folder unless `--nested`. It also refuses a board name that is not registered.

`docket unlink` runs only in a registered folder itself, not below one. It refuses when no other folder of the board still exists. It removes the placeholder and its `.gitignore` only while they hold exactly what the CLI wrote, then the `.orca-docket` folder when nothing else is left in it. The registry stays locked until each command's placeholder is written or removed.

The sidebar finds the board the way the CLI does: the nearest registered folder at or above the workspace, a linked one like any other. A repo with `roadmap/board.js` is a roadmap board in its own right, with no registration.

## Commands

The plugin's worker runs its own copy, found from its location in the plugin folder, never one from the `PATH`. `--board <name>` (or `--board=<name>`) runs a board command on the registered board of that name from any folder: the default view, `list`, `show`, `add`, `move`, `note`, `close`, `set`, `phase`, `edit` and `where`. `init`, `link` and `unlink` act on the current folder and refuse it; `prime` and help ignore it. An unknown board name is refused. So is a word starting with `--board` after the command word; put it after `--` to mean the text.

## Cards

A card's title is a short name: one line, at most 60 characters. `add` and `set <id> title` refuse a longer one or one with a line break and change nothing; a card whose title is already longer still takes every other command. The details go in the optional description, Markdown that may span lines: `docket add app "Sign-in page" --description "..."`, or `docket set app-1 description "..."` (an empty value clears it). A description is at most 4000 characters, and one longer is refused; the panel's board list carries no descriptions, only the open card does. The panel shows it in its own section above the check, folded when it is long, and Find in card searches it.

`show` prints the description after the title. The second and later lines of a multi-line description, check or note are indented by two spaces. `list --json` and `show --json` carry `description` (null when there is none); `list` is unchanged. A board without descriptions needs no migration.

## Phases

Phases belong to a project: the board keeps, under `projects`, each project's ordered phases and its current one (`{"web": {"phases": [{"n": 1, "name": "Prototype"}], "current": 1}}`), and a card names its phase by number. A board without the key, or a project without phases, reads as it always has.

`list` and `show` print a card's phase; `list --json` carries it on each card and the phased projects under `projects`. A card moved to another project leaves its phase behind.
