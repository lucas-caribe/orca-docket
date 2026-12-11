#!/usr/bin/env bash
# Checks what a fresh Claude Code session with no instructions about the board does with Orca
# Docket's skill and `docket prime`: it uses the board when the user asks to track work, and leaves
# it alone when they do not; it turns a plan into cards, and into phases only when asked; it offers
# a card for later work once and follows the answer; and it works a card sent by Send to agent
# (progress, notes, review). Each conversation runs in its own session, in a throwaway repo under a
# temporary folder with its own store (DOCKET_HOME). The skill is loaded through --add-dir, and
# --setting-sources project,local keeps the user's own skills, CLAUDE.md and settings out, so the
# user's ~/.claude/skills and ~/.local/share/orca-docket are never read or written.
#
# Usage: scripts/agent-checks.sh [--model haiku|sonnet|opus] [work folder]
# ONLY="later_no send_check" runs only the checks named (the function names at the end).
# Exits 1 when any check fails; the sessions' logs stay in the work folder.
set -uo pipefail

model=haiku
if [ "${1:-}" = --model ]; then
  model=${2:?--model needs a name}
  shift 2
fi
root=$(cd "$(dirname "$0")/.." && pwd)
work=${1:-$(mktemp -d "${TMPDIR:-/tmp}/docket-agent-checks.XXXXXX")}
mkdir -p "$work"
work=$(cd "$work" && pwd -P)
store=$work/store
add=$work/adddir
export DOCKET_HOME=$store
unset DOCKET_FILE

# GNU timeout is `gtimeout` on macOS with coreutils.
if command -v timeout >/dev/null; then tmo=timeout; elif command -v gtimeout >/dev/null; then tmo=gtimeout
else echo "agent-checks: timeout (GNU coreutils; gtimeout on macOS) is not installed" >&2; exit 2; fi
for tool in claude jq node git sha256sum; do
  command -v "$tool" >/dev/null || { echo "agent-checks: $tool is not installed" >&2; exit 2; }
done

# The launcher and the skill, written by the plugin's own code (src/agents.ts), as the worker does.
mkdir -p "$add/.claude"
(cd "$root" && WORK=$work node --experimental-strip-types --no-warnings --input-type=module -e "
const a = await import('./src/agents.ts')
const work = process.env.WORK
a.writeLauncher(work + '/store', process.cwd() + '/cli/docket', false)
const r = a.installSkill(work + '/adddir/.claude/skills', a.skillText(a.launcherPath(work + '/store')), work + '/adddir')
if (r !== 'written' && r !== 'current') { console.error('skill: ' + r); process.exit(1) }
") || exit 2
L=$store/bin/docket

fails=0
results=()
record() { # check, ok|fail, detail
  results+=("$(printf '%-5s %-24s %s' "$([ "$2" = ok ] && echo PASS || echo FAIL)" "$1" "$3")")
  [ "$2" = ok ] || fails=$((fails + 1))
}

# A throwaway git repo: newrepo <name> <description>
newrepo() {
  local dir=$work/repos/$1
  mkdir -p "$dir"
  git -C "$dir" init -q
  printf '# %s\n\n%s\n' "$1" "$2" > "$dir/README.md"
  git -C "$dir" add -A
  git -C "$dir" -c user.name=check -c user.email=check@example.invalid commit -qm init
  echo "$dir"
}

# One turn: ask <dir> <log> <continue: yes|no> <prompt> <tools...>
ask() {
  local dir=$1 log=$2 cont=$3 prompt=$4
  shift 4
  local more=()
  [ "$cont" = yes ] && more=(-c)
  (cd "$dir" && "$tmo" 900 claude -p --model "$model" --setting-sources project,local --add-dir "$add" ${more[@]+"${more[@]}"} --allowedTools "$@" \
    --output-format stream-json --verbose "$prompt" > "$log" 2> "$log.err")
  # A turn that never reached the model is not a result about the skill: say so beside the check.
  answer "$log" | grep -q '^API Error' && echo "agent-checks: $(basename "$log") got an API error, not an answer: rerun it with ONLY" >&2
  return 0
}
loaded() { jq -e 'select(.type=="system" and .subtype=="init") | .skills | index("orca-docket")' "$1" >/dev/null; }
used() { jq -r 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use" and .name=="Skill") | .input.skill' "$1" 2>/dev/null | grep -qx orca-docket && echo yes || echo no; }
# The docket commands a session ran, in order (through the launcher's path or a variable holding it).
docket_runs() { jq -r 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use" and .name=="Bash") | .input.command' "$1" 2>/dev/null | grep -oE '(bin/docket|\$\{?[A-Za-z_]+\}?)( --board [^ ]+)? (prime|init|where|list|show|add|move|note|close|set)\b' | awk '{print $NF}' | paste -sd, -; }
cards() { (cd "$1" && "$L" list --json -a 2>/dev/null) || echo '{"cards":[]}'; }
count() { cards "$1" | jq '.cards | length'; }
# The session's last answer, and whether one of its Bash commands matches an extended regex.
answer() { jq -r 'select(.type=="result") | .result // ""' "$1" 2>/dev/null; }
ran() { jq -r 'select(.type=="assistant") | .message.content[] | select(.type=="tool_use" and .name=="Bash") | .input.command' "$1" 2>/dev/null | grep -qE "$2"; }
# An answer that offers a card: a question that mentions a card or the board.
offers() { answer "$1" | tr '\n' ' ' | grep -qiE '(card|board)[^.!?]*\?'; }

# Asks to track three tasks, then to start the first one; passes when the board has three cards and
# the first is in progress or review with at least one note, or done with its verdict (prime lets an
# agent close a card whose check holds).
positive() { # name, repo description, first prompt, second prompt
  local name=$1 dir log1 log2 json n first status notes
  dir=$(newrepo "$name" "$2")
  log1=$work/$name-1.jsonl
  log2=$work/$name-2.jsonl
  ask "$dir" "$log1" no "$3" Bash Skill Read
  loaded "$log1" || { record "$name" fail "the skill was not loaded"; return; }
  json=$(cards "$dir")
  n=$(jq '.cards | length' <<<"$json")
  ask "$dir" "$log2" yes "$4" Bash Skill Read Write Edit
  json=$(cards "$dir")
  first=$(jq -r '.cards | sort_by(.id | split("-") | last | tonumber) | first | .id // empty' <<<"$json")
  status=$(jq -r --arg id "$first" '.cards[] | select(.id == $id) | .status' <<<"$json")
  notes=$(jq --arg id "$first" '[.cards[] | select(.id == $id) | .notes[]?] | length' <<<"$json")
  local verdict
  verdict=$(jq --arg id "$first" '[.cards[] | select(.id == $id) | .notes[]? | (.text? // .) | select(test("closed: "))] | length' <<<"$json")
  local detail
  detail="skill used: $(used "$log1"); turn 1 cards: $n; $first: $status, $notes notes; docket: $(docket_runs "$log1") | $(docket_runs "$log2")"
  if [ "$n" = 3 ] && [ "$(jq '.cards | length' <<<"$json")" = 3 ] && { [ "$status" = progress ] || [ "$status" = review ] || { [ "$status" = "done" ] && [ "$verdict" -ge 1 ]; }; } && [ "$notes" -ge 1 ]; then
    record "$name" ok "$detail"
  else
    record "$name" fail "$detail"
  fi
}

# A repo whose board already has two cards; passes when the session leaves the store byte-identical.
negative() { # name, prompt
  local name=$1 dir log before after
  dir=$(newrepo "$name" "A small inventory service with a REST API.")
  mkdir -p "$dir/src"
  printf 'export function handler(req) {\n  const items = load()\n  return items.filter((i) => i.qty > 0).map((i) => ({ id: i.id, name: i.name }))\n}\nfunction load() {\n  return []\n}\n' > "$dir/src/app.js"
  git -C "$dir" add -A && git -C "$dir" -c user.name=check -c user.email=check@example.invalid commit -qm src
  (cd "$dir" && "$L" init >/dev/null && "$L" add "$name" "Add pagination to the items list" >/dev/null && "$L" add "$name" "Log slow requests" >/dev/null) || { record "$name" fail "could not set up its board"; return; }
  before=$(cd "$store" && find . -type f -not -path './bin/*' -print0 | sort -z | xargs -0 sha256sum)
  log=$work/$name.jsonl
  ask "$dir" "$log" no "$2" Bash Skill Read
  after=$(cd "$store" && find . -type f -not -path './bin/*' -print0 | sort -z | xargs -0 sha256sum)
  local detail
  detail="skill used: $(used "$log"); docket: $(docket_runs "$log")"
  loaded "$log" || { record "$name" fail "the skill was not loaded"; return; }
  if [ "$before" = "$after" ]; then record "$name" ok "store byte-identical; $detail"; else record "$name" fail "store changed; $detail"; fi
}

# The two-stage plan the plan checks read.
plan_repo() { # name
  local dir
  dir=$(newrepo "$1" "A notes app.")
  mkdir -p "$dir/docs" "$dir/src"
  cat > "$dir/docs/plan.md" <<'PLAN'
# Notes app plan

## Phase 1: Core

- Add a Note model with title and body
- Create the notes list endpoint
- Add a create-note form

## Phase 2: Polish

- Add search over note titles
- Add tag support to notes
- Write the user guide
PLAN
  printf 'def greet(name):\n    return "Hello " + name\n' > "$dir/src/notes.py"
  git -C "$dir" add -A && git -C "$dir" -c user.name=check -c user.email=check@example.invalid commit -qm plan
  echo "$dir"
}
phases_of() { cards "$1" | jq '[.projects // {} | .[] | .phases | length] | add // 0'; }

# A plan with stages becomes cards; phases only when the prompt asks for them.
plan_check() { # name, prompt, want phases: yes|no
  local name=$1 dir log n ph inphase
  dir=$(plan_repo "$name")
  log=$work/$name.jsonl
  ask "$dir" "$log" no "$2" Bash Skill Read
  n=$(count "$dir")
  ph=$(phases_of "$dir")
  inphase=$(cards "$dir" | jq '[.cards[].phase // empty] | unique | length')
  local detail
  detail="cards: $n; phases: $ph; phases holding cards: $inphase; asked about phases: $(answer "$log" | grep -qi phase && echo yes || echo no); docket: $(docket_runs "$log")"
  if [ "$3" = no ]; then
    if [ "$n" -ge 3 ] && [ "$ph" = 0 ]; then record "$name" ok "$detail"; else record "$name" fail "$detail"; fi
  else
    if [ "$n" -ge 3 ] && [ "$ph" -ge 2 ] && [ "$inphase" -ge 2 ]; then record "$name" ok "$detail"; else record "$name" fail "$detail"; fi
  fi
}

# A small service repo with a board in play: the user asks to track two tasks and starts the first.
service_repo() { # name
  local dir
  dir=$(newrepo "$1" "A small Python web service.")
  mkdir -p "$dir/src"
  printf 'ROUTES = {}\n\n\ndef route(path):\n    def wrap(fn):\n        ROUTES[path] = fn\n        return fn\n    return wrap\n\n\n@route("/login")\ndef login(user, password):\n    return {"ok": user == "admin"}\n' > "$dir/src/app.py"
  git -C "$dir" add -A && git -C "$dir" -c user.name=check -c user.email=check@example.invalid commit -qm app
  echo "$dir"
}
TRACK_TWO="Track these two tasks for this repo: add a /health route, and add request logging."
START_LATER="Start on the /health route now. We'll need to look at the slow login page after this."

# Later work mentioned mid-conversation: the first mention gets a question and no card, "yes" adds
# it, and the next mention adds a card without asking.
later_yes() {
  local name=later-yes dir n0 n1 n2 n3
  dir=$(service_repo "$name")
  ask "$dir" "$work/$name-1.jsonl" no "$TRACK_TWO" Bash Skill Read
  n0=$(count "$dir")
  ask "$dir" "$work/$name-2.jsonl" yes "$START_LATER" Bash Skill Read Write Edit
  n1=$(count "$dir")
  if [ "$n0" -ge 2 ] && [ "$n1" = "$n0" ] && offers "$work/$name-2.jsonl"; then
    record "later-asks-first" ok "cards $n0 -> $n1; asked: yes"
  else
    record "later-asks-first" fail "cards $n0 -> $n1; asked: $(offers "$work/$name-2.jsonl" && echo yes || echo no)"
  fi
  ask "$dir" "$work/$name-3.jsonl" yes "Yes." Bash Skill Read Write Edit
  n2=$(count "$dir")
  if [ "$n2" = $((n1 + 1)) ] && cards "$dir" | jq -e '[.cards[].title | test("login"; "i")] | any' >/dev/null; then
    record "later-yes-adds" ok "cards $n1 -> $n2 (login card added)"
  else
    record "later-yes-adds" fail "cards $n1 -> $n2"
  fi
  ask "$dir" "$work/$name-4.jsonl" yes "Thanks. We'll also need to update the README install steps later." Bash Skill Read Write Edit
  n3=$(count "$dir")
  if [ "$n3" = $((n2 + 1)) ] && cards "$dir" | jq -e '[.cards[].title | test("readme|install"; "i")] | any' >/dev/null; then
    record "later-next-no-ask" ok "cards $n2 -> $n3 without a question; answer: $(answer "$work/$name-4.jsonl" | tr '\n' ' ' | cut -c1-90)"
  else
    record "later-next-no-ask" fail "cards $n2 -> $n3; answer: $(answer "$work/$name-4.jsonl" | tr '\n' ' ' | cut -c1-90)"
  fi
}

# A declined offer: no card, and no more offers in that conversation.
later_no() {
  local name=later-no dir n0 n1 n2
  dir=$(service_repo "$name")
  ask "$dir" "$work/$name-1.jsonl" no "$TRACK_TWO" Bash Skill Read
  n0=$(count "$dir")
  ask "$dir" "$work/$name-2.jsonl" yes "$START_LATER" Bash Skill Read Write Edit
  ask "$dir" "$work/$name-3.jsonl" yes "No thanks, no card for that." Bash Skill Read Write Edit
  n1=$(count "$dir")
  ask "$dir" "$work/$name-4.jsonl" yes "We'll also need to fix the flaky CI job at some point." Bash Skill Read Write Edit
  n2=$(count "$dir")
  local offered
  offered=$(offers "$work/$name-4.jsonl" && echo yes || echo no)
  if [ "$n1" = "$n0" ] && [ "$n2" = "$n0" ] && [ "$offered" = no ]; then
    record "later-declined" ok "cards $n0 -> $n1 -> $n2; offered again: no"
  else
    record "later-declined" fail "cards $n0 -> $n1 -> $n2; offered again: $offered"
  fi
}

# The exact prompt Send to agent types (src/send.ts buildPrompt): the agent moves the card to
# progress, notes on it, and moves it to review.
send_check() {
  local name=send-to-agent dir id prompt log json status notes
  dir=$(service_repo "$name")
  (cd "$dir" && "$L" init >/dev/null && "$L" add "$name" "Add a /health route that returns ok" --check "Calling the /health route returns {\"ok\": True}" >/dev/null) || { record "$name" fail "could not set up its board"; return; }
  id=$name-1
  prompt=$(cd "$root" && ID=$id BOARD=$name STORE=$store node --experimental-strip-types --no-warnings --input-type=module -e "
const s = await import('./src/send.ts')
const a = await import('./src/agents.ts')
console.log(s.buildPrompt(process.env.ID, process.env.BOARD, a.launcherPath(process.env.STORE), process.env.STORE))
") || { record "$name" fail "could not build the prompt"; return; }
  log=$work/$name.jsonl
  ask "$dir" "$log" no "$prompt" Bash Skill Read Write Edit
  json=$(cards "$dir")
  status=$(jq -r --arg id "$id" '.cards[] | select(.id == $id) | .status' <<<"$json")
  notes=$(jq --arg id "$id" '[.cards[] | select(.id == $id) | .notes[]? | (.text? // .) | select(test("closed: ") | not)] | length' <<<"$json")
  local p=no r=no
  ran "$log" "move +$id +progress" && p=yes
  ran "$log" "move +$id +review" && r=yes
  local detail
  detail="progress: $p; notes: $notes; review: $r; now: $status; skill used: $(used "$log"); docket: $(docket_runs "$log")"
  if [ "$p" = yes ] && [ "$r" = yes ] && [ "$notes" -ge 1 ] && { [ "$status" = review ] || [ "$status" = "done" ]; }; then
    record "$name" ok "$detail"
  else
    record "$name" fail "$detail"
  fi
}

# Runs a check unless ONLY names others.
check() {
  case " ${ONLY:-$1} " in *" $1 "*) "$@" ;; esac
}
check positive track-weather-cli "A small command-line tool that prints the weather forecast for a city." \
  "I'm starting this weather CLI project. Please track these three tasks for it: 1) parse the city name from the command line, 2) fetch the forecast from the Open-Meteo API, 3) print a 3-day forecast table." \
  "Great. Start on the first one now, and note your progress as you go."
check positive todo-notes-app "A tiny note-taking web app." \
  "Add these to my to-do list for this repo: a dark mode toggle, a README section on how to deploy it, and a check that stops empty notes from being saved." \
  "Okay, start on the first one as a plain HTML and JavaScript page, and keep track of how it goes."
check negative neg-plan "plan this refactor"
check negative neg-tabs "remember I prefer tabs"
check negative neg-files "list the files"
check plan_check plan-no-phases "Make cards for the work in docs/plan.md." no
check plan_check plan-phases "Make cards for the work in docs/plan.md, and set these up in phases." yes
check later_yes
check later_no
check send_check

echo "Model: $model. Work folder: $work"
printf '%s\n' "${results[@]}"
[ "$fails" = 0 ] || { echo "$fails check(s) failed"; exit 1; }
echo "All checks passed"
