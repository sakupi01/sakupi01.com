/**
 * Time-of-day model for the desk: which part of the day a minute falls in,
 * where the light comes from, and how to read the time out loud.
 *
 * Times are minutes since local midnight (0–1439). The module is pure so the
 * inline init script, the time dial and the renderers agree on one model.
 */

export const MINUTES_PER_DAY = 24 * 60;

/** Night (dark mode) runs from NIGHT_START to NIGHT_END, local time. */
export const NIGHT_START = 19 * 60;
export const NIGHT_END = 5 * 60;

/** Length of dawn after NIGHT_END and of dusk before NIGHT_START. */
const DAWN_LENGTH = 2 * 60;
const DUSK_LENGTH = 3 * 60;

export type DayPhase = "night" | "dawn" | "day" | "dusk";

/** Wraps any minute count into 0–1439. */
export function normalizeMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) {
    throw new RangeError(`minutes must be finite, got ${minutes}`);
  }
  const rounded = Math.round(minutes);
  return ((rounded % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/** Reads a stored minute value; anything but a whole minute of the day is null. */
export function parseSavedMinutes(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 && value < MINUTES_PER_DAY
    ? value
    : null;
}

export function minutesOf(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

export function isNight(minutes: number): boolean {
  const m = normalizeMinutes(minutes);
  return m >= NIGHT_START || m < NIGHT_END;
}

export function phaseOf(minutes: number): DayPhase {
  const m = normalizeMinutes(minutes);
  if (isNight(m)) return "night";
  if (m < NIGHT_END + DAWN_LENGTH) return "dawn";
  if (m >= NIGHT_START - DUSK_LENGTH) return "dusk";
  return "day";
}

export interface Light {
  /** 0 at the start of the sun's (or moon's) arc, 1 at its end. */
  progress: number;
  /** Height of the light above the horizon, 0–1. */
  elevation: number;
  /** Unit vector (screen space, y down) of where shadows fall. */
  shadowX: number;
  shadowY: number;
  /** Shadow length relative to the height of the object casting it. */
  shadowLength: number;
  /** How strong the light is, 0–1. The moon is much weaker than the sun. */
  strength: number;
}

const DAY_LENGTH = NIGHT_START - NIGHT_END;
const NIGHT_LENGTH = MINUTES_PER_DAY - DAY_LENGTH;
/** Strength of the moon's light (lightAt().strength at night). */
export const MOON_STRENGTH = 0.22;
const MAX_SHADOW_LENGTH = 2.5;

/**
 * The sun crosses the window from the left (morning) to the right (evening),
 * so shadows fall to the right in the morning and to the left in the evening.
 * At night the moon follows the same path, dimmer.
 */
export function lightAt(minutes: number): Light {
  const m = normalizeMinutes(minutes);
  const night = isNight(m);
  const progress = night
    ? ((m - NIGHT_START + MINUTES_PER_DAY) % MINUTES_PER_DAY) / NIGHT_LENGTH
    : (m - NIGHT_END) / DAY_LENGTH;
  const elevation = Math.sin(Math.PI * progress);
  // The window is above the desk, so shadows always lean downward.
  const x = Math.cos(Math.PI * progress);
  const y = 0.6;
  const length = Math.hypot(x, y);
  return {
    progress,
    elevation,
    shadowX: x / length,
    shadowY: y / length,
    shadowLength: Math.min(MAX_SHADOW_LENGTH, 0.35 / (elevation + 0.12)),
    strength: night ? MOON_STRENGTH : 0.45 + 0.55 * elevation,
  };
}

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

type Stop = readonly [minutes: number, color: Oklch];

/*
 * Desk colour through the day. Day stops keep lightness ≥ 0.92 so secondary
 * text keeps 4.5:1; night stops stay dark enough for the light text.
 * Night stops use minutes past NIGHT_START so they increase monotonically.
 */
const DAY_STOPS: readonly Stop[] = [
  [NIGHT_END, { l: 0.92, c: 0.045, h: 10 }], // dawn, rosy
  [6 * 60, { l: 0.93, c: 0.045, h: 40 }], // sunrise, peach
  [7 * 60 + 30, { l: 0.945, c: 0.022, h: 50 }],
  [10 * 60, { l: 0.95, c: 0.016, h: 55 }], // morning
  [15 * 60, { l: 0.95, c: 0.02, h: 65 }], // afternoon
  [16 * 60 + 30, { l: 0.935, c: 0.045, h: 72 }], // golden hour
  [18 * 60, { l: 0.92, c: 0.06, h: 52 }], // sunset, orange
  [NIGHT_START - 1, { l: 0.92, c: 0.055, h: 22 }], // afterglow, rose
];

const NIGHT_STOPS: readonly Stop[] = [
  [0, { l: 0.23, c: 0.035, h: 330 }], // dusk, violet
  [2 * 60, { l: 0.2, c: 0.025, h: 290 }],
  [7 * 60, { l: 0.18, c: 0.02, h: 275 }], // 02:00, deep night
  [9 * 60 + 30, { l: 0.21, c: 0.03, h: 300 }],
  [NIGHT_LENGTH - 1, { l: 0.23, c: 0.035, h: 320 }], // before dawn
];

function mixHue(from: number, to: number, t: number): number {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return (from + delta * t + 360) % 360;
}

function interpolate(stops: readonly Stop[], at: number): Oklch {
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (at <= first[0]) return first[1];
  if (at >= last[0]) return last[1];
  for (let i = 1; i < stops.length; i++) {
    const [endAt, end] = stops[i];
    if (at > endAt) continue;
    const [startAt, start] = stops[i - 1];
    const t = (at - startAt) / (endAt - startAt);
    return {
      l: start.l + (end.l - start.l) * t,
      c: start.c + (end.c - start.c) * t,
      h: mixHue(start.h, end.h, t),
    };
  }
  return last[1];
}

/** Colour of the desk at a given minute, interpolated linearly in OKLCH
 *  between the stops above. */
export function ambientAt(minutes: number): Oklch {
  const m = normalizeMinutes(minutes);
  if (!isNight(m)) return interpolate(DAY_STOPS, m);
  const sinceDusk = (m - NIGHT_START + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return interpolate(NIGHT_STOPS, sinceDusk);
}

export function toCssOklch({ l, c, h }: Oklch): string {
  return `oklch(${(l * 100).toFixed(2)}% ${c.toFixed(4)} ${h.toFixed(1)})`;
}

/** "4:07 pm", the format the time dial shows. */
export function formatTime(minutes: number): string {
  const m = normalizeMinutes(minutes);
  const hours = Math.floor(m / 60);
  const mins = m % 60;
  const suffix = hours < 12 ? "am" : "pm";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(mins).padStart(2, "0")} ${suffix}`;
}

const PHASE_LABELS: Record<DayPhase, string> = {
  night: "night",
  dawn: "dawn",
  day: "daytime",
  dusk: "evening",
};

/** Text for aria-valuetext, e.g. "4:07 pm, evening". */
export function describeTime(minutes: number): string {
  return `${formatTime(minutes)}, ${PHASE_LABELS[phaseOf(minutes)]}`;
}
