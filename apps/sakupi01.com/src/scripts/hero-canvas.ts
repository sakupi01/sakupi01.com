/**
 * Draws the hero introduction through HTML-in-Canvas, so its letters can
 * cast a shadow onto the desk that leans and stretches with the sun, which
 * CSS text-shadow (an offset copy) cannot do. The hero stays real DOM inside
 * the canvas: selectable, findable, read by screen readers. Browsers without
 * HTML-in-Canvas keep the plain hero and its CSS text-shadow.
 * See https://developer.chrome.com/docs/web-platform/html-in-canvas/concepts
 */
import { getTimeState, onTimeChange } from "./desk-time";
import { isNight, lightAt } from "./time-of-day";

/** Room around the hero for the shadow, in CSS px. */
const PAD = 32;
const MAX_DPR = 2;
/** Lean of the shadow per px of height above the hero's foot. Small: the
 *  hero is a few lines tall, and the top line must not drift off. */
const SHEAR = 0.03;

// The repo's TypeScript DOM types predate HTML-in-Canvas.
interface DrawElementOptions {
  /** Leave hit testing where the last normal draw put the element. */
  preserveElementGeometry?: boolean;
}
type DrawableContext = CanvasRenderingContext2D & {
  drawElementImage(
    element: Element,
    dx: number,
    dy: number,
    options?: DrawElementOptions
  ): void;
};
type DrawableCanvas = HTMLCanvasElement & {
  onpaint: ((event: Event) => void) | null;
  requestPaint(): void;
};

/** Chrome's recommended check. */
function supportsHtmlInCanvas(): boolean {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("content", "drawable");
  return (
    (canvas as HTMLCanvasElement & { content?: string }).content === "drawable"
  );
}

/** Where the hero is drawn, whether or not it sits in the canvas. */
export function heroRect(hero: HTMLElement): DOMRect {
  const canvas = hero.parentElement;
  if (!(canvas instanceof HTMLCanvasElement)) {
    return hero.getBoundingClientRect();
  }
  const box = canvas.getBoundingClientRect();
  return new DOMRect(
    box.left + PAD,
    box.top + PAD,
    hero.offsetWidth,
    hero.offsetHeight
  );
}

export function startHeroCanvas(hero: HTMLElement): void {
  if (!supportsHtmlInCanvas()) return;

  const canvas = document.createElement("canvas") as DrawableCanvas;
  const ctx = canvas.getContext("2d") as DrawableContext | null;
  if (ctx === null || typeof ctx.drawElementImage !== "function") return;

  canvas.setAttribute("content", "drawable");
  canvas.className = "hero-canvas";
  // The canvas spans the whole row plus the shadow room on each side, so
  // the hero inside wraps at the same width as it would outside.
  canvas.style.inlineSize = `calc(100% + ${PAD * 2}px)`;
  canvas.style.margin = `-${PAD}px`;
  hero.style.maxInlineSize = `calc(100% - ${PAD * 2}px)`;
  hero.before(canvas);
  hero.setAttribute("drawable", "");
  canvas.append(hero);
  document.documentElement.classList.add("hero-in-canvas");

  let dpr = 1;

  const size = (): void => {
    const cssHeight = Math.ceil(hero.offsetHeight) + PAD * 2;
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    canvas.style.blockSize = `${cssHeight}px`;
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
  };

  const paint = (): void => {
    const { minutes } = getTimeState();
    const light = lightAt(minutes);
    const night = isNight(minutes);
    // Letters as if lifted a little off the paper: a low sun throws a long,
    // slanted shadow; at noon it sits close under them.
    const reach = Math.min(light.shadowLength, 1.6) * 3.5;
    const blur = 1 + reach * 0.4;

    ctx.reset();
    ctx.scale(dpr, dpr);

    ctx.save();
    ctx.globalAlpha = (night ? 0.45 : 0.3) * (0.5 + light.strength / 2);
    ctx.filter = `brightness(0) blur(${blur.toFixed(1)}px)`;
    // Shear along x with height, so tall strokes lean further, like a cast
    // shadow; then shift the whole shadow toward where shadows fall.
    const baseline = PAD + hero.offsetHeight;
    ctx.translate(light.shadowX * reach, light.shadowY * reach * 0.6);
    ctx.transform(
      1,
      0,
      -light.shadowX * SHEAR,
      1,
      light.shadowX * SHEAR * baseline,
      0
    );
    ctx.drawElementImage(hero, PAD, PAD, { preserveElementGeometry: true });
    ctx.restore();

    // The real letters, drawn last so hit testing follows them.
    ctx.drawElementImage(hero, PAD, PAD);
  };

  const resize = (): void => {
    size();
    canvas.requestPaint();
  };

  // Browser zoom or moving to another screen changes the pixel ratio
  // without resizing anything; the bitmap must follow or the text blurs.
  const watchPixelRatio = (): void => {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        resize();
        watchPixelRatio();
      },
      { once: true }
    );
  };

  canvas.onpaint = paint;
  const observer = new ResizeObserver(resize);
  observer.observe(hero);
  observer.observe(canvas);
  watchPixelRatio();
  onTimeChange(() => canvas.requestPaint());
  document.fonts.ready.then(() => canvas.requestPaint());

  resize();
}
