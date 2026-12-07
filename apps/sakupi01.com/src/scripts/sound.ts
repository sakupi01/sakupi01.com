/**
 * Interface sounds (files in public/sounds/). Off on small screens by
 * default; the visitor's choice is kept in localStorage.
 */

export type SoundName =
  | "tab-click"
  | "light-dark-toggle"
  | "sound-on"
  | "sound-off";

const STORAGE_KEY = "soundEnabled";
const SMALL_SCREEN_QUERY = "(max-width: 768px)";
const VOLUME = 0.4;

const players = new Map<SoundName, HTMLAudioElement>();

export function isSoundOn(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null) return stored === "true";
  } catch (error) {
    console.warn("Cannot read the sound setting:", error);
  }
  return !window.matchMedia(SMALL_SCREEN_QUERY).matches;
}

export function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(on));
  } catch (error) {
    console.warn("Cannot save the sound setting:", error);
  }
}

/** Plays a sound if sound is on, or always when `force` is set. */
export function playSound(name: SoundName, { force = false } = {}): void {
  if (!force && !isSoundOn()) return;
  let player = players.get(name);
  if (player === undefined) {
    player = new Audio(`/sounds/${name}.mp3`);
    player.volume = VOLUME;
    players.set(name, player);
  }
  player.currentTime = 0;
  player.play().catch((error: unknown) => {
    console.warn(`Cannot play the ${name} sound:`, error);
  });
}
