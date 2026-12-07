/**
 * The home page desk: scatters the gummies, starts the WebGL candies, and
 * runs the sheets the gummies open (URL hash, feeds, sounds).
 */
import { scatter, seededRandom, type Rect } from "./scatter";
import { startGummyRenderer, type GummyRenderer } from "./gummy-renderer";
import { fetchFeed, formatDate, type FeedItem } from "./feeds";
import { playSound } from "./sound";
import { heroRect, startHeroCanvas } from "./hero-canvas";

const RESIZE_DEBOUNCE_MS = 150;
const KEEP_CLEAR = 24;
/** Lay out after this long even if a web font never arrives. */
const FONT_WAIT_MS = 3000;
/** Tilt of gummies set in a row when the desk is too small to scatter. */
const LOOSE_ROTATION = 8;

/** Resolves when the web fonts are ready, or after FONT_WAIT_MS anyway. */
function fontsSettled(): Promise<void> {
  return Promise.race([
    document.fonts.ready.then(
      () => undefined,
      () => undefined
    ),
    new Promise<void>((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]);
}

/** Runs decoration work when the browser is idle, after what matters. */
function whenIdle(task: () => void): void {
  if ("requestIdleCallback" in window) {
    requestIdleCallback(task, { timeout: 2000 });
  } else {
    setTimeout(task, 200);
  }
}

function required<T extends Element>(
  root: ParentNode,
  selector: string,
  type: { new (): T }
): T {
  const element = root.querySelector(selector);
  if (!(element instanceof type)) {
    throw new Error(`Desk markup is missing ${selector}`);
  }
  return element;
}

function relativeRect(rect: DOMRect, origin: DOMRect, pad = 0): Rect {
  return {
    x: rect.left - origin.left - pad,
    y: rect.top - origin.top - pad,
    width: rect.width + pad * 2,
    height: rect.height + pad * 2,
  };
}

/** How long the drop-in animation of a freshly scattered desk runs. */
const SETTLE_MS = 1200;

function setupScatter(
  desk: HTMLElement,
  list: HTMLElement,
  hero: HTMLElement,
  onMove: () => void
): void {
  const slots = [...list.querySelectorAll<HTMLElement>("[data-gummy-slot]")];
  const seed = Math.floor(Math.random() * 2 ** 32);
  let lastWidth = 0;

  const tilt = (slot: HTMLElement, index: number, rotation: number): void => {
    const button = slot.querySelector<HTMLElement>(".gummy");
    slot.style.setProperty("--slot-index", String(index));
    if (button) {
      button.style.setProperty("--gummy-rotation", `${rotation}deg`);
      button.dataset.rotation = rotation.toFixed(1);
    }
  };

  const layout = (): void => {
    // Back to the plain row to measure natural sizes.
    list.classList.remove("is-scattered", "is-loose");
    const origin = desk.getBoundingClientRect();
    lastWidth = origin.width;
    // A tilted item needs a little more room.
    const items = slots.map((slot) => ({
      width: slot.offsetWidth * 1.15,
      height: slot.offsetHeight * 1.15,
    }));
    const avoid = [relativeRect(heroRect(hero), origin, KEEP_CLEAR)];
    const dial = document.querySelector("[data-time-dial]");
    if (dial) {
      avoid.push(
        relativeRect(dial.getBoundingClientRect(), origin, KEEP_CLEAR)
      );
    }

    const random = seededRandom(seed);
    const placements = scatter({
      area: { width: origin.width, height: origin.height },
      items,
      avoid,
      gap: KEEP_CLEAR,
      margin: KEEP_CLEAR,
      random,
    });

    if (placements) {
      placements.forEach(({ x, y, rotation }, index) => {
        const slot = slots[index];
        slot.style.setProperty("--slot-x", `${(x / origin.width) * 100}%`);
        slot.style.setProperty("--slot-y", `${(y / origin.height) * 100}%`);
        tilt(slot, index, rotation);
      });
      list.classList.add("is-scattered");
    } else {
      // Too small to scatter without overlaps (narrow phone, page zoom):
      // keep the row under the hero, each gummy slightly askew.
      slots.forEach((slot, index) => {
        tilt(slot, index, (random() * 2 - 1) * LOOSE_ROTATION);
      });
      list.classList.add("is-loose");
    }

    // Let the candies follow the buttons while they drop into place.
    const start = performance.now();
    const follow = (now: number): void => {
      onMove();
      if (now - start < SETTLE_MS) requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  };

  // The hero's size depends on the web fonts.
  void fontsSettled().then(layout);

  let timer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // Mobile browsers resize while scrolling as their toolbars move; only
      // a change of width moves the gummies.
      if (Math.abs(desk.getBoundingClientRect().width - lastWidth) < 1) return;
      layout();
    }, RESIZE_DEBOUNCE_MS);
  });
}

function renderFeedItem(item: FeedItem, withThumbnail: boolean): HTMLLIElement {
  const li = document.createElement("li");
  if (withThumbnail && item.thumbnail) {
    const img = document.createElement("img");
    img.src = item.thumbnail;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.width = 1200;
    img.height = 675;
    li.append(img);
  }
  const link = document.createElement("a");
  link.href = item.url;
  link.textContent = item.title;
  li.append(link);

  const meta = [formatDate(item.date), item.description]
    .filter(Boolean)
    .join(" · ");
  if (meta) {
    const p = document.createElement("p");
    p.className = "feed-meta";
    p.textContent = meta;
    li.append(p);
  }
  return li;
}

async function loadFeeds(sheet: HTMLElement): Promise<void> {
  const lists = sheet.querySelectorAll<HTMLElement>("[data-feed]");
  await Promise.all(
    [...lists].map(async (list) => {
      if (list.dataset.state === "loading" || list.dataset.state === "done") {
        return;
      }
      const url = list.dataset.feed ?? "";
      const limit = Number(list.dataset.feedLimit ?? "6");
      list.dataset.state = "loading";
      list.setAttribute("aria-busy", "true");
      try {
        const items = (await fetchFeed(url)).slice(0, limit);
        const withThumbnails = list.classList.contains("feed-list--cards");
        list.replaceChildren(
          ...items.map((item) => renderFeedItem(item, withThumbnails))
        );
        list.dataset.state = "done";
      } catch (error) {
        console.warn("Cannot load the feed:", error);
        const status = document.createElement("li");
        status.className = "feed-status";
        status.textContent =
          "The latest list could not be loaded. The full list is linked below.";
        list.replaceChildren(status);
        // Try again the next time the sheet opens.
        list.dataset.state = "";
      } finally {
        list.removeAttribute("aria-busy");
      }
    })
  );
}

function setupSheets(buttons: HTMLElement[]): void {
  const sheets = new Map<string, HTMLElement>();
  for (const sheet of document.querySelectorAll<HTMLElement>("[data-sheet]")) {
    sheets.set(sheet.dataset.sheet ?? "", sheet);
  }

  // Sheet ids are plain ASCII, so the hash is compared as written; decoding
  // it would throw on a malformed one such as "#%E0".
  const openFromHash = (): void => {
    const sheet = sheets.get(location.hash.slice(1));
    if (sheet && !sheet.matches(":popover-open")) sheet.showPopover();
  };

  for (const [id, sheet] of sheets) {
    sheet.addEventListener("toggle", (event) => {
      const { newState } = event as ToggleEvent;
      if (newState === "open") {
        // Opened from the URL hash there is no click, and browsers would
        // refuse to play the sound anyway.
        if (navigator.userActivation?.isActive) playSound("tab-click");
        void loadFeeds(sheet);
        history.replaceState(null, "", `#${id}`);
        return;
      }
      if (location.hash === `#${id}`) {
        history.replaceState(null, "", location.pathname + location.search);
      }
      // A sheet opened from the URL has no invoker for the browser to return
      // focus to; put keyboard users back on its gummy, not at the top.
      const active = document.activeElement;
      if (
        active === null ||
        active === document.body ||
        sheet.contains(active)
      ) {
        document.querySelector<HTMLElement>(`[data-gummy="${id}"]`)?.focus();
      }
    });
  }

  // Start fetching as soon as the visitor shows interest in a gummy.
  for (const button of buttons) {
    const sheet = sheets.get(button.dataset.gummy ?? "");
    if (!sheet) continue;
    const prefetch = (): void => void loadFeeds(sheet);
    button.addEventListener("pointerenter", prefetch, { once: true });
    button.addEventListener("focus", prefetch, { once: true });
  }

  window.addEventListener("hashchange", openFromHash);
  openFromHash();
}

/** The build can be older than an event, so past ones are hidden here too. */
function hidePastEvents(): void {
  const today = new Date();
  const local = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
  for (const element of document.querySelectorAll<HTMLElement>(
    "[data-event-date]"
  )) {
    if ((element.dataset.eventDate ?? "") < local) element.hidden = true;
  }
  for (const list of document.querySelectorAll<HTMLElement>(
    "[data-upcoming]"
  )) {
    if (!list.querySelector("dd:not([hidden])")) list.hidden = true;
  }
}

export function initDesk(): void {
  const desk = required(document, "[data-desk]", HTMLElement);
  const list = required(desk, "[data-gummies]", HTMLElement);
  const hero = required(desk, "[data-hero]", HTMLElement);
  const canvas = required(desk, "[data-gummy-canvas]", HTMLCanvasElement);
  const buttons = [...list.querySelectorAll<HTMLElement>(".gummy")];

  hidePastEvents();
  setupSheets(buttons);
  startHeroCanvas(hero);

  // The candies are decoration: compile the shaders once the page is laid
  // out and the browser is idle. The CSS stand-ins show until then.
  let renderer: GummyRenderer | null = null;
  setupScatter(desk, list, hero, () => renderer?.redraw());
  void fontsSettled().then(() =>
    whenIdle(() => {
      renderer = startGummyRenderer(canvas, buttons);
    })
  );
}
