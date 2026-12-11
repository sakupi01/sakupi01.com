import type { PetalLayer } from "./setupPetalHover";

export const HEADER_SELECTOR = ".site-header";
const CANVAS_CLASS = "site-header-canvas";
// Alpha (0 to 255) from which a header pixel counts as part of a glyph.
const INK_ALPHA = 96;
// Astro's client router keeps an element with this attribute across pages.
const PERSIST_ATTRIBUTE = "data-astro-transition-persist";

// Not yet in the TypeScript DOM types this repo uses.
interface DrawableCanvas extends HTMLCanvasElement {
  requestPaint(): void;
}

interface DrawableContext extends CanvasRenderingContext2D {
  drawElementImage(element: Element, dx: number, dy: number): void;
  isContextLost(): boolean;
}

interface RunningTransition {
  finished: Promise<unknown>;
}

/**
 * Paints one layer of petals. `originX` and `originY` are the canvas's
 * viewport position in CSS px and `scale` is canvas pixels per CSS px.
 */
export type LayerPainter = (
  context: CanvasRenderingContext2D,
  layer: PetalLayer,
  originX: number,
  originY: number,
  scale: number
) => void;

/**
 * Returns the viewport y, in CSS px, of the topmost header pixel with ink in
 * the given viewport box, or undefined where the box has none or the
 * header's pixels are not known.
 */
export type InkLookup = (
  left: number,
  right: number,
  top: number,
  bottom: number
) => number | undefined;

export interface HeaderCanvas {
  /** The canvas's box in viewport CSS px. */
  bounds(): DOMRect;
  contains(node: Node): boolean;
  /** Repaints the header and its petals at the next rendering update. */
  invalidate(): void;
  inkTop: InkLookup;
  /** False once a navigation has replaced the header this canvas holds. */
  readonly connected: boolean;
  /** Stops observing; for a canvas whose header has been replaced. */
  dispose(): void;
}

interface Placement {
  columnStart: string;
  columnEnd: string;
  rowStart: string;
  rowEnd: string;
  offsetX: number;
  offsetY: number;
  height: number;
}

export function supportsHtmlInCanvas(): boolean {
  const probe = document.createElement("canvas");
  probe.setAttribute("content", "drawable");
  return (
    (probe as { content?: unknown }).content === "drawable" &&
    "requestPaint" in probe &&
    "drawElementImage" in CanvasRenderingContext2D.prototype
  );
}

/**
 * Calls `callback` once the page has been revealed and any cross-document
 * view transition into it has finished, so that the DOM is not rearranged
 * while the transition captures and animates it.
 */
function afterIncomingTransition(callback: () => void): void {
  let settled = false;
  const settle = (transition: RunningTransition | null | undefined) => {
    if (settled) return;
    settled = true;
    window.removeEventListener("pagereveal", onReveal);
    if (transition) {
      transition.finished.then(callback, callback);
    } else {
      callback();
    }
  };
  const onReveal = (event: Event) =>
    settle(
      (event as Event & { viewTransition?: RunningTransition | null })
        .viewTransition
    );
  // `pagereveal` fires before the first frame's animation callbacks; a
  // script that runs after it finds the transition on the document instead.
  window.addEventListener("pagereveal", onReveal);
  requestAnimationFrame(() =>
    settle(
      (document as Document & { activeViewTransition?: RunningTransition })
        .activeViewTransition
    )
  );
}

/**
 * Moves the site header into a `<canvas content="drawable">` so that petals
 * can be painted both behind and in front of its text, and so that the
 * text's pixels can be read to rest petals on its glyphs. The header stays
 * live DOM: the browser lays it out, hit-tests it and exposes it to
 * assistive technology where it is drawn. Returns null, leaving the DOM
 * untouched, where HTML-in-Canvas is unsupported.
 */
export function mountHeaderCanvas(paint: LayerPainter): HeaderCanvas | null {
  const header = document.querySelector<HTMLElement>(HEADER_SELECTOR);
  if (!header || header.closest("canvas") || !supportsHtmlInCanvas()) {
    return null;
  }
  const canvas = document.createElement("canvas") as DrawableCanvas;
  const context = canvas.getContext("2d") as DrawableContext | null;
  if (!context) return null;
  // The header's pixels are read from a copy on this second canvas. Chrome
  // moves a canvas off the GPU the second time `getImageData` reads it, and
  // on Android every 2D canvas on the page has been reported to lose its
  // context when that happens to a drawable canvas.
  const reader = document.createElement("canvas");
  const readerContext = reader.getContext("2d", { willReadFrequently: true });

  canvas.className = CANVAS_CLASS;
  canvas.setAttribute("content", "drawable");

  // The header's margins sit inside the canvas, giving petals room around
  // it. A canvas does not grow with its children, so its box follows the
  // header's margin box, and it takes the grid area that page layouts give
  // the header element (e.g. the article layout's content column).
  let placement: Placement | null = null;
  // The canvas's box in device pixels, as last observed.
  let deviceWidth = 0;
  let deviceHeight = 0;
  // Set while a new box for the canvas waits for the next frame. Painting
  // in between would draw the header into a bitmap sized for the old box.
  let refitFrame = 0;
  // The header's pixels without petals, read back for `inkTop`; null until
  // asked for.
  let ink: ImageData | null = null;
  // Set whenever the header may have been laid out anew. The pixels read
  // before stay in use until the next paint reads them again, so that
  // petals resting on the text are not dropped for the frames in between.
  let inkStale = false;
  let inkWanted = false;
  // Set once reading the pixels has failed, e.g. for a tainted canvas.
  let inkBlocked = readerContext === null;
  // Set while the client router's view transition runs. A repaint then
  // draws the header as nothing, so the canvas keeps the bitmap it has,
  // at the size it has, until the transition is over.
  let frozen = false;
  // Counts the navigations that have frozen it.
  let freezes = 0;

  const measure = (): Placement => {
    const style = getComputedStyle(header);
    const offsetY = parseFloat(style.marginTop);
    return {
      columnStart: style.gridColumnStart,
      columnEnd: style.gridColumnEnd,
      rowStart: style.gridRowStart,
      rowEnd: style.gridRowEnd,
      offsetX: parseFloat(style.marginLeft),
      offsetY,
      // Unlike offsetHeight, the used size keeps fractional pixels.
      height:
        parseFloat(style.blockSize) + offsetY + parseFloat(style.marginBottom),
    };
  };

  const changed = (next: Placement) =>
    !placement ||
    (Object.keys(next) as (keyof Placement)[]).some(
      (key) => next[key] !== placement?.[key]
    );

  const fit = () => {
    const next = measure();
    canvas.style.gridColumnStart = next.columnStart;
    canvas.style.gridColumnEnd = next.columnEnd;
    canvas.style.gridRowStart = next.rowStart;
    canvas.style.gridRowEnd = next.rowEnd;
    canvas.style.blockSize = `${next.height}px`;
    placement = next;
  };

  // Text is rasterised at the bitmap's resolution, so the bitmap matches
  // the device pixels the canvas covers, times any pinch zoom.
  const sizeBitmap = () => {
    // Setting a canvas's size clears it; `thaw` sizes it instead.
    if (frozen) return;
    const zoom = window.visualViewport?.scale ?? 1;
    const width = Math.round(deviceWidth * zoom);
    const height = Math.round(deviceHeight * zoom);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    inkStale = true;
  };

  // Writing the canvas's box from inside a ResizeObserver callback for the
  // header, which lies deeper in the tree, would leave the canvas's own
  // observation undelivered; the write waits for the next frame instead.
  const refit = () => {
    if (refitFrame !== 0) return;
    refitFrame = requestAnimationFrame(() => {
      refitFrame = 0;
      fit();
      sizeBitmap();
      canvas.requestPaint();
    });
  };

  const headerObserver = new ResizeObserver(() => {
    inkStale = true;
    if (changed(measure())) refit();
  });
  const canvasObserver = new ResizeObserver(([entry]) => {
    const [size] = entry.devicePixelContentBoxSize;
    deviceWidth = size.inlineSize;
    deviceHeight = size.blockSize;
    // A viewport resize that crosses a layout breakpoint can move the
    // header to another grid area.
    if (changed(measure())) refit();
    // Sizing the bitmap clears it, and nothing is painted while a refit
    // waits, so the refit sizes it instead and this frame keeps its picture.
    if (refitFrame === 0) sizeBitmap();
    canvas.requestPaint();
  });

  // While it holds the header, the canvas is what carries over to the next
  // page, with the header and its petals inside.
  const movePersistence = (from: Element, to: Element) => {
    const value = from.getAttribute(PERSIST_ATTRIBUTE);
    if (value === null) return;
    to.setAttribute(PERSIST_ATTRIBUTE, value);
    from.removeAttribute(PERSIST_ATTRIBUTE);
  };

  const mount = () => {
    header.setAttribute("drawable", "");
    header.before(canvas);
    canvas.append(header);
    movePersistence(header, canvas);
    // Size the canvas before the first frame paints it; the observer then
    // corrects the bitmap to the exact device pixels.
    fit();
    const rect = canvas.getBoundingClientRect();
    deviceWidth = Math.round(rect.width * window.devicePixelRatio);
    deviceHeight = Math.round(rect.height * window.devicePixelRatio);
    sizeBitmap();
    headerObserver.observe(header);
    canvasObserver.observe(canvas, { box: "device-pixel-content-box" });
  };

  const unmount = () => {
    headerObserver.disconnect();
    canvasObserver.disconnect();
    cancelAnimationFrame(refitFrame);
    refitFrame = 0;
    ink = null;
    canvas.before(header);
    header.removeAttribute("drawable");
    movePersistence(canvas, header);
    canvas.remove();
  };

  // A printed page shows only the canvas's last bitmap, sized for the
  // screen, so the header goes back into the page while printing.
  const printing = window.matchMedia("print");
  let revealed = false;
  let disposed = false;
  // Removes the listeners below once a navigation has replaced the header.
  const listeners = new AbortController();
  const { signal } = listeners;
  const place = () => {
    if (disposed) return;
    const inCanvas = revealed && !printing.matches;
    if (inCanvas === (header.parentElement === canvas)) return;
    if (inCanvas) {
      mount();
    } else {
      unmount();
    }
  };
  // A transition settles late in a rendering update, after canvases have
  // been asked to paint. Moving the header then would show one frame of an
  // empty canvas, so the move waits for the start of the next frame.
  const reveal = () =>
    afterIncomingTransition(() =>
      requestAnimationFrame(() => {
        revealed = true;
        place();
      })
    );
  reveal();
  // A view transition snapshots the header as its own group. Inside the
  // canvas it paints nothing of its own, so it stays out of the canvas
  // while a transition captures the outgoing or incoming page.
  window.addEventListener(
    "pageswap",
    (event) => {
      if (!(event as Event & { viewTransition?: unknown }).viewTransition) {
        return;
      }
      revealed = false;
      place();
    },
    { signal }
  );
  const thaw = () => {
    frozen = false;
    if (disposed || header.parentElement !== canvas) return;
    sizeBitmap();
    canvas.requestPaint();
  };
  window.addEventListener(
    "pageshow",
    (event) => {
      if (!event.persisted) return;
      // A page restored from the back/forward cache gets no
      // `astro:page-load`.
      thaw();
      if (!revealed) reveal();
    },
    { signal }
  );
  // Thaws once any running view transition is over, unless the header has
  // been frozen again by then: a newer navigation may cut a transition
  // short, and it is then that navigation which thaws the header.
  const thawAfterTransition = () => {
    const freeze = freezes;
    const thawIfCurrent = () => {
      if (freeze === freezes) thaw();
    };
    const transition = (
      document as Document & { activeViewTransition?: RunningTransition }
    ).activeViewTransition;
    if (transition) {
      transition.finished.then(thawIfCurrent, thawIfCurrent);
    } else {
      thawIfCurrent();
    }
  };
  // The router aborts this signal when it drops the navigation.
  let navigation: AbortSignal | undefined;
  document.addEventListener(
    "astro:before-preparation",
    (event) => {
      navigation = (event as Event & { signal: AbortSignal }).signal;
    },
    { signal }
  );
  // Fires once the next page is loaded, just before the transition starts.
  // It does not fire for a navigation the router hands to the browser (a
  // download, a failed fetch), which never reaches `astro:page-load`. It
  // does fire for one dropped while its stylesheets loaded, and a
  // navigation can still be dropped after it; neither reaches
  // `astro:page-load`, so the first is not frozen and the second thaws.
  document.addEventListener(
    "astro:after-preparation",
    () => {
      if (navigation?.aborted) return;
      frozen = true;
      freezes += 1;
      navigation?.addEventListener("abort", thawAfterTransition, {
        once: true,
        signal,
      });
    },
    { signal }
  );
  // The canvas carries over to a page whose layout may give the header
  // another grid area. Taking it before the new page first renders keeps
  // the canvas out of the wrong column while the transition captures it.
  document.addEventListener(
    "astro:after-swap",
    () => {
      if (!canvas.isConnected || header.parentElement !== canvas) return;
      fit();
    },
    { signal }
  );
  document.addEventListener("astro:page-load", thawAfterTransition, { signal });
  printing.addEventListener("change", place, { signal });
  window.addEventListener(
    "beforeprint",
    () => {
      if (!disposed && header.parentElement === canvas) unmount();
    },
    { signal }
  );
  window.addEventListener("afterprint", place, { signal });

  // Drawing happens only here, after layout, and shows in the same frame.
  canvas.addEventListener("paint", () => {
    if (frozen || refitFrame !== 0 || context.isContextLost()) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || !placement) return;
    const scale = canvas.width / rect.width;
    // Whole canvas pixels: a fractional offset resamples the text and
    // blurs it.
    const offsetX = Math.round(placement.offsetX * scale);
    const offsetY = Math.round(placement.offsetY * scale);
    context.reset();
    if (
      readerContext &&
      inkWanted &&
      (!ink || inkStale) &&
      !inkBlocked &&
      canvas.width > 0 &&
      canvas.height > 0
    ) {
      context.drawElementImage(header, offsetX, offsetY);
      try {
        reader.width = canvas.width;
        reader.height = canvas.height;
        readerContext.drawImage(canvas, 0, 0);
        ink = readerContext.getImageData(0, 0, reader.width, reader.height);
        inkStale = false;
        // The copy is not needed until the next read.
        reader.width = 0;
        reader.height = 0;
      } catch (error) {
        // Without the pixels petals rest above the text, as they do where
        // HTML-in-Canvas is unsupported.
        inkBlocked = true;
        console.warn("Header pixels cannot be read back", error);
      }
      context.reset();
    }
    paint(context, "back", rect.left, rect.top, scale);
    context.drawElementImage(header, offsetX, offsetY);
    paint(context, "front", rect.left, rect.top, scale);
  });
  // A web font that arrives late redraws the glyphs without resizing
  // anything that is observed.
  document.fonts.addEventListener(
    "loadingdone",
    () => {
      inkStale = true;
    },
    { signal }
  );
  // A lost GPU context comes back blank, and nothing else would repaint
  // the header until it changes.
  canvas.addEventListener("contextrestored", () => canvas.requestPaint());
  window.visualViewport?.addEventListener(
    "resize",
    () => {
      if (disposed || header.parentElement !== canvas) return;
      sizeBitmap();
      canvas.requestPaint();
    },
    { signal }
  );

  return {
    bounds: () => canvas.getBoundingClientRect(),
    contains: (node) => canvas.contains(node),
    invalidate: () => canvas.requestPaint(),
    get connected() {
      return header.isConnected;
    },
    dispose() {
      disposed = true;
      listeners.abort();
      headerObserver.disconnect();
      canvasObserver.disconnect();
      cancelAnimationFrame(refitFrame);
      refitFrame = 0;
    },
    inkTop(left, right, top, bottom) {
      if (header.parentElement !== canvas || inkBlocked) return undefined;
      if (!ink || inkStale) {
        inkWanted = true;
        canvas.requestPaint();
      }
      if (!ink) return undefined;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0) return undefined;
      const scale = ink.width / rect.width;
      const toPixel = (value: number, origin: number, limit: number) =>
        Math.min(Math.max(Math.round((value - origin) * scale), 0), limit);
      const x0 = toPixel(left, rect.left, ink.width);
      const x1 = toPixel(right, rect.left, ink.width);
      const y0 = toPixel(top, rect.top, ink.height);
      const y1 = toPixel(bottom, rect.top, ink.height);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          if (ink.data[(y * ink.width + x) * 4 + 3] >= INK_ALPHA) {
            return rect.top + y / scale;
          }
        }
      }
      return undefined;
    },
  };
}
