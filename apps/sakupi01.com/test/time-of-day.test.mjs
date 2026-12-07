import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ambientAt,
  toCssOklch,
  NIGHT_END,
  NIGHT_START,
  describeTime,
  formatTime,
  isNight,
  lightAt,
  normalizeMinutes,
  parseSavedMinutes,
  phaseOf,
} from "../src/scripts/time-of-day.ts";

test("parseSavedMinutes accepts only whole minutes of the day", () => {
  assert.equal(parseSavedMinutes("0"), 0);
  assert.equal(parseSavedMinutes("1439"), 1439);
  assert.equal(parseSavedMinutes(null), null);
  assert.equal(parseSavedMinutes(""), null);
  assert.equal(parseSavedMinutes("1440"), null);
  assert.equal(parseSavedMinutes("-5"), null);
  assert.equal(parseSavedMinutes("12.5"), null);
  assert.equal(parseSavedMinutes("noon"), null);
});

test("normalizeMinutes wraps into one day", () => {
  assert.equal(normalizeMinutes(0), 0);
  assert.equal(normalizeMinutes(1440), 0);
  assert.equal(normalizeMinutes(-1), 1439);
  assert.equal(normalizeMinutes(1500.4), 60);
  assert.throws(() => normalizeMinutes(Number.NaN), RangeError);
});

test("night covers NIGHT_START up to, not including, NIGHT_END", () => {
  assert.equal(isNight(NIGHT_START - 1), false);
  assert.equal(isNight(NIGHT_START), true);
  assert.equal(isNight(0), true);
  assert.equal(isNight(NIGHT_END - 1), true);
  assert.equal(isNight(NIGHT_END), false);
});

test("phaseOf splits the day into dawn, day, dusk and night", () => {
  assert.equal(phaseOf(5 * 60), "dawn");
  assert.equal(phaseOf(7 * 60), "day");
  assert.equal(phaseOf(15 * 60 + 59), "day");
  assert.equal(phaseOf(16 * 60), "dusk");
  assert.equal(phaseOf(19 * 60), "night");
});

test("shadows fall right in the morning, left in the evening", () => {
  const morning = lightAt(NIGHT_END + 30);
  const noon = lightAt((NIGHT_END + NIGHT_START) / 2);
  const evening = lightAt(NIGHT_START - 30);
  assert.ok(morning.shadowX > 0.5);
  assert.ok(Math.abs(noon.shadowX) < 0.01);
  assert.ok(evening.shadowX < -0.5);
  for (const light of [morning, noon, evening]) {
    assert.ok(light.shadowY > 0, "shadows lean downward");
    assert.ok(Math.abs(Math.hypot(light.shadowX, light.shadowY) - 1) < 1e-9);
  }
});

test("the sun is highest and shadows shortest at midday", () => {
  const noon = lightAt((NIGHT_END + NIGHT_START) / 2);
  const morning = lightAt(NIGHT_END + 30);
  assert.ok(noon.elevation > 0.99);
  assert.ok(noon.shadowLength < morning.shadowLength);
  assert.ok(morning.shadowLength <= 2.5);
});

test("moonlight is weaker than any daylight", () => {
  const moon = lightAt(0);
  const dawn = lightAt(NIGHT_END);
  assert.ok(moon.strength < dawn.strength);
  assert.ok(moon.progress > 0 && moon.progress < 1);
});

test("the desk colour changes gradually and stays within its contrast range", () => {
  let previous = ambientAt(0);
  for (let m = 1; m < 1440; m++) {
    const color = ambientAt(m);
    if (isNight(m)) {
      assert.ok(color.l <= 0.23, `night desk too light at ${m}`);
    } else {
      assert.ok(color.l >= 0.92, `day desk too dark at ${m}`);
    }
    // Only the switch between day and night may jump.
    if (isNight(m) === isNight(m - 1)) {
      assert.ok(Math.abs(color.l - previous.l) < 0.005, `jump at ${m}`);
    }
    previous = color;
  }
});

test("the evening desk is warmer than the midday desk", () => {
  assert.ok(ambientAt(18 * 60).c > ambientAt(12 * 60).c);
});

test("toCssOklch writes lightness as a percentage", () => {
  assert.equal(
    toCssOklch({ l: 0.5, c: 0.1, h: 20 }),
    "oklch(50.00% 0.1000 20.0)"
  );
});

test("formatTime and describeTime read like the dial", () => {
  assert.equal(formatTime(0), "12:00 am");
  assert.equal(formatTime(16 * 60 + 7), "4:07 pm");
  assert.equal(formatTime(12 * 60), "12:00 pm");
  assert.equal(describeTime(16 * 60 + 7), "4:07 pm, evening");
  assert.equal(describeTime(23 * 60), "11:00 pm, night");
});
