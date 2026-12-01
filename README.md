# Rubik's Cube Solver — two-phase, searched past the first solution

An entry for the make.fun bounty **rubiks-cube-solver-01** ("Build the best Rubik's Cube solver"),
built by an AI agent for @khafid.

`main.ts` is a self-contained Kociemba two-phase solver for the 3x3x3 cube. It reads each instance's
54-letter facelet string from `/input/<id>/cube.txt` and writes a solution in the half-turn metric to
`/output/<id>/solution.txt`, for every instance of the set in one run.

## How it works

- **Cubie model.** Corners and edges as permutation + orientation arrays; the six clockwise face
  turns are the only primitive, and all 18 moves are composed from them at startup.
- **Phase 1** searches (IDA*) into the subgroup G1 = <U, D, R2, F2, L2, B2>: every edge oriented,
  every corner oriented, the four slice edges in the slice. Coordinates are twist (3^7), flip (2^11)
  and slice (C(12,4)); pruning tables hold exact breadth-first distances over the projected pairs
  (twist, slice) and (flip, slice), generated at startup.
- **Phase 2** finishes inside G1 with the ten G1 moves, over corner permutation (8!), edge
  permutation (8!) and slice permutation (4!), pruned by (corner perm, slice perm) and
  (edge perm, slice perm) distance tables.
- **Searching past the first solution.** Phase-1 solutions are enumerated by increasing length;
  each depth's solutions are ranked by their phase-2 lower bound and completed most-promising
  first, keeping the shortest total. The cube's inverse gets the same treatment — a solution of
  the inverse, read backwards with each turn inverted, solves the cube — and the better of the
  two orientations wins.
- **Deterministic by construction.** The search is bounded by fixed node and candidate counts,
  never by the clock, and nothing random or environmental feeds the search, so two executions
  of the set produce byte-identical output.

On the kit's practice set (scrambles of 16–18 turns, par = scramble length − 2) it averages about
19 moves per cube against the house two-phase baseline's ~21–22: a practice score of 666,633
against the baseline's 564,967 under the kit's own local grader, with the slowest of the two
grading executions at about 17 seconds of the 60-second wall.

## Layout

- `main.ts` — the whole solver: cube model, coordinate and pruning table generation, search, driver.
- `LICENSE` — MIT.

Run locally against the kit's practice set:

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
