"""How cards are shown: the board summary, list and show, as text and as JSON."""

import json
import os

from docket_cli.model import STATUSES, card, phases_of
from docket_cli.storage import read_registry, roots_of, store, valid_name
from docket_cli.texts import agent_cli


def card_json(c):
    notes = [{"at": n[:16], "text": n[16:].lstrip(" ")} for n in c.get("notes", [])]
    closed = [
        n["text"][len("closed: ") :] if n["text"] != "closed" else None
        for n in notes
        if n["text"] == "closed" or n["text"].startswith("closed: ")
    ]
    return {
        "id": c["id"],
        "project": c["project"],
        "title": c["title"],
        "description": c.get("description") or None,
        "status": c["status"],
        "model": c.get("model") or None,
        "ref": c.get("ref") or None,
        "repo": c.get("repo") or None,
        "deps": list(c.get("deps") or []),
        "check": c.get("check") or None,
        "parent": c.get("parent") or None,
        "notes": notes,
        "verdict": closed[-1] if closed else None,
        **({"phase": c["phase"]} if isinstance(c.get("phase"), int) else {}),
    }


def line(c):
    bits = [c["id"], c["status"], c.get("model") or "-", c["title"]]
    extra = " ".join(
        x
        for x in [
            c.get("ref"),
            c.get("repo") and f"[{c['repo']}]",
            c.get("phase") and f"phase {c['phase']}",
        ]
        if x
    )
    return "  ".join(bits) + (f"  ({extra})" if extra else "")


def print_cards(cards):
    for p in sorted({c["project"] for c in cards}):
        print(p)
        rows = [c for c in cards if c["project"] == p]
        rows.sort(key=lambda c: STATUSES.index(c["status"]))
        for c in rows:
            print("  " + line(c))


def show_footer(path, cid):
    """The one line that ends docket show: the commands that update the card."""
    cli = agent_cli()
    name = os.path.basename(path)[: -len(".json")] if path.endswith(".json") else ""
    if (
        valid_name(name)
        and os.path.dirname(os.path.abspath(path)) == os.path.abspath(store())
        and roots_of(name, read_registry())
    ):
        cli = f"{cli} --board {name}"
    return (
        f'Update it with {cli} move {cid} <status>, {cli} note {cid} "<text>" and '
        f'{cli} close {cid} "<verdict>"; {agent_cli()} prime says when.'
    )


def print_in_flight(data):
    """The default view: the cards in flight and the next pending card of each project."""
    live = [c for c in data["cards"] if c["status"] in ("progress", "review", "blocked")]
    done = {c["id"] for c in data["cards"] if c["status"] == "done"}
    nxt = {}
    for c in data["cards"]:
        if (
            c["status"] == "pending"
            and c["project"] not in nxt
            and all(d in done for d in c.get("deps", []))
        ):
            nxt[c["project"]] = c
    print_cards(live + list(nxt.values()))
    if not live and not nxt:
        print("docket: nothing in flight or pending")


def listed(data, o, rest):
    """The cards docket list shows: -p and -s narrow them; done and archived need -a or -s."""
    return [
        c
        for c in data["cards"]
        if (o.get("p") in (None, c["project"]))
        and (o.get("s") in (None, c["status"]))
        and ("-a" in rest or o.get("s") == c["status"] or c["status"] not in ("done", "archived"))
    ]


def print_list_json(data, cards):
    out = {"updated": data.get("updated"), "cards": [card_json(c) for c in cards]}
    # Only projects with phases, and only when the board has any: an old board prints as before.
    phased = {
        p: phases_of(data, p) for p in (data.get("projects") or {}) if phases_of(data, p)["phases"]
    }
    if phased:
        out["projects"] = phased
    print(json.dumps(out, ensure_ascii=False))


SHOW_FIELDS = [
    "id",
    "project",
    "title",
    "description",
    "status",
    "model",
    "ref",
    "repo",
    "parent",
    "deps",
    "check",
]


def phase_line(data, c):
    name = next(
        (p["name"] for p in phases_of(data, c["project"])["phases"] if p["n"] == c["phase"]), ""
    )
    return f"phase: {c['phase']} {name}".rstrip()


def indented(text):
    """A field's or note's text with its second and later lines indented, so it stays visibly
    inside it."""
    return text.replace("\r\n", "\n").replace("\n", "\n  ")


def print_card(data, path, c):
    for k in SHOW_FIELDS:
        if c.get(k):
            print(f"{k}: {indented(', '.join(c[k]) if isinstance(c[k], list) else c[k])}")
        if k == "status" and isinstance(c.get("phase"), int):
            print(phase_line(data, c))
    for n in c.get("notes", []):
        print(f"- {indented(n)}")
    print(show_footer(path, c["id"]))


def print_show_json(data, cid):
    print(json.dumps(card_json(card(data, cid)), ensure_ascii=False))
