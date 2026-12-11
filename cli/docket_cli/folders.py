"""The commands that register folders: init, link, unlink and where."""

import os
import sys

from docket_cli import storage
from docket_cli.storage import (
    board_path,
    find_file,
    lock_file,
    placeholder_ok,
    read_registry,
    registered_at,
    registry_path,
    remove_placeholder,
    roots_of,
    save,
    store,
    valid_name,
    write_json,
    write_placeholder,
)

NAME_RULE = 'letters, digits, dot, dash, underscore; not "registry"'
TAB_LINE = "docket: the Orca tab opens {}, kept out of git by its folder's .gitignore"


def split_nested(args, literal):
    """(--nested given, the names): the words after -- are names, never --nested."""
    return "--nested" in args, [a for a in args if a != "--nested"] + list(literal)


def require_name(name, hint=""):
    if not valid_name(name):
        sys.exit(f'docket: "{name}" cannot name a board ({NAME_RULE}){hint}')


def register(registry, cwd, name, gone=()):
    """Writes the registry with cwd registered as name, after dropping the folders in gone."""
    for r in gone:
        del registry[r]
    registry[cwd] = name
    write_json(registry_path(), dict(sorted(registry.items())), ".registry.")


def claim_name(name, names, registry):
    """The folders whose board name moves to this folder: those of a name named outright whose
    folders no longer exist. Refuses a name another folder still holds."""
    owners = roots_of(name, registry)
    live = [r for r in owners if os.path.isdir(r)]
    moved = owners if owners and names and not live else []
    if owners and not moved:
        sys.exit(
            f"docket: the board name {name} belongs to {(live or owners)[0]}; pass another: docket init <name>"
        )
    return moved


def init(args, literal=()):
    """literal: the words after --, taken as names, never as --nested."""
    nested, names = split_nested(args, literal)
    if len(names) > 1 or any(a.startswith("-") for a in names):
        sys.exit("usage: docket init [name] [--nested]")
    cwd = os.path.realpath(os.getcwd())
    name = names[0] if names else os.path.basename(cwd)
    require_name(name, "; pass a name: docket init <name>")
    os.makedirs(store(), exist_ok=True)
    lock = lock_file(registry_path())
    registry = read_registry()
    root, held = registered_at(cwd, registry)
    if root == cwd:
        return repair(cwd, held, names)
    # A registered parent already covers this folder; a second board here hides it.
    if root and not nested:
        sys.exit(
            f"docket: {root} (board {held}) already covers this directory (docket init --nested starts a separate board here)"
        )
    # A name named outright moves here, with its board, when none of its folders exists any more.
    moved = claim_name(name, names, registry)
    path = board_path(name)
    kept = os.path.exists(path)
    if not kept:
        save(path, {"updated": None, "cards": []})
    register(registry, cwd, name, moved)
    # The lock holds until the placeholder is written, so no link, unlink or init runs in between.
    placeholder = write_placeholder(cwd)
    lock.close()
    print(path)
    if moved:
        print(
            f"docket: moved the board name {name} here from {', '.join(moved)}, which no longer exists"
        )
    if kept:
        print(f"docket: kept the board already in the store under the name {name}")
    print(f"docket: registered {cwd} as {name}")
    print(TAB_LINE.format(os.path.relpath(placeholder, cwd)))


def repair(cwd, name, names):
    """init in a registered folder: puts back a missing board (empty) and a missing or stale placeholder."""
    if names and names[0] != name:
        sys.exit(f"docket: {cwd} is already registered, with the board {name}")
    path = board_path(name)
    board = not os.path.exists(path)
    placeholder = not placeholder_ok(cwd)
    if not board and not placeholder:
        sys.exit(f"docket: {cwd} is already registered, with the board {name}")
    if board:
        save(path, {"updated": None, "cards": []})
        print(f"docket: started an empty board {path}: the registered one was missing")
    if placeholder:
        print(
            f"docket: wrote the tab placeholder {os.path.relpath(write_placeholder(cwd), cwd)} again"
        )


def link(args, literal=()):
    """Registers the current folder as another root of an existing board, with its tab placeholder.
    literal: the words after --, taken as the name, never as --nested."""
    nested, names = split_nested(args, literal)
    if len(names) != 1 or names[0].startswith("-"):
        sys.exit("usage: docket link <name> [--nested]")
    name = names[0]
    require_name(name)
    cwd = os.path.realpath(os.getcwd())
    os.makedirs(store(), exist_ok=True)
    lock = lock_file(registry_path())
    registry = read_registry()
    roots = roots_of(name, registry)
    if not roots:
        sys.exit(f"docket: no board named {name} is registered (docket init starts one)")
    if not os.path.exists(board_path(name)):
        sys.exit(f"docket: board {name} for {roots[0]} is missing; run docket init there")
    if cwd in registry:
        sys.exit(f"docket: {cwd} is already registered, with the board {registry[cwd]}")
    root, held = registered_at(cwd, registry)
    # A registered parent already covers this folder; a link here hides its board.
    if root and not nested:
        sys.exit(
            f"docket: {root} (board {held}) already covers this directory (docket link --nested links it here all the same)"
        )
    register(registry, cwd, name)
    placeholder = write_placeholder(cwd)
    lock.close()
    print(f"docket: linked {cwd} to the board {name} (also at {', '.join(roots)})")
    print(TAB_LINE.format(os.path.relpath(placeholder, cwd)))


def unlink(args, literal=()):
    """Takes the current folder out of the registry and removes its placeholder folder; the board
    stays, and its only root cannot go."""
    if args or literal:
        sys.exit("usage: docket unlink")
    cwd = os.path.realpath(os.getcwd())
    os.makedirs(store(), exist_ok=True)
    lock = lock_file(registry_path())
    registry = read_registry()
    if cwd not in registry:
        root, held = registered_at(cwd, registry)
        above = f": its board, {held}, is registered at {root}" if root else ""
        sys.exit(f"docket: {cwd} is not a registered folder{above}")
    name = registry[cwd]
    # Only another folder that still exists keeps the board reachable.
    others = [r for r in roots_of(name, registry) if r != cwd and os.path.isdir(r)]
    if not others:
        sys.exit(
            f"docket: {cwd} is the only existing folder of the board {name}; unlink would leave it unreachable"
        )
    del registry[cwd]
    write_json(registry_path(), dict(sorted(registry.items())), ".registry.")
    print(f"docket: unlinked {cwd} from the board {name} (still at {', '.join(others)})")
    left = remove_placeholder(cwd)
    lock.close()
    if left:
        print(f"docket: left the placeholder folder in place: {left}")


def where():
    if storage.BOARD:
        for root in storage.BOARD[0]:
            print(f"root: {root}")
        print(f"name: {os.path.basename(storage.BOARD[1])[: -len('.json')]}")
        print(f"board: {storage.BOARD[1]}")
        return
    if os.environ.get("DOCKET_FILE"):
        print("root: -")
        print("name: -")
        print(f"board: {os.environ['DOCKET_FILE']} (DOCKET_FILE)")
        return
    path = find_file()
    root, name = registered_at(os.path.realpath(os.getcwd()), read_registry())
    print(f"root: {root}")
    print(f"name: {name}")
    print(f"board: {path}")
