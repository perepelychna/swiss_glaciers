import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { barGeometry, barValue, outlierCap, panLimit } from '../src/bars.js';
import { cubeQuantity } from '../src/format.js';

const part = (kind, cubes, dir = 1) => ({ kind, cubes, dir });
const sample = (stock, winter = 82.1049375) => [
  { id: 'ch', name: 'Switzerland', parts: [part('water', 916)] },
  ...['Aletsch', 'Allalin', 'Schwarzberg', 'Giétro', 'Gries'].map((name, i) => ({
    id: name, name, parts: [part('winter', winter / (i + 1)), part('melt', (204 - i * 40), -1),
      ...(stock ? [part('body', 11758 / (i + 1))] : [])],
  })),
];

test('every bar has one width; the stock stacks on the winter gain on one signed scale', () => {
  for (const width of [340, 1000]) {
    const before = barGeometry(sample(false), width, 184);
    const after = barGeometry(sample(true), width, 184);
    assert.ok(after.pixelsPerCube < before.pixelsPerCube);
    assert.equal(after.groups.length, 6);
    const [winter, summer, stock] = after.groups[1].segments;
    // Same width and position for every segment of every bar.
    for (const layout of [before, after]) {
      for (const group of layout.groups) {
        for (const seg of group.segments) assert.ok(seg.offset === 0 && seg.width === layout.bandWidth);
      }
    }
    // Winter sits on zero, the stock directly on top of it, summer below zero.
    assert.ok(Math.abs(winter.top + winter.height - after.zero) < 1e-9);
    assert.ok(Math.abs(stock.top + stock.height - winter.top) < 1e-9);
    assert.ok(Math.abs(summer.top - after.zero) < 1e-9);
    assert.ok(Math.abs(stock.height / winter.height - stock.cubes / winter.cubes) < 1e-9);
    assert.ok(Math.abs(summer.height - summer.cubes * after.pixelsPerCube) < 1e-9);
    assert.ok(after.groups[4].segments[0].height < 1);
    assert.deepEqual(after.groups.map(g => g.x), before.groups.map(g => g.x));
    for (const layout of [before, after]) {
      for (const group of layout.groups) {
        assert.ok(group.x >= 0 && group.x + layout.bandWidth <= width);
        for (const seg of group.segments) assert.ok(seg.top >= 0 && seg.top + seg.height <= 184);
      }
      assert.ok(Math.abs(layout.groups[1].segments[0].height / layout.groups[0].segments[0].height - 82.1049375 / 916) < 1e-12);
    }
  }
});

test('focus, year and repeated geometry rebuilds have no stale marks', () => {
  const all = barGeometry(sample(true), 340, 180);
  const same = barGeometry(sample(true), 340, 180);
  const focus = barGeometry(sample(false, 92).slice(1, 2), 340, 120);
  assert.deepEqual(all, same);
  assert.equal(focus.groups.length, 1);
  assert.equal(focus.groups[0].segments[0].cubes, 92);
  assert.ok(focus.groups[0].segments.every(segment => segment.kind !== 'body'));
});

test('hover formatting rounds percentages and carries 100 percent into the cube count', () => {
  assert.equal(cubeQuantity({ count: 42, fraction: .16661405 }), '42 cubes + 17% of one cube');
  assert.equal(cubeQuantity({ count: 2, fraction: .999 }), '3 cubes');
  assert.equal(cubeQuantity({ count: 0, fraction: .00009563 }), 'Less than 1% of one cube');
  assert.equal(cubeQuantity(null), 'Unavailable');
});

test('public story has a cube-count legend and no specific-balance selector', () => {
  const story = readFileSync(new URL('../src/story.js', import.meta.url), 'utf8');
  assert.match(story, /Number of cubes/);
  assert.match(story, /1 cube = 1 billion litres/);
  assert.doesNotMatch(story, /Specific Balance|data-mode="specific"/);
});

test('a far taller stock runs off the plot at its true height; nothing is cut', () => {
  // Realistic stocks: Aletsch holds far more ice than the four smaller glaciers together.
  const stocks = [11758, 580, 230, 270, 170];
  const bars = sample(true).map((bar, i) => i === 0 ? bar
    : { ...bar, parts: bar.parts.map(p => p.kind === 'body' ? { ...p, cubes: stocks[i - 1] } : p) });
  const plain = barGeometry(bars, 1000, 400);
  const cut = barGeometry(bars, 1000, 400, { overflowOutliers: true, values: true });
  // Aletsch stock (11'758) dwarfs Switzerland (916): only that one segment runs off the plot.
  const over = cut.groups.flatMap(g => g.segments.filter(s => s.overflows).map(s => `${g.id}:${s.kind}`));
  assert.deepEqual(over, ['Aletsch:body']);
  assert.ok(cut.cap > 916 && cut.cap < 11758);
  assert.ok(cut.pixelsPerCube > 5 * plain.pixelsPerCube);
  // Every segment, the overflowing one included, is exactly proportional to its value on one scale.
  for (const group of cut.groups) {
    for (const seg of group.segments) {
      assert.ok(Math.abs(seg.height - seg.cubes * cut.pixelsPerCube) < 1e-9);
      // Stacked from zero: each segment starts where the one beneath it ends.
      const below = group.segments.filter(o => o.dir === seg.dir && group.segments.indexOf(o) < group.segments.indexOf(seg))
        .reduce((t, o) => t + o.cubes, 0);
      const start = seg.dir < 0 ? seg.top : seg.top + seg.height;
      assert.ok(Math.abs(start - (cut.zero - seg.dir * below * cut.pixelsPerCube)) < 1e-9);
    }
  }
  // The stock's top lies above the chart; its value label stays inside the plot.
  const stock = cut.groups[1].segments.find(s => s.kind === 'body');
  assert.ok(stock.top < 0);
  assert.ok(stock.labelY > 0 && stock.labelY < cut.zero);
  assert.equal(stock.label, "11'758");
  assert.equal(cut.groups[1].segments.find(s => s.kind === 'melt').label, '−204');
  // The winter gain under the stock is labelled at its side.
  const winter = cut.groups[1].segments.find(s => s.kind === 'winter');
  assert.equal(winter.label, '+82');
  assert.equal(winter.labelAnchor, 'end');
  assert.ok(winter.labelX < 0);
});

test('references never overflow, and the default render fits every bar in the plot', () => {
  assert.equal(outlierCap([100, 80, 60, 5]), null);
  assert.equal(outlierCap([1000, 100, 90]), 100 * 1.15);
  assert.equal(outlierCap([]), null);
  const plain = barGeometry(sample(true), 1000, 400);
  assert.equal(plain.cap, null);
  // Without stock, Switzerland (916) dwarfs the seasonal bars but is a reference: never cut.
  const flows = barGeometry(sample(false), 1000, 400, { overflowOutliers: true, values: true });
  assert.equal(flows.cap, null);
  assert.ok(flows.groups.every(g => g.segments.every(s => !s.overflows && s.top >= 0)));
  assert.ok(plain.groups.every(g => g.segments.every(s => !s.overflows && s.label === '')));
});

test('bar labels show exact cube values with seasonal signs', () => {
  assert.equal(barValue({ kind: 'winter', cubes: 108.44 }), '+108');
  assert.equal(barValue({ kind: 'melt', cubes: 4.26 }), '−4.3');
  assert.equal(barValue({ kind: 'body', cubes: 13065.3 }), "13'065");
  assert.equal(barValue({ kind: 'winter', cubes: 0.04 }), '+<0.1');
});

test('the pan limit brings the top of a tall bar and its label into view, and is zero when all fits', () => {
  const stocks = [11758, 580, 230, 270, 170];
  const bars = sample(true).map((bar, i) => i === 0 ? bar
    : { ...bar, parts: bar.parts.map(p => p.kind === 'body' ? { ...p, cubes: stocks[i - 1] } : p) });
  const tall = barGeometry(bars, 1000, 400, { overflowOutliers: true, values: true });
  const top = tall.groups[1].segments.find(s => s.kind === 'body').top;
  assert.equal(panLimit(tall), Math.ceil(40 - top));
  assert.equal(panLimit(barGeometry(bars, 1000, 400)), 0);
  assert.equal(panLimit(barGeometry(sample(false), 1000, 400, { overflowOutliers: true, values: true })), 0);
});
