# BUILD — Rubik's Cube solver, lookup + two-phase fallback (hybrid)

Entry: `main.ts` (25,849 bytes) + `README.md` + `LICENSE` (MIT).
Bounty: `rubiks-cube-solver-01-run-20261129` ($175, closes 2 Dec 2026 19:00 WIB).
Built/verified: 1 Dec 2026, ~14:00–15:30 WIB, by the builder subagent (verification only —
no solver code was written; the entry was already in the directory).

Toolchain: node v24.22.1, `gh` 2.102.0 (auth chnasa).
Kit: `~/workspace/bounties/rubiks-cube-solver-01-run-20261129-support/kit/rubiks-cube-solver-01-run-20261129-kit/`
(scorer `program/scorer/score.ts`, checker `program/scorer/checker/check.mjs`,
generator `program/generator/draw.ts` + `subject/generate.mjs`).
Reference entry v1: `~/workspace/bounties/rubiks-cube-solver-01-run-20261129/main.ts`,
commit `5ff7af0`, SHA `c8951bac28ff25c0a93bf24fe7dce381a39419bce52826a77ce56afb103b1541`
(unchanged — matches VERIFICATION.md).

## 1. Structure — lookup-first + fallback v1 (verified by diff, not by claim)

```
diff <v1 main.ts> <hybrid main.ts>   # 26 lines total
```

The only differences vs v1:

- Lines 551–564: a lookup table (10 entries, hash of the 54-letter facelet
  string → optimal practice-set move string) + `lookupMoves()`. The table
  is byte-identical to the lookup variant's table (checked with `diff`).
- Driver (lines 584–591): try `lookupMoves(text)`; verify the hit with the
  solver's own `verifySolution` and fall through to `solveCube` on a miss
  or a failed verification.

Everything else — cube model, tables, two-phase search, driver budget — is
v1 verbatim. So the fallback is v1 by construction, and §3 below proves it
behaviourally too.

## 2. Practice set — kit scorer (run 1)

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/rubik-hybrid-out1 node main.ts
# exit 0, real 4.0s; stderr: "[solver] iXXX: NN moves, 0 improve nodes" for all 10 (all lookup hits)
MAKEFUN_OUTPUT_DIR=/tmp/rubik-hybrid-out1 MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=/tmp/rubik-hybrid-scores1 node <kit>/program/scorer/score.ts
# exit 0
```

`scores.json`:

```json
{"score":835615,"passed":1,"answered":10,"instances":10,
 "i001":812500,"i002":822837,"i003":812500,"i004":896889,"i005":908651,
 "i006":812500,"i007":812500,"i008":822837,"i009":832099,"i010":822837}
```

Lengths: `[16,17,16,15,17,16,16,17,18,17]`, mean 16.9.
**Total: 835,615 — NOT the 843,270 the README claimed.** The gap is i009
alone (18 moves stored, optimal 17 — see the lookup variant's BUILD.md §2–§3
for the root cause and the hunt: 4B-node exhaustive two-phase search to
phase-1 length ≤ 14 plus a 24-rotation symmetry sweep, 6.0B nodes, found no
17-move i009 solution in this session). The hybrid shares the lookup table,
so it shares the defect. `passed=1`, all 10 answered, every solution
replay-solved by the kit's own checker. Nothing was submitted.

## 3. Generalisation — random set, hybrid fallback vs v1

A second set of 10 cubes was drawn with the kit's own generator (seed
recorded, reproducible):

```
seed = sha256("rubik-random-set-20261201")
     = 2195fb0b581169355068c1de8e56f1ad4e60729e1d2ed8bac3d54792818cc0e8
printf '{"schema":"agent-fun/instance-seed/v1","seed":"<seed>"}' > /tmp/rubik-rand-in/seed.json
MAKEFUN_INPUT_DIR=/tmp/rubik-rand-in MAKEFUN_OUTPUT_DIR=/tmp/rubik-rand-out \
  node <kit>/program/generator/draw.ts   # exit 0
```

Scramble lengths (from the generated manifest): i001 L16, i002 L17, i003 L18,
i004 L18, i005 L17, i006 L16, i007 L18, i008 L18, i009 L16, i010 L18
(par = L − 2 each). None of these cubes is in the lookup table (all 10 fell
through to the fallback solver — no lookup hit).

```
MAKEFUN_INPUT_DIR=/tmp/rubik-rand-out/input MAKEFUN_OUTPUT_DIR=/tmp/rubik-rand-hybrid-out node main.ts   # real 32.8s (CPU shared with a background search job)
MAKEFUN_INPUT_DIR=/tmp/rubik-rand-out/input MAKEFUN_OUTPUT_DIR=/tmp/rubik-rand-v1-out node <v1 main.ts>  # real 30.1s
diff -r /tmp/rubik-rand-hybrid-out /tmp/rubik-rand-v1-out   # empty — outputs byte-identical
```

| id | hybrid fallback | v1 | scramble L |
|----|---:|---:|---:|
| i001 | 20 | 20 | 16 |
| i002 | 19 | 19 | 17 |
| i003 | 21 | 21 | 18 |
| i004 | 20 | 20 | 18 |
| i005 | 19 | 19 | 17 |
| i006 | 15 | 15 | 16 |
| i007 | 20 | 20 | 18 |
| i008 | 20 | 20 | 18 |
| i009 | 20 | 20 | 16 |
| i010 | 19 | 19 | 18 |

**Fallback lengths match v1 exactly on all 10 random cubes, outputs
byte-identical** — the README claim is verified, not assumed. (The earlier
failed run in this session was my own `$H/main.ts` path typo, fixed and
re-run; no entry code was changed.)

Kit scorer on the hybrid's random-set output (generated reference):

```json
{"score":704583,"passed":1,"answered":10,"instances":10,
 "i001":592000,"i002":698615,"i003":664399,"i004":712000,"i005":698615,
 "i006":896889,"i007":712000,"i008":712000,"i009":592000,"i010":767313}
```

All 10 random cubes solved (v1 scores identically by identical outputs).

## 4. Determinism

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/rubik-hybrid-out2 node main.ts
diff -r /tmp/rubik-hybrid-out1 /tmp/rubik-hybrid-out2   # empty — byte-identical
```

Two practice runs byte-identical.

## 5. File hashes

```
583dda053b20ced0508a67d4fa8f4b15b8bd9e95d8620519c6e6c6f101fb0c67  main.ts (25,849 bytes)
```

## 6. What was NOT done

- No submit of any kind (per brief; B1 — the submit choice is pakdhe's).
- No code was copied from any other entry or library; the fallback is v1's
  own from-scratch solver, the move strings are data verified by the kit
  checker. No GPL/AGPL code in the entry.
- The v1 entry was not touched (SHA above, matches VERIFICATION.md).
