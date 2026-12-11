# Orca Docket

[![CI](https://github.com/lucas-caribe/orca-docket/actions/workflows/ci.yml/badge.svg)](https://github.com/lucas-caribe/orca-docket/actions/workflows/ci.yml)

With agents doing the work, the hard part is knowing where it stands. Orca Docket is the board they keep for you.

![The Orca Docket icon and name beside the kanban tab](images/cover.webp)

| | |
|---|---|
| ![An agent turning a plan into cards on the board](images/plans.webp) | ![An agent noting and moving a card from a terminal](images/cli.webp) |
| ![Send to agent on a card's detail](images/send-to-agent.webp) | ![The kanban tab with its phase steps](images/board.webp) |
| ![The sidebar panel](images/sidebar.webp) | |

## How it works

1. **Plan with an agent.** Point it at a plan, or talk the work through. It turns the work into cards, and into phases when you keep a roadmap.
2. **Keep talking.** Agents move their cards as they work. When new work comes up, the agent offers a card the first time, then adds them on its own once you've said yes.
3. **Hand off and check in.** Send a card to an agent from the board. Look up to see what's stuck.

Using Jira or another tracker? Point the agent at a ticket too.

## Install

```sh
orca plugin install lucas-caribe/orca-docket
```

Orca lists the access the plugin asks for and prints the command that approves it. Approving lets the plugin run with your user's access, so it can keep your boards and hand cards to your agents. It needs Orca 1.4.291 or later and Python 3.

## Agents

Agents learn the board on their own. The plugin installs a Claude skill, and agents use it when you ask them to track work. There is nothing to configure. To turn it off, press **Remove** in the panel's footer.

## Your data

Boards live in `~/.local/share/orca-docket`, outside your repos. A repo gets only a small `.orca-docket` folder that keeps itself out of git.

## Learn more

Agents drive the board through a bundled `docket` command, and `docket -h` lists everything. The [CLI reference](docs/cli.md) and [how the plugin works](docs/internals.md) go deeper.

## Develop

Working on the plugin? Start with [AGENTS.md](AGENTS.md).

## License

MIT, see [LICENSE](LICENSE).
