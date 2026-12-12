"""The board's data: statuses, models and fields, cards and each project's phases."""

import sys

STATUSES = ["progress", "review", "blocked", "pending", "archived", "done"]
MODELS = ["you", "haiku", "sonnet", "opus", "fable", "main"]
FIELDS = [
    "title",
    "description",
    "model",
    "ref",
    "repo",
    "deps",
    "check",
    "parent",
    "project",
    "phase",
]
TITLE_MAX = 60


DESCRIPTION_MAX = 4000


def checked_description(text):
    """The description, or an exit when it is longer than the panel carries."""
    if len(text) > DESCRIPTION_MAX:
        sys.exit(
            f"docket: A description is at most {DESCRIPTION_MAX} characters (this one has "
            f"{len(text)}). Keep the details that matter; put the rest in notes."
        )
    return text


def checked_title(title, cmd, cid=None):
    """The title stripped, or an exit when it is not a short name: a long title and a title with a
    line break are refused, whichever command carries them (cmd: add or set)."""
    title = title.strip()
    if not title:
        sys.exit("docket: A title cannot be empty.")
    if "\n" in title or "\r" in title:
        sys.exit("docket: A title is one line.")
    if len(title) > TITLE_MAX:
        how = '--description "..."' if cmd == "add" else f'docket set {cid} description "..."'
        sys.exit(
            f"docket: A title is a short name, at most {TITLE_MAX} characters (this one has "
            f"{len(title)}). Put the details in the description: {how}."
        )
    return title


PHASE_STATES = {"done": "done", "current": "current", "todo": "not started"}


def phases_of(data, project):
    """A project's phases ({'phases': [{'n', 'name'}], 'current': n or None}); a project without
    any, or a board from before phases, has an empty list."""
    p = (data.get("projects") or {}).get(project) or {}
    return {"phases": list(p.get("phases") or []), "current": p.get("current")}


def phase_of(data, project, value):
    """The number of the project's phase named by its number or its name (any case)."""
    phases = phases_of(data, project)["phases"]
    if not phases:
        sys.exit(f"docket: project {project} has no phases (docket phase {project} add <name>)")
    for p in phases:
        if str(p["n"]) == value.strip() or p["name"].lower() == value.strip().lower():
            return p["n"]
    sys.exit(
        f"docket: project {project} has no phase {value}; its phases: "
        + ", ".join(f"{p['n']} {p['name']}" for p in phases)
    )


def phase_states(data, project):
    """Each phase with its state, as the board's phase row shows it: the current one is current;
    another is done once it has cards and each is done or archived; the rest are not started. A card
    without a phase counts in the one the project opens on: the current one, else the first."""
    ph = phases_of(data, project)
    home = (
        ph["current"]
        if any(p["n"] == ph["current"] for p in ph["phases"])
        else (ph["phases"] or [{"n": None}])[0]["n"]
    )
    out = []
    for p in ph["phases"]:
        mine = [
            c
            for c in data["cards"]
            if c["project"] == project
            and (c.get("phase") if isinstance(c.get("phase"), int) else home) == p["n"]
        ]
        finished = bool(mine) and all(c["status"] in ("done", "archived") for c in mine)
        counted = [c for c in mine if c["status"] != "archived"]
        state = "current" if p["n"] == ph["current"] else "done" if finished else "todo"
        out.append((p, state, sum(c["status"] == "done" for c in counted), len(counted)))
    return out


def phase_name(name):
    name = " ".join(name.split())
    if not name or name.isdigit():
        sys.exit("docket: a phase name has a letter in it, so it never reads as a number")
    return name


def card(data, cid):
    for c in data["cards"]:
        if c["id"] == cid:
            return c
    sys.exit(f"docket: no card {cid}")
