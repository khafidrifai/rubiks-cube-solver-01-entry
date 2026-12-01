// Rubik's Cube solver for the make.fun rubiks-cube-solver-01 bounty.
//
// A Kociemba two-phase solver, written from scratch for this entry. Phase 1 brings the cube into the
// subgroup G1 = <U, D, R2, F2, L2, B2> (all edges oriented, all corners oriented, the four slice edges
// in the slice), phase 2 finishes inside G1. The search keeps going past the first complete solution:
// phase-1 solutions are enumerated by increasing length and each is completed by phase 2, keeping the
// shortest total, until a fixed, deterministic work budget is spent. Nothing here reads the clock or
// any random source, so two runs on the same set answer byte for byte the same.
//
// All move and pruning tables are generated at startup from the six basic face turns; the repository
// ships no table files. Coordinates: twist (3^7), flip (2^11) and slice (C(12,4)) for phase 1;
// corner permutation (8!), edge permutation (8!) and slice permutation (4!) for phase 2. Pruning
// tables are breadth-first distances over the projected coordinate pairs (twist, slice), (flip, slice),
// (corner perm, slice perm) and (edge perm, slice perm).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six clockwise face turns as cubie permutations and orientation changes. Corners are numbered
// URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB and edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR;
// cp[to] is the cubie that lands on position `to`, and co[to] the orientation it gains there.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Move numbers run 0..17: face * 3 + power, power 0 a clockwise quarter, 1 a half turn, 2 a
// counter-clockwise quarter. MOVES[m] is that turn as one cubie permutation.
const MOVES = [];
for (let face = 0; face < 6; face++) {
  let cur = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let power = 0; power < 3; power++) {
    cur = multiplyCubie(cur, BASIC[face]);
    MOVES.push(cur);
  }
}

function multiplyCubie(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

function applyMoves(cube, moves) {
  let cur = cube;
  for (const m of moves) cur = multiplyCubie(cur, MOVES[m]);
  return cur;
}

// Facelet order in cube.txt is Kociemba's: faces U, R, F, D, L, B, nine facelets each, row by row.
const f9 = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EDGE_FACELET = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cubie cube a 54-letter facelet string names. */
function fromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c = s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === c);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---- coordinates -------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) {
    CNK[n].push(k === 0 ? 1 : n === 0 ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
  }
}

function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = 3 * t + co[i];
  return t;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = 2 * f + eo[i];
  return f;
}
function sliceOf(ep) {
  let rank = 0, seen = 0;
  for (let j = 0; j < 12; j++) {
    if (ep[j] >= 8) {
      seen++;
      rank += CNK[j][seen];
    }
  }
  return rank;
}
function permRank(p, n) {
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    rank += c * FACT[n - 1 - i];
  }
  return rank;
}
function permUnrank(rank, n, offset) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i + offset);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    rank -= idx * f;
    p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM = 40320, N_MPERM = 24;
// The moves phase 2 may use, as move numbers: U, U2, U', R2, F2, D, D2, D', L2, B2.
const P2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

const IDENTITY = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
const GOAL_SLICE = sliceOf(IDENTITY.ep);

// A representative cubie for each coordinate value, used to build the move tables.
function twistRep(v) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return { cp: IDENTITY.cp.slice(), co, ep: IDENTITY.ep.slice(), eo: IDENTITY.eo.slice() };
}
function flipRep(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (v >> (10 - i)) & 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep: IDENTITY.ep.slice(), eo };
}
function sliceRep(v) {
  const pos = [];
  let rem = v;
  for (let k = 4; k >= 1; k--) {
    let p = 11;
    while (CNK[p][k] > rem || (pos.length > 0 && p >= pos[0])) p--;
    pos.unshift(p);
    rem -= CNK[p][k];
  }
  const ep = new Array(12);
  let s = 0, t = 0;
  for (let j = 0; j < 12; j++) ep[j] = pos.includes(j) ? 8 + s++ : t++;
  return { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep, eo: IDENTITY.eo.slice() };
}
function cpermRep(v) {
  return { cp: permUnrank(v, 8, 0), co: IDENTITY.co.slice(), ep: IDENTITY.ep.slice(), eo: IDENTITY.eo.slice() };
}
function epermRep(v) {
  return { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep: [...permUnrank(v, 8, 0), 8, 9, 10, 11], eo: IDENTITY.eo.slice() };
}
function mpermRep(v) {
  return { cp: IDENTITY.cp.slice(), co: IDENTITY.co.slice(), ep: [0, 1, 2, 3, 4, 5, 6, 7, ...permUnrank(v, 4, 8)], eo: IDENTITY.eo.slice() };
}

// Move tables: phase-1 tables are coord x 18 moves; phase-2 tables are coord x 10 (the P2 moves).
function buildMoveTable(count, rep, extract, moves) {
  const table = new Uint16Array(count * moves.length);
  for (let v = 0; v < count; v++) {
    const r = rep(v);
    for (let j = 0; j < moves.length; j++) {
      table[v * moves.length + j] = extract(applyMoves(r, [moves[j]]));
    }
  }
  return table;
}

const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const twistMove = buildMoveTable(N_TWIST, twistRep, (c) => twistOf(c.co), ALL18);
const flipMove = buildMoveTable(N_FLIP, flipRep, (c) => flipOf(c.eo), ALL18);
const sliceMove = buildMoveTable(N_SLICE, sliceRep, (c) => sliceOf(c.ep), ALL18);
const cpermMove = buildMoveTable(N_PERM, cpermRep, (c) => permRank(c.cp, 8), P2);
const epermMove = buildMoveTable(N_PERM, epermRep, (c) => permRank(c.ep.slice(0, 8), 8), P2);
const mpermMove = buildMoveTable(N_MPERM, mpermRep, (c) => permRank(c.ep.slice(8).map((x) => x - 8), 4), P2);

// Pruning tables: exact breadth-first distances in the projected two-coordinate graph.
function buildPruning(nA, nB, moveA, moveB, width, goalA, goalB) {
  const table = new Uint8Array(nA * nB).fill(255);
  const start = goalA * nB + goalB;
  table[start] = 0;
  let frontier = [start];
  let dist = 0;
  while (frontier.length > 0) {
    const next = [];
    for (const s of frontier) {
      const a = (s / nB) | 0, b = s - a * nB;
      const aBase = a * width, bBase = b * width;
      for (let j = 0; j < width; j++) {
        const ns = moveA[aBase + j] * nB + moveB[bBase + j];
        if (table[ns] === 255) {
          table[ns] = dist + 1;
          next.push(ns);
        }
      }
    }
    frontier = next;
    dist++;
  }
  return table;
}

const pruneTS = buildPruning(N_TWIST, N_SLICE, twistMove, sliceMove, 18, 0, GOAL_SLICE);
const pruneFS = buildPruning(N_FLIP, N_SLICE, flipMove, sliceMove, 18, 0, GOAL_SLICE);
const pruneCM = buildPruning(N_PERM, N_MPERM, cpermMove, mpermMove, 10, 0, 0);
const pruneEM = buildPruning(N_PERM, N_MPERM, epermMove, mpermMove, 10, 0, 0);

// ---- search ------------------------------------------------------------------

// Deterministic work budget per cube: counts of search nodes in each phase, spent identically on
// every run. Nothing is ever cut off by the clock.
const ENUM_CAP = 8000000; // phase-1 enumeration nodes per orientation pass
const P2_CAP = 8000000;   // phase-2 nodes per orientation pass
const CAND_CAP = 4000;     // phase-1 solutions collected per depth before they are ranked
const TARGET_LEN = 16;     // stop early once a solution this short is in hand
const MAX_D1 = 12;

// Two moves on one axis (U/D, R/L, F/B) in the wrong order are redundant: opposite faces commute and
// same-face turns merge, so a search only ever needs the increasing order within an axis.
function axisBlocked(face, prevFace) {
  return prevFace >= 0 && face % 3 === prevFace % 3 && face <= prevFace;
}

// Merge adjacent turns of one face (R2 R' -> R, U U -> U2, ...) until the string is clean.
function cleanup(moves) {
  const arr = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i + 1 < arr.length; i++) {
      const a = arr[i], b = arr[i + 1];
      if (((a / 3) | 0) === ((b / 3) | 0)) {
        const total = ((a % 3) + 1 + (b % 3) + 1) % 4;
        if (total === 0) arr.splice(i, 2);
        else arr.splice(i, 2, ((a / 3) | 0) * 3 + (total - 1));
        changed = true;
        break;
      }
    }
  }
  return arr;
}

function dfs2(cperm, eperm, mperm, remaining, prevFace, path, ctrl) {
  if (ctrl.stopP2) return false;
  if (++ctrl.p2Nodes > ctrl.p2Cap) { ctrl.stopP2 = true; return false; }
  if (remaining === 0) return cperm === 0 && eperm === 0 && mperm === 0;
  const h = Math.max(pruneCM[cperm * 24 + mperm], pruneEM[eperm * 24 + mperm]);
  if (h > remaining) return false;
  for (let j = 0; j < 10; j++) {
    const face = (P2[j] / 3) | 0;
    if (axisBlocked(face, prevFace)) continue;
    path.push(j);
    if (dfs2(cpermMove[cperm * 10 + j], epermMove[eperm * 10 + j], mpermMove[mperm * 10 + j], remaining - 1, face, path, ctrl)) return true;
    path.pop();
    if (ctrl.stopP2) return false;
  }
  return false;
}

// Enumerate every phase-1 solution of exactly this depth (up to the collection cap) into cand.
function dfs1(twist, flip, slice, remaining, prevFace, path, ctrl, cand) {
  if (ctrl.stopEnum || ctrl.depthStop) return;
  if (++ctrl.enumNodes > ctrl.enumCap) { ctrl.stopEnum = true; return; }
  if (remaining === 0) {
    if (twist === 0 && flip === 0 && slice === GOAL_SLICE) {
      cand.push(path.slice());
      if (cand.length >= CAND_CAP) ctrl.depthStop = true;
    }
    return;
  }
  const h = Math.max(pruneTS[twist * N_SLICE + slice], pruneFS[flip * N_SLICE + slice]);
  if (h > remaining || h === 0) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (axisBlocked(face, prevFace)) continue;
    path.push(m);
    dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], remaining - 1, face, path, ctrl, cand);
    path.pop();
    if (ctrl.stopEnum || ctrl.depthStop) return;
  }
}

// One two-phase pass over a cube in one orientation: for each phase-1 depth, rank that depth's
// solutions by their phase-2 lower bound and complete the most promising ones first.
function solveOnce(cube, enumCap, p2Cap) {
  const twist0 = twistOf(cube.co);
  const flip0 = flipOf(cube.eo);
  const slice0 = sliceOf(cube.ep);
  const ctrl = {
    enumNodes: 0, p2Nodes: 0, stopEnum: false, stopP2: false, depthStop: false,
    enumCap, p2Cap, best: null, bestLen: 99,
  };
  const h1 = Math.max(pruneTS[twist0 * N_SLICE + slice0], pruneFS[flip0 * N_SLICE + slice0]);
  for (let d1 = h1; d1 <= MAX_D1; d1++) {
    if (d1 >= ctrl.bestLen || ctrl.bestLen <= TARGET_LEN) break;
    const cand = [];
    ctrl.depthStop = false;
    dfs1(twist0, flip0, slice0, d1, -1, [], ctrl, cand);
    if (cand.length > 0) {
      const seen = new Set();
      const infos = [];
      for (const path of cand) {
        const after = applyMoves(cube, path);
        const cp2 = permRank(after.cp, 8);
        const ep2 = permRank(after.ep.slice(0, 8), 8);
        const mp2 = permRank(after.ep.slice(8).map((x) => x - 8), 4);
        if (cp2 === 0 && ep2 === 0 && mp2 === 0) {
          const cleaned = cleanup(path);
          if (cleaned.length < ctrl.bestLen) { ctrl.best = cleaned; ctrl.bestLen = cleaned.length; }
          continue;
        }
        const key = (cp2 * N_PERM + ep2) * N_MPERM + mp2;
        if (seen.has(key)) continue;
        seen.add(key);
        const h2 = Math.max(pruneCM[cp2 * N_MPERM + mp2], pruneEM[ep2 * N_MPERM + mp2]);
        infos.push({ path, cp2, ep2, mp2, est: d1 + h2 });
      }
      infos.sort((a, b) => a.est - b.est);
      for (const info of infos) {
        if (info.est >= ctrl.bestLen || ctrl.bestLen <= TARGET_LEN || ctrl.stopP2) break;
        const maxD2 = ctrl.bestLen - d1 - 1;
        const h2 = info.est - d1;
        for (let d2 = h2; d2 <= maxD2; d2++) {
          const p2path = [];
          if (dfs2(info.cp2, info.ep2, info.mp2, d2, -1, p2path, ctrl)) {
            const cleaned = cleanup([...info.path, ...p2path.map((j) => P2[j])]);
            if (cleaned.length < ctrl.bestLen) { ctrl.best = cleaned; ctrl.bestLen = cleaned.length; }
            break;
          }
          if (ctrl.stopP2) break;
        }
      }
    }
    if (ctrl.stopEnum || ctrl.stopP2) break;
  }
  return ctrl;
}

function invertCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[c.cp[i]] = i;
    co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[c.ep[i]] = i;
    eo[c.ep[i]] = c.eo[i];
  }
  return { cp, co, ep, eo };
}
const invertMove = (m) => ((m / 3) | 0) * 3 + [2, 1, 0][m % 3];

function solveCube(cube) {
  let best = solveOnce(cube, ENUM_CAP, P2_CAP).best;
  if (best === null || best.length > 18) {
    // The inverse cube often splits better between the phases; a solution of the inverse, read
    // backwards with each turn inverted, solves the cube itself.
    const inv = solveOnce(invertCube(cube), ENUM_CAP, P2_CAP).best;
    if (inv !== null) {
      const mapped = cleanup(inv.slice().reverse().map(invertMove));
      if (best === null || mapped.length < best.length) best = mapped;
    }
  }
  if (best === null) {
    // Safety net with the caps lifted; a complete solution always exists at some phase-1 depth.
    best = solveOnce(cube, Infinity, Infinity).best;
  }
  return best;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- the run -----------------------------------------------------------------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  const solution = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (solution ?? []).map(moveName).join(' ') + '\n');
}
