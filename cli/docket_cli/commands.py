"""The board commands, one function each. A command takes a Call: the board file, its loaded data
and the words after the command; it saves the board itself when it changes it."""

import filecmp
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime

from docket_cli.model import (
    FIELDS,
    MODELS,
    PHASE_STATES,
    STATUSES,
    card,
    checked_description,
    checked_title,
    phase_name,
    phase_of,
    phase_states,
    phases_of,
)
from docket_cli.storage import lock_file, read_registry, registered_at, save, valid_name
from docket_cli.texts import DOC, PRIME, agent_cli, shown
from docket_cli.views import (
    listed,
    print_card,
    print_cards,
    print_in_flight,
    print_list_json,
    print_show_json,
)


class Call:
    """What a command gets: the board file, its loaded data, the words after the command, the
    flags list and add read (o), and whether --json was given."""

    def __init__(self, path, data, rest, o=None, as_json=False):
        self.path, self.data, self.rest = path, data, rest
        self.o, self.as_json = o or {}, as_json


def prime():
    cli = agent_cli()
    print(PRIME.replace("{L}", cli))
    cwd = os.path.realpath(os.getcwd())
    root, name = registered_at(cwd, read_registry())
    print()
    print(
        f"Here ({shown(cwd)}): board {name}, registered at {shown(root)}."
        if root
        else f"Here ({shown(cwd)}): no board yet."
    )


def cmd_default(c):
    print_in_flight(c.data)


def cmd_list(c):
    cards = listed(c.data, c.o, c.rest)
    if c.as_json:
        print_list_json(c.data, cards)
    else:
        print_cards(cards)


def cmd_show(c):
    if c.as_json:
        print_show_json(c.data, c.rest[0])
    else:
        print_card(c.data, c.path, card(c.data, c.rest[0]))


def next_number(data, project):
    """The number after the highest <project>-<n> id on the board. Every card counts, whatever its
    project now is: a card moved to another project keeps its id."""
    taken = re.compile(re.escape(project) + r"-(\d+)")
    nums = [int(m.group(1)) for x in data["cards"] if (m := taken.fullmatch(str(x.get("id", ""))))]
    return 1 + max(nums, default=0)


def cmd_add(c):
    o, data = c.o, c.data
    project = c.rest[0]
    title = checked_title(" ".join(c.rest[1:]), "add")
    if o.get("model") and o["model"] not in MODELS:
        sys.exit(f"docket: model is one of {', '.join(MODELS)}")
    # A new card of a project with phases lands in the current one unless --phase names another.
    phase = (
        phase_of(data, project, o["phase"])
        if o.get("phase")
        else phases_of(data, project)["current"]
    )
    n = next_number(data, project)
    new = {
        "id": f"{project}-{n}",
        "project": project,
        "title": title,
        "description": checked_description(o["description"]) if o.get("description") else None,
        "status": "pending",
        "model": o.get("model"),
        "ref": o.get("ref"),
        "repo": o.get("repo"),
        "parent": o.get("parent"),
        "deps": [d for d in o.get("deps", "").split(",") if d],
        "check": o.get("check"),
        "phase": phase,
        "notes": [],
    }
    data["cards"].append({k: v for k, v in new.items() if v not in (None, "")})
    save(c.path, data)
    print(new["id"])


def cmd_move(c):
    if c.rest[1] not in STATUSES:
        sys.exit(f"docket: status is one of {', '.join(STATUSES)}")
    card(c.data, c.rest[0])["status"] = c.rest[1]
    save(c.path, c.data)


def append_note(c, cmd, prefix):
    target = card(c.data, c.rest[0])
    text = " ".join(c.rest[1:])
    if not text.strip():
        sys.exit(f"docket: {cmd} needs a text")
    add_dated(target, f"{prefix}{text}")
    return target


def add_dated(target, text):
    target.setdefault("notes", []).append(f"{datetime.now().strftime('%Y-%m-%d %H:%M')} {text}")


def cmd_note(c):
    append_note(c, "note", "")
    save(c.path, c.data)


def cmd_close(c):
    verdict = " ".join(c.rest[1:])
    if verdict.strip():
        target = append_note(c, "close", "closed: ")
    else:
        target = card(c.data, c.rest[0])
        add_dated(target, "closed")
    target["status"] = "done"
    save(c.path, c.data)


def set_phase(data, target, value):
    if value.strip():
        target["phase"] = phase_of(data, target["project"], value)
    else:
        target.pop("phase", None)


def set_plain(target, cid, field_name, value):
    # Phase numbers belong to a project: a card that changes project leaves its phase behind.
    if (
        field_name == "project"
        and value != target["project"]
        and target.pop("phase", None) is not None
    ):
        print(
            f"docket: cleared the phase of {cid}; tag it in {value} with docket set {cid} phase <p>"
        )
    target[field_name] = [d for d in value.split(",") if d] if field_name == "deps" else value


def cmd_set(c):
    cid, field_name, value = c.rest[0], c.rest[1], " ".join(c.rest[2:])
    if field_name not in FIELDS:
        sys.exit(f"docket: field is one of {', '.join(FIELDS)}")
    target = card(c.data, cid)
    if field_name == "title":
        value = checked_title(value, "set", cid)
    if field_name == "description":
        value = checked_description(value)
    if field_name == "phase":
        set_phase(c.data, target, value)
    else:
        set_plain(target, cid, field_name, value)
    save(c.path, c.data)


PHASE_USAGE = "usage: docket phase <project> [add <name> | rename <p> <name> | current <p>]"


def phase_list(data, project):
    rows = phase_states(data, project)
    if not rows:
        print(f"docket: project {project} has no phases (docket phase {project} add <name>)")
    for p, state, done, total in rows:
        print(f"{p['n']}  {p['name']}  {PHASE_STATES[state]}  {done}/{total} done")


def phase_add(project, ph, names, rest):
    name = phase_name(" ".join(rest))
    if name.lower() in names:
        sys.exit(f"docket: project {project} already has a phase {name}")
    n = 1 + max([p["n"] for p in ph["phases"]] or [0])
    ph["phases"].append({"n": n, "name": name})
    print(n)


def phase_rename(data, project, ph, rest):
    n = phase_of(data, project, rest[0])
    name = phase_name(" ".join(rest[1:]))
    if any(p["name"].lower() == name.lower() and p["n"] != n for p in ph["phases"]):
        sys.exit(f"docket: project {project} already has a phase {name}")
    next(p for p in ph["phases"] if p["n"] == n)["name"] = name


def phase_cmd(data, args):
    """docket phase <project> [add <name> | rename <p> <name> | current <p>]; True when it changed the board."""
    if not args or not valid_name(args[0]):
        sys.exit(PHASE_USAGE)
    project, sub, rest = args[0], (args[1] if len(args) > 1 else ""), args[2:]
    if sub == "":
        phase_list(data, project)
        return False
    ph = data.setdefault("projects", {}).setdefault(project, {"phases": [], "current": None})
    ph.setdefault("phases", [])
    ph.setdefault("current", None)
    names = [p["name"].lower() for p in ph["phases"]]
    if sub == "add" and rest:
        phase_add(project, ph, names, rest)
    elif sub == "rename" and len(rest) > 1:
        phase_rename(data, project, ph, rest)
    elif sub == "current" and rest:
        ph["current"] = phase_of(data, project, " ".join(rest))
    else:
        sys.exit(PHASE_USAGE)
    return True


def cmd_phase(c):
    if phase_cmd(c.data, c.rest):
        save(c.path, c.data)


def edit_command():
    """EDITOR as an argument list, so `code -w` runs `code` with `-w`."""
    try:
        words = shlex.split(os.environ.get("EDITOR") or "nano")
    except ValueError as e:
        sys.exit(f"docket: EDITOR cannot be read: {e}")
    return words or ["nano"]


def cmd_edit(c):
    """Edits a copy of the board. The board is replaced on save only if it is the one the copy was
    taken from, so a write made while the editor was open is never overwritten."""
    folder = tempfile.mkdtemp(prefix="docket-edit-")
    copy = os.path.join(folder, os.path.basename(c.path))
    shutil.copy2(c.path, copy)
    original = os.path.join(folder, "original")
    shutil.copy2(c.path, original)
    try:
        status = subprocess.call(edit_command() + [copy])
    except OSError as e:
        shutil.rmtree(folder)
        sys.exit(f"docket: cannot run the editor: {e}")
    if status != 0:
        shutil.rmtree(folder)
        sys.exit(f"docket: the editor exited with {status}; the board is unchanged")
    if filecmp.cmp(copy, original, shallow=False):
        shutil.rmtree(folder)
        return
    try:
        with open(copy) as f:
            edited = json.load(f)
        if not isinstance(edited, dict) or not isinstance(edited.get("cards"), list):
            raise ValueError('no "cards" list')
    except ValueError as e:
        sys.exit(
            f"docket: the edited board is not valid ({e}); the board is unchanged, your edit is {copy}"
        )
    lock = lock_file(c.path)
    try:
        if not filecmp.cmp(c.path, original, shallow=False):
            sys.exit(
                f"docket: the board changed while the editor was open; the board is unchanged, "
                f"your edit is {copy} (apply it again on the current board)"
            )
        shutil.copymode(c.path, copy)
        os.replace(copy, c.path)
    finally:
        lock.close()
    shutil.rmtree(folder)


def cmd_unknown(c):
    sys.exit(DOC.strip())


COMMANDS = {
    "": cmd_default,
    "list": cmd_list,
    "show": cmd_show,
    "add": cmd_add,
    "move": cmd_move,
    "note": cmd_note,
    "close": cmd_close,
    "set": cmd_set,
    "phase": cmd_phase,
    "edit": cmd_edit,
}
