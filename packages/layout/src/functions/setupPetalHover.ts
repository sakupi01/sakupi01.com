import { HEADER_SELECTOR, mountHeaderCanvas } from "./setupHeaderPetalCanvas";
import { createPetalDrift } from "./setupPetalDrift";

/** Side of a petal grid cell, in CSS px; matches the header banner's grain. */
export const PETAL_PIXEL = 3;
const MAX_PETALS = 60;
const PETALS_PER_LINK_MIN = 5;
const PETALS_PER_LINK_MAX = 7;
// Two or three of every five to seven petals go behind a header link's text.
const HEADER_BACK_SHARE = 0.4;
const TAU = Math.PI * 2;
const LINK_SELECTOR = "a[href]";
const EXCLUDED_SELECTOR = ".sakura-banner, [data-no-petals]";
const CANVAS_SELECTOR = "canvas[data-petal-hover]";
const SOURCE_SELECTOR = "[data-petal-source]";
const PERCHES = ":is(h1, p, a)";
// Chrome draws a canvas created with this hint in main memory, not on the
// GPU. The overlay is never read; the hint is there because Chrome paints a
// GPU canvas white, with a broken-canvas icon, while its context is lost, and
// the overlay covers the whole viewport. Its few small rectangles cost little
// to draw without the GPU.
const OVERLAY_CONTEXT: CanvasRenderingContext2DSettings = {
  willReadFrequently: true,
};

// From the banner's petal, blossom and cloud ramps. The palest tones vanish
// against the light parchment background, so only the deeper ones are used.
export const PETAL_COLORS = ["#d98c9b", "#e89d9f", "#e9a4b0", "#dda3ae"];

export type PetalLayer = "back" | "front";

/** One petal as drawn: a cell rectangle on the viewport-aligned petal grid. */
export interface PetalSprite {
  column: number;
  row: number;
  width: number;
  height: number;
  color: string;
  alpha: number;
  layer: PetalLayer;
}

type Side = "top" | "bottom" | "left" | "right";

interface Anchor {
  side: Side;
  line: number;
  along: number;
  gap: number;
}

interface Flight {
  releasedAt: number;
  startAt: number;
  duration: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  driftX: number;
  driftY: number;
  lift: number;
}

interface Petal {
  link: Element;
  anchor: Anchor;
  layer: PetalLayer;
  color: string;
  startAt: number;
  duration: number;
  fromX: number;
  fromY: number;
  arc: number;
  wobble: number;
  sway: number;
  swayPeriod: number;
  flipPeriod: number;
  phase: number;
  // Position without the sway, in viewport CSS px, and its velocity per ms.
  x: number;
  y: number;
  vx: number;
  vy: number;
  seenAt: number;
  alpha: number;
  flight: Flight | null;
}

export interface ArriveOptions {
  /** Share of the petals drawn behind the link's text. */
  backShare: number;
}

export interface PetalField {
  readonly size: number;
  arrive(
    link: Element,
    rects: readonly DOMRectReadOnly[],
    now: number,
    options: ArriveOptions
  ): void;
  depart(link: Element, now: number): void;
  step(
    now: number,
    rectsOf: (link: Element) => readonly DOMRectReadOnly[] | undefined
  ): PetalSprite[];
  clear(): void;
}

function between(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const s = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return s * s * (3 - 2 * s);
}

function lineFor(anchor: Anchor, count: number): number {
  if (anchor.side === "top") return 0;
  if (anchor.side === "bottom") return count - 1;
  return Math.min(anchor.line, count - 1);
}

// Returns the top-left of the petal's resting cell box. The offsets leave
// room for two cells, the sway and the snap to the grid, so the petal stays
// `gap` px clear of the line box at every moment.
function restPoint(
  rects: readonly DOMRectReadOnly[],
  anchor: Anchor,
  sway: number
): { x: number; y: number } {
  const r = rects[lineFor(anchor, rects.length)];
  const swayY = sway / 2;
  switch (anchor.side) {
    case "top":
      return {
        x: r.left + anchor.along * r.width - PETAL_PIXEL,
        y: r.top - anchor.gap - 2 * PETAL_PIXEL - swayY,
      };
    case "bottom":
      return {
        x: r.left + anchor.along * r.width - PETAL_PIXEL,
        y: r.bottom + anchor.gap + swayY + PETAL_PIXEL,
      };
    case "left":
      return {
        x: r.left - anchor.gap - 2 * PETAL_PIXEL - sway,
        y: r.top + anchor.along * r.height - PETAL_PIXEL,
      };
    case "right":
      return {
        x: r.right + anchor.gap + sway + PETAL_PIXEL,
        y: r.top + anchor.along * r.height - PETAL_PIXEL,
      };
  }
}

function overlapsAny(
  rects: readonly DOMRectReadOnly[],
  x: number,
  y: number,
  sway: number
): boolean {
  const left = x - sway - PETAL_PIXEL;
  const right = x + sway + 2 * PETAL_PIXEL;
  const top = y - sway / 2 - PETAL_PIXEL;
  const bottom = y + sway / 2 + 2 * PETAL_PIXEL;
  return rects.some(
    (r) => left < r.right && right > r.left && top < r.bottom && bottom > r.top
  );
}

function pickAnchor(
  rects: readonly DOMRectReadOnly[],
  layer: PetalLayer,
  sway: number
): Anchor {
  const first = rects[0];
  const last = rects[rects.length - 1];
  const edges: { side: Side; line: number; length: number }[] = [
    { side: "top", line: 0, length: first.width },
    { side: "bottom", line: rects.length - 1, length: last.width },
  ];
  rects.forEach((r, line) => {
    edges.push({ side: "left", line, length: r.height });
    edges.push({ side: "right", line, length: r.height });
  });
  const total = edges.reduce((sum, edge) => sum + edge.length, 0);
  let anchor: Anchor = { side: "top", line: 0, along: 0.5, gap: 4 };
  for (let attempt = 0; attempt < 10; attempt++) {
    let roll = Math.random() * total;
    const edge =
      edges.find((candidate) => (roll -= candidate.length) < 0) ??
      edges[edges.length - 1];
    const sideways = edge.side === "left" || edge.side === "right";
    anchor = {
      side: edge.side,
      line: edge.line,
      along: sideways ? between(0.2, 0.8) : between(0.05, 0.95),
      // Petals behind the text may tuck a little under the line box.
      gap: layer === "back" ? between(-7, 3) : between(2, 8),
    };
    if (layer === "back") break;
    const { x, y } = restPoint(rects, anchor, sway);
    if (!overlapsAny(rects, x, y, sway)) break;
  }
  return anchor;
}

export function createPetalField(): PetalField {
  let petals: Petal[] = [];

  const evict = () => {
    while (petals.length > MAX_PETALS) {
      let oldest = -1;
      petals.forEach((petal, index) => {
        if (
          petal.flight &&
          (oldest < 0 ||
            petal.flight.releasedAt <
              (petals[oldest].flight?.releasedAt ?? Infinity))
        ) {
          oldest = index;
        }
      });
      petals.splice(Math.max(oldest, 0), 1);
    }
  };

  return {
    get size() {
      return petals.length;
    },

    arrive(link, rects, now, { backShare }) {
      const count =
        PETALS_PER_LINK_MIN +
        Math.floor(
          Math.random() * (PETALS_PER_LINK_MAX - PETALS_PER_LINK_MIN + 1)
        );
      const backCount = Math.round(count * backShare);
      for (let i = 0; i < count; i++) {
        const layer: PetalLayer = i < backCount ? "back" : "front";
        const sway = between(0.5, 1) * PETAL_PIXEL;
        const anchor = pickAnchor(rects, layer, sway);
        // Upwind is the upper left.
        const angle = (between(-160, -110) * Math.PI) / 180;
        const distance = between(60, 160);
        const fromX = Math.cos(angle) * distance;
        const fromY = Math.sin(angle) * distance;
        const rest = restPoint(rects, anchor, sway);
        petals.push({
          link,
          anchor,
          layer,
          color: PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)],
          startAt: now + between(0, 250),
          duration: between(600, 1100),
          fromX,
          fromY,
          arc: between(8, 24) * (Math.random() < 0.5 ? -1 : 1),
          wobble: between(3, 8),
          sway,
          swayPeriod: between(2400, 4000),
          flipPeriod: between(700, 1300),
          phase: Math.random() * TAU,
          x: rest.x + fromX,
          y: rest.y + fromY,
          vx: 0,
          vy: 0,
          seenAt: 0,
          alpha: 0,
          flight: null,
        });
      }
      evict();
    },

    depart(link, now) {
      petals = petals.filter((petal) => {
        if (petal.link !== link || petal.flight) return true;
        if (now < petal.startAt) return false;
        const landed = now >= petal.startAt + petal.duration;
        petal.flight = {
          releasedAt: now,
          // A petal still in the air turns away at once and keeps its speed.
          startAt: now + (landed ? between(0, 200) : 0),
          duration: between(800, 1400),
          x: petal.x,
          y: petal.y,
          vx: landed ? 0 : petal.vx,
          vy: landed ? 0 : petal.vy,
          alpha: petal.alpha,
          driftX: between(90, 180),
          driftY: between(40, 110),
          lift: between(8, 18),
        };
        return true;
      });
    },

    step(now, rectsOf) {
      const sprites: PetalSprite[] = [];
      petals = petals.filter((petal) => {
        let x: number;
        let y: number;
        let resting = false;
        const flight = petal.flight;
        if (flight) {
          const t = Math.max(now - flight.releasedAt, 0);
          const carry = 160 * (1 - Math.exp(-t / 160));
          const q = clamp((now - flight.startAt) / flight.duration, 0, 1);
          if (q >= 1) return false;
          const e = q * q;
          x =
            flight.x +
            flight.vx * carry +
            flight.driftX * e +
            4 * q * Math.sin(TAU * q + petal.phase);
          y =
            flight.y +
            flight.vy * carry +
            flight.driftY * e -
            flight.lift * Math.sin(Math.PI * Math.min(q * 1.6, 1));
          petal.alpha = flight.alpha * (1 - smoothstep(0.35, 1, q));
        } else {
          const rects = rectsOf(petal.link);
          if (!rects) return true;
          const rest = restPoint(rects, petal.anchor, petal.sway);
          const p = clamp((now - petal.startAt) / petal.duration, 0, 1);
          const e = 1 - (1 - p) ** 3;
          const distance = Math.hypot(petal.fromX, petal.fromY);
          // Bend the path sideways to its direction of travel.
          const normalX = petal.fromY / distance;
          const normalY = -petal.fromX / distance;
          const bend =
            petal.arc * Math.sin(Math.PI * e) +
            petal.wobble * Math.sin(TAU * 1.5 * e + petal.phase) * (1 - e);
          x = rest.x + petal.fromX * (1 - e) + normalX * bend;
          y = rest.y + petal.fromY * (1 - e) + normalY * bend;
          petal.alpha = now < petal.startAt ? 0 : smoothstep(0, 0.3, p);
          resting = p >= 1;
        }
        if (petal.seenAt > 0) {
          const dt = Math.max(now - petal.seenAt, 8);
          petal.vx = (x - petal.x) / dt;
          petal.vy = (y - petal.y) / dt;
        }
        petal.x = x;
        petal.y = y;
        petal.seenAt = now;
        if (petal.alpha <= 0.01) return true;

        const swayX = petal.sway * Math.sin((TAU * now) / petal.swayPeriod);
        const swayY =
          (petal.sway / 2) *
          Math.sin((TAU * now) / (petal.swayPeriod * 1.37) + petal.phase);
        const flip = Math.sin(
          (TAU * now) / (petal.flipPeriod * (resting ? 3 : 1)) + petal.phase
        );
        sprites.push({
          column: Math.floor((x + swayX) / PETAL_PIXEL),
          row: Math.floor((y + swayY) / PETAL_PIXEL),
          width: flip > 0.35 ? 2 : 1,
          height: flip < -0.35 ? 2 : 1,
          color: petal.color,
          alpha: petal.alpha,
          layer: petal.layer,
        });
        return true;
      });
      return sprites;
    },

    clear() {
      petals = [];
    },
  };
}

/**
 * Paints sprites whose grid is aligned to the viewport. `originX` and
 * `originY` are the canvas's viewport position in CSS px and `scale` is
 * canvas pixels per CSS px.
 */
export function paintPetals(
  context: CanvasRenderingContext2D,
  sprites: readonly PetalSprite[],
  originX: number,
  originY: number,
  scale: number
): void {
  for (const sprite of sprites) {
    context.globalAlpha = sprite.alpha;
    context.fillStyle = sprite.color;
    context.fillRect(
      Math.round((sprite.column * PETAL_PIXEL - originX) * scale),
      Math.round((sprite.row * PETAL_PIXEL - originY) * scale),
      Math.round(sprite.width * PETAL_PIXEL * scale),
      Math.round(sprite.height * PETAL_PIXEL * scale)
    );
  }
  context.globalAlpha = 1;
}

type Source = "pointer" | "focus";

export interface LinkTrackerOptions {
  accepts(link: Element): boolean;
  enter(link: Element): void;
  leave(link: Element): void;
}

export interface LinkTracker {
  readonly links: IterableIterator<Element>;
  forget(link: Element): void;
  reset(): void;
}

/**
 * Reports links that a mouse or pen hovers or that hold keyboard focus.
 * A link counts as entered while either holds it.
 */
export function trackLinks(options: LinkTrackerOptions): LinkTracker {
  const sources = new Map<Element, Set<Source>>();
  let hovered: Element | null = null;
  let focused: Element | null = null;

  const linkOf = (target: EventTarget | null): Element | null => {
    if (!(target instanceof Element)) return null;
    const link = target.closest(LINK_SELECTOR);
    if (!link || link.closest(EXCLUDED_SELECTOR) || !options.accepts(link)) {
      return null;
    }
    return link;
  };

  const add = (link: Element, source: Source) => {
    let set = sources.get(link);
    if (!set) {
      set = new Set();
      sources.set(link, set);
      options.enter(link);
    }
    set.add(source);
  };

  const remove = (link: Element, source: Source) => {
    const set = sources.get(link);
    if (!set) return;
    set.delete(source);
    if (set.size === 0) {
      sources.delete(link);
      options.leave(link);
    }
  };

  const setHovered = (link: Element | null) => {
    if (link === hovered) return;
    if (hovered) remove(hovered, "pointer");
    hovered = link;
    if (link) add(link, "pointer");
  };

  const setFocused = (link: Element | null) => {
    if (link === focused) return;
    if (focused) remove(focused, "focus");
    focused = link;
    if (link) add(link, "focus");
  };

  const isHoverPointer = (event: PointerEvent) =>
    event.pointerType === "mouse" || event.pointerType === "pen";
  const passive = { passive: true };

  document.addEventListener(
    "pointerover",
    (event) => {
      if (isHoverPointer(event)) setHovered(linkOf(event.target));
    },
    passive
  );
  document.addEventListener(
    "pointerout",
    (event) => {
      // Moving onto another element fires `pointerover` there; only leaving
      // the window has no next target.
      if (isHoverPointer(event) && event.relatedTarget === null) {
        setHovered(null);
      }
    },
    passive
  );
  document.addEventListener(
    "focusin",
    (event) => {
      const link = linkOf(event.target);
      setFocused(link?.matches(":focus-visible") ? link : null);
    },
    passive
  );
  document.addEventListener(
    "focusout",
    (event) => {
      if (linkOf(event.target) === focused) setFocused(null);
    },
    passive
  );

  return {
    get links() {
      return sources.keys();
    },
    forget(link) {
      if (!sources.has(link)) return;
      sources.delete(link);
      if (hovered === link) hovered = null;
      if (focused === link) focused = null;
      options.leave(link);
    },
    reset() {
      sources.clear();
      hovered = null;
      focused = null;
    },
  };
}

function visibleRects(link: Element): DOMRectReadOnly[] | undefined {
  if (!link.isConnected || !link.checkVisibility()) {
    return undefined;
  }
  const rects = Array.from(link.getClientRects()).filter(
    (rect) => rect.width > 0 && rect.height > 0
  );
  return rects.length > 0 ? rects : undefined;
}

/**
 * Sends a few sakura petals to a link while it is hovered or keyboard
 * focused, and blows them away when it is left. Draws on the
 * `canvas[data-petal-hover]` overlay; does nothing without one. Where
 * HTML-in-Canvas is supported, petals inside the site header's box are
 * drawn by the header's own canvas instead, behind or in front of its text.
 *
 * Where the page has a `[data-petal-source]` element (the banner), petals
 * also drift out of its lower edge and over the page; see
 * `createPetalDrift`.
 */
export function setupPetalHover(): void {
  const firstCanvas =
    document.querySelector<HTMLCanvasElement>(CANVAS_SELECTOR);
  if (!firstCanvas || firstCanvas.dataset.petalHover === "ready") return;
  const firstContext = firstCanvas.getContext("2d", OVERLAY_CONTEXT);
  if (!firstContext) return;
  firstCanvas.dataset.petalHover = "ready";
  // Replaced when a navigation brings a new overlay; see `astro:page-load`.
  let canvas = firstCanvas;
  let context = firstContext;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const field = createPetalField();
  let frameId = 0;
  let sizeDirty = true;
  let headerSprites: PetalSprite[] = [];
  let headerKey = "[]";
  const mountHeader = () =>
    mountHeaderCanvas((target, layer, originX, originY, scale) =>
      paintPetals(
        target,
        headerSprites.filter((sprite) => sprite.layer === layer),
        originX,
        originY,
        scale
      )
    );
  let header = mountHeader();

  const resize = () => {
    const root = document.documentElement;
    const columns = Math.ceil(root.clientWidth / PETAL_PIXEL);
    const rows = Math.ceil(root.clientHeight / PETAL_PIXEL);
    canvas.width = columns;
    canvas.height = rows;
    // Whole cells keep every petal cell exactly PETAL_PIXEL CSS px wide.
    canvas.style.inlineSize = `${columns * PETAL_PIXEL}px`;
    canvas.style.blockSize = `${rows * PETAL_PIXEL}px`;
    sizeDirty = false;
  };

  const schedule = () => {
    if (
      frameId === 0 &&
      (field.size > 0 || (drift.active && !reducedMotion.matches)) &&
      document.visibilityState === "visible"
    ) {
      frameId = requestAnimationFrame(stepPetals);
    }
  };

  const drift = createPetalDrift({
    source: document.querySelector(SOURCE_SELECTOR),
    // Text of the header, whose pixels the header canvas can read.
    perches: () =>
      Array.from(document.querySelectorAll(`${HEADER_SELECTOR} ${PERCHES}`)),
    wake: () => schedule(),
  });

  const tracker = trackLinks({
    accepts: () => !reducedMotion.matches,
    enter(link) {
      const rects = visibleRects(link);
      if (!rects) return;
      field.arrive(link, rects, performance.now(), {
        backShare: header?.contains(link) ? HEADER_BACK_SHARE : 0,
      });
      schedule();
    },
    leave(link) {
      field.depart(link, performance.now());
    },
  });

  const stepPetals = (now: number): void => {
    frameId = 0;
    if (sizeDirty) resize();
    const rectsByLink = new Map<Element, DOMRectReadOnly[]>();
    for (const link of Array.from(tracker.links)) {
      const rects = visibleRects(link);
      if (rects) {
        rectsByLink.set(link, rects);
      } else {
        tracker.forget(link);
      }
    }
    let sprites = field.step(now, (link) => rectsByLink.get(link));
    if (!reducedMotion.matches) {
      sprites = sprites.concat(drift.step(now, header?.inkTop));
    }
    if (header) {
      // The header canvas cannot draw outside its own box, so a petal moves
      // between it and the overlay as it crosses the edge. Both use the same
      // viewport-aligned grid, so the hand-over does not show.
      const box = header.bounds();
      const inside = (sprite: PetalSprite) =>
        sprite.column * PETAL_PIXEL >= box.left &&
        (sprite.column + sprite.width) * PETAL_PIXEL <= box.right &&
        sprite.row * PETAL_PIXEL >= box.top &&
        (sprite.row + sprite.height) * PETAL_PIXEL <= box.bottom;
      const inHeader = sprites.filter(inside);
      // Petals lying on the header's text leave it unchanged between frames.
      const key = JSON.stringify(inHeader);
      if (key !== headerKey) header.invalidate();
      headerKey = key;
      headerSprites = inHeader;
      sprites = sprites.filter((sprite) => !inside(sprite));
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    paintPetals(context, sprites, 0, 0, 1 / PETAL_PIXEL);
    schedule();
  };

  window.addEventListener(
    "resize",
    () => {
      sizeDirty = true;
    },
    { passive: true }
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      cancelAnimationFrame(frameId);
      frameId = 0;
    } else {
      schedule();
    }
  });
  reducedMotion.addEventListener("change", () => {
    if (!reducedMotion.matches) return;
    cancelAnimationFrame(frameId);
    frameId = 0;
    tracker.reset();
    field.clear();
    drift.clear();
    context.clearRect(0, 0, canvas.width, canvas.height);
    headerSprites = [];
    headerKey = "[]";
    header?.invalidate();
  });
  reducedMotion.addEventListener("change", () => schedule());
  // The client router swaps pages in place. The overlay and, where the next
  // page has the same header, the header canvas carry over; a replaced
  // header needs a canvas of its own, and the banner may come or go.
  document.addEventListener("astro:page-load", () => {
    // A page without the overlay (the 404 page) drops it, and the page
    // after that one brings a new canvas.
    const overlay = document.querySelector<HTMLCanvasElement>(CANVAS_SELECTOR);
    const overlayContext =
      overlay && overlay !== canvas
        ? overlay.getContext("2d", OVERLAY_CONTEXT)
        : null;
    if (overlay && overlayContext) {
      overlay.dataset.petalHover = "ready";
      canvas = overlay;
      context = overlayContext;
      sizeDirty = true;
    }
    if (header && !header.connected) {
      header.dispose();
      header = null;
      headerSprites = [];
      headerKey = "[]";
    }
    header ??= mountHeader();
    drift.setSource(document.querySelector(SOURCE_SELECTOR));
    schedule();
  });
}
