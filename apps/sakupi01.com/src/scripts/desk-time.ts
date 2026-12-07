/**
 * The one time of day the whole page uses. The time dial writes it; the
 * light, the gummies and the hero read it through onTimeChange().
 *
 * While nobody has touched the dial, the time follows the device clock. Once
 * the visitor picks a time, it is kept in sessionStorage so it survives
 * moving between pages, and the clock stops driving it.
 */
import {
  isNight,
  lightAt,
  minutesOf,
  normalizeMinutes,
  parseSavedMinutes,
} from "./time-of-day";

/** Also read by the inline script in TimeInit.astro. */
export const TIME_STORAGE_KEY = "desk:minutes";

export interface TimeState {
  minutes: number;
  /** True while the time follows the device clock. */
  following: boolean;
}

type Listener = (state: TimeState, previous: TimeState) => void;
type NightSwitcher = (night: boolean) => void;

const CLOCK_CHECK_MS = 15_000;

const listeners = new Set<Listener>();
let state: TimeState | undefined;
let clockTimer: ReturnType<typeof setInterval> | undefined;

let switchNight: NightSwitcher = (night) => {
  document.documentElement.classList.toggle("dark", night);
};

function readSaved(): number | null {
  try {
    return parseSavedMinutes(sessionStorage.getItem(TIME_STORAGE_KEY));
  } catch (error) {
    // Storage can be blocked by privacy settings; the clock still works.
    console.warn("Cannot read the saved time of day:", error);
    return null;
  }
}

function writeSaved(minutes: number | null): void {
  try {
    if (minutes === null) sessionStorage.removeItem(TIME_STORAGE_KEY);
    else sessionStorage.setItem(TIME_STORAGE_KEY, String(minutes));
  } catch (error) {
    console.warn("Cannot save the time of day:", error);
  }
}

function applyToDocument(next: TimeState, previous?: TimeState): void {
  const root = document.documentElement;
  const light = lightAt(next.minutes);
  root.style.setProperty("--light-shadow-x", light.shadowX.toFixed(3));
  root.style.setProperty("--light-shadow-y", light.shadowY.toFixed(3));
  root.style.setProperty(
    "--light-shadow-length",
    light.shadowLength.toFixed(3)
  );
  root.style.setProperty("--light-strength", light.strength.toFixed(3));

  const night = isNight(next.minutes);
  if (previous === undefined || night !== isNight(previous.minutes)) {
    switchNight(night);
  }
}

function update(next: TimeState): void {
  const previous = getTimeState();
  if (
    previous.minutes === next.minutes &&
    previous.following === next.following
  ) {
    return;
  }
  state = next;
  applyToDocument(next, previous);
  for (const listener of listeners) listener(next, previous);
}

export function getTimeState(): TimeState {
  if (state === undefined) {
    const saved = readSaved();
    state =
      saved === null
        ? { minutes: minutesOf(new Date()), following: true }
        : { minutes: saved, following: false };
  }
  return state;
}

/** Starts the clock and syncs the document. Call once per page. */
export function initDeskTime(): void {
  if (clockTimer !== undefined) return;
  // The init script already chose day or night; switch only if it differs.
  const current = getTimeState();
  const night = isNight(current.minutes);
  if (document.documentElement.classList.contains("dark") !== night) {
    switchNight(night);
  }
  applyToDocument(current, current);

  clockTimer = setInterval(() => {
    if (!getTimeState().following) return;
    update({ minutes: minutesOf(new Date()), following: true });
  }, CLOCK_CHECK_MS);
}

export function setUserMinutes(minutes: number): void {
  const normalized = normalizeMinutes(minutes);
  writeSaved(normalized);
  update({ minutes: normalized, following: false });
}

export function followClock(): void {
  writeSaved(null);
  update({ minutes: minutesOf(new Date()), following: true });
}

export function onTimeChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Lets the blinds transition wrap the day/night switch. */
export function setNightSwitcher(switcher: NightSwitcher): void {
  switchNight = switcher;
}
