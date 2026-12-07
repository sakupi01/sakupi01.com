/**
 * Draws the gummies on one shared WebGL2 canvas, on top of their DOM buttons.
 * The buttons stay the interactive elements; the canvas is only visual.
 */
import { getTimeState, onTimeChange } from "./desk-time";
import { isNight, lightAt } from "./time-of-day";
import { FRAGMENT_SOURCE, VERTEX_SOURCE } from "./gummy-shaders";
import type { GummyShape } from "./gummy-shape";

export interface GummyRenderer {
  /** Draws again on the next frame, e.g. after the page moved the buttons. */
  redraw(): void;
}

type Vec3 = [number, number, number];

const SHAPE_IDS: Record<GummyShape, number> = {
  bow: 0,
  flower: 1,
  heart: 2,
  star: 3,
  drop: 4,
};
const ROOT_CLASS = "gummies-webgl";
const MAX_DPR = 2;
/** Half the quad's side, in shape units; leaves room for wobble and shadow. */
const QUAD_UNITS = 2.1;
/** Shape radius relative to half the body box; keeps the candy off its label. */
const SHAPE_FILL = 1.05;
const SPRING_EPSILON = 0.0005;

const UNIFORM_NAMES = [
  "uView",
  "uCenter",
  "uQuadPx",
  "uQuadUnits",
  "uPxUnit",
  "uSquash",
  "uRot",
  "uShape",
  "uBase",
  "uLightDir",
  "uLightCol",
  "uAmbient",
  "uSpecCol",
  "uStrength",
  "uShadowAlpha",
] as const;
type UniformName = (typeof UNIFORM_NAMES)[number];
type Uniforms = Record<UniformName, WebGLUniformLocation | null>;

interface Gummy {
  button: HTMLElement;
  body: HTMLElement;
  shape: number;
  rotation: number;
  color: Vec3;
  /** Wobble spring: displacement and velocity. */
  wobble: number;
  wobbleVelocity: number;
  /** Press spring. */
  press: number;
  pressVelocity: number;
  pressTarget: number;
}

interface GlResources {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  uniforms: Uniforms;
}

function isShape(value: string | undefined): value is GummyShape {
  return value !== undefined && value in SHAPE_IDS;
}

function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Resolves any CSS colour (the token is oklch()) by painting one pixel. */
function resolveColor(
  ctx: CanvasRenderingContext2D,
  button: HTMLElement
): Vec3 {
  const css = getComputedStyle(button).getPropertyValue("--gummy-color").trim();
  const fallback: Vec3 = [0.5, 0.5, 0.5];
  if (css === "") return fallback;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#808080";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255)];
}

function mix3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function scale3(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function compile(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (shader === null) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn("Gummy shader failed:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createResources(gl: WebGL2RenderingContext): GlResources | null {
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
  const program = gl.createProgram();
  const vao = gl.createVertexArray();
  if (vs === null || fs === null || program === null || vao === null) {
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("Gummy program failed:", gl.getProgramInfoLog(program));
    return null;
  }
  const uniforms = {} as Uniforms;
  for (const name of UNIFORM_NAMES) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  return { program, vao, uniforms };
}

/** Damped spring step (semi-implicit Euler). */
function spring(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number
): [number, number] {
  const v =
    velocity + (-stiffness * (value - target) - damping * velocity) * dt;
  return [value + v * dt, v];
}

export function startGummyRenderer(
  canvas: HTMLCanvasElement,
  buttons: HTMLElement[]
): GummyRenderer | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    powerPreference: "low-power",
  });
  if (gl === null) return null;
  let resources = createResources(gl);
  if (resources === null) return null;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  if (colorCtx === null) return null;

  const root = document.documentElement;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const gummies: Gummy[] = [];

  for (const button of buttons) {
    const body = button.querySelector<HTMLElement>(".gummy-body");
    const shape = button.dataset.shape;
    if (body === null || !isShape(shape)) continue;
    gummies.push({
      button,
      body,
      shape: SHAPE_IDS[shape],
      rotation: (Number(button.dataset.rotation ?? 0) * Math.PI) / 180,
      color: resolveColor(colorCtx, button),
      wobble: 0,
      wobbleVelocity: 0,
      press: 0,
      pressVelocity: 0,
      pressTarget: 0,
    });
  }

  let contextLost = false;
  let rafId = 0;
  let lastFrame = 0;
  let width = 0;
  let height = 0;
  let dpr = 1;

  function isAnimating(): boolean {
    return gummies.some(
      (g) =>
        Math.abs(g.wobble) > SPRING_EPSILON ||
        Math.abs(g.wobbleVelocity) > SPRING_EPSILON ||
        Math.abs(g.press - g.pressTarget) > SPRING_EPSILON ||
        Math.abs(g.pressVelocity) > SPRING_EPSILON
    );
  }

  function resize(): void {
    dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function draw(): void {
    if (contextLost || resources === null) return;
    const { program, vao, uniforms: u } = resources;
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.clear(gl!.COLOR_BUFFER_BIT);
    gl!.useProgram(program);
    gl!.bindVertexArray(vao);

    const { minutes } = getTimeState();
    const light = lightAt(minutes);
    const night = isNight(minutes);
    const horizontal = Math.min(Math.max(light.shadowLength, 0.35), 1.3);
    const lx = -light.shadowX * horizontal;
    const ly = light.shadowY * horizontal;
    const len = Math.hypot(lx, ly, 1);
    const warmth = Math.pow(1 - light.elevation, 2);
    const sun = mix3([1, 0.96, 0.9], [1, 0.72, 0.45], warmth);
    const moon: Vec3 = [0.55, 0.68, 1];
    const lightColor = scale3(night ? moon : sun, light.strength);
    const ambient = scale3(
      night
        ? [0.3, 0.38, 0.62]
        : mix3([0.6, 0.58, 0.58], [0.62, 0.5, 0.45], warmth),
      night ? 0.7 : 0.55 + 0.25 * light.strength
    );
    const specColor: Vec3 = night ? [0.75, 0.85, 1] : [1, 0.98, 0.94];

    gl!.uniform2f(u.uView, width, height);
    gl!.uniform1f(u.uQuadUnits, QUAD_UNITS);
    gl!.uniform3f(u.uLightDir, lx / len, ly / len, 1 / len);
    gl!.uniform3fv(u.uLightCol, lightColor);
    gl!.uniform3fv(u.uAmbient, ambient);
    gl!.uniform3fv(u.uSpecCol, specColor);
    gl!.uniform1f(u.uStrength, light.strength);
    gl!.uniform1f(u.uShadowAlpha, night ? 0.2 : 0.1 + 0.2 * light.strength);

    // The canvas scrolls with the desk, so positions are relative to it.
    const origin = canvas.getBoundingClientRect();
    for (const g of gummies) {
      const rect = g.body.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      // Hidden while the page lays the gummies out: no candy without a button.
      if (getComputedStyle(g.button).visibility === "hidden") continue;
      const unitPx = (Math.min(rect.width, rect.height) / 2) * SHAPE_FILL;
      gl!.uniform2f(
        u.uCenter,
        rect.left - origin.left + rect.width / 2,
        rect.top - origin.top + rect.height / 2
      );
      gl!.uniform1f(u.uQuadPx, QUAD_UNITS * unitPx);
      gl!.uniform1f(u.uPxUnit, 1 / (unitPx * dpr));
      gl!.uniform2f(
        u.uSquash,
        1 + 0.5 * g.wobble + 0.1 * g.press,
        1 - 0.5 * g.wobble - 0.16 * g.press
      );
      // Read each draw: the page scatters (and re-scatters on resize) the
      // gummies after the renderer has started.
      g.rotation = (Number(g.button.dataset.rotation ?? 0) * Math.PI) / 180;
      gl!.uniform1f(u.uRot, g.rotation);
      gl!.uniform1i(u.uShape, g.shape);
      gl!.uniform3fv(u.uBase, g.color);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    }
  }

  function frame(now: number): void {
    rafId = 0;
    const dt = Math.min(0.033, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (dt > 0 && !reducedMotion.matches) {
      for (const g of gummies) {
        [g.wobble, g.wobbleVelocity] = spring(
          g.wobble,
          g.wobbleVelocity,
          0,
          220,
          9,
          dt
        );
        [g.press, g.pressVelocity] = spring(
          g.press,
          g.pressVelocity,
          g.pressTarget,
          320,
          20,
          dt
        );
      }
    }
    draw();
    if (isAnimating() && !reducedMotion.matches) {
      rafId = requestAnimationFrame(frame);
    }
  }

  function requestDraw(): void {
    if (rafId !== 0) return;
    lastFrame = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function kick(g: Gummy): void {
    if (reducedMotion.matches) return;
    g.wobbleVelocity += 2.2;
    requestDraw();
  }

  function setPress(g: Gummy, target: number): void {
    if (reducedMotion.matches) return;
    g.pressTarget = target;
    requestDraw();
  }

  for (const g of gummies) {
    const { button } = g;
    button.addEventListener("pointerenter", () => kick(g));
    button.addEventListener("focus", () => {
      if (button.matches(":focus-visible")) kick(g);
    });
    button.addEventListener("pointerdown", () => setPress(g, 1));
    for (const type of ["pointerup", "pointerleave", "pointercancel", "blur"]) {
      button.addEventListener(type, () => setPress(g, 0));
    }
  }

  const resizeObserver = new ResizeObserver(() => {
    resize();
    requestDraw();
  });
  resizeObserver.observe(canvas);
  for (const g of gummies) resizeObserver.observe(g.body);

  window.addEventListener("resize", () => requestDraw());
  // The colour tokens are the same by day and night, so colours are read
  // once; only the lighting changes with the time.
  onTimeChange(() => requestDraw());

  function onLost(event: Event): void {
    event.preventDefault();
    contextLost = true;
    resources = null;
    if (rafId !== 0) cancelAnimationFrame(rafId);
    rafId = 0;
    root.classList.remove(ROOT_CLASS);
  }
  function onRestored(): void {
    resources = createResources(gl!);
    if (resources === null) return;
    contextLost = false;
    resize();
    draw();
    root.classList.add(ROOT_CLASS);
  }
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  resize();
  draw();
  root.classList.add(ROOT_CLASS);

  return {
    redraw(): void {
      requestDraw();
    },
  };
}
