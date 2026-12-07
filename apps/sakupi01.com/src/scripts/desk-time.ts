/**
 * The one time of day the whole page uses. The time dial writes it; the
 * light, the gummies and the hero read it through onTimeChange().
 *
 * While nobody has touched the dial, the time follows the device clock. Once
 * the visitor picks a time, it is kept in sessionStorage so it survives
 * moving between pages, and the clock stops driving it.
 */
import {
  ambientAt,
  isNight,
  lightAt,
  toCssOklch,
  minutesOf,
  normalizeMinutes,
  parseSavedMinutes,
} from "./time-of-day";

/** Also read by the inline script in TimeInit.astro. */
export const TIME_STORAGE_KEY = "desk:minutes";

/** Custom property holding the desk colour for the current time. */
export const AMBIENT_PROPERTY = "--desk-ambient";

export interface TimeState {
  minutes: number;
  /** True while the time follows the device clock. */
  following: boolean;
}

type Listener = (state: TimeState, previous: TimeState) => void;
/**
 * Runs `update`, which applies every document change of a day/night switch
 * at once (the .dark class and the desk colour), so a wrapper such as a
 * view transition can capture the before and after states cleanly.
 */
type NightSwitcher = (update: () => void) => void;

const CLOCK_CHECK_MS = 15_000;

const listeners = new Set<Listener>();
let state: TimeState | undefined;
let clockTimer: ReturnType<typeof setInterval> | undefined;

let switchNight: NightSwitcher = (update) => update();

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

/** How a change reaches the document: through the night switcher (the
 *  blinds), or at once, as when a page comes back from the bfcache. */
type Apply = "switch" | "instant";

function applyToDocument(
  next: TimeState,
  previous: TimeState,
  apply: Apply = "switch"
): void {
  const root = document.documentElement;
  const night = isNight(next.minutes);
  // A wrapped switch can run later (a view transition calls it after taking
  // its snapshot), when the dial may have moved on. Apply the time current
  // at that moment, not the one this switch started from.
  const update = (): void => {
    const { minutes } = getTimeState();
    const light = lightAt(minutes);
    root.style.setProperty("--light-shadow-x", light.shadowX.toFixed(3));
    root.style.setProperty("--light-shadow-y", light.shadowY.toFixed(3));
    root.style.setProperty(
      "--light-shadow-length",
      light.shadowLength.toFixed(3)
    );
    root.style.setProperty("--light-strength", light.strength.toFixed(3));
    root.style.setProperty(AMBIENT_PROPERTY, toCssOklch(ambientAt(minutes)));
    root.classList.toggle("dark", isNight(minutes));
  };

  if (apply === "switch" && night !== isNight(previous.minutes)) {
    switchNight(update);
  } else {
    update();
  }
}

function update(next: TimeState, apply: Apply = "switch"): void {
  const previous = getTimeState();
  if (
    previous.minutes === next.minutes &&
    previous.following === next.following
  ) {
    return;
  }
  state = next;
  applyToDocument(next, previous, apply);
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
  // The init script already chose day or night and an approximate colour;
  // this applies the exact values without a transition.
  const current = getTimeState();
  applyToDocument(current, current);

  clockTimer = setInterval(() => {
    if (!getTimeState().following) return;
    update({ minutes: minutesOf(new Date()), following: true });
  }, CLOCK_CHECK_MS);

  // A page restored from the back/forward cache comes back as it was left,
  // but the dial may have moved on another page of this tab since. Apply it
  // at once: the page is being shown again, there is nothing to animate (and
  // a view transition started here did not run in Chrome 158).
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    const saved = readSaved();
    update(
      saved === null
        ? { minutes: minutesOf(new Date()), following: true }
        : { minutes: saved, following: false },
      "instant"
    );
  });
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
