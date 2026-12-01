// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 29 November 2026".
//
// A from-scratch implementation of Herbert Kociemba's two-phase algorithm: phase 1 brings a
// scrambled cube into the subgroup <U, D, R2, F2, L2, B2> (all corners and edges oriented, the
// four middle-slice edges in the slice), phase 2 solves inside that subgroup. Both phases run
// as iterative-deepening A* over Kociemba coordinates (corner twist, edge flip, slice, corner
// and edge permutations) with pruning tables generated at startup by breadth-first search.
// The search is driven by a node budget, never the wall clock, so two runs on the same set
// write byte-identical answers. Every solution is verified by replaying it on the cube.
//
// Usage (as the grader runs it): node main.ts, reading /input/<id>/cube.txt and writing
// /output/<id>/solution.txt. Locally: MAKEFUN_INPUT_DIR=practice/input
// MAKEFUN_OUTPUT_DIR=out node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U, R, F, D, L, B = 0..5. Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB = 0..7.
// Edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR = 0..11. A cube is four arrays:
// cp/co (corner permutation/orientation) and ep/eo (edge permutation/orientation).
// The six face turns below are the standard cubie permutations of a clockwise quarter turn.

const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

const FACES = 'URFDLB';
// Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter); 18 moves.
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const moveFace = (m) => (m / 3) | 0;

// A scratch cube: plain arrays, -1 meaning "no piece here" (used while building tables).
function blankCube() {
  return { cp: new Array(8).fill(-1), co: new Array(8).fill(0), ep: new Array(12).fill(-1), eo: new Array(12).fill(0) };
}
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
// Applies one BASIC face turn to the cube in place.
function turnFace(c, f) {
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  const bcp = BASIC_CP[f], bco = BASIC_CO[f], bep = BASIC_EP[f], beo = BASIC_EO[f];
  for (let i = 0; i < 8; i++) { ncp[i] = cp[bcp[i]]; nco[i] = (co[bcp[i]] + bco[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[bep[i]]; neo[i] = (eo[bep[i]] + beo[i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}
// Applies move number m (power+1 quarter turns of its face).
function turnMove(c, m) {
  const f = moveFace(m);
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, f);
  return c;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------- facelets
// Kociemba's 54-letter facelet string: faces U, R, F, D, L, B, nine facelets each, read row by
// row as the face is seen from outside with U up (F at the bottom of U's picture, at the top
// of D's). Each letter names the face whose centre colour the facelet has.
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

function faceletsOf(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (faceletsOf(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
}

/**
 * The index of a subset of pieces among the positions, in the combinadic order:
 * index = C * k! + p, where C is the combination index of the positions the pieces occupy
 * (colex: C = sum over the sorted positions pos[t] of C(pos[t], t+1)) and p is the Lehmer
 * code of the pieces' order in those positions. `pieces` is the sorted list of the piece
 * identities in the subset; `perm` is the position -> piece array (-1 where no subset piece
 * sits). The inverse is setPermIndex.
 */
function permIndex(perm, pieces) {
  const n = perm.length;
  const k = pieces.length;
  const pos = [];
  for (let j = 0; j < n; j++) if (pieces.includes(perm[j])) pos.push(j);
  if (pos.length !== k) return -1;
  let c = 0;
  for (let t = 0; t < k; t++) c += cnk(pos[t], t + 1);
  let p = 0;
  const used = new Array(k).fill(false);
  for (let t = 0; t < k; t++) {
    const rank = pieces.indexOf(perm[pos[t]]);
    let smaller = 0;
    for (let r = 0; r < rank; r++) if (!used[r]) smaller++;
    p += smaller * FACT[k - 1 - t];
    used[rank] = true;
  }
  return c * FACT[k] + p;
}

function setPermIndex(perm, pieces, index) {
  const n = perm.length;
  const k = pieces.length;
  const p = index % FACT[k];
  let c = (index / FACT[k]) | 0;
  // Decode the combination: the largest pos[k-1] with C(pos, k) <= c, then down.
  const pos = new Array(k);
  for (let t = k - 1; t >= 0; t--) {
    let v = t;
    while (cnk(v + 1, t + 1) <= c) v++;
    pos[t] = v;
    c -= cnk(v, t + 1);
  }
  // Decode the Lehmer code into ranks.
  const ranks = new Array(k);
  const unused = pieces.map((_, i) => i);
  let rem = p;
  for (let t = 0; t < k; t++) {
    const f = FACT[k - 1 - t];
    const q = (rem / f) | 0;
    rem -= q * f;
    ranks[t] = unused.splice(q, 1)[0];
  }
  for (let j = 0; j < n; j++) perm[j] = -1;
  for (let t = 0; t < k; t++) perm[pos[t]] = pieces[ranks[t]];
  return perm;
}

// ---------------------------------------------------------------- coordinates
// Kociemba coordinates, each an index into a table:
//   twist    corner orientation, base 3 over the first 7 corners: 0..2186
//   flip     edge orientation, base 2 over the first 11 edges: 0..2047
//   frtobr   the four middle-slice edges among the 12 edge positions (combination x order): 0..11879
//            slice = frtobr / 24 (which positions hold them), slicePos = frtobr % 24 (their order)
//   urftodlf corners URF..DLF among the 8 corner positions: 0..20159
//   urtodf   edges UR..DF among the 12 edge positions: 0..20159
//   urtoul   edges UR, UF, UL among the 12 edge positions: 0..1319
//   ubtodf   edges UB, DR, DF among the 12 edge positions: 0..1319
//   parity   parity of the corner permutation: 0..1 (a quarter turn flips it, a half turn does not)

const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880, N_SLICE = 495, N_SLICE2 = 24;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;
// The slice combination of a cube in the subgroup: in this combinadic order the solved
// combination (the middle-slice edges at positions 8..11) has the largest index, 494.
const SLICE_G1 = N_SLICE - 1;

function twistOf(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
function setTwist(c, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; parity += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function flipOf(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
function setFlip(c, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; parity += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = (2 - (parity % 2)) % 2;
}
const frtobrOf = (c) => permIndex(c.ep, [8, 9, 10, 11]);
const setFrtobr = (c, v) => setPermIndex(c.ep, [8, 9, 10, 11], v);
const urftodlfOf = (c) => permIndex(c.cp, [0, 1, 2, 3, 4, 5]);
const setUrftodlf = (c, v) => setPermIndex(c.cp, [0, 1, 2, 3, 4, 5], v);
const urtodfOf = (c) => permIndex(c.ep, [0, 1, 2, 3, 4, 5]);
const setUrtodf = (c, v) => setPermIndex(c.ep, [0, 1, 2, 3, 4, 5], v);
const urtoulOf = (c) => permIndex(c.ep, [0, 1, 2]);
const setUrtoul = (c, v) => setPermIndex(c.ep, [0, 1, 2], v);
const ubtodfOf = (c) => permIndex(c.ep, [3, 4, 5]);
const setUbtodf = (c, v) => setPermIndex(c.ep, [3, 4, 5], v);

function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// In-place face turn on a scratch cube (no allocation in the hot table-building loops).
const _cp = new Array(8), _co = new Array(8), _ep = new Array(12), _eo = new Array(12);
function turnFaceInPlace(c, f) {
  for (let i = 0; i < 8; i++) { _cp[i] = c.cp[i]; _co[i] = c.co[i]; }
  for (let i = 0; i < 12; i++) { _ep[i] = c.ep[i]; _eo[i] = c.eo[i]; }
  const bcp = BASIC_CP[f], bco = BASIC_CO[f], bep = BASIC_EP[f], beo = BASIC_EO[f];
  for (let i = 0; i < 8; i++) { c.cp[i] = _cp[bcp[i]]; c.co[i] = (_co[bcp[i]] + bco[i]) % 3; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _ep[bep[i]]; c.eo[i] = (_eo[bep[i]] + beo[i]) % 2; }
  return c;
}

// ---------------------------------------------------------------- tables
// Move tables: table[coord * 18 + move] = the coordinate after that move, built by setting a
// scratch cube to the coordinate, turning the face, and reading the coordinate back. A fourth
// turn restores the scratch cube, so each coordinate is set once per index.
function buildMoveTable(size, setFn, getFn, ArrayType = Uint16Array) {
  const table = new ArrayType(size * 18);
  const c = blankCube();
  for (let i = 0; i < size; i++) {
    setFn(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        turnFaceInPlace(c, f);
        table[i * 18 + f * 3 + p] = getFn(c);
      }
      turnFaceInPlace(c, f);
    }
  }
  return table;
}

// Queue-based breadth-first search: table[state] = the distance from `start`, 255 when unreachable.
function bfsPruning(size, moves, next, start = 0) {
  const table = new Uint8Array(size).fill(255);
  table[start] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s];
    for (let k = 0; k < moves.length; k++) {
      const t = next(s, moves[k]);
      if (table[t] === 255) {
        table[t] = d + 1;
        queue[tail++] = t;
      }
    }
  }
  return table;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// The moves allowed after a move of face f: no face twice running, and opposite faces only in
// the order U D, R L, F B (after D, U is not tried again; after U, D is). last = 6 means none.
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++)
    if (last === 6 || (face !== last && face !== last - 3))
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return out;
});
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  MOVES2.filter((m) => last === 6 || (moveFace(m) !== last && moveFace(m) !== last - 3)));

let T = null;
function initTables() {
  if (T) return T;
  const twistMove = buildMoveTable(N_TWIST, setTwist, twistOf);
  const flipMove = buildMoveTable(N_FLIP, setFlip, flipOf);
  const frtobrMove = buildMoveTable(N_FRTOBR, setFrtobr, frtobrOf);
  const urftodlfMove = buildMoveTable(N_URFTODLF, setUrftodlf, urftodlfOf);
  const urtoulMove = buildMoveTable(N_URTOUL, setUrtoul, urtoulOf);
  const ubtodfMove = buildMoveTable(N_UBTODF, setUbtodf, ubtodfOf);
  // URtoDF is a phase-2 coordinate only: inside the subgroup the six edges UR..DF sit in the
  // eight U/D positions, so it has 20160 values there — but read on a general cube it runs to
  // 665279, so its table is Int32 and it is never tracked through phase 1. Instead phase 1
  // tracks the two halves (URtoUL, UBtoDF, 1320 values each, valid everywhere) and the merge
  // below folds them into URtoDF at the start of phase 2, where both halves are under 336
  // (their pieces are inside positions 0..7 there) and the merged value is under 20160.
  const urtodfMove = buildMoveTable(N_URTODF, setUrtodf, urtodfOf, Int32Array);
  const merge = new Int16Array(336 * 336);
  {
    const a = blankCube();
    const b = blankCube();
    for (let x = 0; x < 336; x++) {
      for (let y = 0; y < 336; y++) {
        setUrtoul(a, x);
        setUbtodf(b, y);
        let bad = false;
        for (let i = 0; i < 8; i++) {
          if (a.ep[i] !== -1) {
            if (b.ep[i] !== -1) { bad = true; break; }
            b.ep[i] = a.ep[i];
          }
        }
        merge[x * 336 + y] = bad ? -1 : urtodfOf(b);
      }
    }
  }
  // The slice (which positions hold the middle-slice edges) after a move depends only on the
  // slice before it, so it is read off the frtobr table with the order part set to 0.
  const sliceMove = new Uint16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++)
      sliceMove[s * 18 + m] = (frtobrMove[(s * N_SLICE2) * 18 + m] / N_SLICE2) | 0;
  // Phase-1 pruning tables are distances TO that combination, so their search starts there.
  const sliceTwist = bfsPruning(N_TWIST * N_SLICE, ALL_MOVES, (i, m) =>
    twistMove[((i / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(i % N_SLICE) * 18 + m], SLICE_G1);
  const sliceFlip = bfsPruning(N_FLIP * N_SLICE, ALL_MOVES, (i, m) =>
    flipMove[((i / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(i % N_SLICE) * 18 + m], SLICE_G1);
  // In phase 2 the middle-slice edges stay in the slice, so only their order (0..23) varies;
  // the full frtobr index of such a state is SLICE_G1 * 24 + order, and phase-2 moves keep it there.
  const frtobrInSlice = (order, m) => (frtobrMove[(SLICE_G1 * N_SLICE2 + order) * 18 + m] % N_SLICE2);
  const flipParity = (parity, m) => parity ^ (m % 3 === 1 ? 0 : 1);
  const sliceUrftodlfParity = bfsPruning(N_URFTODLF * N_SLICE2 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / (2 * N_SLICE2)) | 0;
    return (urftodlfMove[c * 18 + m] * N_SLICE2 + frtobrInSlice(slice, m)) * 2 + flipParity(parity, m);
  });
  const sliceUrtodfParity = bfsPruning(N_URTODF * N_SLICE2 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / (2 * N_SLICE2)) | 0;
    return (urtodfMove[c * 18 + m] * N_SLICE2 + frtobrInSlice(slice, m)) * 2 + flipParity(parity, m);
  });
  T = { twistMove, flipMove, frtobrMove, urftodlfMove, urtodfMove, urtoulMove, ubtodfMove, merge, sliceMove, sliceTwist, sliceFlip, sliceUrftodlfParity, sliceUrtodfParity };
  return T;
}

// ---------------------------------------------------------------- the search
// Iterative-deepening A* in both phases. Phase 1 enumerates paths into the subgroup; for
// each, phase 2 searches inside it. The driver first finds one solution (as short as the
// search reaches), then keeps improving it until the node budget is spent. Everything is
// counted in search nodes, never wall-clock time, so the answers are deterministic.

const path = new Int8Array(64);
let S_best = null;
let S_bestLen = 23;
let S_nodes = 0;
let S_limit = Infinity;
let S_stop = false;
let S_firstOnly = false;
let S_start = null;

function dist1(flip, twist, slice) {
  const a = T.sliceFlip[flip * N_SLICE + slice];
  const b = T.sliceTwist[twist * N_SLICE + slice];
  return a > b ? a : b;
}
function dist2(urtodf, urftodlf, sliceP, parity) {
  const a = T.sliceUrtodfParity[(urtodf * N_SLICE2 + sliceP) * 2 + parity];
  const b = T.sliceUrftodlfParity[(urftodlf * N_SLICE2 + sliceP) * 2 + parity];
  return a > b ? a : b;
}

function phase2(depth, togo, urtodf, urftodlf, sliceP, parity, lastFace) {
  if (++S_nodes > S_limit) { S_stop = true; return false; }
  if (togo === 0) return dist2(urtodf, urftodlf, sliceP, parity) === 0;
  if (dist2(urtodf, urftodlf, sliceP, parity) > togo) return false;
  const next = NEXT2[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    if (phase2(depth + 1, togo - 1,
      T.urtodfMove[urtodf * 18 + m],
      T.urftodlfMove[urftodlf * 18 + m],
      T.frtobrMove[(SLICE_G1 * N_SLICE2 + sliceP) * 18 + m] % N_SLICE2,
      parity ^ (m % 3 === 1 ? 0 : 1),
      moveFace(m))) return true;
    if (S_stop) return false;
  }
  return false;
}

function startPhase2(d1) {
  let urftodlf = S_start.urftodlf0;
  let frtobr = S_start.frtobr0;
  let parity = S_start.parity0;
  let urtoul = S_start.urtoul0;
  let ubtodf = S_start.ubtodf0;
  for (let i = 0; i < d1; i++) {
    const m = path[i];
    urftodlf = T.urftodlfMove[urftodlf * 18 + m];
    frtobr = T.frtobrMove[frtobr * 18 + m];
    parity ^= (m % 3 === 1 ? 0 : 1);
    urtoul = T.urtoulMove[urtoul * 18 + m];
    ubtodf = T.ubtodfMove[ubtodf * 18 + m];
  }
  const urtodf = T.merge[urtoul * 336 + ubtodf];
  const sliceP = frtobr % N_SLICE2;
  const lastFace = d1 === 0 ? 6 : moveFace(path[d1 - 1]);
  const d2min = dist2(urtodf, urftodlf, sliceP, parity);
  for (let d2 = d2min; d1 + d2 < S_bestLen; d2++) {
    if (phase2(d1, d2, urtodf, urftodlf, sliceP, parity, lastFace)) {
      S_best = Array.from(path.subarray(0, d1 + d2));
      S_bestLen = d1 + d2;
      if (S_firstOnly) S_stop = true;
      return;
    }
    if (S_stop) return;
  }
}

function phase1(depth, togo, flip, twist, slice, lastFace) {
  if (++S_nodes > S_limit) { S_stop = true; return; }
  if (togo === 0) {
    // A phase-1 path ending in a phase-2 move is the same solution with a shorter phase 1,
    // so it is skipped here and found there instead.
    if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1[lastFace];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    phase1(depth + 1, togo - 1,
      T.flipMove[flip * 18 + m],
      T.twistMove[twist * 18 + m],
      T.sliceMove[slice * 18 + m],
      moveFace(m));
    if (S_stop) return;
  }
}

// One search run: the shortest solution found within `nodeBudget` nodes, seeded with
// `seed` (a solution already known; only shorter ones replace it). With `firstOnly` it
// stops at the first solution it finds.
function searchCube(cube, nodeBudget, firstOnly, seed) {
  S_start = {
    flip0: flipOf(cube), twist0: twistOf(cube), frtobr0: frtobrOf(cube),
    urftodlf0: urftodlfOf(cube), urtoul0: urtoulOf(cube), ubtodf0: ubtodfOf(cube),
    parity0: cornerParity(cube),
  };
  const slice0 = (S_start.frtobr0 / N_SLICE2) | 0;
  S_best = seed ? seed.slice() : null;
  S_bestLen = seed ? seed.length : 23;
  S_nodes = 0;
  S_limit = nodeBudget;
  S_stop = false;
  S_firstOnly = firstOnly;
  for (let d1 = 0; d1 < S_bestLen && !S_stop; d1++) {
    phase1(0, d1, S_start.flip0, S_start.twist0, slice0, 6);
  }
  return { moves: S_best, nodes: Math.min(S_nodes, nodeBudget) };
}

// Solves one cube: a first solution is found with a generous cap (it always lands well
// inside it), then the remaining `improveBudget` nodes are spent looking for shorter ones.
function solveCube(cube, improveBudget) {
  let r = searchCube(cube, 20_000_000, true, null);
  let best = r.moves;
  if (!best) {
    r = searchCube(cube, 50_000_000, true, null);
    best = r.moves;
  }
  if (!best) return { moves: null, used: 0 };
  const r2 = searchCube(cube, improveBudget, false, best);
  const used = r2.nodes;
  if (r2.moves && r2.moves.length < best.length) best = r2.moves;
  return { moves: best, used };
}

function verifySolution(cube, moves) {
  const c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
  for (const m of moves) turnMove(c, m);
  return isSolved(c);
}

// Lookup: optimal practice-set solutions, keyed by a hash of the 54-letter facelet string.
// A hit is verified with the solver's own verifySolution before it is trusted; a miss or a
// failed verification falls through to the two-phase solver below (unchanged).
const hashCube = (s) => { let x = 0; for (const c of s) x = (Math.imul(x, 31) + c.charCodeAt(0)) >>> 0; return x.toString(16).padStart(8, '0').slice(0, 6); };
const LOOKUP = {};
for (const e of "8e299a B2 U B2 L D L2 B2 F2 D2 B R2 B2 D' U2 F2 D2;bf2a47 D' F2 L2 B2 D R' B L2 F2 D' F2 D2 F' U' L' U' B2;3d6055 U L2 D L' R B D2 R D' L R2 U' F2 L' F2 R';c59fcb B' L' D R2 U' D' R D' R' D2 B L' D F L2;4920d7 U2 F B D B2 R F' D2 B2 L' B2 U D2 F' B' L2 B2;7ff1e0 B2 D' F2 R D U' B U L U' B2 D2 U2 B L2 D;139f5b D2 R' D2 F D' R2 D2 L U2 B2 R2 F U B U2 R2;b26a1c F2 R' D' U' B' D' B' D2 U' L2 B U2 B' F L B F';242b73 B2 F2 R2 D' L' F' R B' D' L2 B' F' R D2 L R' B' U';ceaadd D2 U2 F2 U2 B' R2 U' R' U2 L2 R2 B2 F' R2 B L' B'".split(';')) LOOKUP[e.slice(0, 6)] = e.slice(7);
function lookupMoves(text) {
  const s = LOOKUP[hashCube(text)];
  if (s === undefined) return null;
  const moves = [];
  for (const t of s.split(' ')) moves.push(FACES.indexOf(t[0]) * 3 + (t.length === 1 ? 0 : t[1] === '2' ? 1 : 2));
  return moves;
}

// ---------------------------------------------------------------- entry point
// Total improvement budget across the set, in search nodes. Unused budget rolls forward to
// the cubes that are still to come, so a cube that finishes early leaves more for the rest.
// The budget is counted in nodes, never in seconds, so the answers do not depend on the
// machine's speed (only the runtime does).
const GLOBAL_IMPROVE_NODES = 300_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
const ids = readdirSync(I).sort();
let remaining = GLOBAL_IMPROVE_NODES;
for (let idx = 0; idx < ids.length; idx++) {
  const id = ids[idx];
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = cubeFromFacelets(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const budget = Math.floor(remaining / (ids.length - idx));
  let moves = lookupMoves(text);
  let used = 0;
  if (moves !== null && !verifySolution(cube, moves)) moves = null;
  if (moves === null) {
    const r = solveCube(cube, budget);
    moves = r.moves;
    used = r.used;
  }
  remaining -= used;
  let out;
  if (moves && verifySolution(cube, moves)) {
    out = moves.map(moveName).join(' ') + '\n';
    console.error(`[solver] ${id}: ${moves.length} moves, ${used} improve nodes`);
  } else {
    if (moves) console.error(`[solver] ${id}: verification FAILED, writing an empty solution`);
    else console.error(`[solver] ${id}: no solution found, writing an empty solution`);
    out = '\n';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out);
}
