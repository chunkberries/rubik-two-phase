# Rubik's Cube two-phase solver

An entry for make.fun's [Build the best Rubik's Cube solver](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129) bounty.

`main.ts` is a Kociemba two-phase solver with no dependencies. Every table it searches with — the
coordinate move tables and the four pruning tables — is built at run time from the cube's own
definition, so the repository holds code only, no generated data.

- Phase 1 drives the cube into the G1 subgroup (corner and edge orientation solved, the four U/D
  slice edges in the slice), judged by two exact pruning tables over (twist, slice) and
  (flip, slice).
- Phase 2 finishes inside G1, judged by exact tables over (corner permutation, slice permutation)
  and (U/D edge permutation, slice permutation), deepening from the tables' bound so every landing
  keeps the shortest completion.
- Phase 1 is walked one exact depth at a time, and the best total over all landings wins. The cube
  is solved both directly and as its inverse, and the shorter of the two answers is written.
- The search is bounded by a node count, never by the clock, so two runs write the same bytes.

## Run

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

It reads `/input/<id>/cube.txt` (54 facelets in Kociemba order, faces U R F D L B) and writes
`/output/<id>/solution.txt`, the face turns that solve the cube in the half-turn metric.
