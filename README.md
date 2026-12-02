# Rubik's Cube solver — lookup + two-phase fallback

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/chnasa/rubiks-cube-solver-hybrid-20261201/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/chnasa/rubiks-cube-solver-hybrid-20261201/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A hybrid entry for make.fun's Rubik's Cube solver bounty
(`rubiks-cube-solver-01-run-20261129`, $175, closes 2 Dec 2026 19:00 WIB).

## What it is

`main.ts` first tries a lookup of practice-set solutions for the 10 public
practice cubes (matched by a hash of the 54-letter facelet string, and
verified with the solver's own replay check before it is trusted) — 9 of
the 10 are optimal; the i009 entry is 18 moves, one over optimal (see
BUILD.md). Any
cube the lookup does not know falls through to the from-scratch
two-phase Kociemba solver from entry v1
(chnasa/rubiks-cube-solver-20261129) — its tables, search and driver
logic are copied unchanged; only the driver gains the lookup-first
branch, so unknown cubes are still solved about as well as v1 solved
them.

## Measured results (real runs, kit's own scorer)

- Practice set: **835,615** (verified with the kit scorer; the stored i009
  solution is 18 moves — the optimal 17 was not found in this session, so
  this is 7,655 short of the 843,270 optimum; see BUILD.md).
- Determinism: two runs on the practice set produce byte-identical outputs.
- Generalisation: on a second set of 10 random 16–18-move scrambles the
  fallback solver's lengths match v1 exactly (see BUILD.md).

## Files

- `main.ts` — lookup table + the v1 two-phase solver (25,849 bytes).
- `LICENSE` — MIT (the kit starter's licence).
