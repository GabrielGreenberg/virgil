#!/usr/bin/env python3
r"""A `link` record's `target.ref.kind` is a SPINE CardKind (task 2026-12-17-1871).

`cmd_link` passed `card_kind(hit)` into `_add_relationship`, and `card_kind`
deliberately keeps the legacy `"comment"` for a Revisions comment — so every
note ↔ Revisions-comment link landed `ref.kind: "comment"`, a token no
`linkCardSelector(kind, id)` resolves. `_add_relationship` now takes the located
card and derives the token itself through `spine_card_kind`.

Two halves:
  1. end-to-end through the real CLI: note ↔ revisions comment writes
     `revision-comment` on the note's side, `note` on the comment's side;
  2. CENSUS: every dict literal keyed `"ref"` that an editor script writes sits
     in a function that derives its kind through `spine_card_kind`, or is on the
     allowlist below with the reason it is safe.

Run from anywhere:  python3 editor/scripts/tests/test_link_ref_spine_kind.py
"""
import ast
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

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1
        print(f"  \033[31mFAIL\033[0m {label}")


def load(doc, name):
    return json.loads((doc / "virgil" / name).read_text())


print("\n=== link note ↔ revisions comment stamps spine kinds ===")
tmp = Path(tempfile.mkdtemp(prefix="link-spine-kind-"))
doc = tmp / "paper"
shutil.copytree(SAMPLE, doc)
note = next(c for c in load(doc, "notes.json")["cards"] if c.get("kind", "note") == "note")
comment = next(c for c in load(doc, "revisions.json")["cards"] if c.get("kind") == "comment")
op = {"cardAId": note["id"], "cardBId": comment["id"], "kind": "related",
      "panelA": "notes", "panelB": "revisions"}
r = subprocess.run([sys.executable, APPLY, str(doc), "link", json.dumps(op)],
                   capture_output=True, text=True, env=dict(os.environ))
check(r.returncode == 0, f"link succeeded ({r.stderr.strip()[-200:]})")
if r.returncode == 0:
    n = next(c for c in load(doc, "notes.json")["cards"] if c["id"] == note["id"])
    c = next(c for c in load(doc, "revisions.json")["cards"] if c["id"] == comment["id"])
    n_ref = n["relatedCards"][0]["target"]["ref"]
    c_ref = c["relatedCards"][0]["target"]["ref"]
    check(n_ref == {"kind": "revision-comment", "id": comment["id"]},
          f"note → comment ref.kind is `revision-comment` (got {n_ref.get('kind')!r})")
    check(c_ref == {"kind": "note", "id": note["id"]},
          f"comment → note ref.kind is `note` (got {c_ref.get('kind')!r})")
    # unlink still matches on id alone
    op_rm = dict(op, remove=True)
    r2 = subprocess.run([sys.executable, APPLY, str(doc), "link", json.dumps(op_rm)],
                        capture_output=True, text=True, env=dict(os.environ))
    check(r2.returncode == 0, "unlink of the spine-kinded pair succeeds")
    n = next(x for x in load(doc, "notes.json")["cards"] if x["id"] == note["id"])
    check("relatedCards" not in n, "unlink removed the record")
shutil.rmtree(tmp)


print("\n=== CENSUS: every `ref` writer derives a spine kind ===")
# (file, function) → why its literal `ref.kind` is safe without calling
# spine_card_kind itself.
ALLOW = {
    ("create_card.py", "_anchor_link"):
        "a SELF-link; the write door (_Txn.append_card → _stamp_self_link_kind) "
        "re-stamps its ref.kind through spine_card_kind",
}
writers = []
for path in sorted(SCRIPTS.glob("*.py")):
    tree = ast.parse(path.read_text(), filename=str(path))
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for node in ast.walk(fn):
            if not isinstance(node, ast.Dict):
                continue
            for k, v in zip(node.keys, node.values):
                if (isinstance(k, ast.Constant) and k.value == "ref"
                        and isinstance(v, ast.Dict)
                        and any(isinstance(kk, ast.Constant) and kk.value == "kind" for kk in v.keys)):
                    writers.append((path.name, fn.name, node.lineno, fn))
seen = set()
for fname, fn_name, line, fn in writers:
    key = (fname, fn_name, line)
    if key in seen:
        continue  # nested defs are walked twice
    seen.add(key)
    derives = any(isinstance(n, ast.Name) and n.id == "spine_card_kind" for n in ast.walk(fn))
    ok = derives or (fname, fn_name) in ALLOW
    check(ok, f"{fname}:{line} {fn_name}() — "
              + ("derives via spine_card_kind" if derives else
                 f"allowlisted: {ALLOW.get((fname, fn_name))}" if ok else
                 "writes ref.kind WITHOUT spine_card_kind"))
check(len(seen) >= 2, f"census found the known writers ({len(seen)})")
for (fname, fn_name) in ALLOW:
    check(any(f == fname and n == fn_name for f, n, _l in seen),
          f"allowlist entry {fname}:{fn_name} still names a live writer")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
