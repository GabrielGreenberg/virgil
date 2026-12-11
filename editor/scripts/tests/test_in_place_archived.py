#!/usr/bin/env python3
r"""Contract test: the scripts agree with the app on a card archived IN PLACE
(task 2026-12-08-1733).

The app's per-card Archive button archives a card where it lies — `archived:
true` inside its own panel sidecar (EditorPane `archiveCard` →
`setArchivedForKind`). The scripts used to define archived as "lives in
archive.json" only, so for a card the USER archived in the app:

  - restore refused it with a false "not archived";
  - archive moved it AGAIN into archive.json (a second archived representation);
  - update / move / link proceeded, bypassing their own "restore it first" refusals;
  - card_by_id / cards_for_paragraph reported `archived: false`.

One predicate (`apply_response.archive_form`) now answers for every reader.

Run from anywhere:  python3 editor/scripts/tests/test_in_place_archived.py
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SAMPLE = ROOT / "samples/annotation-history"
SCRIPTS = ROOT / "editor/scripts"
APPLY = str(SCRIPTS / "apply_response.py")
CBID = str(SCRIPTS / "card_by_id.py")
CFP = str(SCRIPTS / "cards_for_paragraph.py")

sys.path.insert(0, str(SCRIPTS))
import apply_response as AR  # noqa: E402

PASS, FAIL = 0, 0

NOTE = "ea4d5253-406d-499e-85b6-8055956c9f95"   # notes.json, anchored on 2201
OTHER_NOTE = "bbf4cb59-c473-4fdc-870b-98a16a0868d5"
FOOTNOTE = "f001"


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1
        print(f"  \033[31mFAIL\033[0m {label}")


def sandbox():
    d = Path(tempfile.mkdtemp(prefix="task1733-"))
    dst = d / "paper"
    shutil.copytree(SAMPLE, dst)
    return dst


def run(*argv):
    return subprocess.run([sys.executable, *argv], capture_output=True, text=True,
                          env=dict(os.environ))


def op(sb, sub, payload):
    return run(APPLY, str(sb), sub, json.dumps(payload))


def load(doc, name):
    p = doc / "virgil" / name
    return json.loads(p.read_text()) if p.exists() else None


def save(doc, name, data):
    (doc / "virgil" / name).write_text(json.dumps(data, indent=2))


def digest(doc, name):
    p = doc / "virgil" / name
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else None


def archive_in_place(doc, filename, list_key, card_id, **extra):
    """Write exactly what the app's Archive button writes: the flag, in place."""
    state = load(doc, filename)
    for c in state[list_key]:
        if c.get("id") == card_id:
            c["archived"] = True
            c.update(extra)
    save(doc, filename, state)


def card(doc, filename, list_key, card_id):
    return next((c for c in load(doc, filename)[list_key] if c.get("id") == card_id), None)


def version(doc):
    p = doc / "virgil/version.txt"
    return p.read_text().strip() if p.exists() else None


# ───────────────────────────── 1. the predicate ─────────────────────────────
print("\n=== the ONE predicate ===")
check(AR.archive_form("notes", {"archived": True}) == "in-place", "flagged panel card → in-place")
check(AR.archive_form("notes", {"archived": False}) is None, "unflagged panel card → live")
check(AR.archive_form("notes", {}) is None, "flagless panel card → live")
check(AR.archive_form("archive", {}) == "snippet", "archive.json row → snippet")
check(AR.archive_form("archive", {"archived": True}) == "snippet",
      "a set-aside archive.json row is still a snippet (its flag is the panel's own axis)")
check(set(AR.IN_PLACE_ARCHIVED_POLICY)
      == set(AR.MUTATION_PANEL_POLICY) | AR.KIND_GATED_MUTATION_OPS,
      "every panel-gated AND kind-gated op classifies the in-place form")
check({o for o, v in AR.IN_PLACE_ARCHIVED_POLICY.items() if v is None} == {"restore"},
      "restore is the ONE op that admits an in-place archived card")

# ───────────────────────────── 2. the readers ───────────────────────────────
print("\n=== readers report an in-app-archived card as archived ===")
sb = sandbox()
archive_in_place(sb, "notes.json", "cards", NOTE)
r = run(CBID, str(sb), NOTE)
hit = json.loads(r.stdout)
check(hit["archived"] is True and hit["archiveForm"] == "in-place" and hit["panel"] == "notes",
      "card_by_id: archived true, archiveForm in-place, still in notes")
r = run(CBID, str(sb), OTHER_NOTE)
check(json.loads(r.stdout)["archived"] is False, "card_by_id: an untouched note stays live")

rows = [json.loads(l) for l in run(CFP, str(sb), "--doc", "--archived").stdout.splitlines() if l.strip()]
check(any(x["cardId"] == NOTE and x["archiveForm"] == "in-place" for x in rows),
      "cards_for_paragraph --archived lists the in-place archived note")
rows = [json.loads(l) for l in run(CFP, str(sb), "--doc", "--live").stdout.splitlines() if l.strip()]
check(not any(x["cardId"] == NOTE for x in rows), "cards_for_paragraph --live omits it")
check(any(x["cardId"] == OTHER_NOTE for x in rows), "…and still lists a live note")

# ───────────────────────────── 3. the refusals ──────────────────────────────
print("\n=== archive / update / move / link refuse an in-place archived card ===")
before = {n: digest(sb, n) for n in ("notes.json", "archive.json")}
r = op(sb, "archive", {"cardId": NOTE})
check(r.returncode != 0 and "already archived" in r.stderr, "archive refuses: already archived")
r = op(sb, "update", {"cardId": NOTE, "set": {"title": "x"}})
check(r.returncode != 0 and "restore it before editing" in r.stderr, "update refuses: restore first")
r = op(sb, "move", {"cardId": NOTE, "newAnchor": "3302"})
check(r.returncode != 0 and "restore it before moving" in r.stderr, "move refuses: restore first")
r = op(sb, "link", {"cardAId": NOTE, "cardBId": OTHER_NOTE})
check(r.returncode != 0 and "restore it first" in r.stderr, "link refuses an archived card (side A)")
r = op(sb, "link", {"cardAId": OTHER_NOTE, "cardBId": NOTE})
check(r.returncode != 0 and "restore it first" in r.stderr, "link refuses an archived card (side B)")
check({n: digest(sb, n) for n in ("notes.json", "archive.json")} == before,
      "every refusal left notes.json and archive.json byte-identical")

# ───────────────────────────── 4. restore ───────────────────────────────────
print("\n=== restore un-archives it the app's way ===")
v0 = version(sb)
archive_in_place(sb, "notes.json", "cards", NOTE, archivedWith="snip-x")
r = op(sb, "restore", {"cardId": NOTE})
check(r.returncode == 0, f"restore succeeds (stderr: {r.stderr.strip()[:200]})")
c = card(sb, "notes.json", "cards", NOTE)
check(c is not None and c.get("archived") is False, "flag cleared; the card stays in notes.json")
check(c is not None and "archivedWith" not in c, "archivedWith dropped (mirrors setArchivedFlag)")
check(not any(s.get("id") == NOTE for s in (load(sb, "archive.json") or {}).get("snippets", [])),
      "nothing written to archive.json")
check(version(sb) != v0, "version bumped")
notif = (load(sb, "notifications.json") or {"items": []})["items"]
check(bool(notif) and NOTE in notif[-1].get("summary", ""), "audit notification appended")
r = op(sb, "restore", {"cardId": NOTE})
check(r.returncode != 0 and "not archived" in r.stderr, "restoring a now-live card refuses: not archived")
r = op(sb, "update", {"cardId": NOTE, "set": {"title": "back"}})
check(r.returncode == 0, "after restore, update works again")

# A flagged AI request is NOT re-opened by restore (unarchive ends nothing).
sb = sandbox()
archive_in_place(sb, "notes.json", "cards", NOTE, aiRequest=False)
reqs_before = digest(sb, "ai-requests.json")
op(sb, "restore", {"cardId": NOTE})
check(card(sb, "notes.json", "cards", NOTE).get("aiRequest") is False,
      "restore does not re-raise the card's aiRequest flag")
check(digest(sb, "ai-requests.json") == reqs_before, "restore does not touch ai-requests.json")

# ───────────────────────────── 5. atom-bearing ──────────────────────────────
print("\n=== a footnote archived in place restores flag-only (no .tex atom) ===")
sb = sandbox()
tex = next(sb.glob("*.tex"))
tex_before = tex.read_bytes()
archive_in_place(sb, "footnotes.json", "footnotes", FOOTNOTE)
r = run(CBID, str(sb), FOOTNOTE, "--panel", "footnotes")
check(json.loads(r.stdout)["archiveForm"] == "in-place", "footnote reads in-place archived")
r = op(sb, "restore", {"cardId": FOOTNOTE, "panel": "footnotes"})
check(r.returncode == 0, f"footnote restore succeeds (stderr: {r.stderr.strip()[:200]})")
check(card(sb, "footnotes.json", "footnotes", FOOTNOTE).get("archived") is False, "footnote flag cleared")
check(tex.read_bytes() == tex_before, "the .tex is byte-identical (the atom is NOT re-inserted)")

# ───────────────────────────── 6. snippets unchanged ────────────────────────
print("\n=== the archive.json form is unchanged ===")
sb = sandbox()
r = op(sb, "archive", {"cardId": OTHER_NOTE})
check(r.returncode == 0, "archive-card still moves a live note to archive.json")
r = run(CBID, str(sb), OTHER_NOTE)
check(json.loads(r.stdout)["archiveForm"] == "snippet", "…which reads archiveForm snippet")
r = op(sb, "restore", {"cardId": OTHER_NOTE})
check(r.returncode == 0 and card(sb, "notes.json", "cards", OTHER_NOTE) is not None,
      "…and restore brings it back to notes.json")

# ───────────────────────────── 7. accept / reject (task 1782) ───────────────
print("\n=== accept / reject refuse an in-place archived proposal ===")
REV_SUGG = "374060f9-5710-49cd-8d60-696e85182709"   # revisions.json, pending
CUT_SUGG = "fe55c27a-5c73-42f2-aed6-c81329f2655f"   # cutter.json, pending
for filename, sugg in (("revisions.json", REV_SUGG), ("cutter.json", CUT_SUGG)):
    for verb in ("accept", "reject"):
        sb = sandbox()
        archive_in_place(sb, filename, "cards", sugg)
        tex = next(sb.glob("*.tex"))
        before = (tex.read_bytes(), digest(sb, filename), digest(sb, "ai-requests.json"))
        r = op(sb, verb, {"cardId": sugg})
        check(r.returncode != 0 and "restore it before" in r.stderr
              and f"in place, in {filename[:-5]}" in r.stderr,
              f"{verb} refuses an archived pending suggestion in {filename}")
        check((tex.read_bytes(), digest(sb, filename), digest(sb, "ai-requests.json")) == before,
              f"…the .tex, {filename} and ai-requests.json are byte-identical")
# The archived-WITH-text hint rides along, from the shared sentence builder.
sb = sandbox()
archive_in_place(sb, "revisions.json", "cards", REV_SUGG, archivedWith="snip-y")
r = op(sb, "accept", {"cardId": REV_SUGG})
check(r.returncode != 0 and "snippet snip-y" in r.stderr,
      "accept's refusal names the snippet the card was archived with")
# Control: the same proposal, live, still rejects — the guard is the archive flag.
sb = sandbox()
r = op(sb, "reject", {"cardId": REV_SUGG})
check(r.returncode == 0, f"a LIVE pending suggestion still rejects (stderr: {r.stderr.strip()[:200]})")

print(f"\n===== {PASS} passed, {FAIL} failed =====")
sys.exit(1 if FAIL else 0)
