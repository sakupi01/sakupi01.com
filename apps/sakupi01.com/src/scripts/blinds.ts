/**
 * Wraps the switch between day and night in the blinds view transition
 * (styles/blinds.css). Moving between pages uses the same transition through
 * `@view-transition { navigation: auto }`. Other parts of the page (the
 * shadow of the blinds in the light field) follow both through onBlinds().
 */
import { setNightSwitcher } from "./desk-time";

// The repo's TypeScript (5.4) DOM types predate view transitions.
interface ViewTransitionHandle {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition(): void;
}
type TransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionHandle;
};
/** Set by the inline pagereveal listener in DeskLayout.astro. */
type RevealWindow = Window & { deskRevealTransition?: Promise<void> };
type BlindsListener = (finished: Promise<void>) => void;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const listeners = new Set<BlindsListener>();

let current: ViewTransitionHandle | undefined;

/**
 * Calls `listener` whenever the blinds come down and go up again, with a
 * promise that settles once they are up: for the transition that revealed
 * this page, and for every switch between day and night.
 */
export function onBlinds(listener: BlindsListener): void {
  listeners.add(listener);
  const revealed = (window as RevealWindow).deskRevealTransition;
  if (revealed) {
    listener(revealed);
    return;
  }
  // This script ran before the page was revealed: wait for it here too.
  addEventListener(
    "pagereveal",
    (event) => {
      const transition = (
        event as Event & { viewTransition?: ViewTransitionHandle | null }
      ).viewTransition;
      if (transition) listener(transition.finished);
    },
    { once: true }
  );
}

export function useBlindsForNightSwitch(): void {
  setNightSwitcher((update) => {
    const doc = document as TransitionDocument;
    if (
      !doc.startViewTransition ||
      reducedMotion.matches ||
      doc.visibilityState === "hidden"
    ) {
      update();
      return;
    }
    // Crossing the boundary again mid-transition: finish the old one now.
    current?.skipTransition();
    const transition = doc.startViewTransition(update);
    current = transition;
    // `ready` rejects when the animation is skipped (crossing back quickly,
    // or the browser aborting it). The update still runs; only the blinds
    // are lost, which is expected, so the rejection is noted and dropped.
    transition.ready.catch((reason: unknown) => {
      console.warn("Blinds transition skipped:", reason);
    });
    void transition.finished.finally(() => {
      if (current === transition) current = undefined;
    });
    for (const listener of listeners) listener(transition.finished);
  });
}
