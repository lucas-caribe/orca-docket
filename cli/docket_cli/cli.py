"""The command line: splits the arguments, picks the board and runs the command."""

import sys

from docket_cli.commands import COMMANDS, Call, cmd_unknown, prime
from docket_cli.folders import init, link, unlink, where
from docket_cli.storage import find_file, load, lock_file, select_board
from docket_cli.texts import usage

WRITES = ("add", "move", "note", "close", "set", "phase")
# Commands that register the current folder: no board exists yet for them to name.
FOLDER_COMMANDS = {"init": init, "link": link, "unlink": unlink}


def opts(args):
    out, rest, i = {}, [], 0
    while i < len(args):
        a = args[i]
        if a.startswith("--") and i + 1 < len(args):
            out[a[2:]] = args[i + 1]
            i += 2
        elif a in ("-p", "-s"):
            if i + 1 >= len(args):
                sys.exit(f"docket: {a} needs a value")
            out[a[1:]] = args[i + 1]
            i += 2
        else:
            rest.append(a)
            i += 1
    return out, rest


def split_at_dashes(argv):
    """(the words before the first --, the words after it): the latter are taken as they are, with
    no help and no flags."""
    if "--" not in argv:
        return argv, []
    return argv[: argv.index("--")], argv[argv.index("--") + 1 :]


def take_board(head):
    """(the board named by --board <name> or --board=<name> before the command word, the rest)."""
    if head[:1] == ["--board"]:
        return (head[1] if len(head) > 1 else None), head[2:]
    if head[:1] and head[0].startswith("--board="):
        return head[0][len("--board=") :], head[1:]
    return None, head


def refuse_board_flag(argv, head, board):
    """--board needs a name, and goes before the command: after it, it is refused, never taken as
    text or as another board."""
    if (board is None and argv[:1] and argv[0].startswith("--board")) or board == "":
        sys.exit(f"docket: --board needs a name\n{usage('--board')}")
    if any(a.startswith("--board") for a in head):
        sys.exit(
            f"docket: --board goes before the command (words that start with it go after --)\n{usage('--board')}"
        )


def board_call(path, cmd, args, tail):
    data = load(path)
    as_json = cmd in ("list", "show") and "--json" in args
    if as_json:
        args = [a for a in args if a != "--json"]
    # Only list and add read flags; every other command takes its words as they are, so a note or
    # verdict may start with a dash or be exactly --json, -a, -p or -s.
    o, rest = opts(args) if cmd in ("list", "add") else ({}, args)
    return Call(path, data, rest + tail, o, as_json)


def main(argv):
    head, tail = split_at_dashes(argv)
    board, head = take_board(head)
    if head[:1] == ["help"] or "-h" in head or "--help" in head:
        cmd = head[1] if head[:1] == ["help"] and len(head) > 1 else head[0] if head else ""
        print(usage(cmd))
        return
    refuse_board_flag(argv, head, board)
    # init makes the board find_file looks for, so it runs before it.
    if head[:1] and head[0] in FOLDER_COMMANDS:
        if board is not None:
            sys.exit(f"docket: {head[0]} registers the current folder; it takes no --board")
        return FOLDER_COMMANDS[head[0]](head[1:], tail)
    if head[:1] == ["prime"]:
        return prime()
    if board is not None:
        select_board(board)
    if head[:1] == ["where"]:
        return where()
    path = find_file()
    cmd, args = (head[0], head[1:]) if head else ("", [])
    if cmd in WRITES:
        # Bound to a name so the lock is held until the process exits.
        _lock = lock_file(path)
    call = board_call(path, cmd, args, tail)
    COMMANDS.get(cmd, cmd_unknown)(call)
