"""The help text (DOC), the guide for agents (PRIME) and the command line agents are told to run."""

import os
import shlex

from docket_cli.storage import store

# The cli folder's own `docket`, the command to name while the store has no launcher.
ENTRY = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), "docket")

DOC = """A personal task board kept in a central store (~/.local/share/orca-docket, or $DOCKET_HOME).

The store holds registry.json (each registered folder and its board's name) and one <name>.json
per board; a board may have several registered folders (docket link). The board is the one named by --board, else $DOCKET_FILE, else the one registered for
the nearest folder at or above the current directory. Every edit goes through this command; notes
append, never replace.

  docket --board <name> <command> ...    a board command on the registered board <name>, from any folder
                                         (--board <name> or --board=<name>, before the command only)

  docket                                 cards in flight and next up, by project
  docket list [-p project] [-s status] [-a] every card (-a includes done and archived)
  docket show <id>                       one card with its notes
  docket add <project> <title> [--description text] [--model m] [--ref r] [--repo r] [--deps a,b] [--check text] [--parent id] [--phase p]
                                         (--phase defaults to the project's current phase)
  docket move <id> <status>              pending | progress | review | blocked | archived | done
  docket note <id> <text>                append a dated note
  docket close <id> [<verdict>]          append the verdict, if any, and move to done
  docket set <id> <field> <value>        title, description, model, ref, repo, deps, check, parent, project, phase
                                         (an empty value clears the field)
  docket phase <project>                 the project's phases in order, with each one's state
  docket phase <project> add <name>      append a phase; it takes the next number
  docket phase <project> rename <p> <name>
  docket phase <project> current <p>     the phase the project is in now
                                         (p: a phase's number or its name)
  docket edit                            open the file in $EDITOR
  docket where                           the registered folder, the board's name and its file
  docket prime                           the guide for agents: what a board is, when and how to use it
  docket init [name] [--nested]          register this folder with a new board (name: the folder's
                                         name; --nested: inside another registered folder)
  docket link <name> [--nested]          register this folder as another root of the board <name>
                                         (--nested: inside another registered folder)
  docket unlink                          take this folder out of the registry, with its tab
                                         placeholder; never the board, nor its only root

-h or --help anywhere in the arguments prints the command's usage and changes nothing. Words after
-- are taken as they are: docket add orca -- -h adds a card titled -h.
"""

PRIME = """Orca Docket: how to keep the user's task board

What it is: the user's task board, which they watch in Orca (the Orca Docket panel in the right
sidebar, and its tab). Each card has an id (web-12: project web, card 12), a short title, a
description, a check, a status and dated notes. Change it only through the commands below, never
by editing its files.

Which board: the one registered for the nearest folder at or above the current directory.
  {L} where                  the registered folder, the board's name and its file
  {L} --board <name> ...     a board command (not init, link, unlink) on <name>, from any folder

When to act:
- The user asks you to track work ("track this", "add these to my board, to-do or task list",
  "make cards for ..."): add one card per piece of work, then tell them the ids.
- The user names a card id (web-12), or a message starts "Board card <id>:": read it with show,
  then work it as below.
- No board here and the user asked for tracking: run {L} init in the root of the repo or
  workspace (it registers that folder with a new board), then add the cards.
- Project: the repo's folder name, unless {L} list -a shows the board already uses another for it.
Planning, notes to yourself and listing files are not tracking. Unless the user asked you to track
work in this conversation or you are working a card, create no cards and no board.

Work for later, once the board is in play (the user asked you to track work in this
conversation, or you are working a card):
- The first time work for later comes up ("we'll need to look at X after this"), ask once:
  "Want a card for X?" Add nothing until they answer.
- Yes: add it. From then on in this conversation, add a card for each new piece of later work
  without asking, with one line saying so ("Added web-14 for the slow login page").
- No: offer no more cards in this conversation.

Phases, for users who keep roadmaps: a project's cards can sit in ordered phases. Create phases
only when the user asks for phases or a roadmap. When a plan clearly has stages, you may ask once
whether to set them up as phases; never create them unasked.
  {L} phase <project>                    the project's phases in order, with each one's state
  {L} phase <project> add "<name>"       append a phase; it takes the next number
  {L} phase <project> current <p>        the phase the project is in now (its number or name)
  {L} add <project> "<title>" --phase <p>   a card in phase p (without it: the current phase)

Writing a card (the panel renders Markdown in the description, the check and notes):
- Title: the work's name in a few words, like a commit subject, at most 60 characters
  ("Stale PR label on build alerts"). No causes, paths, fixes, asides in parentheses or
  step codes like [A7]: order goes in --deps, grouping in --parent or phases, the rest in
  the description. add refuses titles over 60.
- Description: what the work is and why, for whoever picks the card up: context, cause,
  files, plan. Short paragraphs, a list for several points, `code` for commands, paths and ids.
- Check: how to tell it is done: one sentence, or a short list of testable conditions.
- Notes: the result first, in one sentence; a short list for several points. A few lines,
  not a report. A quoted argument can span lines:
    {L} note web-12 "Login fixed: the session cookie lacked SameSite.
    - added the flag to the cookie settings
    - the login tests pass"

Working a card:
1. {L} move <id> progress when you start it.
2. {L} note <id> "<what you did or found>" as you go; each note is dated. Note results, not plans.
3. {L} move <id> review when you report back to the user. Never go from progress straight to done.
4. {L} close <id> "<verdict>" only when the card's check holds; say what you checked.
Never move, note or close a card that was not named to you or added by you in this conversation,
and leave other people's and agents' cards alone.

Commands:
  {L}                                    cards in flight and next up
  {L} list [-p <project>] [-a]           every card (-a: done and archived too)
  {L} show <id>                          one card: its description, check and notes
  {L} add <project> "<title>" [--description "<what and why>"] [--check "<how to tell it is done>"] [--deps <id>,<id>]
  {L} move <id> <status>                 pending, progress, review, blocked, archived or done
  {L} note <id> "<text>"                 append a dated note
  {L} close <id> "<verdict>"             append the verdict and move the card to done
  {L} set <id> <field> <value>           title, description, check, deps, repo, parent, project, phase
  {L} init                               register the current folder with a new board
-h after any command prints its usage and changes nothing; {L} -h lists every command."""


def usage(cmd):
    """The docstring's lines for one command (with their continuation lines), or all of it."""
    lines, out, keep = DOC.strip().splitlines(), [], False
    for ln in lines:
        if ln.startswith("  docket "):
            keep = ln.split()[1:2] == [cmd]
        elif not ln.startswith("    "):
            keep = False
        if keep:
            out.append(ln)
    return "\n".join(out) if out else DOC.strip()


def shown(path):
    """A path with the home folder as ~, as an agent types it."""
    home = os.path.expanduser("~").rstrip("/")
    return "~" + path[len(home) :] if home and path.startswith(home + "/") else path


def shell_word(path):
    """shown(path) as one shell word: quoted when it needs it, the leading ~/ left for the shell."""
    text = shown(path)
    return "~/" + shlex.quote(text[2:]) if text.startswith("~/") else shlex.quote(text)


def agent_cli():
    """The command agents run: the launcher Orca Docket writes in the store (<store>/bin/docket),
    which follows the plugin wherever it is loaded from; this file while there is none."""
    launcher = os.path.join(store(), "bin", "docket")
    if os.path.isfile(launcher):
        return shell_word(launcher)
    home = os.environ.get("DOCKET_HOME")
    return (f"DOCKET_HOME={shlex.quote(home)} " if home else "") + shell_word(ENTRY)
