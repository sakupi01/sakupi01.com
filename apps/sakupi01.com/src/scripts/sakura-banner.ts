const WIDTH = 420;
const HEIGHT = 150;
// The scene is painted at WIDTH x HEIGHT and doubled for output, so stars
// can be drawn on the finer grid and read as small points.
const OUTPUT_SCALE = 2;
const OUTPUT_WIDTH = WIDTH * OUTPUT_SCALE;
const OUTPUT_HEIGHT = HEIGHT * OUTPUT_SCALE;
// Every motion period divides this value so the loop has no visible seam.
const LOOP_SECONDS = 60;
const FRAME_INTERVAL_MS = 1000 / 30;
// requestAnimationFrame timestamps jitter; without slack a 60Hz display
// would sometimes skip two frames and drop to 20fps.
const FRAME_SLACK_MS = 4;
const STILL_SECONDS = 12;
const HOUR_RECHECK_MS = 60_000;
const TAU = Math.PI * 2;

const HORIZON_Y = 56;
const FAR_WATER_Y = 70;
const TRUNK_X = 61;
const CROWN_BASE_Y = 96;
const LIGHTHOUSE_X = 398;
const SHADOW_TILE_WIDTH = 540;
const SHADOW_DRIFT = 140;
// Period, in pixels along the diagonal x + 1.6y, of the warm light bands.
const LIGHT_BAND_SPAN = 330;
// Period, in pixels along x + 2y, of the gusts that brighten the grass.
const GUST_SPAN = 140;

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Built by doubling the 1x1 matrix three times; finer than 4x4, so the
// smooth sky shows no repeating checker bands.
const BAYER_8X8 = (() => {
  let matrix = [0];
  for (let size = 1; size < 8; size *= 2) {
    const next = new Array<number>(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = matrix[y * size + x] * 4;
        next[y * size * 2 + x] = v;
        next[y * size * 2 + x + size] = v + 2;
        next[(y + size) * size * 2 + x] = v + 3;
        next[(y + size) * size * 2 + x + size] = v + 1;
      }
    }
    matrix = next;
  }
  return matrix;
})();

// Sky, clouds and sea take their colors from these finer ramps, interpolated
// from each palette's ramps, so neighboring steps differ only slightly.
const SKY_STEPS = 32;
const CLOUD_STEPS = 16;
const WATER_STEPS = 24;
// Clouds mix over the sky in this many steps.
const CLOUD_MIX_STEPS = 16;
// Scene rows below the horizon over which the sea deepens to its near
// color, and how far ripples move along the fine sea ramp.
const WATER_DEEP_ROWS = 26;
const WATER_RIPPLE = 1.6;

type Ramp = readonly number[];

// ImageData stores RGBA bytes; a little-endian Uint32Array reads them as ABGR.
function toRamp(hexes: readonly string[]): Ramp {
  return hexes.map((hex) => {
    const value = Number.parseInt(hex.slice(1), 16);
    const r = (value >> 16) & 0xff;
    const g = (value >> 8) & 0xff;
    const b = value & 0xff;
    return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
  });
}

// Every palette lists the same ramps with the same number of steps, so a
// pixel stores a ramp name and a position along it, and any palette (or a
// blend of two) can color it.
const RAMP_NAMES = [
  "sky",
  "cloud",
  "water",
  "waterLight",
  "cliff",
  "house",
  "roof",
  "window",
  "lamp",
  "star",
  "lupine",
  "bark",
  "blossom",
  "petal",
  "grass",
  "road",
  // [core, ray near the core, ray tip] of the bright star.
  "heroStar",
] as const;
type RampName = (typeof RAMP_NAMES)[number];
type Ramps = Record<RampName, Ramp>;

interface Lighting {
  // Share of the star pool shown (0 none, 1 all) and how bright they shine.
  stars: number;
  starBrightness: number;
  // Strength of the drifting cloud shadows and the light bands on the hills.
  shadow: number;
  band: number;
  // Share of the sea sparkles shown, and how strongly they gather in the
  // sunlit band below the horizon when the sun is low (0 none, 1 strong).
  glints: number;
  glintSun: number;
  // Strength of the single bright evening star (0 hidden, 1 full).
  beacon: number;
}

interface PaletteSpec extends Lighting {
  colors: Record<RampName, readonly string[]>;
}

interface Palette extends Lighting {
  ramps: Ramps;
}

// Ramp order: sky runs zenith to horizon, water far to near, the rest dark
// to light. Grass and road run dark to light with room for moving shadows
// and light. House is [lit wall, shaded wall]; roof is [dark, light, red].
const DAWN: PaletteSpec = {
  colors: {
    sky: [
      "#2c3563",
      "#3a4372",
      "#535583",
      "#77668f",
      "#a37a96",
      "#d1959b",
      "#efb7a4",
    ],
    cloud: [
      "#6a6690",
      "#7a7299",
      "#8b7ea3",
      "#9e8bad",
      "#b498b4",
      "#c9a6b8",
      "#ddb4bc",
      "#efc5c0",
    ],
    water: ["#e5b3a8", "#c79aa8", "#9a8aa8", "#6f74a0", "#5a6594", "#4b5888"],
    waterLight: ["#f2c9bd", "#fff0e6"],
    cliff: ["#6a3a3c", "#804443", "#96524c", "#ac6458"],
    house: ["#d8d2d8", "#b0a9b8"],
    roof: ["#2f5446", "#3b6553", "#8a4a48"],
    window: ["#e8c27a"],
    lamp: ["#e6c070", "#f5d98a", "#fff0c0"],
    star: ["#ffffff", "#fff4d2"],
    lupine: ["#5d4f96", "#7564ae", "#a8669a", "#c086b2"],
    bark: ["#47383a", "#5c4a4a", "#725d5b"],
    blossom: ["#c99aae", "#dbb0c0", "#e9c6d0", "#f5dbe1"],
    petal: ["#d8a2b6", "#f5d6e0"],
    grass: [
      "#24493f",
      "#2b5443",
      "#335f47",
      "#3c6a4b",
      "#467550",
      "#518055",
      "#5d8a5b",
      "#6a9461",
      "#789e68",
      "#86a76f",
    ],
    road: ["#6a4a48", "#7c5550", "#8e6158", "#a06e62", "#b07c6c"],
    heroStar: ["#ffffff", "#f3f1f8", "#e8e6f4"],
  },
  stars: 0.3,
  starBrightness: 0.85,
  shadow: 0.5,
  band: 0.45,
  glints: 0.6,
  glintSun: 0.6,
  beacon: 0.45,
};

const MORNING: PaletteSpec = {
  colors: {
    sky: [
      "#8fbfe6",
      "#9cc7e9",
      "#abd0ec",
      "#bcd9ee",
      "#cde2ef",
      "#dfeaee",
      "#eef0e4",
    ],
    cloud: [
      "#b9c8e4",
      "#ccd6ea",
      "#dee3ef",
      "#ebebf1",
      "#f6f2f2",
      "#fdf7f3",
      "#fff4ea",
      "#ffeedd",
    ],
    water: ["#d8e6ea", "#bcd6e4", "#a2c6de", "#8cb7d6", "#7aaacd", "#6c9ec4"],
    waterLight: ["#eef6f8", "#ffffff"],
    cliff: ["#9c4e3e", "#b65d47", "#cb7055", "#de8b6c"],
    house: ["#f6f3ec", "#d4cfc4"],
    roof: ["#3e7550", "#4f8a60", "#b9554a"],
    window: ["#6a7b8a"],
    lamp: ["#c9c3b5", "#d8d2c4", "#e6e0d2"],
    star: ["#ffffff", "#fff4d2"],
    lupine: ["#7d66b8", "#9a84d0", "#cf7fb4", "#e3a2cb"],
    bark: ["#5d4a42", "#776053", "#92786a"],
    blossom: ["#e3a5b3", "#f0bec8", "#f8d5da", "#fde9ec"],
    petal: ["#eaa8b8", "#fde3ea"],
    grass: [
      "#346f43",
      "#3f7d47",
      "#4b8b4c",
      "#589951",
      "#67a657",
      "#79b25e",
      "#8cbd66",
      "#a1c770",
      "#b5d07b",
      "#c8d988",
    ],
    road: ["#a65a42", "#bd6a4e", "#cf7e5e", "#df9474", "#eaaa8a"],
    heroStar: ["#ffffff", "#eef1ff", "#e4ebff"],
  },
  stars: 0,
  starBrightness: 0,
  shadow: 1,
  band: 0.9,
  glints: 0.8,
  glintSun: 0.2,
  beacon: 0,
};

const NOON: PaletteSpec = {
  colors: {
    sky: [
      "#4f8fd6",
      "#5b99da",
      "#69a3de",
      "#79aee2",
      "#8bb9e6",
      "#a0c6ea",
      "#b8d4ee",
    ],
    cloud: [
      "#b3c8ec",
      "#c6d6f0",
      "#d9e3f2",
      "#eaeef3",
      "#f6f4ef",
      "#fdf8ef",
      "#fffaf0",
      "#fff1d4",
    ],
    water: ["#aad0ea", "#90c0e4", "#7ab2de", "#69a5d8", "#5c9ad1", "#5190ca"],
    waterLight: ["#d6ecf8", "#ffffff"],
    cliff: ["#9a4a38", "#b5583f", "#cc6a4c", "#e08462"],
    house: ["#f6f3ec", "#d4cfc4"],
    roof: ["#3e7550", "#4f8a60", "#b9554a"],
    window: ["#6a7b8a"],
    lamp: ["#c9c3b5", "#d8d2c4", "#e6e0d2"],
    star: ["#ffffff", "#fff4d2"],
    lupine: ["#7d66b8", "#9a84d0", "#cf7fb4", "#e3a2cb"],
    bark: ["#5a463e", "#735b4f", "#8e7466"],
    blossom: ["#e2a7b6", "#efbfca", "#f8d6dd", "#fdeaee"],
    petal: ["#eaa8b8", "#fde3ea"],
    grass: [
      "#2f6a3f",
      "#3a7843",
      "#468647",
      "#53944c",
      "#61a151",
      "#71ad57",
      "#83b85e",
      "#96c266",
      "#a9cb70",
      "#bcd47c",
    ],
    road: ["#a65a42", "#bd6a4e", "#cf7e5e", "#df9474", "#eaaa8a"],
    heroStar: ["#ffffff", "#eef1ff", "#e4ebff"],
  },
  stars: 0,
  starBrightness: 0,
  shadow: 1.35,
  band: 0.7,
  glints: 1,
  glintSun: 0,
  beacon: 0,
};

const DUSK: PaletteSpec = {
  colors: {
    sky: [
      "#6f9fd6",
      "#83abd8",
      "#a0b8d3",
      "#c4c3c2",
      "#e2c9a4",
      "#f3cd88",
      "#f9d27a",
    ],
    cloud: [
      "#b39896",
      "#c6a28f",
      "#d8ad89",
      "#e7b986",
      "#f1c68c",
      "#f7d39a",
      "#fce0ad",
      "#fff0c8",
    ],
    water: ["#f4d79c", "#e6c79e", "#b8b9c2", "#8fa8c8", "#7a98c2", "#6a8ab8"],
    waterLight: ["#fbe6b8", "#fff7e0"],
    cliff: ["#9a4a36", "#b8593e", "#d06c48", "#e48a5c"],
    house: ["#f6ecd8", "#d8c8b0"],
    roof: ["#3e7550", "#4f8a60", "#b9554a"],
    window: ["#8a8a7e"],
    lamp: ["#d9b45e", "#e8c870", "#f5dc98"],
    star: ["#ffffff", "#fff4d2"],
    lupine: ["#7d66b8", "#9a84d0", "#cf7fb4", "#e3a2cb"],
    bark: ["#563f35", "#70533f", "#8c6a52"],
    blossom: ["#e0a0a6", "#eeb8b6", "#f7cfc4", "#fde4d6"],
    petal: ["#eca4a8", "#fddcd0"],
    grass: [
      "#36643c",
      "#437441",
      "#518346",
      "#5f914c",
      "#6f9e51",
      "#83aa57",
      "#98b55e",
      "#adc066",
      "#c2ca70",
      "#d6d27d",
    ],
    road: ["#a85a40", "#c06a4a", "#d4805a", "#e49870", "#efae86"],
    heroStar: ["#ffffff", "#fff6e4", "#fff0d8"],
  },
  stars: 0,
  starBrightness: 0.6,
  shadow: 1.1,
  band: 1.25,
  glints: 1,
  glintSun: 0.8,
  beacon: 0,
};

// The original evening scene; opening the page at this hour shows it as is.
const TWILIGHT: PaletteSpec = {
  colors: {
    sky: [
      "#a3b4dd",
      "#b3b7de",
      "#c7bbdc",
      "#dcc0d5",
      "#eec7c6",
      "#f8d4b5",
      "#fce2ad",
    ],
    cloud: [
      "#c98a9a",
      "#d9919d",
      "#e69a9f",
      "#efa8a3",
      "#f5b6a4",
      "#f9c5a6",
      "#fcd5ad",
      "#fee4be",
    ],
    water: ["#f7dcb4", "#f0c4b3", "#dfb3c0", "#bdb0d3", "#9eabd4", "#86a0cc"],
    waterLight: ["#fbe6cc", "#fff7e6"],
    cliff: ["#8c4a3c", "#a65845", "#bf6c52", "#d4866a"],
    house: ["#f4efe4", "#d6cdc0"],
    roof: ["#3e7550", "#4f8a60", "#b9554a"],
    window: ["#6a7b8a"],
    lamp: ["#d9b45e", "#f5d77a", "#fff6c8"],
    // Stars are mixed over the sky toward one of these: white or warm white.
    star: ["#ffffff", "#fff4d2"],
    lupine: ["#7d66b8", "#9a84d0", "#cf7fb4", "#e3a2cb"],
    bark: ["#54413a", "#6e584c", "#8a7264"],
    blossom: ["#dda3ae", "#ecbac0", "#f6d0ce", "#fce5dd"],
    petal: ["#e9a4b0", "#fcdcd4"],
    grass: [
      "#2e5c4a",
      "#3a6b4b",
      "#477b4d",
      "#568a51",
      "#679955",
      "#7ba75b",
      "#91b462",
      "#a8c16c",
      "#bfcc79",
      "#d3d689",
    ],
    road: ["#9e5a45", "#b56a50", "#c98060", "#d99876", "#e6ae8c"],
    heroStar: ["#ffffff", "#fffaf0", "#fff4e0"],
  },
  stars: 0.37,
  starBrightness: 1,
  shadow: 1,
  band: 1,
  glints: 0.9,
  glintSun: 0.8,
  beacon: 0.55,
};

// Night keeps the blossoms pale and slightly bluish so the tree still reads
// brighter than its surroundings, like cherry trees under lamplight.
const NIGHT: PaletteSpec = {
  colors: {
    sky: [
      "#141d3b",
      "#18234a",
      "#1d2a55",
      "#22325f",
      "#283a68",
      "#2f4370",
      "#384c76",
    ],
    cloud: [
      "#222b4a",
      "#283152",
      "#2e3859",
      "#353f60",
      "#3b4667",
      "#424d6d",
      "#495473",
      "#515c79",
    ],
    water: ["#3a4a78", "#33426e", "#2c3a63", "#263358", "#212d4f", "#1c2846"],
    waterLight: ["#8a98c8", "#dfe6ff"],
    cliff: ["#3b2a35", "#4a313b", "#5a3a43", "#6a454c"],
    house: ["#b8bccb", "#8e93a6"],
    roof: ["#1f3a35", "#28473f", "#5a2f35"],
    window: ["#ffd97a"],
    lamp: ["#ffd770", "#ffe9a0", "#fff8d8"],
    star: ["#ffffff", "#fff4d2"],
    lupine: ["#4a3f78", "#5d4f8e", "#7a4d74", "#8f5f88"],
    bark: ["#3a3238", "#4a4048", "#5a4e56"],
    blossom: ["#b9a6c4", "#cdb8d2", "#e0cbe0", "#f0e0ee"],
    petal: ["#c9b4d0", "#efe2f2"],
    grass: [
      "#16302f",
      "#1a3732",
      "#1f3e35",
      "#244638",
      "#2a4d3b",
      "#31553f",
      "#385d43",
      "#406547",
      "#496e4c",
      "#527650",
    ],
    road: ["#3a2c33", "#45333a", "#513b41", "#5d444a", "#694e53"],
    // The bright star turns gold at night: pale gold core, gold to amber rays.
    heroStar: ["#fff3c4", "#ffd66b", "#ffc94d"],
  },
  stars: 0.66,
  starBrightness: 1,
  shadow: 0.25,
  band: 0.2,
  glints: 0.35,
  glintSun: 0,
  beacon: 1,
};

function mapRamps(build: (name: RampName) => Ramp): Ramps {
  return {
    sky: build("sky"),
    cloud: build("cloud"),
    water: build("water"),
    waterLight: build("waterLight"),
    cliff: build("cliff"),
    house: build("house"),
    roof: build("roof"),
    window: build("window"),
    lamp: build("lamp"),
    star: build("star"),
    lupine: build("lupine"),
    bark: build("bark"),
    blossom: build("blossom"),
    petal: build("petal"),
    grass: build("grass"),
    road: build("road"),
    heroStar: build("heroStar"),
  };
}

function toPalette(spec: PaletteSpec): Palette {
  const { colors, ...lighting } = spec;
  return { ramps: mapRamps((name) => toRamp(colors[name])), ...lighting };
}

// [from hour, until hour, palette]: each palette holds unchanged over its
// span, and only the gaps between spans blend. Spans run in order from the
// first one; night runs past midnight, so its end is given as 24 + 3.75.
const TIME_SPANS: readonly (readonly [number, number, Palette])[] = [
  [4.75, 5.5, toPalette(DAWN)],
  [6.5, 9.5, toPalette(MORNING)],
  [10.5, 14, toPalette(NOON)],
  [15, 17.5, toPalette(DUSK)],
  [18.25, 22, toPalette(TWILIGHT)],
  [23.25, 27.75, toPalette(NIGHT)],
];
const DEFAULT_HOUR = 18.75;

function lerp(a: number, b: number, w: number): number {
  return a + (b - a) * w;
}

function blendPalettes(a: Palette, b: Palette, w: number): Palette {
  if (w <= 0) {
    return a;
  }
  if (w >= 1) {
    return b;
  }
  const ramps = mapRamps((name) =>
    a.ramps[name].map((color, i) => mix(color, b.ramps[name][i], w))
  );
  return {
    ramps,
    stars: lerp(a.stars, b.stars, w),
    starBrightness: lerp(a.starBrightness, b.starBrightness, w),
    shadow: lerp(a.shadow, b.shadow, w),
    band: lerp(a.band, b.band, w),
    glints: lerp(a.glints, b.glints, w),
    glintSun: lerp(a.glintSun, b.glintSun, w),
    beacon: lerp(a.beacon, b.beacon, w),
  };
}

function paletteAt(hour: number): Palette {
  const first = TIME_SPANS[0][0];
  // Shift early hours past 24 so every hour falls in [first, first + 24).
  const at = wrap(hour - first, 24) + first;
  for (let i = 0; i < TIME_SPANS.length; i++) {
    const [, until, palette] = TIME_SPANS[i];
    const isLast = i === TIME_SPANS.length - 1;
    const [nextFrom, , next] = TIME_SPANS[isLast ? 0 : i + 1];
    const blendEnd = isLast ? nextFrom + 24 : nextFrom;
    if (at <= until) {
      return palette;
    }
    if (at < blendEnd) {
      // Smoothstep eases the change in and out at both ends of the gap.
      return blendPalettes(palette, next, smoothstep(until, blendEnd, at));
    }
  }
  return TIME_SPANS[0][2];
}

const LIT_GRASS = 1;
const LIT_ROAD = 2;
const LIT_RAMP_NAMES: readonly RampName[] = ["grass", "grass", "road"];

// The gable end faces the viewer; roof slope and side wall recede right.
const HOUSE_SPRITE = [
  ".........cc...",
  "...rRRRRRRR...",
  "..rwrRRRRRRR..",
  ".rwwwrRRRRRRR.",
  "rwwwwwrRRRRRRR",
  "wwwwwwwSSSSSSS",
  "wwwkwwwSkSSkSS",
  "wwwwwwwSSSSSSS",
];

const COTTAGE_SPRITE = [".RRR.", "RRRRR", "wwwww", "wkwkw"];

const LIGHTHOUSE_SPRITE = [
  "..r..",
  ".rrr.",
  ".LLL.",
  "rrrrr",
  ".wwS.",
  ".rrr.",
  ".wwS.",
  ".wwS.",
  "wwwSS",
];

const COTTAGE_X = 292;

// [center x, depth below the near hill's top, spike count]
const LUPINE_PATCHES: readonly (readonly number[])[] = [
  [176, -6, 7],
  [228, 3, 9],
  [270, -10, 6],
  [318, 4, 8],
  [372, -4, 10],
  [404, 6, 7],
];

// [x0, y0, x1, y1, radius at start, radius at end]
const BRANCHES: readonly (readonly number[])[] = [
  [63, 126, 61, 96, 4, 3],
  [61, 97, 40, 77, 2.5, 1.5],
  [40, 77, 16, 63, 1.5, 0.7],
  [40, 77, 20, 88, 1.2, 0.5],
  [61, 96, 52, 67, 2.5, 1.5],
  [52, 67, 38, 42, 1.5, 0.7],
  [52, 67, 68, 41, 1.3, 0.6],
  [62, 99, 92, 79, 2.5, 1.5],
  [92, 79, 128, 68, 1.5, 0.6],
  [92, 79, 98, 55, 1.2, 0.5],
  [92, 79, 120, 89, 1, 0.5],
];

// [center x, center y, radius, depth]; depth 0 sits behind the branches.
const BLOSSOMS: readonly (readonly number[])[] = [
  [22, 62, 14.8, 0],
  [44, 41, 15.7, 0],
  [72, 35, 15.7, 0],
  [100, 51, 14.8, 0],
  [124, 67, 12.8, 0],
  [14, 81, 10.8, 0],
  [60, 58, 16.7, 0],
  [88, 68, 13.8, 0],
  [36, 79, 11.8, 0],
  [112, 84, 9.8, 0],
  [30, 60, 12.5, 0],
  [84, 48, 13.5, 0],
  [52, 50, 13, 0],
  [108, 70, 11.5, 0],
  [24, 90, 8.5, 0],
  [70, 70, 11, 0],
  [134, 82, 7.5, 0],
  [12, 65, 10.8, 1],
  [32, 51, 11.8, 1],
  [26, 72, 10.8, 1],
  [54, 30, 11.8, 1],
  [86, 28, 10.8, 1],
  [70, 49, 11.8, 1],
  [104, 42, 9.8, 1],
  [96, 65, 10.8, 1],
  [130, 74, 8.8, 1],
  [48, 67, 10.8, 1],
  [76, 79, 8.8, 1],
  [118, 56, 9.8, 1],
  [20, 88, 7.9, 1],
  [120, 89, 6.9, 1],
  [42, 58, 9.5, 1],
  [62, 40, 10, 1],
  [88, 54, 9.5, 1],
  [110, 74, 8.5, 1],
  [60, 74, 8.5, 1],
  [8, 74, 7.5, 1],
  [38, 90, 7, 1],
  [100, 86, 7, 1],
  [40, 34, 8.5, 1],
  [74, 26, 8, 1],
];

// The surf comes in once every this many seconds (a divisor of the loop)
// and runs this many scene rows up from the shore line.
const SURF_PERIOD = 10;
const SURF_REACH = 2;

const PETAL_COUNT = 60;
const PETAL_PERIODS = [20, 30, 30, 30, 60, 60];
// The pool for the darkest sky; each palette shows a share of it, and
// clouds and twinkling hide some of those at any moment.
const STAR_COUNT = 64;
const BRIGHT_STAR_COUNT = 12;
const STAR_FADE = 0.1;
// Stars show through cloud cover below this and hide behind anything denser.
const STAR_CLOUD_LIMIT = 0.35;
// Scene rows stars may occupy (the horizon is at row 56).
const STAR_TOP = 2;
const STAR_BOTTOM = 44;
// Stars stay hidden where the sky behind is lighter than this (0 to 1).
const STAR_SKY_LIMIT = 0.84;
// The bright evening star, on the output grid over open sea just left of
// the far headland, so its reflection has water below it; and
// its flare: once every period, at this many seconds in.
const BEACON_X = 500;
const BEACON_Y = 44;
const BEACON_FLARE_PERIOD = 12;
const BEACON_FLARE_AT = 7;
// Rows of its reflection on the sea, on the output grid.
const BEACON_TRAIL = 10;
const TWINKLE_STEP_SECONDS = 1;
const TWINKLE_STEPS = Math.round(LOOP_SECONDS / TWINKLE_STEP_SECONDS);
// Odds of brightness levels 0 (nearly gone) to 3 (brightest) for each step,
// and how far each level mixes the sky toward the star color.
const BRIGHT_STAR_ODDS = [0.04, 0.14, 0.4, 0.42];
const FAINT_STAR_ODDS = [0.35, 0.4, 0.25];
const BRIGHT_STAR_AMOUNTS = [0.2, 0.55, 0.85, 1];
const FAINT_STAR_AMOUNTS = [0, 0.75, 1];
const STAR_GLOW = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];
const SPARKLE_PERIODS = [2, 2.5, 3, 4, 5, 6];

// Cloud layers tile horizontally over more than the scene width, so no
// cloud repeats on screen, and drift `drift` px per loop (1.75 and 2.1 px/s).
// `cell` and `rows` size the large noise that decides where clouds are.
const CLOUD_LAYERS = [
  {
    tileWidth: 570,
    drift: 105,
    cell: 190,
    rows: 26,
    seed: 11,
    threshold: 0.745,
  },
  {
    tileWidth: 630,
    drift: 126,
    cell: 210,
    rows: 30,
    seed: 47,
    threshold: 0.705,
  },
];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// `period` wraps the lattice horizontally so the noise tiles seamlessly.
function valueNoise(x: number, y: number, seed: number, period = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  const x0 = period > 0 ? ((xi % period) + period) % period : xi;
  const x1 = period > 0 ? (x0 + 1) % period : xi + 1;
  const a = hash2(x0 + seed, yi);
  const b = hash2(x1 + seed, yi);
  const c = hash2(x0 + seed, yi + 1);
  const d = hash2(x1 + seed, yi + 1);
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

// Moves an ABGR color `amount` of the way toward `target`, channel by channel.
function mix(color: number, target: number, amount: number): number {
  const r = color & 0xff;
  const g = (color >> 8) & 0xff;
  const b = (color >> 16) & 0xff;
  const mr = Math.round(r + ((target & 0xff) - r) * amount);
  const mg = Math.round(g + (((target >> 8) & 0xff) - g) * amount);
  const mb = Math.round(b + (((target >> 16) & 0xff) - b) * amount);
  return (0xff000000 | (mb << 16) | (mg << 8) | mr) >>> 0;
}

// Perceived brightness of an ABGR color, 0 to 1.
function luminance(color: number): number {
  const r = color & 0xff;
  const g = (color >> 8) & 0xff;
  const b = (color >> 16) & 0xff;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const s = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return s * s * (3 - 2 * s);
}

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

function bayerFine(x: number, y: number): number {
  return (BAYER_8X8[(y & 7) * 8 + (x & 7)] + 0.5) / 64;
}

function ditherFine(ramp: Ramp, value: number, x: number, y: number): number {
  const max = ramp.length - 1;
  const v = clamp(value, 0, max);
  const base = Math.floor(v);
  return ramp[v - base > bayerFine(x, y) ? Math.min(base + 1, max) : base];
}

// Spreads a ramp over `steps` colors by blending neighboring entries.
function fineRamp(ramp: Ramp, steps: number): Ramp {
  return Array.from({ length: steps }, (_, i) => {
    const position = (i / (steps - 1)) * (ramp.length - 1);
    const base = Math.min(Math.floor(position), ramp.length - 2);
    return mix(ramp[base], ramp[base + 1], position - base);
  });
}

function bayer(x: number, y: number): number {
  return (BAYER_4X4[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
}

function dither(ramp: Ramp, value: number, x: number, y: number): number {
  const max = ramp.length - 1;
  const v = clamp(value, 0, max);
  const base = Math.floor(v);
  return ramp[v - base > bayer(x, y) ? Math.min(base + 1, max) : base];
}

function plot(pixels: Uint32Array, x: number, y: number, color: number): void {
  if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) {
    pixels[y * WIDTH + x] = color;
  }
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)];
}

function hillATop(x: number): number {
  return Math.round(
    81 + 3.5 * Math.sin(x * 0.017 + 0.8) + 1.5 * Math.sin(x * 0.047 + 2)
  );
}

function hillBTop(x: number): number {
  return Math.round(
    101 + 5 * Math.sin(x * 0.012 + 2.4) + 2.5 * Math.sin(x * 0.034 + 0.5)
  );
}

function hillCTop(x: number): number {
  const mound = 12 * Math.exp(-(((x - TRUNK_X) / 120) ** 2));
  return Math.round(137 - mound + 2 * Math.sin(x * 0.025 + 1));
}

function farHeadlandTop(x: number): number {
  if (x < 262) {
    return HEIGHT;
  }
  const plateau = Math.round(
    60 + 1.5 * Math.sin(x * 0.05) + Math.sin(x * 0.13 + 1)
  );
  if (x >= 284) {
    return plateau;
  }
  const s = (x - 262) / 22;
  return Math.round(FAR_WATER_Y + (plateau - FAR_WATER_Y) * s * (2 - s));
}

function roadCenter(y: number): number {
  return 340 - (y - 80) * 0.6 + 9 * Math.sin((y - 80) * 0.06);
}

function roadHalfWidth(y: number): number {
  return 0.4 + (y - 80) * 0.1;
}

function fbm(x: number, y: number, seed: number): number {
  return (
    0.55 * valueNoise(x, y, seed) +
    0.3 * valueNoise(x * 2.1, y * 2.1, seed + 31) +
    0.15 * valueNoise(x * 4.3, y * 4.3, seed + 57)
  );
}

interface GrassScale {
  cellX: number;
  cellY: number;
  amount: number;
}

// Farther grass gets smaller, fainter patches to read as distance.
const FAR_GRASS: GrassScale = { cellX: 10, cellY: 3, amount: 1.1 };
const MID_GRASS: GrassScale = { cellX: 24, cellY: 6, amount: 1.7 };
const NEAR_GRASS: GrassScale = { cellX: 44, cellY: 11, amount: 2.4 };
const MOTTLE_SEEDS = [101, 211, 307];

// 0 marks open sky; other ids are 1 + the index in RAMP_NAMES.
function rampId(name: RampName): number {
  return RAMP_NAMES.indexOf(name) + 1;
}

interface LandLayer {
  ramps: Uint8Array;
  values: Float32Array;
  water: Uint8Array;
  litIndices: Int32Array;
  litMaterials: Uint8Array;
  litBases: Float32Array;
  // Three independent patch patterns that the renderer cross-fades.
  mottles: Float32Array[];
  grain: Float32Array;
}

function buildLand(random: () => number): LandLayer {
  const ramps = new Uint8Array(WIDTH * HEIGHT);
  const values = new Float32Array(WIDTH * HEIGHT);
  const water = new Uint8Array(WIDTH * HEIGHT);
  const materials = new Uint8Array(WIDTH * HEIGHT);
  const bases = new Float32Array(WIDTH * HEIGHT);
  const mottles = MOTTLE_SEEDS.map(() => new Float32Array(WIDTH * HEIGHT));
  const grain = new Float32Array(WIDTH * HEIGHT);
  const inside = (x: number, y: number) =>
    x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT;
  const put = (
    x: number,
    y: number,
    ramp: RampName,
    value: number,
    isWater = false
  ) => {
    if (inside(x, y)) {
      const index = y * WIDTH + x;
      ramps[index] = rampId(ramp);
      values[index] = value;
      water[index] = isWater ? 1 : 0;
      materials[index] = 0;
    }
  };
  const putLit = (x: number, y: number, material: number, base: number) => {
    if (inside(x, y)) {
      const index = y * WIDTH + x;
      ramps[index] = rampId(LIT_RAMP_NAMES[material]);
      values[index] = base;
      water[index] = 0;
      materials[index] = material;
      bases[index] = base;
      for (const mottle of mottles) {
        mottle[index] = 0;
      }
      grain[index] = 0;
    }
  };
  const putGrass = (x: number, y: number, base: number, scale: GrassScale) => {
    if (!inside(x, y)) {
      return;
    }
    const detail =
      (valueNoise(x / 3, y / 1.6, 5) - 0.5) * 1.1 + (hash2(x, y) - 0.5) * 0.5;
    putLit(x, y, LIT_GRASS, base + detail);
    const index = y * WIDTH + x;
    MOTTLE_SEEDS.forEach((seed, k) => {
      const n = fbm(x / scale.cellX, y / scale.cellY, seed);
      mottles[k][index] = (n - 0.5) * 2 * scale.amount;
    });
    grain[index] = valueNoise(x / 2.5, y / 1.5, 61);
  };
  // Sprite keys map to [ramp, step]; an integer step picks that exact color.
  const putSprite = (
    sprite: readonly string[],
    left: number,
    top: number,
    colors: Record<string, readonly [RampName, number]>
  ) => {
    sprite.forEach((row, rowIndex) => {
      for (let col = 0; col < row.length; col++) {
        const color = colors[row[col]];
        if (color !== undefined) {
          put(left + col, top + rowIndex, color[0], color[1]);
        }
      }
    });
  };

  for (let y = HORIZON_Y; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const f = Math.min((y - HORIZON_Y) / 24, 1);
      const ripple = (hash2(x >> 3, y) - 0.5) * 1.3;
      put(x, y, "water", f * 5 + ripple, true);
    }
  }

  for (let x = 0; x < WIDTH; x++) {
    const farTop = farHeadlandTop(x);
    for (let y = farTop; y < FAR_WATER_Y; y++) {
      const strata = 0.7 * Math.sin(y * 1.4) + (hash2(x, y) - 0.5) * 0.8;
      if (y - farTop < 2 && x >= 276) {
        putGrass(x, y, 6.2 - (y - farTop) * 1.2, FAR_GRASS);
      } else {
        put(x, y, "cliff", 2.2 + strata);
      }
    }
    if (farTop < FAR_WATER_Y && hash2(x, 7) < 0.6) {
      put(x, FAR_WATER_Y, "waterLight", 0, true);
    }

    const topA = hillATop(x);
    for (let y = topA; y < HEIGHT; y++) {
      const depth = y - topA;
      if (depth < 2) {
        put(x, y, "cliff", 2.6 - depth * 1.2);
        continue;
      }
      putGrass(x, y, 6.6 - depth * 0.07, FAR_GRASS);
    }
    if (hash2(x, 3) < 0.45) {
      put(x, topA - 1, "waterLight", 0, true);
    }
  }

  const houseX = 352;
  putSprite(HOUSE_SPRITE, houseX, hillATop(houseX + 7) - 5, {
    c: ["cliff", 1],
    r: ["roof", 0],
    R: ["roof", 1],
    w: ["house", 0],
    S: ["house", 1],
    k: ["window", 0],
  });
  putSprite(COTTAGE_SPRITE, COTTAGE_X, hillATop(COTTAGE_X + 2) + 5, {
    R: ["roof", 2],
    w: ["house", 0],
    k: ["window", 0],
  });

  // Each hill's crest catches a little more light than the slope below,
  // which separates the layers without drawing an outline.
  for (let x = 0; x < WIDTH; x++) {
    const topB = hillBTop(x);
    for (let y = topB; y < HEIGHT; y++) {
      const depth = y - topB;
      const crest = depth < 3 ? 0.9 - depth * 0.3 : 0;
      putGrass(x, y, 5.6 - depth * 0.05 + crest, MID_GRASS);
    }
  }

  for (let y = 80; y < HEIGHT; y++) {
    const center = roadCenter(y);
    const half = roadHalfWidth(y);
    const left = center - half - (valueNoise(y / 4, 1, 77) - 0.3) * 1.6;
    const right = center + half + (valueNoise(y / 4, 1, 79) - 0.3) * 1.6;
    for (let x = Math.round(left); x <= Math.round(right); x++) {
      if (y < hillATop(x) + 2) {
        continue;
      }
      const edge = Math.abs(x - center) / Math.max(half, 0.5);
      putLit(x, y, LIT_ROAD, 2.6 - edge * 0.9 + (hash2(x, y) - 0.5) * 0.6);
    }
  }

  for (let x = 0; x < WIDTH; x++) {
    const topC = hillCTop(x);
    for (let y = topC; y < HEIGHT; y++) {
      const depth = y - topC;
      const crest = depth < 3 ? 0.9 - depth * 0.3 : 0;
      const shadow = ((x - 80) / 50) ** 2 + ((y - topC - 2) / 5) ** 2 < 1;
      const v = 5.4 - depth * 0.1 + crest - (shadow ? 2.2 : 0);
      putGrass(x, y, v, NEAR_GRASS);
    }
  }

  LUPINE_PATCHES.forEach(([cx, depth, count], patch) => {
    const tint = patch % 2 === 0 ? 0 : 2;
    for (let i = 0; i < count; i++) {
      const x = Math.round(cx + (random() - 0.5) * 18);
      const y = Math.max(
        Math.round(hillCTop(x) + depth + (random() - 0.5) * 5),
        hillBTop(x) + 3
      );
      const height = 2 + Math.floor(random() * 2);
      for (let row = 0; row < height; row++) {
        put(x, y - row, "lupine", tint + (row === height - 1 ? 1 : 0));
      }
    }
  });

  const lighthouseTop =
    farHeadlandTop(LIGHTHOUSE_X + 2) - LIGHTHOUSE_SPRITE.length;
  putSprite(LIGHTHOUSE_SPRITE, LIGHTHOUSE_X, lighthouseTop, {
    r: ["roof", 2],
    w: ["house", 0],
    S: ["house", 1],
    L: ["lamp", 1],
  });

  const lit: number[] = [];
  for (let i = 0; i < materials.length; i++) {
    if (materials[i] !== 0) {
      lit.push(i);
    }
  }
  const litIndices = Int32Array.from(lit);
  return {
    ramps,
    values,
    water,
    litIndices,
    litMaterials: Uint8Array.from(lit, (i) => materials[i]),
    litBases: Float32Array.from(lit, (i) => bases[i]),
    mottles: mottles.map((mottle) => Float32Array.from(lit, (i) => mottle[i])),
    grain: Float32Array.from(lit, (i) => grain[i]),
  };
}

interface PixelList {
  x: number[];
  y: number[];
  value: number[];
  weight: number[];
}

function createPixelList(): PixelList {
  return { x: [], y: [], value: [], weight: [] };
}

function swayWeight(x: number, y: number): number {
  return clamp((CROWN_BASE_Y - y + Math.abs(x - TRUNK_X) * 0.6) / 50, 0, 1);
}

function buildBranches(): PixelList {
  const list = createPixelList();
  const seen = new Set<number>();
  for (const [x0, y0, x1, y1, r0, r1] of BRANCHES) {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(length * 2);
    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const cx = x0 + (x1 - x0) * s;
      const cy = y0 + (y1 - y0) * s;
      const r = r0 + (r1 - r0) * s;
      const reach = Math.ceil(r);
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const x = Math.round(cx + dx);
          const y = Math.round(cy + dy);
          const key = y * WIDTH + x;
          if (Math.hypot(x - cx, y - cy) > r + 0.2 || seen.has(key)) {
            continue;
          }
          seen.add(key);
          const side = (x - cx) / Math.max(r, 1);
          const v = 1.2 - side * 1.1 + (hash2(x, y * 3) - 0.5) * 0.7;
          list.x.push(x);
          list.y.push(y);
          list.value.push(v);
          list.weight.push(swayWeight(x, y));
        }
      }
    }
  }
  return list;
}

interface Blossom {
  cx: number;
  cy: number;
  weight: number;
  pixels: PixelList;
  // Resolved from `pixels.value` whenever the palette changes.
  colors: Uint32Array;
}

function buildBlossom(
  cx: number,
  cy: number,
  radius: number,
  depth: number,
  random: () => number
): Blossom {
  const pixels = createPixelList();
  const phaseA = random() * TAU;
  const phaseB = random() * TAU;
  const reach = Math.ceil(radius * 1.3);
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      const distance = Math.hypot(dx, dy * 1.15);
      const angle = Math.atan2(dy, dx);
      const edge =
        radius *
        (1 +
          0.14 * Math.sin(3 * angle + phaseA) +
          0.1 * Math.sin(5 * angle + phaseB));
      if (
        distance > edge ||
        (distance > edge - 1.5 && hash2(x * 3 + depth, y * 7) < 0.45)
      ) {
        continue;
      }
      const light = (-dx * 0.5 - dy * 0.85) / radius;
      const clump = valueNoise(x / 3, y / 3, 17 + depth) - 0.5;
      const rim = distance > edge - 2 && dy > 0 ? 0.6 : 0;
      const v = 1.7 + light * 1.2 + clump * 1.8 - rim - (depth === 0 ? 0.8 : 0);
      pixels.x.push(dx);
      pixels.y.push(dy);
      pixels.value.push(v);
      pixels.weight.push(0);
    }
  }
  return {
    cx,
    cy,
    weight: Math.max(swayWeight(cx, cy), 0.4),
    pixels,
    colors: new Uint32Array(pixels.x.length),
  };
}

function swayX(weight: number, x: number, t: number): number {
  const gust =
    Math.sin((TAU * t) / 6 - x * 0.045) +
    0.35 * Math.sin((TAU * t) / 4 + x * 0.02);
  return Math.round(weight * (1 + 0.7 * gust));
}

function swayY(weight: number, x: number, t: number): number {
  return Math.round(weight * 0.7 * Math.sin((TAU * t) / 6 + x * 0.06));
}

// How far a part of the tree moves when the crown is pushed `push` scene
// pixels: the whole crown goes the same way, the outer twigs furthest.
function pushed(push: number, weight: number): number {
  return Math.round(push * weight);
}

// A noise field that tiles horizontally and drifts right by `drift` px per
// loop. The drift is shorter than the tile, so a plain shift would not come
// back to the start at 60 s; instead the field cross-fades over the loop
// from its values at x to its values at x + drift, which is exactly where
// the start picture has moved to. Values are stored around their mean so
// the fade can keep the contrast steady.
interface DriftField {
  width: number;
  drift: number;
  mean: number;
  values: Float32Array;
}

function toDriftField(
  raw: Float32Array,
  width: number,
  drift: number
): DriftField {
  let sum = 0;
  for (const value of raw) {
    sum += value;
  }
  const mean = sum / raw.length;
  return {
    width,
    drift,
    mean,
    values: raw.map((value) => value - mean),
  };
}

// Per-frame lookup for a drift field: which tile columns to blend for each
// scene column, and how much of each.
interface DriftFrame {
  from: Int32Array;
  to: Int32Array;
  fromWeight: number;
  toWeight: number;
}

function createDriftFrame(): DriftFrame {
  return {
    from: new Int32Array(WIDTH),
    to: new Int32Array(WIDTH),
    fromWeight: 1,
    toWeight: 0,
  };
}

function updateDriftFrame(
  frame: DriftFrame,
  field: DriftField,
  progress: number
): void {
  const offset = Math.floor(progress * field.drift);
  for (let x = 0; x < WIDTH; x++) {
    frame.from[x] = wrap(x - offset, field.width);
    frame.to[x] = wrap(x - offset + field.drift, field.width);
  }
  // Two independent samples averaged lose contrast; dividing by the length
  // of the weight vector restores it so cover stays even mid-loop.
  const norm = Math.hypot(1 - progress, progress);
  frame.fromWeight = (1 - progress) / norm;
  frame.toWeight = progress / norm;
}

function sampleDrift(
  field: DriftField,
  frame: DriftFrame,
  x: number,
  y: number
): number {
  const row = y * field.width;
  return (
    field.mean +
    frame.fromWeight * field.values[row + frame.from[x]] +
    frame.toWeight * field.values[row + frame.to[x]]
  );
}

interface CloudLayer {
  threshold: number;
  density: DriftField;
  // Density below minus density above: positive on a cloud's sunlit top.
  rise: DriftField;
}

// Clouds have no hard edge: cover rises smoothly from well below the
// threshold, so the fringe dissolves into the sky through the dither.
const CLOUD_FRINGE_BELOW = 0.08;
const CLOUD_FRINGE_ABOVE = 0.08;

function buildCloudLayer(layer: (typeof CLOUD_LAYERS)[number]): CloudLayer {
  const { tileWidth, cell, rows, seed } = layer;
  const cells = tileWidth / cell;
  const density = new Float32Array(tileWidth * HORIZON_Y);
  for (let y = 0; y < HORIZON_Y; y++) {
    // Thin the clouds out toward the zenith and the horizon.
    const band = Math.sin(Math.PI * clamp(y / HORIZON_Y + 0.1, 0, 1)) * 0.18;
    for (let x = 0; x < tileWidth; x++) {
      // Large, wide noise places a few long cloud banks; the finer layers
      // only shape their insides and ragged, brush-like edges.
      const u = x / cell;
      const v = y / rows;
      const n =
        0.55 * valueNoise(u, v, seed, cells) +
        0.25 * valueNoise(u * 2, v * 2, seed + 7, cells * 2) +
        0.13 * valueNoise(u * 5, v * 4, seed + 13, cells * 5) +
        0.07 * valueNoise(u * 15, v * 9, seed + 19, cells * 15);
      density[y * tileWidth + x] = n + band - 0.09;
    }
  }
  const at = (x: number, y: number) =>
    density[clamp(y, 0, HORIZON_Y - 1) * tileWidth + x];
  const rise = new Float32Array(tileWidth * HORIZON_Y);
  for (let y = 0; y < HORIZON_Y; y++) {
    for (let x = 0; x < tileWidth; x++) {
      rise[y * tileWidth + x] = at(x, y + 2) - at(x, y - 2);
    }
  }
  return {
    threshold: layer.threshold,
    density: toDriftField(density, tileWidth, layer.drift),
    rise: toDriftField(rise, tileWidth, layer.drift),
  };
}

// Soft dark patches that drift over the hills like cloud shadows: a few
// large ones, matching the few large clouds overhead.
function buildShadowField(): DriftField {
  const cell = 180;
  const cells = SHADOW_TILE_WIDTH / cell;
  const raw = new Float32Array(SHADOW_TILE_WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < SHADOW_TILE_WIDTH; x++) {
      raw[y * SHADOW_TILE_WIDTH + x] =
        0.7 * valueNoise(x / cell, y / 40, 301, cells) +
        0.3 * valueNoise(x / (cell / 3), y / 16, 307, cells * 3);
    }
  }
  return toDriftField(raw, SHADOW_TILE_WIDTH, SHADOW_DRIFT);
}
const SHADOW_EDGES = [0.6, 0.74] as const;

/** A petal shaken loose from the crown, in scene coordinates. */
export interface LoosePetal {
  x: number;
  y: number;
  /** Which way it faces: above 0.3 flat, below -0.3 on edge. */
  flip: number;
}

/** What shaking the crown adds to a frame. */
export interface Shaking {
  /** How far the crown is pushed out of place, in scene pixels. */
  pushX: number;
  pushY: number;
  petals: readonly LoosePetal[];
}

interface Petal {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  period: number;
  phase: number;
  swayCycles: number;
  swayPhase: number;
  flipCycles: number;
}

// A sparkle on the sea, on the output grid.
interface Glint {
  x: number;
  y: number;
  length: number;
  period: number;
  phase: number;
  // 0 at the horizon to 1 at the near shore.
  depth: number;
  // The sparkle shows once the palette's `glints` share rises above this.
  threshold: number;
}

// Sparkles flash up quickly and die away; most of each period stays dark.
const GLINT_COUNT = 160;
const GLINT_RISE_SECONDS = 0.15;
const GLINT_FADE_SECONDS = 0.45;

interface Blade {
  x: number;
  y: number;
  height: number;
  base: number;
}

interface Star {
  x: number;
  y: number;
  bright: boolean;
  warm: boolean;
  levels: Uint8Array;
  // The star shows once the palette's `stars` share rises above this.
  threshold: number;
}

// Twinkling is a fixed random sequence of brightness levels per star; the
// sequence spans exactly one loop so it wraps without a jump.
function buildTwinkle(
  odds: readonly number[],
  random: () => number
): Uint8Array {
  const levels = new Uint8Array(TWINKLE_STEPS);
  let previous = odds.length - 1;
  for (let i = 0; i < TWINKLE_STEPS; i++) {
    // Holding the previous level now and then keeps it from looking like
    // a blinking light.
    if (i > 0 && random() < 0.35) {
      levels[i] = previous;
      continue;
    }
    let roll = random();
    let level = 0;
    while (level < odds.length - 1 && roll >= odds[level]) {
      roll -= odds[level];
      level++;
    }
    levels[i] = level;
    previous = level;
  }
  return levels;
}

/**
 * Returns a renderer that paints the frame at `t` seconds, under the sky of
 * the local `hour` (0 to 24), into an 840x300 RGBA pixel buffer: the 420x150
 * scene doubled, with stars drawn at full resolution. For a fixed hour the
 * scene repeats every 60 seconds. `shaking` moves the crown and adds
 * the petals it shook loose.
 */
export function createSakuraRenderer(): (
  output: Uint32Array,
  t: number,
  hour: number,
  shaking?: Shaking
) => void {
  const random = mulberry32(0x5a4b0e);
  const land = buildLand(random);
  const shadowField = buildShadowField();
  const shadowFrame = createDriftFrame();
  const bandLut = new Float32Array(WIDTH + Math.ceil(HEIGHT * 1.6) + 1);
  const gustLut = new Float32Array(WIDTH + HEIGHT * 2);
  const branches = buildBranches();
  const branchColors = new Uint32Array(branches.x.length);
  const blossoms = BLOSSOMS.map(([cx, cy, r, depth]) =>
    buildBlossom(cx, cy, r, depth, random)
  );
  const backBlossoms = blossoms.filter((_, i) => BLOSSOMS[i][3] === 0);
  const frontBlossoms = blossoms.filter((_, i) => BLOSSOMS[i][3] === 1);

  const landPixels = new Uint32Array(WIDTH * HEIGHT);
  const skyBase = new Uint32Array(WIDTH * HORIZON_Y);
  const waterId = rampId("water");
  let cloudFine: Ramp = [];
  let palette = paletteAt(DEFAULT_HOUR);
  let litRamps: readonly Ramp[] = [];
  let paletteMinute = Number.NaN;

  // Re-resolves every stored ramp position into a color; runs only when the
  // minute of the hour changes, not every frame.
  const applyHour = (hour: number) => {
    const minute = Math.round(wrap(hour, 24) * 60);
    if (minute === paletteMinute) {
      return;
    }
    paletteMinute = minute;
    palette = paletteAt(minute / 60);
    const rampList = RAMP_NAMES.map((name) => palette.ramps[name]);
    litRamps = LIT_RAMP_NAMES.map((name) => palette.ramps[name]);
    for (let i = 0; i < landPixels.length; i++) {
      const id = land.ramps[i];
      landPixels[i] =
        id === 0
          ? 0
          : dither(
              rampList[id - 1],
              land.values[i],
              i % WIDTH,
              (i / WIDTH) | 0
            );
    }
    // Sky, clouds and sea keep the scene's pixel size, like the rest of the
    // picture, but take their colors from finer ramps through an 8x8 dither,
    // so their gradients have no visible bands.
    const { sky } = palette.ramps;
    const skyFine = fineRamp(sky, SKY_STEPS);
    cloudFine = fineRamp(palette.ramps.cloud, CLOUD_STEPS);
    for (let y = 0; y < HORIZON_Y; y++) {
      const v = (y / (HORIZON_Y - 1)) * (SKY_STEPS - 1);
      for (let x = 0; x < WIDTH; x++) {
        skyBase[y * WIDTH + x] = ditherFine(skyFine, v, x, y);
      }
    }
    // The far sea mirrors the sky just above the horizon, so the sea ramp
    // starts from the sky's bottom color and deepens toward the shore; the
    // horizon then shows as a faint change rather than a line.
    const waterFine = fineRamp(
      [sky[sky.length - 1], ...palette.ramps.water],
      WATER_STEPS
    );
    for (let y = HORIZON_Y; y < HEIGHT; y++) {
      const depth = clamp((y - HORIZON_Y + 0.5) / WATER_DEEP_ROWS, 0, 1);
      // Ripples fade out toward the horizon, where distance flattens them.
      const rippleAmount = WATER_RIPPLE * smoothstep(0, 0.4, depth);
      for (let x = 0; x < WIDTH; x++) {
        const index = y * WIDTH + x;
        if (land.ramps[index] !== waterId) {
          continue;
        }
        const ripple = (valueNoise(x / 14, y / 0.8, 41) - 0.5) * 2;
        landPixels[index] = ditherFine(
          waterFine,
          depth * (WATER_STEPS - 1) + ripple * rippleAmount,
          x,
          y
        );
      }
    }
    for (let i = 0; i < branches.x.length; i++) {
      const x = branches.x[i];
      const y = branches.y[i];
      branchColors[i] = dither(palette.ramps.bark, branches.value[i], x, y);
    }
    for (const blossom of blossoms) {
      const { pixels, colors } = blossom;
      for (let i = 0; i < pixels.x.length; i++) {
        const x = blossom.cx + pixels.x[i];
        const y = blossom.cy + pixels.y[i];
        colors[i] = dither(palette.ramps.blossom, pixels.value[i], x, y);
      }
    }
  };
  applyHour(DEFAULT_HOUR);
  const cloudLayers = CLOUD_LAYERS.map(buildCloudLayer);
  const cloudFrames = cloudLayers.map(createDriftFrame);
  const setCloudProgress = (progress: number) => {
    cloudLayers.forEach((layer, i) =>
      updateDriftFrame(cloudFrames[i], layer.density, progress)
    );
  };

  // Sparkles crowd toward the horizon and grow longer and sparser toward the
  // shore; none sit right under the horizon, so it never reads as a line.
  const isOpenWater = (x: number, y: number) =>
    land.ramps[
      Math.floor(y / OUTPUT_SCALE) * WIDTH + Math.floor(x / OUTPUT_SCALE)
    ] === waterId;
  const glintRandom = mulberry32(0x91a7);
  const glints: Glint[] = [];
  const skyRows = HORIZON_Y * OUTPUT_SCALE;
  const deepRows = WATER_DEEP_ROWS * OUTPUT_SCALE;
  for (let attempt = 0; glints.length < GLINT_COUNT && attempt < 5000; ) {
    attempt++;
    const depth = glintRandom() ** 1.6;
    const y = skyRows + 3 + Math.floor(depth * (deepRows + 16));
    const length = 1 + Math.floor(glintRandom() * (1 + depth * 2.5));
    const x = Math.floor(glintRandom() * (OUTPUT_WIDTH - length));
    if (!isOpenWater(x, y) || !isOpenWater(x + length - 1, y)) {
      continue;
    }
    glints.push({
      x,
      y,
      length,
      period: pick(SPARKLE_PERIODS, glintRandom),
      phase: glintRandom(),
      depth: clamp((y - skyRows) / deepRows, 0, 1),
      threshold: glintRandom(),
    });
  }

  const blades: Blade[] = [];
  for (let x = 0; x < WIDTH; x += 1 + Math.floor(random() * 2)) {
    blades.push({
      x,
      y: hillCTop(x) + Math.floor(random() * 2),
      height: 2 + Math.floor(random() * 4),
      base: random() < 0.3 ? 3.6 : 6.6,
    });
  }
  for (let i = 0; i < 90; i++) {
    const x = Math.floor(random() * WIDTH);
    blades.push({
      x,
      y: hillCTop(x) + 4 + Math.floor(random() * (HEIGHT - hillCTop(x))),
      height: 1 + Math.floor(random() * 3),
      base: random() < 0.5 ? 6 : 3.2,
    });
  }

  const petals: Petal[] = [];
  for (let i = 0; i < PETAL_COUNT; i++) {
    const [cx, cy, r] = BLOSSOMS[Math.floor(random() * BLOSSOMS.length)];
    const x0 = cx + (random() - 0.5) * r;
    const y0 = cy + (random() - 0.5) * r;
    petals.push({
      x0,
      y0,
      dx: WIDTH + 20 - x0 + random() * 40,
      dy: 30 + random() * 100,
      period: pick(PETAL_PERIODS, random),
      phase: random(),
      swayCycles: 2 + Math.floor(random() * 3),
      swayPhase: random() * TAU,
      flipCycles: 5 + Math.floor(random() * 5),
    });
  }

  const drawBlossom = (
    pixels: Uint32Array,
    blossom: Blossom,
    t: number,
    pushX: number,
    pushY: number
  ) => {
    const { weight, cx } = blossom;
    const ox = cx + swayX(weight, cx, t) + pushed(pushX, weight);
    const oy = blossom.cy + swayY(weight, cx, t) + pushed(pushY, weight);
    const list = blossom.pixels;
    for (let i = 0; i < list.x.length; i++) {
      plot(pixels, ox + list.x[i], oy + list.y[i], blossom.colors[i]);
    }
  };

  // Cover (0 clear to 1) and ramp position of one cloud layer at a sky
  // pixel for the current cloud frames.
  const cloudCover = (layer: number, x: number, y: number): number => {
    const { threshold, density } = cloudLayers[layer];
    const d = sampleDrift(density, cloudFrames[layer], x, y);
    return smoothstep(
      threshold - CLOUD_FRINGE_BELOW,
      threshold + CLOUD_FRINGE_ABOVE,
      d
    );
  };
  const cloudShade = (layer: number, x: number, y: number): number => {
    const { threshold, density, rise } = cloudLayers[layer];
    const frame = cloudFrames[layer];
    const d = sampleDrift(density, frame, x, y);
    // A cloud's upper side faces the sky light; its underside falls into
    // soft shade. The far layer sits a little deeper in shade.
    return (
      3 +
      (d - threshold) * 16 +
      sampleDrift(rise, frame, x, y) * 12 +
      (y / HORIZON_Y) * 1.6 -
      (layer === 0 ? 0.5 : 0)
    );
  };

  // Combined cover of both layers at a sky pixel, 0 (clear) to 1.
  const cloudCoverAt = (x: number, y: number): number =>
    1 - (1 - cloudCover(0, x, y)) * (1 - cloudCover(1, x, y));

  // Stars spread over most of the sky height, so they do not line up in a
  // band; rows 16 to 44 stay on screen even when wide viewports crop the
  // canvas, and stars thin out toward the bright horizon. Each goes where
  // the sky is clear for at least part of the loop; the drifting clouds then
  // hide and reveal different ones over time.
  const clearSamples = Array.from({ length: 20 }, (_, i) => i / 20);
  const clearShare = (x: number, y: number) =>
    clearSamples.filter((progress) => {
      setCloudProgress(progress);
      return cloudCoverAt(x, y) < STAR_CLOUD_LIMIT;
    }).length / clearSamples.length;
  const stars: Star[] = [];
  for (let attempt = 0; stars.length < STAR_COUNT && attempt < 6000; ) {
    attempt++;
    const x = 4 + Math.floor(random() * (WIDTH - 8));
    // A slight lean toward lower rows keeps most stars below the band that
    // wide viewports crop off the top.
    const y =
      STAR_TOP + Math.floor(random() ** 0.6 * (STAR_BOTTOM - STAR_TOP + 1));
    // Keep clear of the blossom crown, which would hide the star.
    if (x < 148 && y > 12) {
      continue;
    }
    if (random() > 1 - smoothstep(38, STAR_BOTTOM + 2, y)) {
      continue;
    }
    // Spacing keeps stars apart, and no two share nearly the same height
    // close by, so they never form a row.
    const crowded = stars.some((star) => {
      const dx = Math.abs(star.x - x * OUTPUT_SCALE) / OUTPUT_SCALE;
      const dy = Math.abs(star.y - y * OUTPUT_SCALE) / OUTPUT_SCALE;
      return Math.hypot(dx, dy) < 9 || (dy < 2 && dx < 50);
    });
    if (crowded || clearShare(x, y) < 0.3) {
      continue;
    }
    // Stars live on the doubled output grid; a hashed sub-pixel offset keeps
    // them from all sitting on even pixels.
    const bright = stars.length < BRIGHT_STAR_COUNT;
    stars.push({
      x: x * OUTPUT_SCALE + (hash2(x, y) < 0.5 ? 0 : 1),
      y: y * OUTPUT_SCALE + (hash2(y, x) < 0.5 ? 0 : 1),
      bright,
      warm: random() < 0.4,
      levels: buildTwinkle(bright ? BRIGHT_STAR_ODDS : FAINT_STAR_ODDS, random),
      threshold: random(),
    });
  }

  const scene = new Uint32Array(WIDTH * HEIGHT);
  // This frame's sky-with-clouds color and cloud cover per sky pixel.
  const skyColors = new Uint32Array(WIDTH * HORIZON_Y);
  const skyCover = new Float32Array(WIDTH * HORIZON_Y);

  // Brightens one output pixel toward `tint` where the scene still shows the
  // sky pass (so the tree and petals stay in front) and the cloud there is
  // no more than a thin fringe, which dims the star a little.
  const lightStar = (
    output: Uint32Array,
    x: number,
    y: number,
    tint: number,
    amount: number
  ) => {
    if (x < 0 || x >= OUTPUT_WIDTH || y < 0 || y >= OUTPUT_HEIGHT) {
      return;
    }
    const sceneIndex =
      Math.floor(y / OUTPUT_SCALE) * WIDTH + Math.floor(x / OUTPUT_SCALE);
    if (
      sceneIndex >= skyCover.length ||
      scene[sceneIndex] !== skyColors[sceneIndex] ||
      skyCover[sceneIndex] >= STAR_CLOUD_LIMIT
    ) {
      return;
    }
    const index = y * OUTPUT_WIDTH + x;
    const veiled = amount * (1 - skyCover[sceneIndex]);
    output[index] = mix(output[index], tint, veiled);
  };

  // Each sparkle flashes up in a moment and dies away, once per period; its
  // center turns near white at the peak, and only the brightest moments add
  // a pixel to each side.
  const drawGlints = (
    output: Uint32Array,
    time: number,
    isUntouchedWater: (sceneIndex: number) => boolean
  ) => {
    const { glints: shown, glintSun } = palette;
    const [dim, bright] = palette.ramps.waterLight;
    const light = (x: number, y: number, color: number, amount: number) => {
      if (x < 0 || x >= OUTPUT_WIDTH) {
        return;
      }
      const sceneIndex =
        Math.floor(y / OUTPUT_SCALE) * WIDTH + Math.floor(x / OUTPUT_SCALE);
      if (isUntouchedWater(sceneIndex)) {
        const index = y * OUTPUT_WIDTH + x;
        output[index] = mix(output[index], color, amount);
      }
    };
    for (const glint of glints) {
      if (glint.threshold >= shown) {
        continue;
      }
      const since = ((time / glint.period + glint.phase) % 1) * glint.period;
      const flash =
        since < GLINT_RISE_SECONDS
          ? since / GLINT_RISE_SECONDS
          : (1 -
              clamp((since - GLINT_RISE_SECONDS) / GLINT_FADE_SECONDS, 0, 1)) **
            2;
      if (flash <= 0) {
        continue;
      }
      // With the sun low, sparkles gather in the band just below the
      // horizon; right at the horizon they stay faint so it does not read
      // as a line.
      const sunBand = 1 - glintSun * smoothstep(0.25, 0.6, glint.depth);
      const strength = flash * sunBand * smoothstep(0.02, 0.12, glint.depth);
      const color = mix(dim, bright, flash);
      for (let i = 0; i < glint.length; i++) {
        light(glint.x + i, glint.y, color, strength);
      }
      if (flash > 0.8) {
        light(glint.x - 1, glint.y, color, strength * 0.5);
        light(glint.x + glint.length, glint.y, color, strength * 0.5);
      }
    }
  };

  // The bright evening star. Its glow and rays breathe on two slow waves,
  // and once per flare period the rays reach further for a moment. The core
  // stays lit; cloud only dims it, and the tree and petals stay in front.
  const drawBeacon = (
    output: Uint32Array,
    time: number,
    isUntouchedWater: (sceneIndex: number) => boolean
  ) => {
    const { beacon } = palette;
    if (beacon <= 0.01) {
      return;
    }
    const pulse =
      0.5 +
      0.25 * Math.sin((TAU * time) / 4) +
      0.25 * Math.sin((TAU * time) / 6 + 1);
    const since = wrap(time - BEACON_FLARE_AT, BEACON_FLARE_PERIOD);
    const flare =
      since < 0.25 ? since / 0.25 : clamp(1 - (since - 0.25) / 0.95, 0, 1) ** 2;
    // A lighter sky shows a smaller star with shorter rays.
    const reach = 0.5 + 0.5 * beacon;
    const [coreColor, rayNear, rayTip] = palette.ramps.heroStar;
    const white = palette.ramps.star[0];
    // At the flare the core goes nearly white and the ray roots brighten.
    const core = mix(coreColor, white, 0.8 * flare);
    const rayRoot = mix(rayNear, white, 0.35 * flare);
    // The glow uses the paler gold so faint edges do not turn muddy.
    const glowColor = mix(rayNear, coreColor, 0.5);
    const light = (x: number, y: number, color: number, amount: number) => {
      const sceneIndex =
        Math.floor(y / OUTPUT_SCALE) * WIDTH + Math.floor(x / OUTPUT_SCALE);
      if (scene[sceneIndex] !== skyColors[sceneIndex]) {
        return;
      }
      const veil = 1 - 0.8 * skyCover[sceneIndex];
      const index = y * OUTPUT_WIDTH + x;
      output[index] = mix(output[index], color, clamp(amount * veil, 0, 1));
    };
    const cx = BEACON_X;
    const cy = BEACON_Y;
    // Glow in three soft steps, kept modest so the core stays the focus.
    const glowStrength = (0.3 + 0.25 * pulse + 0.2 * flare) * beacon;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const falloff = 1 - Math.hypot(dx, dy) / (4.5 * reach + 0.5);
        if (falloff > 0) {
          const steps = Math.round(falloff * falloff * 3) / 3;
          light(cx + dx, cy + dy, glowColor, steps * glowStrength);
        }
      }
    }
    const rayStrength = (0.55 + 0.25 * pulse + 0.2 * flare) * beacon + 0.2;
    const straight = Math.round((4 + 2 * pulse + 2.5 * flare) * reach);
    const diagonal = Math.round((1.5 + 0.5 * pulse + 1.5 * flare) * reach);
    for (const [dx, dy, length] of [
      [1, 0, straight],
      [-1, 0, straight],
      [0, 1, straight],
      [0, -1, straight],
      [1, 1, diagonal],
      [1, -1, diagonal],
      [-1, 1, diagonal],
      [-1, -1, diagonal],
    ]) {
      for (let k = 2; k <= length + 1; k++) {
        const fade = 1 - (k - 1) / (length + 1);
        const color = mix(rayTip, rayRoot, fade);
        light(cx + dx * k, cy + dy * k, color, fade * rayStrength);
      }
    }
    // A 3x3 core, softer at the corners, that never goes out.
    const coreStrength = clamp(0.55 + 0.6 * beacon, 0, 1);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const corner =
          dx !== 0 && dy !== 0 ? 0.6 : dx !== 0 || dy !== 0 ? 0.85 : 1;
        light(cx + dx, cy + dy, core, coreStrength * corner);
      }
    }

    // Its broken, wavering reflection on the sea, only once it is near
    // full night.
    const shimmer = smoothstep(0.6, 1, beacon);
    if (shimmer <= 0) {
      return;
    }
    const top = HORIZON_Y * OUTPUT_SCALE + 2;
    for (let r = 0; r < BEACON_TRAIL; r++) {
      if (Math.sin(TAU * (time / 3) + r * 0.9) < -0.3) {
        continue;
      }
      const sway = Math.round(0.6 * Math.sin(TAU * (time / 4) + r * 0.7));
      const amount =
        shimmer * 0.6 * (1 - r / BEACON_TRAIL) * (0.7 + 0.3 * pulse);
      for (const x of [cx + sway, cx + 1 + sway]) {
        const y = top + r;
        const sceneIndex =
          Math.floor(y / OUTPUT_SCALE) * WIDTH + Math.floor(x / OUTPUT_SCALE);
        if (isUntouchedWater(sceneIndex)) {
          const index = y * OUTPUT_WIDTH + x;
          output[index] = mix(output[index], rayNear, amount);
        }
      }
    }
  };

  const drawStars = (output: Uint32Array, time: number) => {
    // Brightness eases from one step's level to the next instead of jumping.
    const position = (time / LOOP_SECONDS) * TWINKLE_STEPS;
    const step = Math.floor(position) % TWINKLE_STEPS;
    const next = (step + 1) % TWINKLE_STEPS;
    const ease = smoothstep(0, 1, position - Math.floor(position));
    const { stars: shown, starBrightness } = palette;
    for (const star of stars) {
      // As the sky darkens, stars with ever higher thresholds come out, each
      // fading in over a short stretch rather than switching on.
      const emerge = clamp((shown - star.threshold) / STAR_FADE, 0, 1);
      if (emerge === 0) {
        continue;
      }
      // Stars near the bright horizon stay dim, as in a real sky; where the
      // sky behind is too light (an orange band at dusk), they do not show.
      const sceneIndex =
        Math.floor(star.y / OUTPUT_SCALE) * WIDTH +
        Math.floor(star.x / OUTPUT_SCALE);
      if (luminance(skyBase[sceneIndex]) > STAR_SKY_LIMIT) {
        continue;
      }
      const sceneY = star.y / OUTPUT_SCALE;
      const horizonFade = 1 - 0.5 * smoothstep(30, STAR_BOTTOM, sceneY);
      const strength = emerge * starBrightness * horizonFade;
      const amounts = star.bright ? BRIGHT_STAR_AMOUNTS : FAINT_STAR_AMOUNTS;
      const amount =
        amounts[star.levels[step]] +
        (amounts[star.levels[next]] - amounts[star.levels[step]]) * ease;
      const tint = palette.ramps.star[star.warm ? 1 : 0];
      if (amount > 0) {
        lightStar(output, star.x, star.y, tint, amount * strength);
      }
      // A soft glow appears only near a bright star's brightest moments.
      const glow = star.bright ? 0.35 * clamp((amount - 0.8) / 0.2, 0, 1) : 0;
      if (glow > 0) {
        for (const [dx, dy] of STAR_GLOW) {
          lightStar(output, star.x + dx, star.y + dy, tint, glow * strength);
        }
      }
    }
  };

  return (output, t, hour, shaking) => {
    const pushX = shaking?.pushX ?? 0;
    const pushY = shaking?.pushY ?? 0;
    applyHour(hour);
    const time = ((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
    const progress = time / LOOP_SECONDS;
    const pixels = scene;
    pixels.set(landPixels);

    // Mixes the sky toward each layer's cloud color in sixteenth steps; the
    // dither decides the step per pixel, so thin fringes break up into the
    // sky instead of ending at a line.
    setCloudProgress(progress);
    const cloudScale = (CLOUD_STEPS - 1) / (palette.ramps.cloud.length - 1);
    for (let y = 0; y < HORIZON_Y; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const index = y * WIDTH + x;
        if (landPixels[index] !== 0) {
          continue;
        }
        let color = skyBase[index];
        let clear = 1;
        for (let layer = 0; layer < cloudLayers.length; layer++) {
          const cover = cloudCover(layer, x, y);
          clear *= 1 - cover;
          const steps = Math.min(
            CLOUD_MIX_STEPS,
            Math.floor(cover * CLOUD_MIX_STEPS + bayerFine(x + 3, y + 5))
          );
          if (steps > 0) {
            const shade = cloudShade(layer, x, y) * cloudScale;
            const cloud = ditherFine(cloudFine, shade, x, y);
            color = mix(color, cloud, steps / CLOUD_MIX_STEPS);
          }
        }
        pixels[index] = color;
        skyColors[index] = color;
        skyCover[index] = 1 - clear;
      }
    }

    // Light bands slide along the diagonal by one span per loop.
    const { band } = palette;
    for (let s = 0; s < bandLut.length; s++) {
      const wave = Math.sin(TAU * (s / LIGHT_BAND_SPAN - progress));
      bandLut[s] = band * (wave > 0 ? 1.3 * wave * wave : 0.35 * wave);
    }
    // Gusts comb the grass three times per loop, brightening blade tips.
    for (let g = 0; g < gustLut.length; g++) {
      const wave = Math.sin(TAU * (g / GUST_SPAN - 3 * progress));
      gustLut[g] = wave > 0 ? 1.2 * wave ** 4 : 0;
    }
    updateDriftFrame(shadowFrame, shadowField, progress);
    const shadowDepth = 1.9 * palette.shadow;
    const [shadowFrom, shadowTo] = SHADOW_EDGES;
    const shadeAt = (x: number, y: number) =>
      bandLut[x + Math.floor(y * 1.6)] -
      shadowDepth *
        smoothstep(
          shadowFrom,
          shadowTo,
          sampleDrift(shadowField, shadowFrame, x, y)
        );

    // Each patch pattern fades in and out once per loop, a third apart, so
    // the light and dark patches keep trading places.
    const weights = MOTTLE_SEEDS.map(
      (_, k) => (1 + Math.cos(TAU * (progress - k / MOTTLE_SEEDS.length))) / 3
    );
    const [w0, w1, w2] = weights;
    const { litIndices, litMaterials, litBases, mottles, grain } = land;
    const [m0, m1, m2] = mottles;
    for (let k = 0; k < litIndices.length; k++) {
      const index = litIndices[k];
      const x = index % WIDTH;
      const y = (index - x) / WIDTH;
      const v =
        litBases[k] +
        shadeAt(x, y) +
        w0 * m0[k] +
        w1 * m1[k] +
        w2 * m2[k] +
        gustLut[x + 2 * y] * grain[k];
      pixels[index] = dither(litRamps[litMaterials[k]], v, x, y);
    }

    // Surf: a line of foam runs up to the near shore and draws back, and the
    // water it has passed over stays paler. Fronts travel along the coast.
    const foam = palette.ramps.waterLight[0];
    for (let x = 0; x < WIDTH; x++) {
      const swell =
        0.5 +
        0.5 *
          Math.sin(
            (TAU * time) / SURF_PERIOD - x * 0.045 + 1.5 * Math.sin(x * 0.011)
          );
      const shore = hillATop(x) - 1;
      const reach = Math.round(SURF_REACH * (1 - swell));
      for (let d = 0; d <= reach; d++) {
        const index = (shore - d) * WIDTH + x;
        if (shore - d < 0 || land.water[index] !== 1) {
          continue;
        }
        if (d < reach) {
          pixels[index] = mix(pixels[index], foam, 0.15);
        } else if (hash2(x, 11 + reach) < 0.55) {
          pixels[index] = foam;
        }
      }
      // The far headland is too distant for more than one row of it.
      const farIndex = (FAR_WATER_Y + 1) * WIDTH + x;
      if (
        farHeadlandTop(x) < FAR_WATER_Y &&
        swell > 0.55 &&
        land.water[farIndex] === 1 &&
        hash2(x, 13) < 0.6
      ) {
        pixels[farIndex] = foam;
      }
    }

    const { lamp, petal: petalRamp } = palette.ramps;
    const lampLevel = 1 + Math.sin((TAU * time) / 6);
    const lampTop = farHeadlandTop(LIGHTHOUSE_X + 2) - LIGHTHOUSE_SPRITE.length;
    for (let i = 1; i <= 3; i++) {
      const x = LIGHTHOUSE_X + i;
      plot(pixels, x, lampTop + 2, dither(lamp, lampLevel, x, lampTop));
    }

    const grass = litRamps[LIT_GRASS];
    for (const blade of blades) {
      const lean =
        0.6 + 1.2 * (0.5 + 0.5 * Math.sin((TAU * time) / 4 - blade.x * 0.04));
      const shade = shadeAt(blade.x, Math.min(blade.y, HEIGHT - 1));
      for (let i = 1; i <= blade.height; i++) {
        const s = i / blade.height;
        const x = blade.x + Math.round(lean * s * s);
        const y = blade.y - i;
        plot(pixels, x, y, dither(grass, blade.base + shade + s * 0.6, x, y));
      }
    }

    for (const blossom of backBlossoms) {
      drawBlossom(pixels, blossom, time, pushX, pushY);
    }
    for (let i = 0; i < branches.x.length; i++) {
      const weight = branches.weight[i];
      const x = branches.x[i];
      plot(
        pixels,
        x + swayX(weight, x, time) + pushed(pushX, weight),
        branches.y[i] + swayY(weight, x, time) + pushed(pushY, weight),
        branchColors[i]
      );
    }
    for (const blossom of frontBlossoms) {
      drawBlossom(pixels, blossom, time, pushX, pushY);
    }

    const plotPetal = (x: number, y: number, flip: number) => {
      if (flip > 0.3) {
        plot(pixels, x, y, petalRamp[1]);
        plot(pixels, x + 1, y, petalRamp[1]);
      } else if (flip < -0.3) {
        plot(pixels, x, y, petalRamp[0]);
        plot(pixels, x, y + 1, petalRamp[0]);
      } else {
        plot(pixels, x, y, petalRamp[0]);
      }
    };

    for (const petal of petals) {
      const u = (time / petal.period + petal.phase) % 1;
      const x = Math.round(
        petal.x0 +
          petal.dx * u +
          5 * Math.sin(TAU * petal.swayCycles * u + petal.swayPhase)
      );
      const y = Math.round(
        petal.y0 +
          petal.dy * (0.4 * u + 0.6 * u * u) +
          2 * Math.cos(TAU * petal.swayCycles * u + petal.swayPhase)
      );
      plotPetal(x, y, Math.sin(TAU * petal.flipCycles * u + petal.swayPhase));
    }
    for (const petal of shaking?.petals ?? []) {
      plotPetal(Math.round(petal.x), Math.round(petal.y), petal.flip);
    }

    for (let y = 0; y < HEIGHT; y++) {
      const row = y * OUTPUT_SCALE * OUTPUT_WIDTH;
      for (let x = 0; x < WIDTH; x++) {
        const color = scene[y * WIDTH + x];
        const index = row + x * OUTPUT_SCALE;
        output[index] = color;
        output[index + 1] = color;
      }
      output.copyWithin(row + OUTPUT_WIDTH, row, row + OUTPUT_WIDTH);
    }

    // Sparkles and stars use the finer output grid; everything else keeps
    // the scene's pixel size.
    const isUntouchedWater = (sceneIndex: number) =>
      land.ramps[sceneIndex] === waterId &&
      scene[sceneIndex] === landPixels[sceneIndex];
    drawGlints(output, time, isUntouchedWater);
    drawStars(output, time);
    drawBeacon(output, time, isUntouchedWater);
  };
}

// How much one scene pixel of pointer travel over the crown adds to the
// shaking (0 to 1), and how fast the shaking dies away.
const SHAKE_PER_PIXEL = 0.02;
const SHAKE_DECAY_MS = 1300;
// Touching the crown or passing over it does not shake it: travel counts
// only once this much of it (scene px) has built up within about
// TRAVEL_DECAY_MS, and counts in full from the second value on.
const TRAVEL_NEEDED = [70, 220] as const;
const TRAVEL_DECAY_MS = 450;
// The crown is swung the way the pointer moves and springs back: speed
// (scene px/s) gained per scene pixel of pointer travel, the spring's
// angular frequency (rad/s) and damping ratio, and how far the crown may be
// pushed (scene px).
const PUSH_PER_PIXEL = 1.1;
const PUSH_FREQUENCY = 9;
const PUSH_DAMPING = 0.3;
const PUSH_LIMIT = [4, 2.5] as const;
// Petals shaken loose per second at full strength, and at most at once.
const LOOSE_PER_SECOND = 45;
const LOOSE_MAX = 140;
// Bubbles from the canvas while the crown is shaken, with
// `detail.strength` from 0 to 1.
const GUST_EVENT = "petalgust";
const GUST_EVENT_INTERVAL_MS = 150;

interface FlyingPetal extends LoosePetal {
  // Scene px per second.
  vx: number;
  vy: number;
  age: number;
  phase: number;
  flipRate: number;
}

/**
 * Starts the banner on `canvas` and returns a function that stops it and
 * releases what it holds, for when the canvas leaves the page.
 */
export function startSakuraBanner(canvas: HTMLCanvasElement): () => void {
  // Chrome keeps a canvas created with this hint in main memory, not on the
  // GPU. The banner is never read; the hint is there because Chrome paints a
  // GPU canvas white, with a broken-canvas icon, while its context is lost.
  // Every frame is computed here and copied in with `putImageData`, so the
  // banner gains nothing from the GPU.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return () => {};
  }
  canvas.width = OUTPUT_WIDTH;
  canvas.height = OUTPUT_HEIGHT;
  const image = context.createImageData(OUTPUT_WIDTH, OUTPUT_HEIGHT);
  const pixels = new Uint32Array(image.data.buffer);
  const render = createSakuraRenderer();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // `?hour=21.5` pins the sky to that local hour for checking; anything
  // outside 0 to 24 falls back to the clock.
  const hourParam = new URLSearchParams(window.location.search).get("hour");
  const pinnedHour =
    hourParam !== null && hourParam.trim() !== "" ? Number(hourParam) : NaN;
  const hasPinnedHour =
    Number.isFinite(pinnedHour) && pinnedHour >= 0 && pinnedHour <= 24;

  // Moving the pointer over the crown shakes it: the crown swings the way
  // the pointer goes, more petals come loose, and the page is told so that more of them drift out
  // of the banner too.
  let shake = 0;
  let travel = 0;
  const push = { x: 0, y: 0, vx: 0, vy: 0 };
  let loose: FlyingPetal[] = [];
  let gustSentAt = -Infinity;
  const shaking: Shaking = { pushX: 0, pushY: 0, petals: loose };

  // The canvas covers its box from the left edge (`object-fit: cover`,
  // `object-position: left center`), so the scene is scaled and cropped.
  const toScene = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const scale = Math.max(
      box.width / OUTPUT_WIDTH,
      box.height / OUTPUT_HEIGHT
    );
    const top = box.top + (box.height - OUTPUT_HEIGHT * scale) / 2;
    return {
      x: (event.clientX - box.left) / scale / OUTPUT_SCALE,
      y: (event.clientY - top) / scale / OUTPUT_SCALE,
    };
  };
  const isOnCrown = ({ x, y }: { x: number; y: number }) =>
    BLOSSOMS.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) <= r);

  let lastPoint: { x: number; y: number } | null = null;
  canvas.addEventListener("pointermove", (event) => {
    const point = toScene(event);
    if (
      lastPoint &&
      isOnCrown(point) &&
      isOnCrown(lastPoint) &&
      !reducedMotion.matches
    ) {
      const moved = Math.hypot(point.x - lastPoint.x, point.y - lastPoint.y);
      travel += moved;
      const counted = smoothstep(TRAVEL_NEEDED[0], TRAVEL_NEEDED[1], travel);
      shake = Math.min(shake + moved * counted * SHAKE_PER_PIXEL, 1);
      // A slow pass still gives a push, but too small a one to show.
      const gain = PUSH_PER_PIXEL * Math.max(counted, 0.3);
      push.vx += (point.x - lastPoint.x) * gain;
      push.vy += (point.y - lastPoint.y) * gain;
    }
    lastPoint = point;
  });
  canvas.addEventListener("pointerleave", () => {
    lastPoint = null;
  });
  const stepShaking = (elapsed: number) => {
    shake *= Math.exp(-elapsed / SHAKE_DECAY_MS);
    travel *= Math.exp(-elapsed / TRAVEL_DECAY_MS);
    if (shake < 0.02) {
      shake = 0;
    }
    const seconds = elapsed / 1000;
    // In short steps, so the spring stays stable after a stalled frame.
    for (let left = seconds; left > 0; left -= 1 / 120) {
      const step = Math.min(left, 1 / 120);
      const stiffness = PUSH_FREQUENCY ** 2;
      const drag = 2 * PUSH_DAMPING * PUSH_FREQUENCY;
      push.vx += (-stiffness * push.x - drag * push.vx) * step;
      push.vy += (-stiffness * push.y - drag * push.vy) * step;
      push.x = clamp(push.x + push.vx * step, -PUSH_LIMIT[0], PUSH_LIMIT[0]);
      push.y = clamp(push.y + push.vy * step, -PUSH_LIMIT[1], PUSH_LIMIT[1]);
    }
    let due = shake * LOOSE_PER_SECOND * seconds;
    while (loose.length < LOOSE_MAX && Math.random() < due--) {
      const [cx, cy, r] = BLOSSOMS[Math.floor(Math.random() * BLOSSOMS.length)];
      loose.push({
        x: cx + (Math.random() - 0.5) * r * 1.6,
        y: cy + (Math.random() - 0.5) * r * 1.6,
        flip: 0,
        vx: 14 + Math.random() * 34,
        vy: 6 + Math.random() * 22,
        age: 0,
        phase: Math.random() * TAU,
        flipRate: 0.6 + Math.random() * 0.8,
      });
    }
    for (const petal of loose) {
      petal.age += seconds;
      petal.x +=
        (petal.vx + 9 * Math.sin(petal.age * 2.1 + petal.phase)) * seconds;
      petal.y +=
        (petal.vy + 5 * Math.cos(petal.age * 1.7 + petal.phase)) * seconds;
      petal.flip = Math.sin(TAU * petal.flipRate * petal.age + petal.phase);
    }
    loose = loose.filter((petal) => petal.x < WIDTH + 2 && petal.y < HEIGHT);
    shaking.pushX = push.x;
    shaking.pushY = push.y;
    shaking.petals = loose;
  };

  // Listeners outside the banner (the petals that drift over the page) hear
  // how hard the crown is being shaken.
  const announceShaking = (now: number) => {
    if (shake === 0 || now - gustSentAt < GUST_EVENT_INTERVAL_MS) {
      return;
    }
    gustSentAt = now;
    canvas.dispatchEvent(
      new CustomEvent(GUST_EVENT, {
        bubbles: true,
        detail: { strength: shake },
      })
    );
  };

  let frameId = 0;
  let inView = false;
  let elapsedMs = 0;
  let lastTick: number | null = null;
  let lastDraw = -Infinity;
  let hour = DEFAULT_HOUR;
  let hourCheckedAt = -Infinity;

  // Draws happen only while running, so a paused banner catches up with the
  // clock on its first frame after resuming.
  const currentHour = () => {
    if (hasPinnedHour) {
      return pinnedHour;
    }
    const now = performance.now();
    if (now - hourCheckedAt >= HOUR_RECHECK_MS) {
      const date = new Date();
      hour = date.getHours() + date.getMinutes() / 60;
      hourCheckedAt = now;
    }
    return hour;
  };

  const draw = (seconds: number) => {
    render(pixels, seconds, currentHour(), shaking);
    context.putImageData(image, 0, 0);
  };

  const tick = (now: number) => {
    frameId = requestAnimationFrame(tick);
    if (lastTick !== null) {
      // Cap the step so a long stall resumes smoothly instead of jumping.
      const elapsed = Math.min(now - lastTick, 100);
      elapsedMs = (elapsedMs + elapsed) % (LOOP_SECONDS * 1000);
      stepShaking(elapsed);
      announceShaking(now);
    }
    lastTick = now;
    if (now - lastDraw < FRAME_INTERVAL_MS - FRAME_SLACK_MS) {
      return;
    }
    lastDraw = now;
    draw(elapsedMs / 1000);
  };

  const update = () => {
    const shouldRun =
      inView &&
      document.visibilityState === "visible" &&
      !reducedMotion.matches;
    if (shouldRun && frameId === 0) {
      lastTick = null;
      frameId = requestAnimationFrame(tick);
    } else if (!shouldRun && frameId !== 0) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
  };

  const observer = new IntersectionObserver((entries) => {
    const entry = entries[entries.length - 1];
    inView = entry.isIntersecting;
    update();
  });
  observer.observe(canvas);

  const listeners = new AbortController();
  document.addEventListener("visibilitychange", update, {
    signal: listeners.signal,
  });
  reducedMotion.addEventListener(
    "change",
    () => {
      if (reducedMotion.matches) {
        draw(STILL_SECONDS);
      }
      update();
    },
    { signal: listeners.signal }
  );

  const redraw = () =>
    draw(reducedMotion.matches ? STILL_SECONDS : elapsedMs / 1000);
  // A context that was lost comes back blank. Under reduced motion nothing
  // else would draw the banner again.
  canvas.addEventListener("contextrestored", redraw, {
    signal: listeners.signal,
  });

  redraw();

  return () => {
    listeners.abort();
    observer.disconnect();
    cancelAnimationFrame(frameId);
    frameId = 0;
  };
}
