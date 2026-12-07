/**
 * The light that falls on the desk: a tree's leaves swaying outside the
 * window, a small bird that now and then lands on a branch, and the shadow
 * of the blinds.
 *
 * Everything is drawn into small offscreen canvases, blurred, and scaled up
 * onto the visible canvas. By day the canvas is blended with `multiply`
 * (white = no shadow, a very light warm grey = shadow). At night it is
 * blended with `screen` (black = nothing, faint moonlight through the slats).
 */
import { getTimeState, onTimeChange } from "./desk-time";
import { MOON_STRENGTH, lightAt, type Light } from "./time-of-day";
import { seededRandom } from "./scatter";

export interface LightField {
  /** 0 = blinds fully open, 1 = fully closed. Resolves when the move is done. */
  setBlinds(closed: number, durationMs?: number): Promise<void>;
}

// Shadow colour by day; overlaps never get darker than this. Multiply dims
// text and desk alike, so contrast holds: relative luminance 0.66 keeps the
// secondary text (ink-500) above 4.5:1 even on the dusk desk, which needs
// at least 0.52.
const DAY_SHADOW = "rgb(218, 211, 200)";
// Moonlight by night. Relative luminance about 0.029, below the 0.06 ceiling.
const MOONLIGHT = "rgb(38, 47, 68)";

/** Layers are drawn at this fraction of the viewport, then blurred. */
const LAYER_SCALE = 4;
/** Extra pixels around a layer so the blur does not fade out at the edges. */
const MARGIN = 14;
const FRAME_INTERVAL_MS = 28;
const STATIC_TIME = 3;

const TAU = Math.PI * 2;

interface Vec {
  x: number;
  y: number;
}

interface Layer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

interface Leaf {
  u: number;
  ox: number;
  oy: number;
  rot: number;
  size: number;
  phase: number;
}

interface Branch {
  angle: number;
  len: number;
  width: number;
  parent: number;
  u: number;
  depth: number;
  curve: number;
  phase: number;
  period: number;
  leaves: Leaf[];
}

/** A branch's position this frame, in tree-local layer pixels. */
interface Segment {
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOut(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function quadAt(p0: number, p1: number, p2: number, t: number): number {
  const k = 1 - t;
  return k * k * p0 + 2 * k * t * p1 + t * t * p2;
}

function makeLayer(): Layer | null {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  return ctx === null ? null : { canvas, ctx };
}

/** Builds the tree once. Lengths and widths are fractions of the layer size. */
function buildTree(): Branch[] {
  // Seeded, so the tree has the same shape on every visit.
  const rand = seededRandom(11);
  const between = (a: number, b: number): number => a + (b - a) * rand();
  const branches: Branch[] = [];

  const addLeaves = (branch: Branch): void => {
    for (let i = 0; i < 5; i++) {
      const a = rand() * TAU;
      const r = Math.sqrt(rand()) * 0.065;
      branch.leaves.push({
        u: 1,
        ox: Math.cos(a) * r,
        oy: Math.sin(a) * r * 0.8,
        rot: rand() * TAU,
        size: between(0.8, 1.2),
        phase: rand() * TAU,
      });
    }
    for (let i = 0; i < 2; i++) {
      const a = rand() * TAU;
      const r = Math.sqrt(rand()) * 0.03;
      branch.leaves.push({
        u: between(0.4, 0.9),
        ox: Math.cos(a) * r,
        oy: Math.sin(a) * r,
        rot: rand() * TAU,
        size: between(0.75, 1.1),
        phase: rand() * TAU,
      });
    }
  };

  const grow = (
    parent: number,
    depth: number,
    angle: number,
    len: number,
    width: number,
    u: number
  ): void => {
    const branch: Branch = {
      angle,
      len,
      width,
      parent,
      u,
      depth,
      curve: between(-0.12, 0.12),
      phase: rand() * TAU,
      period: between(5, 9),
      leaves: [],
    };
    const index = branches.push(branch) - 1;
    if (depth >= 1) addLeaves(branch);
    if (depth >= 3) return;
    const count = depth === 0 ? 3 : depth === 1 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      grow(
        index,
        depth + 1,
        angle + side * between(0.35, 0.85),
        len * between(0.48, 0.7),
        width * 0.55,
        between(0.3, 0.9)
      );
    }
  };

  // Limbs enter from the top-right corner and reach down and to the left.
  const limbs = [
    { angle: 0.56, len: 0.34 },
    { angle: 0.7, len: 0.5 },
    { angle: 0.82, len: 0.56 },
    { angle: 0.92, len: 0.62 },
    { angle: 0.97, len: 0.44 },
    { angle: 0.62, len: 0.42 },
  ];
  for (const limb of limbs) {
    grow(-1, 0, limb.angle * Math.PI, limb.len * 0.78, 0.009, 0);
  }
  return branches;
}

/** Where each limb starts, as fractions of the layer width and height. */
const LIMB_BASES: readonly Vec[] = [
  { x: 1.02, y: -0.02 },
  { x: 1.0, y: -0.03 },
  { x: 1.0, y: -0.04 },
  { x: 0.97, y: -0.04 },
  { x: 0.92, y: -0.05 },
  { x: 0.88, y: -0.04 },
];

type BirdPhase = "away" | "arrive" | "perched" | "leave";

interface Bird {
  phase: BirdPhase;
  /** Seconds left while away or perched. */
  timer: number;
  /** Seconds spent in the current phase. */
  elapsed: number;
  duration: number;
  from: Vec;
  ctrl: Vec;
  to: Vec;
  perch: number;
  perchU: number;
  face: 1 | -1;
  pos: Vec;
  flap: number;
  turn: number;
  turnTarget: number;
  nextTurn: number;
  nextHop: number;
  hop: number;
}

export function startLightField(canvas: HTMLCanvasElement): LightField | null {
  const view = canvas.getContext("2d");
  const blindsRaw = makeLayer();
  const blindsBlur = makeLayer();
  const treeRaw = makeLayer();
  const treeBlur = makeLayer();
  const birdRaw = makeLayer();
  const birdBlur = makeLayer();
  if (
    view === null ||
    blindsRaw === null ||
    blindsBlur === null ||
    treeRaw === null ||
    treeBlur === null ||
    birdRaw === null ||
    birdBlur === null
  ) {
    return null;
  }

  const tree = buildTree();
  const segments: Segment[] = tree.map(() => ({
    x0: 0,
    y0: 0,
    cx: 0,
    cy: 0,
    x1: 0,
    y1: 0,
  }));
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const rand = Math.random;

  let reduced = reducedQuery.matches;
  let rafId = 0;
  let lastTs = -Infinity;
  let clock = reduced ? STATIC_TIME : 0;

  let viewW = 0;
  let viewH = 0;
  let layerW = 0;
  let layerH = 0;
  let minutes = getTimeState().minutes;
  let light: Light = lightAt(minutes);
  let night = document.documentElement.classList.contains("dark");
  let blindsDirty = true;

  let closed = 0;
  let blindsAnim: {
    from: number;
    to: number;
    start: number;
    duration: number;
    resolve: () => void;
  } | null = null;

  const bird: Bird = {
    phase: "away",
    timer: 20 + rand() * 40,
    elapsed: 0,
    duration: 1,
    from: { x: 0, y: 0 },
    ctrl: { x: 0, y: 0 },
    to: { x: 0, y: 0 },
    perch: 0,
    perchU: 0.5,
    face: 1,
    pos: { x: 0, y: 0 },
    flap: 0,
    turn: 1,
    turnTarget: 1,
    nextTurn: 1,
    nextHop: 2,
    hop: -1,
  };

  const setBlend = (): void => {
    canvas.dataset.blend = night ? "screen" : "multiply";
  };
  setBlend();

  // The result is soft, so 1 canvas pixel per CSS pixel is enough at any DPR
  // (well inside the cap of 2).
  const resize = (): void => {
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    viewW = Math.round(w);
    viewH = Math.round(h);
    canvas.width = viewW;
    canvas.height = viewH;
    layerW = Math.ceil(w / LAYER_SCALE);
    layerH = Math.ceil(h / LAYER_SCALE);
    for (const layer of [
      blindsRaw,
      blindsBlur,
      treeRaw,
      treeBlur,
      birdRaw,
      birdBlur,
    ]) {
      layer.canvas.width = layerW + MARGIN * 2;
      layer.canvas.height = layerH + MARGIN * 2;
    }
    blindsDirty = true;
  };

  const blurTo = (from: Layer, to: Layer, radius: number): void => {
    const ctx = to.ctx;
    ctx.clearRect(0, 0, to.canvas.width, to.canvas.height);
    ctx.filter = radius > 0.05 ? `blur(${radius.toFixed(2)}px)` : "none";
    ctx.drawImage(from.canvas, 0, 0);
    ctx.filter = "none";
  };

  /** How far the slats reach and how thick their shadows are. */
  const blindsGeometry = (): {
    pitch: number;
    thick: number;
    reach: number;
  } => {
    const pitch = layerH * 0.06;
    const thick = pitch * Math.min(1.15, 0.32 + 0.9 * closed);
    return { pitch, thick, reach: layerH * (0.35 + 0.65 * closed) };
  };

  const drawBlinds = (): void => {
    const ctx = blindsRaw.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, blindsRaw.canvas.width, blindsRaw.canvas.height);
    ctx.translate(MARGIN, MARGIN);
    const { pitch, thick, reach } = blindsGeometry();
    const slope = light.shadowX * 0.12;
    const slopeSpan = Math.abs(slope) * layerW;
    const shift = (Math.min(light.shadowLength, 2.5) * pitch * 0.3) % pitch;
    const count = Math.ceil((reach + slopeSpan) / pitch) + 3;
    const open = 1 - closed;

    ctx.fillStyle = night ? MOONLIGHT : DAY_SHADOW;
    for (let k = -3; k < count; k++) {
      const top = k * pitch + shift - (slope > 0 ? 0 : slopeSpan);
      // Day: the slat's shadow. Night: the gap the moonlight comes through.
      const y = night ? top + thick : top;
      const h = night ? pitch - thick : thick;
      if (h <= 0.2) continue;
      const fade =
        1 - open * smoothstep(0.55, 1, (top + slopeSpan / 2) / reach);
      if (fade <= 0.01) continue;
      ctx.globalAlpha = night ? fade * open : fade;
      const x0 = -MARGIN;
      const x1 = layerW + MARGIN;
      const yl = y + slope * (x0 - layerW / 2);
      const yr = y + slope * (x1 - layerW / 2);
      ctx.beginPath();
      ctx.moveTo(x0, yl);
      ctx.lineTo(x1, yr);
      ctx.lineTo(x1, yr + h);
      ctx.lineTo(x0, yl + h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Fully closed by day: no gap may show at the very top or bottom.
    if (!night && closed >= 0.999) {
      ctx.fillRect(-MARGIN, -MARGIN, layerW + MARGIN * 2, layerH + MARGIN * 2);
    }
  };

  const windAt = (t: number, phase: number, period: number): number => {
    const gust = Math.pow(
      Math.max(0, Math.sin(t * 0.11 + 1) * Math.sin(t * 0.047)),
      2
    );
    return (
      Math.sin((t / period) * TAU + phase) * 0.6 +
      Math.sin(t * 0.83 + phase * 1.7) * 0.25 +
      gust * 1.6 * Math.sin(t * 1.9 + phase)
    );
  };

  /** Tree-local to layer coordinates (the tree leans along the shadow). */
  let treeOffset: Vec = { x: 0, y: 0 };
  let treeScale = 1;
  let treeRoot: Vec = { x: 0, y: 0 };
  const toLayer = (p: Vec): Vec => ({
    x: (p.x - treeRoot.x) * treeScale + treeRoot.x + treeOffset.x,
    y: (p.y - treeRoot.y) * treeScale + treeRoot.y + treeOffset.y,
  });

  /** Radius (fraction of the layer size) around the bird kept free of leaves. */
  const birdClearance = (): number => {
    const p = clamp(bird.elapsed / bird.duration, 0, 1);
    switch (bird.phase) {
      case "arrive":
        return 0.09 * smoothstep(0.6, 1, p);
      case "perched":
        return 0.09;
      case "leave":
        return 0.09 * (1 - smoothstep(0, 0.4, p));
      default:
        return 0;
    }
  };

  const drawTree = (t: number): void => {
    const ctx = treeRaw.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, treeRaw.canvas.width, treeRaw.canvas.height);
    ctx.translate(MARGIN, MARGIN);

    const size = (layerW + layerH) / 2;
    const reach = Math.min(light.shadowLength, 2);
    treeScale = 1 + 0.1 * reach;
    treeRoot = { x: layerW, y: 0 };
    treeOffset = {
      x: light.shadowX * reach * 0.03 * layerW,
      y: light.shadowY * reach * 0.03 * layerH,
    };
    ctx.translate(treeOffset.x, treeOffset.y);
    ctx.translate(treeRoot.x, treeRoot.y);
    ctx.scale(treeScale, treeScale);
    ctx.translate(-treeRoot.x, -treeRoot.y);

    const sway: number[] = new Array<number>(tree.length).fill(0);
    ctx.fillStyle = night ? "rgb(0, 0, 0)" : DAY_SHADOW;
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineCap = "round";
    const leafPath = new Path2D();
    // Leaves near the bird are left out so its shadow reads against the
    // light desk instead of vanishing into foliage.
    const clearR = birdClearance() * size;

    let limb = -1;
    for (let i = 0; i < tree.length; i++) {
      const branch = tree[i];
      if (branch === undefined) continue;
      const seg = segments[i];
      if (seg === undefined) continue;
      const depthAmp = 0.012 + branch.depth * 0.028;
      const own =
        windAt(t, branch.phase, branch.period) * depthAmp * (reduced ? 0 : 1);
      let x0: number;
      let y0: number;
      let accumulated = own;
      if (branch.parent < 0) {
        limb += 1;
        const base = LIMB_BASES[limb] ?? { x: 1, y: 0 };
        x0 = base.x * layerW;
        y0 = base.y * layerH;
      } else {
        const ps = segments[branch.parent];
        if (ps === undefined) continue;
        x0 = quadAt(ps.x0, ps.cx, ps.x1, branch.u);
        y0 = quadAt(ps.y0, ps.cy, ps.y1, branch.u);
        accumulated += sway[branch.parent] ?? 0;
      }
      sway[i] = accumulated;
      const angle = branch.angle + accumulated;
      const len = branch.len * size;
      const x1 = x0 + Math.cos(angle) * len;
      const y1 = y0 + Math.sin(angle) * len;
      seg.x0 = x0;
      seg.y0 = y0;
      seg.x1 = x1;
      seg.y1 = y1;
      seg.cx = (x0 + x1) / 2 - Math.sin(angle) * len * branch.curve;
      seg.cy = (y0 + y1) / 2 + Math.cos(angle) * len * branch.curve;

      ctx.lineWidth = Math.max(0.9, branch.width * size);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(seg.cx, seg.cy, x1, y1);
      ctx.stroke();

      const wind = reduced ? 0 : windAt(t, branch.phase + 2, 2.4);
      for (const leaf of branch.leaves) {
        const flutter = reduced ? 0 : Math.sin(t * 2.7 + leaf.phase);
        const lx =
          quadAt(seg.x0, seg.cx, seg.x1, leaf.u) +
          (leaf.ox + flutter * 0.004 * (0.6 + wind)) * size;
        const ly =
          quadAt(seg.y0, seg.cy, seg.y1, leaf.u) +
          (leaf.oy + flutter * 0.003) * size;
        const rot = leaf.rot + flutter * (0.18 + 0.12 * Math.abs(wind));
        if (clearR > 0) {
          const at = toLayer({ x: lx, y: ly });
          if (Math.hypot(at.x - bird.pos.x, at.y - bird.pos.y) < clearR) {
            continue;
          }
        }
        const rx = 0.03 * size * leaf.size;
        const ry = 0.0125 * size * leaf.size;
        leafPath.moveTo(lx + Math.cos(rot) * rx, ly + Math.sin(rot) * rx);
        leafPath.ellipse(lx, ly, rx, ry, rot, 0, TAU);
      }
    }
    ctx.fill(leafPath);
  };

  const perchSpot = (): { index: number; u: number } | null => {
    const candidates: number[] = [];
    for (let i = 0; i < tree.length; i++) {
      const branch = tree[i];
      const seg = segments[i];
      if (branch === undefined || seg === undefined) continue;
      if (branch.depth > 1) continue;
      const p = toLayer({
        x: quadAt(seg.x0, seg.cx, seg.x1, 0.6),
        y: quadAt(seg.y0, seg.cy, seg.y1, 0.6),
      });
      const flat = Math.abs(Math.sin(branch.angle)) < 0.85;
      if (
        flat &&
        p.x > layerW * 0.45 &&
        p.x < layerW * 0.92 &&
        p.y > layerH * 0.08 &&
        p.y < layerH * 0.6
      ) {
        candidates.push(i);
      }
    }
    if (candidates.length === 0) return null;
    return {
      index: candidates[Math.floor(rand() * candidates.length)] ?? 0,
      u: 0.45 + rand() * 0.3,
    };
  };

  const perchPos = (): Vec => {
    const seg = segments[bird.perch];
    if (seg === undefined) return bird.pos;
    return toLayer({
      x: quadAt(seg.x0, seg.cx, seg.x1, bird.perchU),
      y: quadAt(seg.y0, seg.cy, seg.y1, bird.perchU),
    });
  };

  const along = (a: Vec, c: Vec, b: Vec, t: number): Vec => ({
    x: quadAt(a.x, c.x, b.x, t),
    y: quadAt(a.y, c.y, b.y, t),
  });

  const startLeaving = (): void => {
    bird.phase = "leave";
    bird.elapsed = 0;
    bird.duration = 2.6 + rand() * 0.8;
    bird.from = { ...bird.pos };
    const side = rand() < 0.5 ? -1 : 1;
    bird.to = {
      x: side > 0 ? layerW * 1.2 : -layerW * 0.2,
      y: -layerH * (0.1 + rand() * 0.3),
    };
    bird.ctrl = {
      x: (bird.from.x + bird.to.x) / 2,
      y: bird.from.y - layerH * 0.1,
    };
    bird.face = bird.to.x >= bird.from.x ? 1 : -1;
  };

  const startArriving = (): boolean => {
    const spot = perchSpot();
    if (spot === null) return false;
    bird.perch = spot.index;
    bird.perchU = spot.u;
    const target = perchPos();
    const fromLeft = rand() < 0.6;
    bird.phase = "arrive";
    bird.elapsed = 0;
    bird.duration = 3 + rand() * 0.8;
    bird.from = {
      x: fromLeft ? -layerW * 0.15 : layerW * 1.15,
      y: layerH * (0.05 + rand() * 0.35),
    };
    bird.ctrl = {
      x: (bird.from.x + target.x) / 2,
      y: Math.min(bird.from.y, target.y) - layerH * 0.18,
    };
    bird.face = target.x >= bird.from.x ? 1 : -1;
    bird.pos = { ...bird.from };
    return true;
  };

  const updateBird = (dt: number): void => {
    if (reduced) return;
    if (night) {
      if (bird.phase !== "away") {
        bird.phase = "away";
        bird.timer = 20 + rand() * 40;
      }
      return;
    }
    bird.elapsed += dt;
    switch (bird.phase) {
      case "away":
        bird.timer -= dt;
        if (bird.timer <= 0 && !startArriving()) bird.timer = 3;
        break;
      case "arrive": {
        const p = clamp(bird.elapsed / bird.duration, 0, 1);
        const eased = 1 - Math.pow(1 - p, 2.2);
        bird.pos = along(bird.from, bird.ctrl, perchPos(), eased);
        bird.flap += dt * lerp(11, 6, p) * TAU;
        if (p >= 1) {
          bird.phase = "perched";
          bird.elapsed = 0;
          bird.timer = 5 + rand() * 10;
          bird.nextHop = 1.5 + rand() * 2.5;
          bird.nextTurn = 0.8 + rand() * 1.7;
          bird.turn = bird.turnTarget = 1;
        }
        break;
      }
      case "perched": {
        bird.pos = perchPos();
        bird.timer -= dt;
        bird.nextHop -= dt;
        bird.nextTurn -= dt;
        if (bird.nextTurn <= 0) {
          bird.turnTarget = rand() < 0.5 ? -bird.turnTarget : bird.turnTarget;
          bird.nextTurn = 0.8 + rand() * 2;
        }
        bird.turn += (bird.turnTarget - bird.turn) * Math.min(1, dt * 9);
        if (bird.nextHop <= 0) {
          bird.hop = 0;
          bird.nextHop = 2 + rand() * 4;
        }
        if (bird.hop >= 0) {
          bird.hop += dt;
          if (bird.hop > 0.35) bird.hop = -1;
        }
        if (bird.timer <= 0) startLeaving();
        break;
      }
      case "leave": {
        const p = clamp(bird.elapsed / bird.duration, 0, 1);
        bird.pos = along(bird.from, bird.ctrl, bird.to, Math.pow(p, 1.8));
        bird.flap += dt * 10 * TAU;
        if (p >= 1) {
          bird.phase = "away";
          bird.timer = 20 + rand() * 40;
        }
        break;
      }
    }
  };

  const drawBird = (): boolean => {
    const ctx = birdRaw.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, birdRaw.canvas.width, birdRaw.canvas.height);
    if (bird.phase === "away" || night || reduced) return false;
    ctx.translate(MARGIN, MARGIN);
    const size = (layerW + layerH) / 2;
    const p = clamp(bird.elapsed / bird.duration, 0, 1);
    let fold = 0;
    if (bird.phase === "perched") fold = 1;
    else if (bird.phase === "arrive") fold = smoothstep(0.9, 1, p);
    else if (bird.phase === "leave") fold = 1 - smoothstep(0, 0.08, p);

    const k = size * 0.0046;
    const hop = bird.hop >= 0 ? Math.sin((bird.hop / 0.35) * Math.PI) * 2.5 : 0;
    const bob = fold < 1 ? Math.sin(bird.flap) * 0.8 : 0;
    ctx.save();
    ctx.translate(bird.pos.x, bird.pos.y + (bob - hop) * k);
    ctx.scale(bird.face * k, k);
    ctx.fillStyle = DAY_SHADOW;
    ctx.strokeStyle = DAY_SHADOW;

    // Tail, body, head and beak.
    ctx.beginPath();
    ctx.moveTo(-4, -6);
    ctx.lineTo(-15, -3.6);
    ctx.lineTo(-14, -0.8);
    ctx.lineTo(-4, -2.6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, -4.4, 7, 3.9, -0.18, 0, TAU);
    ctx.fill();
    const headX = 6 * bird.turn;
    const s = bird.turn >= 0 ? 1 : -1;
    ctx.beginPath();
    ctx.arc(headX, -8, 2.7, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(headX + 2.2 * s, -8.8);
    ctx.lineTo(headX + 5.4 * s, -7.8);
    ctx.lineTo(headX + 2.2 * s, -7);
    ctx.closePath();
    ctx.fill();
    if (fold > 0.5) {
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-0.8, -1.4);
      ctx.lineTo(-0.8, 1);
      ctx.moveTo(1.4, -1.4);
      ctx.lineTo(1.4, 1);
      ctx.stroke();
    }

    // Wings flap around the shoulder; folded they lie along the body.
    const flapAngle = Math.sin(bird.flap) * 0.45 * Math.PI * (1 - fold);
    ctx.translate(0.5, -5.6);
    ctx.rotate(Math.PI + flapAngle + 0.1 * fold);
    const wingLen = lerp(12.5, 8, fold);
    const wingWidth = lerp(4.6, 2.8, fold);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(wingLen * 0.5, -wingWidth, wingLen, 0);
    ctx.quadraticCurveTo(wingLen * 0.5, wingWidth * 0.6, 0, 0);
    ctx.fill();
    ctx.restore();
    return true;
  };

  const render = (dt: number): void => {
    if (blindsAnim !== null) {
      blindsDirty = true;
    }
    drawTree(clock);
    updateBird(dt);
    const birdShown = drawBird();

    const day = !night;
    const blurBase = 0.6 + 2 * (1 - light.elevation);
    if (blindsDirty) {
      drawBlinds();
      blurTo(blindsRaw, blindsBlur, blurBase);
      blindsDirty = false;
    }
    blurTo(treeRaw, treeBlur, blurBase * 0.8 + 0.3);

    view.setTransform(1, 0, 0, 1, 0, 0);
    view.globalCompositeOperation = "source-over";
    view.imageSmoothingEnabled = true;
    view.imageSmoothingQuality = "high";
    view.globalAlpha = 1;
    view.fillStyle = day ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)";
    view.fillRect(0, 0, viewW, viewH);

    const strength = day ? light.strength : light.strength / MOON_STRENGTH;
    view.globalAlpha = clamp(day ? strength * 0.95 : strength, 0, 1);
    view.drawImage(
      blindsBlur.canvas,
      MARGIN,
      MARGIN,
      layerW,
      layerH,
      0,
      0,
      viewW,
      viewH
    );
    // A closed blind covers the tree, so the tree fades out with it.
    view.globalAlpha = clamp(
      (day ? strength * 0.8 : 0.75) * (1 - closed * 0.6),
      0,
      1
    );
    view.drawImage(
      treeBlur.canvas,
      MARGIN,
      MARGIN,
      layerW,
      layerH,
      0,
      0,
      viewW,
      viewH
    );
    if (birdShown) {
      blurTo(birdRaw, birdBlur, blurBase * 0.5 + 0.4);
      view.globalAlpha = clamp(strength, 0, 1);
      view.drawImage(
        birdBlur.canvas,
        MARGIN,
        MARGIN,
        layerW,
        layerH,
        0,
        0,
        viewW,
        viewH
      );
    }
    view.globalAlpha = 1;
  };

  const tick = (ts: number): void => {
    rafId = 0;
    if (reduced) return;
    rafId = requestAnimationFrame(tick);
    if (ts - lastTs < FRAME_INTERVAL_MS) return;
    const dt = lastTs === -Infinity ? 0 : Math.min(0.1, (ts - lastTs) / 1000);
    lastTs = ts;
    clock += dt;
    if (blindsAnim !== null) {
      const anim = blindsAnim;
      const p = (ts - anim.start) / anim.duration;
      closed = lerp(anim.from, anim.to, easeInOut(p));
      if (p >= 1) {
        closed = anim.to;
        blindsAnim = null;
        anim.resolve();
      }
    }
    render(dt);
  };

  const redrawStatic = (): void => render(0);

  const startLoop = (): void => {
    if (rafId === 0 && !reduced) {
      lastTs = -Infinity;
      rafId = requestAnimationFrame(tick);
    }
  };

  const stopLoop = (): void => {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    rafId = 0;
  };

  const onReducedChange = (): void => {
    reduced = reducedQuery.matches;
    if (reduced) {
      stopLoop();
      clock = STATIC_TIME;
      bird.phase = "away";
      if (blindsAnim !== null) {
        closed = blindsAnim.to;
        blindsAnim.resolve();
        blindsAnim = null;
      }
      blindsDirty = true;
      redrawStatic();
    } else {
      startLoop();
    }
  };
  reducedQuery.addEventListener("change", onReducedChange);

  onTimeChange((state) => {
    minutes = state.minutes;
    light = lightAt(minutes);
    blindsDirty = true;
    if (reduced) redrawStatic();
  });

  // Day or night follows the .dark class, not the time: the class flips
  // inside the blinds view transition, after the old page is captured. The
  // night content and the screen blend must change in the same frame, or a
  // white day layer gets screened over the page.
  const syncNight = (): void => {
    const nowNight = document.documentElement.classList.contains("dark");
    if (nowNight === night) return;
    night = nowNight;
    blindsDirty = true;
    redrawStatic();
    setBlend();
  };
  const classObserver = new MutationObserver(syncNight);
  classObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });

  const observer = new ResizeObserver(() => {
    resize();
    if (reduced) redrawStatic();
  });
  observer.observe(canvas);

  resize();
  if (reduced) redrawStatic();
  else startLoop();

  return {
    setBlinds(target: number, durationMs = 0): Promise<void> {
      const to = clamp(target, 0, 1);
      blindsAnim?.resolve();
      blindsAnim = null;
      if (durationMs <= 0 || reduced) {
        closed = to;
        blindsDirty = true;
        if (reduced) redrawStatic();
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        blindsAnim = {
          from: closed,
          to,
          start: performance.now(),
          duration: durationMs,
          resolve,
        };
        startLoop();
      });
    },
  };
}
