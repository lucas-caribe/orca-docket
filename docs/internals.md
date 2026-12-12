# How Orca Docket works

Orca Docket shows a board in two places: a list in the right sidebar and a kanban in a tab. Both ask the plugin's worker, which runs the `docket` CLI and refreshes the pages when the board file changes. [AGENTS.md](../AGENTS.md) maps the code, the commands and the grants.

## Where boards live

Boards live in one store, `~/.local/share/orca-docket`, outside your repos. A registry there maps each registered folder to its board. A folder uses the board of the nearest registered folder at or above it. Registering a folder adds a small `.orca-docket` folder that keeps itself out of git. It holds a placeholder file, because Orca opens tabs only on files inside a workspace. The kanban tab opens on it and shows that folder's board, whichever workspace has focus. Open also writes this folder in the focused workspace's own folder when that sits below the board's root, with a placeholder that names the board's root. The [CLI reference](cli.md) covers registering and linking folders.

## How the sidebar picks a project

The sidebar follows the focused workspace. It tries three signals and stops at the first that names exactly one project. First, the workspace's folder below the board's root may be a project's name. Next, one project's cards may name the workspace's repo most often. Last, the repo's name before its first dash may match. A worktree counts as its repo. With no match, the panel asks you to pick from the menu. Your pick holds until the focused workspace changes. The tab keeps its own pick.

## What Send to agent does

Send to agent sits in an open card's header. It previews the target and the exact prompt before anything goes out. The target is an agent in the focused workspace that is ready for a prompt, or a new Claude agent. A new agent starts as an Orca chat by default. The target menu ends with an Open in row, Chat | Terminal, shown when the menu holds the new agent; Terminal starts it in a terminal instead, and the last pick is remembered. A terminal start is not confirmed: Orca types the prompt once the agent is ready. A chat starts through Orca's own command line (`orca agent launch --surface chat`), and the page says what started. Orca refuses a chat before starting anything when Claude cannot open as one there; when it cannot check, it may open a terminal, and the page says why. When Orca could not confirm the prompt arrived, the page says so, and the card is not sent again for you. The prompt names the card and the command that reads it. No card text goes in. At send time the worker checks the target again and refuses if it changed. The agent that takes the card moves it.

## How agents learn the board

When the worker starts, it writes a launcher, `~/.local/share/orca-docket/bin/docket`, that runs the plugin's CLI. It also installs a Claude skill in `~/.claude/skills/orca-docket`. The skill wakes only when you ask an agent to track work or talk about your board. It tells the agent to run `docket prime` for the rules. The plugin never overwrites a skill you edited or one it did not write. The panel's footer shows whether agents know about your boards. **Remove** deletes the skill and remembers the choice across restarts. **Add** writes it again.

