import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ROTATION, scatter, seededRandom } from "../src/scripts/scatter.ts";

/** True when the boxes come closer than `gap` to each other. */
const tooClose = (a, b, gap = 0) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

const item = { width: 120, height: 130 };

test("items stay inside the area and a gap away from each other and avoided regions", () => {
  const area = { width: 1280, height: 800 };
  const hero = { x: 380, y: 120, width: 520, height: 300 };
  const dial = { x: 520, y: 700, width: 240, height: 100 };
  const gap = 24;
  for (let seed = 1; seed <= 25; seed++) {
    const placements = scatter({
      area,
      items: Array(5).fill(item),
      avoid: [hero, dial],
      gap,
      random: seededRandom(seed),
    });
    assert.ok(placements, `seed ${seed}: no layout`);
    assert.equal(placements.length, 5);
    const rects = placements.map((p) => ({ ...p, ...item }));
    rects.forEach((rect, i) => {
      assert.ok(rect.x >= 0 && rect.x + rect.width <= area.width);
      assert.ok(rect.y >= 0 && rect.y + rect.height <= area.height);
      assert.ok(!tooClose(rect, hero, gap), `seed ${seed}: item ${i} by hero`);
      assert.ok(!tooClose(rect, dial, gap), `seed ${seed}: item ${i} by dial`);
      rects.slice(i + 1).forEach((other) => {
        assert.ok(!tooClose(rect, other, gap), `seed ${seed}: items too close`);
      });
    });
  }
});

test("the same seed gives the same layout, rotations within the limit", () => {
  const options = { area: { width: 900, height: 700 }, items: [item, item] };
  const a = scatter({ ...options, random: seededRandom(7) });
  const b = scatter({ ...options, random: seededRandom(7) });
  assert.deepEqual(a, b);
  for (const p of a) assert.ok(Math.abs(p.rotation) <= MAX_ROTATION);
});

test("a crowded area gives no layout instead of overlapping items", () => {
  const placements = scatter({
    area: { width: 375, height: 600 },
    items: Array(5).fill(item),
    avoid: [{ x: 0, y: 0, width: 375, height: 300 }],
    random: seededRandom(3),
  });
  assert.equal(placements, null);
});

test("an item wider than the area gives no layout", () => {
  const placements = scatter({
    area: { width: 100, height: 600 },
    items: [item],
    random: seededRandom(1),
  });
  assert.equal(placements, null);
});
