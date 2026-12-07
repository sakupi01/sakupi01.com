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
const MOON_STRENGTH = 0.22;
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
