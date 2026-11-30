// A two-phase (Kociemba) solver for the 3x3x3 cube.
//
// Reads one scrambled cube per instance from /input/<id>/cube.txt (54 facelets, Kociemba order
// U R F D L B) and writes /output/<id>/solution.txt: the face turns that solve it, in the
// half-turn metric (U, U2 and U' each one move).
//
// Every table this program searches with (the coordinate move tables and the pruning tables) is
// built here at run time from the cube's own definition; nothing generated is shipped with it.
// The search is bounded by a node count, never by the clock, so two executions on the same set
// write the same bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------------------------
// The cube
// ---------------------------------------------------------------------------------------------

// Faces in Kociemba's order: U, R, F, D, L, B; facelets 0..53 are nine per face, read row by row.
const FACES = 'URFDLB';

// Corners: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB. Edges: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter turns as cubie permutations, and the corner/edge orientation they add.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube is its four cubie arrays: corner permutation and orientation, edge permutation and orientation.
function newCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// This cube times one basic turn: cubie `to` takes the cubie its basic turn put there.
function multiply(c, b) {
  const cp = new Array(8);
  const co = new Array(8);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + b.co[to]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + b.eo[to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// Move number m: face (m / 3 | 0) turned (m % 3) quarter turns clockwise.
function applyMove(c, m) {
  const b = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) multiply(c, b);
}

function inverseMove(m) {
  const p = m % 3;
  return ((m / 3) | 0) * 3 + (p === 1 ? 1 : p === 0 ? 2 : 0);
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// The cube a facelet string names, or null when it names no cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let f = 0; f < 6; f++) if (s[9 * f + 4] !== FACES[f]) return null;
  const c = newCube();
  const cornerTaken = new Array(8).fill(false);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      if (CORNER_COLOR[k][0] === a && CORNER_COLOR[k][1] === b && CORNER_COLOR[k][2] === d) { j = k; break; }
    }
    if (j < 0 || cornerTaken[j]) return null;
    cornerTaken[j] = true;
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const edgeTaken = new Array(12).fill(false);
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) { j = k; o = 0; break; }
      if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || edgeTaken[j]) return null;
    edgeTaken[j] = true;
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// The cube whose moves undo `c`.
function invertCube(c) {
  const r = newCube();
  for (let i = 0; i < 8; i++) {
    r.cp[c.cp[i]] = i;
    r.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    r.ep[c.ep[i]] = i;
    r.eo[c.ep[i]] = (2 - c.eo[i]) % 2;
  }
  return r;
}

// ---------------------------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function permRank(p, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}

function permUnrank(r, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (r / f) | 0;
    r -= d * f;
    out.push(avail[d]);
    avail.splice(d, 1);
  }
  return out;
}

// Phase 1 keeps the corner orientations, the edge orientations and the set of four positions that
// hold the U/D slice edges; phase 1 is over when all three are solved.
const TWIST_N = 2187;   // 3^7 corner orientations
const FLIP_N = 2048;    // 2^11 edge orientations
const SLICE_N = 495;    // ways to choose 4 of 12 edge positions

function twistOf(c) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i];
  return t;
}

function flipOf(c) {
  let t = 0;
  for (let i = 10; i >= 0; i--) t = t * 2 + c.eo[i];
  return t;
}

// The U/D slice edges are FR, FL, BL, BR (8..11); the coordinate is the bit mask of their positions,
// ranked among the 495 masks of four bits. The solved positions (8..11) are the last of them.
const SLICE_OF_MASK = new Int16Array(1 << 12).fill(-1);
const MASK_OF_SLICE = new Int16Array(SLICE_N);
(function rankSliceMasks() {
  let k = 0;
  for (let mask = 0; mask < (1 << 12); mask++) {
    let bits = 0;
    for (let b = 0; b < 12; b++) bits += (mask >> b) & 1;
    if (bits === 4) {
      SLICE_OF_MASK[mask] = k;
      MASK_OF_SLICE[k] = mask;
      k++;
    }
  }
})();
const SOLVED_SLICE = SLICE_OF_MASK[0b111100000000];

function sliceOf(c) {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) mask |= 1 << i;
  return SLICE_OF_MASK[mask];
}

// Phase 2 (the moves that keep a solved phase 1 solved: U, D quarter turns, R2 F2 L2 B2) keeps the
// corner permutation, the permutation of the eight U/D edges and that of the four slice edges.
const CP_N = 40320;  // 8! corner permutations
const EP_N = 40320;  // 8! permutations of the U/D edges
const SP_N = 24;     // 4! permutations of the slice edges

function cpOf(c) { return permRank(c.cp, 8); }
function ep8Of(c) { return permRank(c.ep.slice(0, 8), 8); }
function spOf(c) { return permRank([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8], 4); }

// Cubes standing for one coordinate value (every other coordinate solved), so a move table can be
// built by decoding, turning and encoding.
function cubeOfTwist(t) {
  const c = newCube();
  let sum = 0;
  let v = t;
  for (let i = 0; i < 7; i++) {
    const d = v % 3;
    v = (v - d) / 3;
    c.co[i] = d;
    sum += d;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

function cubeOfFlip(f) {
  const c = newCube();
  let sum = 0;
  let v = f;
  for (let i = 0; i < 11; i++) {
    const d = v & 1;
    v >>= 1;
    c.eo[i] = d;
    sum += d;
  }
  c.eo[11] = sum % 2;
  return c;
}

function cubeOfSlice(sl) {
  const c = newCube();
  const mask = MASK_OF_SLICE[sl];
  let nextSlice = 8;
  let nextOther = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = (mask >> i) & 1 ? nextSlice++ : nextOther++;
  return c;
}

function cubeOfCp(p) {
  const c = newCube();
  c.cp = permUnrank(p, 8);
  return c;
}

function cubeOfEp8(p) {
  const c = newCube();
  const q = permUnrank(p, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = q[i];
  return c;
}

function cubeOfSp(p) {
  const c = newCube();
  const q = permUnrank(p, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + q[i];
  return c;
}

// ---------------------------------------------------------------------------------------------
// Tables, all built at run time
// ---------------------------------------------------------------------------------------------

// Phase 2's moves, in this order, so its tables have ten columns.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const IS_PHASE2_MOVE = new Array(18).fill(false);
for (const m of PHASE2_MOVES) IS_PHASE2_MOVE[m] = true;

const TWIST_MOVE = new Uint16Array(TWIST_N * 18);
const FLIP_MOVE = new Uint16Array(FLIP_N * 18);
const SLICE_MOVE = new Uint16Array(SLICE_N * 18);
const CP_MOVE = new Uint16Array(CP_N * 10);
const EP_MOVE = new Uint16Array(EP_N * 10);
const SP_MOVE = new Uint8Array(SP_N * 10);

function buildMoveTables() {
  for (let t = 0; t < TWIST_N; t++) {
    const base = cubeOfTwist(t);
    for (let m = 0; m < 18; m++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, m);
      TWIST_MOVE[t * 18 + m] = twistOf(c);
    }
  }
  for (let f = 0; f < FLIP_N; f++) {
    const base = cubeOfFlip(f);
    for (let m = 0; m < 18; m++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, m);
      FLIP_MOVE[f * 18 + m] = flipOf(c);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    const base = cubeOfSlice(s);
    for (let m = 0; m < 18; m++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, m);
      SLICE_MOVE[s * 18 + m] = sliceOf(c);
    }
  }
  for (let p = 0; p < CP_N; p++) {
    const base = cubeOfCp(p);
    for (let k = 0; k < 10; k++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, PHASE2_MOVES[k]);
      CP_MOVE[p * 10 + k] = cpOf(c);
    }
  }
  for (let p = 0; p < EP_N; p++) {
    const base = cubeOfEp8(p);
    for (let k = 0; k < 10; k++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, PHASE2_MOVES[k]);
      EP_MOVE[p * 10 + k] = ep8Of(c);
    }
  }
  for (let p = 0; p < SP_N; p++) {
    const base = cubeOfSp(p);
    for (let k = 0; k < 10; k++) {
      const c = { cp: base.cp.slice(), co: base.co.slice(), ep: base.ep.slice(), eo: base.eo.slice() };
      applyMove(c, PHASE2_MOVES[k]);
      SP_MOVE[p * 10 + k] = spOf(c);
    }
  }
}

// Breadth-first distances over a pair of coordinates: an exact lower bound on the moves left.
function bfsPairPhase1(twMove, slMove, startTw, startSl) {
  const size = TWIST_N * SLICE_N;
  const dist = new Uint8Array(size).fill(255);
  let cur = new Int32Array(1544400);
  let nxt = new Int32Array(1544400);
  const start = startTw * SLICE_N + startSl;
  dist[start] = 0;
  cur[0] = start;
  let cn = 1;
  let d = 0;
  while (cn > 0) {
    d++;
    let nn = 0;
    for (let i = 0; i < cn; i++) {
      const s = cur[i];
      const tw = (s / SLICE_N) | 0;
      const sl = s - tw * SLICE_N;
      const twRow = tw * 18;
      const slRow = sl * 18;
      for (let m = 0; m < 18; m++) {
        const t = twMove[twRow + m] * SLICE_N + slMove[slRow + m];
        if (dist[t] === 255) {
          dist[t] = d;
          nxt[nn++] = t;
        }
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
    cn = nn;
  }
  return dist;
}

function bfsPairPhase2(pMove, sMove, startP, startS) {
  const size = CP_N * SP_N;
  const dist = new Uint8Array(size).fill(255);
  let cur = new Int32Array(967680);
  let nxt = new Int32Array(967680);
  const start = startP * SP_N + startS;
  dist[start] = 0;
  cur[0] = start;
  let cn = 1;
  let d = 0;
  while (cn > 0) {
    d++;
    let nn = 0;
    for (let i = 0; i < cn; i++) {
      const s = cur[i];
      const p = (s / SP_N) | 0;
      const sp = s - p * SP_N;
      for (let k = 0; k < 10; k++) {
        const t = pMove[p * 10 + k] * SP_N + sMove[sp * 10 + k];
        if (dist[t] === 255) {
          dist[t] = d;
          nxt[nn++] = t;
        }
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
    cn = nn;
  }
  return dist;
}

let TWIST_SLICE = null;
let FLIP_SLICE = null;
let CP_SLICE = null;
let EP_SLICE = null;

function buildPruningTables() {
  TWIST_SLICE = bfsPairPhase1(TWIST_MOVE, SLICE_MOVE, 0, SOLVED_SLICE);
  FLIP_SLICE = bfsPairPhase1(FLIP_MOVE, SLICE_MOVE, 0, SOLVED_SLICE);
  CP_SLICE = bfsPairPhase2(CP_MOVE, SP_MOVE, 0, 0);
  EP_SLICE = bfsPairPhase2(EP_MOVE, SP_MOVE, 0, 0);
}

// ---------------------------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------------------------

// One canonical move order: no two turns of one face in a row, and of two opposite faces only
// the one with the lower face number first (they commute, so the other order is the same cube).
function allowed(m, prevFace) {
  const f = (m / 3) | 0;
  if (f === prevFace) return false;
  if (prevFace >= 0 && prevFace % 3 === f % 3 && f < prevFace) return false;
  return true;
}

// Solve one cube. `nodeBudget` bounds the work: the search is a function of the cube and that
// count alone, so it answers the same moves every time.
// Solve one cube. `nodeBudget` bounds the work: the search depends on the cube and that count
// alone, so it answers the same moves every time.
// Solve one cube. `nodeBudget` bounds the work: the search depends on the cube and that count
// alone, so it answers the same moves every time.
// Solve one cube. `nodeBudget` bounds the work: the search depends on the cube and that count
// alone, so it answers the same moves every time.
// Solve one cube. `nodeBudget` bounds the work: the search depends on the cube and that count
// alone, so it answers the same moves every time.
function solve(cube, nodeBudget) {
  const ts = TWIST_SLICE;
  const fs = FLIP_SLICE;
  const cps = CP_SLICE;
  const eps = EP_SLICE;

  const tw0 = twistOf(cube);
  const fl0 = flipOf(cube);
  const sl0 = sliceOf(cube);
  const h1start = Math.max(ts[tw0 * SLICE_N + sl0], fs[fl0 * SLICE_N + sl0]);

  // Phase 1 walks its coordinates only; the cube itself is rebuilt at a landing, so the walk costs
  // no array work at all.
  const landing = newCube();
  const phase1Path = [];
  const phase2Path = [];
  let nodes = 0;
  let outOfBudget = false;
  let best = null;
  let bestLen = 1 << 20;

  // Phase 2, one depth limit: a depth-first walk inside G1 that only goes where the two exact
  // phase-2 tables say a solution of that length can still be.
  function phase2Walk(cp, ep, sp, depth, limit, prevFace) {
    if (++nodes > nodeBudget) {
      outOfBudget = true;
      return false;
    }
    const h = Math.max(cps[cp * SP_N + sp], eps[ep * SP_N + sp]);
    if (depth + h > limit) return false;
    if (cp === 0 && ep === 0 && sp === 0) return true;
    if (depth >= limit) return false;
    const cpRow = cp * 10;
    const epRow = ep * 10;
    const spRow = sp * 10;
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      if (!allowed(m, prevFace)) continue;
      phase2Path.push(m);
      if (phase2Walk(CP_MOVE[cpRow + k], EP_MOVE[epRow + k], SP_MOVE[spRow + k], depth + 1, limit, (m / 3) | 0)) {
        return true;
      }
      phase2Path.pop();
      if (outOfBudget) return false;
    }
    return false;
  }

  // The shortest phase-2 completion under `maxLimit`: deepen from the tables' own bound, so the
  // completion kept is the shortest there is for this G1 state.
  function phase2Solve(cp, ep, sp, maxLimit, prevFace) {
    const floor = Math.max(cps[cp * SP_N + sp], eps[ep * SP_N + sp]);
    for (let limit = floor; limit <= maxLimit; limit++) {
      phase2Path.length = 0;
      if (phase2Walk(cp, ep, sp, 0, limit, prevFace)) return true;
      if (outOfBudget) return false;
    }
    return false;
  }

  // Phase 1: every path of exactly `exact` moves that lands in G1 (shorter ones belonged to an
  // earlier iteration), each finished with the shortest phase-2 completion that can beat `bestLen`.
  function phase1Walk(tw, fl, sl, depth, exact, prevFace) {
    if (++nodes > nodeBudget) {
      outOfBudget = true;
      return;
    }
    const h = Math.max(ts[tw * SLICE_N + sl], fs[fl * SLICE_N + sl]);
    if (depth + h > exact) return;

    if (tw === 0 && fl === 0 && sl === SOLVED_SLICE) {
      if (depth !== exact) return;
      for (let i = 0; i < 8; i++) {
        landing.cp[i] = cube.cp[i];
        landing.co[i] = cube.co[i];
      }
      for (let i = 0; i < 12; i++) {
        landing.ep[i] = cube.ep[i];
        landing.eo[i] = cube.eo[i];
      }
      for (let i = 0; i < phase1Path.length; i++) applyMove(landing, phase1Path[i]);
      const cp = cpOf(landing);
      const ep = ep8Of(landing);
      const sp = spOf(landing);
      const maxLimit = Math.min(bestLen - 1 - depth, 18);
      if (maxLimit >= 0 && phase2Solve(cp, ep, sp, maxLimit, prevFace)) {
        best = phase1Path.concat(phase2Path);
        bestLen = best.length;
      }
      return;
    }
    if (depth >= exact) return;

    const twRow = tw * 18;
    const flRow = fl * 18;
    const slRow = sl * 18;
    for (let m = 0; m < 18; m++) {
      if (!allowed(m, prevFace)) continue;
      phase1Path.push(m);
      phase1Walk(TWIST_MOVE[twRow + m], FLIP_MOVE[flRow + m], SLICE_MOVE[slRow + m], depth + 1, exact, (m / 3) | 0);
      phase1Path.pop();
      if (outOfBudget) return;
    }
  }

  // Deepen phase 1 by one move at a time. Once even a one-move phase 2 could not beat the best
  // solution, no deeper phase 1 can either.
  for (let exact = h1start; exact <= 12; exact++) {
    phase1Path.length = 0;
    phase1Walk(tw0, fl0, sl0, 0, exact, -1);
    if (outOfBudget) break;
    if (best !== null && exact + 1 >= bestLen) break;
  }
  return best;
}

// The moves of a solution as text: U, U2, U', R, ...
function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

// ---------------------------------------------------------------------------------------------
// The entry
// ---------------------------------------------------------------------------------------------

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The work is counted in nodes, never in seconds; the ten instances share a fixed total.
// How much search the whole set gets. A node count, not a time, so the answers never depend on
// how fast the machine is; the ten instances share it, and each instance searches the cube and
// its inverse with half of its share.
const NODE_BUDGET_TOTAL = 2_000_000_000;

// A solution of the inverse cube, reversed and turned backwards, solves the cube itself. It is a
// different route through phase 1, so the two usually land on different totals; the shorter wins.
function viaInverse(cube, moves) {
  return moves.slice().reverse().map(inverseMove);
}

function main() {
  buildMoveTables();
  buildPruningTables();

  const ids = readdirSync(INPUT_DIR).sort();
  const perInstance = Math.floor(NODE_BUDGET_TOTAL / Math.max(1, ids.length));
  const perView = Math.floor(perInstance / 2);

  for (const id of ids) {
    let solution = [];
    try {
      const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8');
      const cube = fromFacelets(text.trim());
      if (cube !== null) {
        const direct = solve(cloneCube(cube), perView);
        if (direct !== null && isSolved(applyAll(cloneCube(cube), direct))) solution = direct;

        const inverseMoves = solve(invertCube(cube), perView);
        if (inverseMoves !== null) {
          const candidate = viaInverse(cube, inverseMoves);
          if (candidate.length < (solution.length || Infinity) && isSolved(applyAll(cloneCube(cube), candidate))) {
            solution = candidate;
          }
        }

        // A cube the budget cut short still gets an answer: one more pass, with more to spend.
        if (solution.length === 0) {
          const retry = solve(cloneCube(cube), perView * 4);
          if (retry !== null && isSolved(applyAll(cloneCube(cube), retry))) solution = retry;
        }
      }
    } catch (err) {
      solution = [];
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
  }
}

function applyAll(cube, moves) {
  for (const m of moves) applyMove(cube, m);
  return cube;
}

main();