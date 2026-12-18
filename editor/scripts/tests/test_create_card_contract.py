#!/usr/bin/env python3
r"""create_card.py honors what create-card.md states (task 1872).

Five places the executor quietly accepted a state the skill prose says it
refuses or handles. Pinned through the real CLI:

  1. DANGLING INHERITED RANGE — a note answering a Task on a phrase-pinned card
     whose `\vlid` pair the user deleted lands Mode A at the paragraph and says
     so (`anchorDegraded`), never on a range id absent from the .tex.
  2. KIND MATCH — `--kind=report-request` drains only a `report` Task; a
     `footnote` Task is refused (it used to be drained as done).
  3. `--summary` — honored on a suggestion and an example, not only carded kinds.
  4. VIRTUAL NO-OP — states `cardId` (null + `cardIdUnknown`), never omits it.
  5. EXAMPLE DIALECT — a linguex paper gets `\ex.` / `\a.` syntax; a gb4e paper
     is refused; an expex / plain paper keeps `\ex … \xe`.

Run from anywhere, no pytest:
    python3 editor/scripts/tests/test_create_card_contract.py
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / "editor/scripts"
CREATE = str(SCRIPTS / "create_card.py")

PASS, FAIL = 0, 0


def check(cond, label):
    global PASS, FAIL
    if cond:
        PASS += 1; print(f"  \033[32mPASS\033[0m {label}")
    else:
        FAIL += 1; print(f"  \033[31mFAIL\033[0m {label}")


def tex_src(preamble=""):
    return (
        "\\documentclass{article}\n" + preamble +
        "\\begin{document}\n"
        "The reader underlines a phrase and then brackets the argument. %!v:aaaa\n\n"
        "A second paragraph with free words. %!v:bbbb\n"
        "\\end{document}\n"
    )


def make_doc(tmp, preamble=""):
    doc = Path(tmp) / "paper"
    (doc / "virgil").mkdir(parents=True)
    (doc / "paper.tex").write_text(tex_src(preamble))
    return doc


def run(*args):
    return subprocess.run([sys.executable, CREATE, *args], capture_output=True, text=True,
                          env=dict(os.environ))


def load(doc, name):
    p = doc / "virgil" / name
    return json.loads(p.read_text()) if p.exists() else None


def save(doc, name, data):
    (doc / "virgil" / name).write_text(json.dumps(data, indent=2))


def tex(doc):
    return (doc / "paper.tex").read_text()


def arg(tmp, text):
    p = Path(tmp) / f"a{abs(hash(text))}.txt"
    p.write_text(text)
    return "@" + str(p)


def file_task(doc, rid, kind, linked=None):
    ar = load(doc, "ai-requests.json") or {"requests": []}
    row = {"id": rid, "kind": kind, "text": "please answer", "paragraphIds": ["aaaa"],
           "status": "pending", "createdAt": "2026-12-17T00:00:00.000Z"}
    if linked:
        row["linkedTo"] = linked
    ar["requests"].append(row)
    save(doc, "ai-requests.json", ar)


print("\n=== 1. an inherited span whose \\vlid pair is gone degrades to the paragraph ===")
with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp)
    r = run(str(doc), "--kind=note", "--anchor", "aaaa", "--body", arg(tmp, "What?"),
            "--range", arg(tmp, "underlines a phrase"))
    assert r.returncode == 0, r.stderr
    cid = load(doc, "notes.json")["cards"][-1]["id"]
    # The user deletes the pinned words (and so the pair) from the .tex.
    t = re.sub(r"\\vlid\{[^}]*\}underlines a phrase\\vlidend\{[^}]*\}", "reads", tex(doc))
    (doc / "paper.tex").write_text(t)
    check("\\vlid" not in tex(doc), "fixture: the pair is gone")
    file_task(doc, "req-1", "note", {"panel": "notes", "cardId": cid})
    r = run(str(doc), "req-1", "--kind=note", "--body", arg(tmp, "An answer."))
    check(r.returncode == 0, f"the answer lands ({r.stderr.strip()[:200]})")
    if r.returncode == 0:
        out = json.loads(r.stdout)
        a = load(doc, "notes.json")["cards"][-1]["links"][0]["anchor"]
        check(a == {"type": "textObject", "targetKind": "paragraph", "textObjectIds": ["aaaa"]},
              f"Mode A at the paragraph, not a dangling range id ({a})")
        check(out.get("anchorDegraded") == "inherited span no longer in the .tex",
              f"the reply names the degrade ({out.get('anchorDegraded')!r})")

with tempfile.TemporaryDirectory() as tmp:
    # The pair is gone but the WORDS remain: the app re-stamps the mark from the
    # snapshot on reload (reapply-mode-b-anchors), so the span is still live.
    doc = make_doc(tmp)
    r = run(str(doc), "--kind=note", "--anchor", "aaaa", "--body", arg(tmp, "What?"),
            "--range", arg(tmp, "underlines a phrase"))
    src = load(doc, "notes.json")["cards"][-1]
    t = re.sub(r"\\vlid(?:end)?\{[^}]*\}", "", tex(doc))
    (doc / "paper.tex").write_text(t)
    file_task(doc, "req-1", "note", {"panel": "notes", "cardId": src["id"]})
    r = run(str(doc), "req-1", "--kind=note", "--body", arg(tmp, "An answer."))
    out = json.loads(r.stdout) if r.returncode == 0 else {}
    a = load(doc, "notes.json")["cards"][-1]["links"][0]["anchor"]
    check(a.get("textRange") == src["links"][0]["anchor"].get("textRange")
          and "anchorDegraded" not in out,
          "pair gone, words present → the snapshot-recoverable span is inherited")

print("\n=== 2. report-request drains only its own (report) Task kind ===")
with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp)
    file_task(doc, "req-fn", "footnote")
    r = run(str(doc), "req-fn", "--kind=report-request", "--body", arg(tmp, "Look into it."))
    row = next(x for x in load(doc, "ai-requests.json")["requests"] if x["id"] == "req-fn")
    check(r.returncode != 0 and "not report-request" in r.stderr and row["status"] == "pending"
          and not load(doc, "reports.json"),
          f"a footnote Task is REFUSED, nothing written ({r.stderr.strip()[:160]})")
    file_task(doc, "req-rep", "report")
    r = run(str(doc), "req-rep", "--kind=report-request", "--body", arg(tmp, "Look into it."))
    check(r.returncode == 0, f"a report Task is drained ({r.stderr.strip()[:160]})")

print("\n=== 3. --summary is honored on a suggestion and an example ===")
with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp)
    r = run(str(doc), "--kind=suggestion", "--anchor", "aaaa",
            "--original", arg(tmp, "brackets the argument"), "--suggested", arg(tmp, "frames it"),
            "--summary", arg(tmp, "CUSTOM SUGGESTION TOAST"))
    check(r.returncode == 0, f"suggestion lands ({r.stderr.strip()[:160]})")
    texts = [x.get("text") for x in (load(doc, "ai-requests.json") or {}).get("requests", [])]
    blob = json.dumps({k: load(doc, k) for k in ("ai-requests.json", "notifications.json")})
    check("CUSTOM SUGGESTION TOAST" in blob, f"the suggestion's summary is the caller's ({texts})")
    r = run(str(doc), "--kind=example", "--anchor", "bbbb", "--body", arg(tmp, "A sentence."),
            "--summary", arg(tmp, "CUSTOM EXAMPLE TOAST"))
    check(r.returncode == 0, f"example lands ({r.stderr.strip()[:160]})")
    blob = json.dumps({k: load(doc, k) for k in ("ai-requests.json", "notifications.json")})
    check("CUSTOM EXAMPLE TOAST" in blob, "the example's summary is the caller's")

print("\n=== 4. a virtual no-op states cardId ===")
with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp)
    r = run(str(doc), "--kind=note", "--anchor", "aaaa", "--body", arg(tmp, "Mine."))
    cid = load(doc, "notes.json")["cards"][-1]["id"]
    # flag DOWN (never raised / already answered) → the idempotent no-op
    r = run(str(doc), f"virtual:notes:{cid}", "--kind=note", "--body", arg(tmp, "x"))
    out = json.loads(r.stdout) if r.returncode == 0 else {}
    check(out.get("noop") is True and "cardId" in out and out["cardId"] is None
          and out.get("cardIdUnknown"),
          f"noop reply carries cardId (null) + why ({r.stdout.strip()[:200]} {r.stderr.strip()[:120]})")

print("\n=== 5. example dialect follows the paper ===")
cases = [
    ("plain", "", "expex"),
    ("expex", "\\usepackage{expex}\n", "expex"),
    ("linguex", "\\usepackage{linguex}\n", "linguex"),
]
for name, pre, want in cases:
    with tempfile.TemporaryDirectory() as tmp:
        doc = make_doc(tmp, pre)
        r = run(str(doc), "--kind=example", "--anchor", "aaaa", "--body", arg(tmp, "Susan left."),
                "--label", "ex:s")
        out = json.loads(r.stdout) if r.returncode == 0 else {}
        check(out.get("dialect") == want, f"{name}: dialect {out.get('dialect')!r} == {want!r}")
        t = tex(doc)
        if want == "linguex":
            check(re.search(r"\\vexid\{[^}]+\}\\ex\.\\label\{ex:s\} Susan left\.\n\n", t) is not None
                  and "\\xe" not in t, f"{name}: \\ex. header, blank-line terminated, no \\xe")
            r = run(str(doc), "--kind=example", "--anchor", "bbbb",
                    "--item", arg(tmp, "one"), "--item", arg(tmp, "two"))
            t = tex(doc)
            check(r.returncode == 0 and re.search(
                r"\\ex\.\n\\vxid\{[^}]+\}\\a\. one\n\\vxid\{[^}]+\}\\b\. two\n\n", t) is not None,
                f"{name}: rows are \\a. / \\b. parts ({r.stderr.strip()[:120]})")
        else:
            check(re.search(r"\\vexid\{[^}]+\}\\ex\\label\{ex:s\}\nSusan left\.\n\\xe", t) is not None,
                  f"{name}: expex \\ex … \\xe")

with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp, "\\usepackage{linguex}\n\\usepackage{expex}\n")
    r = run(str(doc), "--kind=example", "--anchor", "aaaa", "--body", arg(tmp, "x"))
    check(json.loads(r.stdout).get("dialect") == "expex",
          "both loaded, no examples yet → expex (the app's dominant-dialect default)")
    (doc / "paper.tex").write_text(tex_src("\\usepackage{linguex}\n\\usepackage{expex}\n").replace(
        "%!v:bbbb\n", "%!v:bbbb\n\n\\ex. An existing linguex example.\n\n"))
    r = run(str(doc), "--kind=example", "--anchor", "aaaa", "--body", arg(tmp, "x"))
    check(json.loads(r.stdout).get("dialect") == "linguex",
          "both loaded, every example linguex → linguex (dominant dialect)")

with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp, "\\usepackage{gb4e}\n")
    before = tex(doc)
    r = run(str(doc), "--kind=example", "--anchor", "aaaa", "--body", arg(tmp, "x"))
    check(r.returncode != 0 and "gb4e" in r.stderr and tex(doc) == before,
          "gb4e paper → refused, .tex untouched")

with tempfile.TemporaryDirectory() as tmp:
    doc = make_doc(tmp, "% \\usepackage{linguex}\n")
    r = run(str(doc), "--kind=example", "--anchor", "aaaa", "--body", arg(tmp, "x"))
    check(json.loads(r.stdout).get("dialect") == "expex", "a commented-out linguex load is not a load")

print("\n=== family parity with src/lib/example-dialect.ts ===")
sys.path.insert(0, str(SCRIPTS))
import create_card as CC  # noqa: E402
ts = (ROOT / "src/lib/example-dialect.ts").read_text()
m = re.search(r"EXAMPLE_PACKAGE_FAMILY: readonly string\[\] = \[([^\]]*)\]", ts)
ts_family = tuple(re.findall(r'"([^"]+)"', m.group(1))) if m else ()
check(ts_family and set(ts_family) == set(CC.EXAMPLE_PACKAGE_FAMILY),
      f"EXAMPLE_PACKAGE_FAMILY equal ({ts_family} vs {CC.EXAMPLE_PACKAGE_FAMILY})")

print(f"\n{PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
