/**
 * Scatters items over an area like things dropped on a desk: random spots
 * and tilts, no overlaps with each other or with the areas to keep clear.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export interface Placement {
  /** Top-left corner inside the area, in the same units as the input. */
  x: number;
  y: number;
  /** Degrees. */
  rotation: number;
}

export interface ScatterOptions {
  area: Size;
  items: readonly Size[];
  /** Regions no item may cover (the hero text, the time dial). */
  avoid?: readonly Rect[];
  /** Minimum space between items and around avoided regions. */
  gap?: number;
  /** Space kept clear along the area's edges. */
  margin?: number;
  random?: () => number;
}

/** Tilt limit for a scattered item, in degrees. */
export const MAX_ROTATION = 18;
const ATTEMPTS_PER_ITEM = 200;

/** Small seeded PRNG (mulberry32), so a layout can be reproduced. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function overlapArea(a: Rect, b: Rect, gap: number): number {
  const width =
    Math.min(a.x + a.width + gap, b.x + b.width) - Math.max(a.x - gap, b.x);
  const height =
    Math.min(a.y + a.height + gap, b.y + b.height) - Math.max(a.y - gap, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * Places every item without overlaps, or returns null when the area is too
 * small for that (a narrow phone, a zoomed-in page); the caller then lays
 * the items out another way instead of piling them on each other.
 */
export function scatter({
  area,
  items,
  avoid = [],
  gap = 16,
  margin = 16,
  random = Math.random,
}: ScatterOptions): Placement[] | null {
  const placed: Rect[] = [];
  const placements: Placement[] = [];

  for (const item of items) {
    const maxX = area.width - margin - item.width;
    const maxY = area.height - margin - item.height;
    if (maxX < margin || maxY < margin) return null;

    let spot: Rect | null = null;
    for (let attempt = 0; attempt < ATTEMPTS_PER_ITEM && !spot; attempt++) {
      const candidate: Rect = {
        x: margin + random() * (maxX - margin),
        y: margin + random() * (maxY - margin),
        width: item.width,
        height: item.height,
      };
      const clear = [...avoid, ...placed].every(
        (other) => overlapArea(candidate, other, gap) === 0
      );
      if (clear) spot = candidate;
    }
    if (!spot) return null;

    placed.push(spot);
    placements.push({
      x: spot.x,
      y: spot.y,
      rotation: (random() * 2 - 1) * MAX_ROTATION,
    });
  }

  return placements;
}
