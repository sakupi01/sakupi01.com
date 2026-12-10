import type { InkLookup } from "./setupHeaderPetalCanvas";
import { PETAL_COLORS, PETAL_PIXEL } from "./setupPetalHover";
import type { PetalLayer, PetalSprite } from "./setupPetalHover";

const MAX_DRIFTING = 44;
const MAX_LYING = 10;
// Share of new petals that come to lie on text, where its pixels are known.
const LYING_SHARE = 0.5;
// Share of the falling petals that pass behind the header's text.
const BACK_SHARE = 0.3;
// A petal lies only on ink in this upper share of a line box, which leaves
// out descenders and underlines.
const PERCH_BAND = 0.7;
const TAU = Math.PI * 2;
// The source may send this event while something shakes petals loose in it,
// with `detail.strength` from 0 to 1. For a while after each one, petals
// leave up to GUST_RATE times as often and GUST_EXTRA more may drift at once.
const GUST_EVENT = "petalgust";
const GUST_HOLD_MS = 500;
const GUST_RATE = 6;
const GUST_EXTRA = 40;

interface Falling {
  kind: "falling";
  layer: PetalLayer;
  color: string;
  bornAt: number;
  life: number;
  // Document coordinates in CSS px, so the petal scrolls with the page.
  x: number;
  y: number;
  // CSS px per ms; the wind blows to the lower right, as in the banner.
  vx: number;
  vy: number;
  sway: number;
  swayPeriod: number;
  flipPeriod: number;
  phase: number;
}

interface Lying {
  kind: "lying";
  color: string;
  perch: Element;
  along: number;
  bornAt: number;
  arrival: number;
  stay: number;
  departure: number;
  fromX: number;
  fromY: number;
  arc: number;
  driftX: number;
  driftY: number;
  flipPeriod: number;
  phase: number;
  // Where it lay when the wind took it, in document coordinates.
  leftFrom: { x: number; y: number } | null;
}

type Petal = Falling | Lying;

export interface PetalDriftOptions {
  /** Petals leave through the lower edge of this element, if there is one. */
  source: Element | null;
  /** Elements whose text petals may come to lie on. */
  perches(): Element[];
  /** Called when petals may start again after `active` was false. */
  wake(): void;
}

export interface PetalDrift {
  /** Whether there is anything to draw now or soon. */
  readonly active: boolean;
  /** Returns the petals at `now`, on the viewport-aligned petal grid. */
  step(now: number, inkTop?: InkLookup): PetalSprite[];
  /** Follows a navigation to a page with another source, or with none. */
  setSource(source: Element | null): void;
  clear(): void;
}

function between(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const s = Math.min(Math.max((value - edge0) / (edge1 - edge0), 0), 1);
  return s * s * (3 - 2 * s);
}

function pickColor(): string {
  return PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)];
}

function firstLine(element: Element): DOMRectReadOnly | undefined {
  if (!element.isConnected || !element.checkVisibility()) return undefined;
  return Array.from(element.getClientRects()).find(
    (rect) => rect.width > 0 && rect.height > 0
  );
}

// Returns where a flat petal, two cells wide, lies on the glyphs of a line:
// the spot nearest to `along` that has ink under it, in viewport CSS px.
// Undefined while the pixels are unknown or the line has no ink in reach.
function perchPoint(
  line: DOMRectReadOnly,
  along: number,
  inkTop: InkLookup
): { x: number; y: number } | undefined {
  const width = 2 * PETAL_PIXEL;
  const start =
    Math.floor((line.left + along * (line.width - width)) / PETAL_PIXEL) *
    PETAL_PIXEL;
  const bottom = line.top + line.height * PERCH_BAND;
  const reach = Math.ceil(line.width / PETAL_PIXEL);
  for (let step = 0; step <= reach; step++) {
    for (const direction of step === 0 ? [1] : [1, -1]) {
      const x = start + direction * step * PETAL_PIXEL;
      if (x + width <= line.left || x >= line.right) continue;
      const top = inkTop(x, x + width, line.top, bottom);
      if (top !== undefined) {
        // One px into the ink, so the snap to the grid leaves no gap.
        return { x, y: top - PETAL_PIXEL + 1 };
      }
    }
  }
  return undefined;
}

/**
 * Lets petals drift out of the lower edge of `source` and over the page,
 * in front of its text and boxes. Where `step` is given a lookup of the
 * text's pixels, some of them come to lie on the glyphs of a perch for a
 * while before the wind takes them on.
 */
export function createPetalDrift(options: PetalDriftOptions): PetalDrift {
  let source: Element | null = null;
  let petals: Petal[] = [];
  let nextAt = 0;
  let sourceVisible = false;
  let gust = 0;
  let gustAt = -Infinity;

  const onGust = (event: Event) => {
    const strength: unknown =
      event instanceof CustomEvent ? event.detail?.strength : undefined;
    if (typeof strength !== "number" || !Number.isFinite(strength)) return;
    gust = Math.min(Math.max(strength, 0), 1);
    gustAt = performance.now();
    // The next petal need not wait out an interval drawn in calm air.
    nextAt = Math.min(nextAt, gustAt + 120);
  };

  const observer = new IntersectionObserver((entries) => {
    sourceVisible = entries[entries.length - 1].isIntersecting;
    if (sourceVisible) options.wake();
  });
  const setSource = (next: Element | null) => {
    if (next === source) return;
    observer.disconnect();
    source?.removeEventListener(GUST_EVENT, onGust);
    source = next;
    sourceVisible = false;
    gust = 0;
    source?.addEventListener(GUST_EVENT, onGust);
    if (source) observer.observe(source);
  };
  setSource(options.source);

  const spawn = (now: number, inkTop: InkLookup | undefined) => {
    if (!source) return;
    const edge = source.getBoundingClientRect();
    // Only while the edge the petals cross is on screen.
    if (edge.bottom <= 0 || edge.bottom >= window.innerHeight) return;

    const lying = petals.filter((petal) => petal.kind === "lying").length;
    if (inkTop && lying < MAX_LYING && Math.random() < LYING_SHARE) {
      const perches = options.perches();
      const perch = perches[Math.floor(Math.random() * perches.length)];
      const line = perch && firstLine(perch);
      const along = Math.random();
      const rest = line && perchPoint(line, along, inkTop);
      // The petal comes from inside the source, upwind of where it lands.
      if (rest && rest.y > edge.bottom) {
        petals.push({
          kind: "lying",
          color: pickColor(),
          perch,
          along,
          bornAt: now,
          arrival: between(2200, 3600),
          stay: between(5000, 11000),
          departure: between(1400, 2200),
          fromX: -between(70, 220),
          fromY: edge.bottom - between(4, 30) - rest.y,
          arc: between(8, 24) * (Math.random() < 0.5 ? -1 : 1),
          driftX: between(110, 220),
          driftY: between(50, 130),
          flipPeriod: between(900, 1500),
          phase: Math.random() * TAU,
          leftFrom: null,
        });
        return;
      }
    }
    petals.push({
      kind: "falling",
      layer: Math.random() < BACK_SHARE ? "back" : "front",
      color: pickColor(),
      bornAt: now,
      life: between(7000, 13000),
      x: window.scrollX + edge.left + Math.random() * edge.width,
      y: window.scrollY + edge.bottom - between(4, 36),
      vx: between(0.018, 0.04),
      vy: between(0.022, 0.048),
      sway: between(6, 14),
      swayPeriod: between(2400, 4000),
      flipPeriod: between(900, 1500),
      phase: Math.random() * TAU,
    });
  };

  const sprite = (
    petal: Petal,
    x: number,
    y: number,
    alpha: number,
    now: number,
    flat: boolean
  ): PetalSprite => {
    const flip = Math.sin((TAU * now) / petal.flipPeriod + petal.phase);
    return {
      column: Math.floor(x / PETAL_PIXEL),
      row: Math.floor(y / PETAL_PIXEL),
      width: flat || flip > 0.35 ? 2 : 1,
      height: !flat && flip < -0.35 ? 2 : 1,
      color: petal.color,
      alpha,
      layer: petal.kind === "falling" ? petal.layer : "front",
    };
  };

  const stepFalling = (petal: Falling, now: number): PetalSprite | null => {
    const age = now - petal.bornAt;
    if (age >= petal.life) return null;
    const x =
      petal.x +
      petal.vx * age +
      petal.sway * Math.sin((TAU * age) / petal.swayPeriod + petal.phase);
    const y =
      petal.y +
      petal.vy * age +
      (petal.sway / 3) * Math.sin((TAU * age) / (petal.swayPeriod * 1.37));
    const alpha =
      smoothstep(0, 700, age) * (1 - smoothstep(0.7, 1, age / petal.life));
    return sprite(
      petal,
      x - window.scrollX,
      y - window.scrollY,
      alpha,
      now,
      false
    );
  };

  const stepLying = (
    petal: Lying,
    now: number,
    inkTop: InkLookup | undefined
  ): PetalSprite | null => {
    const age = now - petal.bornAt;
    const leaving = age - petal.arrival - petal.stay;
    if (leaving >= petal.departure) return null;
    if (leaving > 0 && petal.leftFrom) {
      const q = leaving / petal.departure;
      const x = petal.leftFrom.x + petal.driftX * q * q;
      const y =
        petal.leftFrom.y +
        petal.driftY * q * q -
        12 * Math.sin(Math.PI * Math.min(q * 1.6, 1));
      return sprite(
        petal,
        x - window.scrollX,
        y - window.scrollY,
        1 - smoothstep(0.35, 1, q),
        now,
        false
      );
    }
    const line = firstLine(petal.perch);
    const rest = line && inkTop && perchPoint(line, petal.along, inkTop);
    // The text it lay on is gone or has moved out from under it.
    if (!rest) return null;
    if (leaving > 0) {
      petal.leftFrom = {
        x: rest.x + window.scrollX,
        y: rest.y + window.scrollY,
      };
      return sprite(petal, rest.x, rest.y, 1, now, true);
    }
    const p = Math.min(age / petal.arrival, 1);
    const e = 1 - (1 - p) ** 3;
    const distance = Math.hypot(petal.fromX, petal.fromY);
    // Bend the path sideways to its direction of travel.
    const bend = petal.arc * Math.sin(Math.PI * e);
    const x = rest.x + petal.fromX * (1 - e) + (petal.fromY / distance) * bend;
    const y = rest.y + petal.fromY * (1 - e) - (petal.fromX / distance) * bend;
    return sprite(petal, x, y, smoothstep(0, 0.2, p), now, p >= 1);
  };

  return {
    get active() {
      return sourceVisible || petals.length > 0;
    },

    step(now, inkTop) {
      // After a pause (a hidden tab) petals resume one at a time.
      if (now >= nextAt) {
        const blowing = now - gustAt < GUST_HOLD_MS ? gust : 0;
        if (
          sourceVisible &&
          petals.length < MAX_DRIFTING + Math.round(GUST_EXTRA * blowing)
        ) {
          spawn(now, inkTop);
        }
        nextAt = now + between(280, 620) / (1 + (GUST_RATE - 1) * blowing);
      }
      const sprites: PetalSprite[] = [];
      petals = petals.filter((petal) => {
        const drawn =
          petal.kind === "falling"
            ? stepFalling(petal, now)
            : stepLying(petal, now, inkTop);
        if (drawn && drawn.alpha > 0.01) sprites.push(drawn);
        return drawn !== null;
      });
      return sprites;
    },

    setSource,

    clear() {
      petals = [];
    },
  };
}
