import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseCities, parseGlacierBalances } from '../src/data.js';
import {
  arena, building, cityScale, cityVolume, gapRanges, glacierRecord, individual, macroUnit,
  nearestObservedYear, quantify, storyGlacierIds, seriesStart, seasonal, specific, stepObservedYear, windowTimeline, cityUnit,
} from '../src/story-model.js';
import { cubicMetres, millions, mmWe, signed, swiss, hydrologicalYear } from '../src/format.js';
import { pileExtent, pileSlots } from '../src/pile.js';

const read = path => readFileSync(new URL(`../data/${path}`, import.meta.url), 'utf8');
const cities = parseCities(read('residents_cities_water_usage.csv'), read('KANTON_ZUERICH_469.csv'));
const records = parseGlacierBalances(read('massbalance_2025_r2025/massbalance_fixdate_2025_r2025.csv'), storyGlacierIds);
const zurich = cities.find(city => city.name === 'Zurich');
const zurichYear = cityVolume(zurich, 365);
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('Swiss apostrophe formatting keeps signs and trims decimals', () => {
  assert.equal(cubicMetres(43_265_020.23), "43'265'020.23 m³");
  assert.equal(swiss(314.4), '314.4');
  assert.equal(swiss(-122_361_375), "−122'361'375");
  assert.equal(signed(82_104_937.5), "+82'104'937.5");
  assert.equal(millions(82_104_937.5), '+82.10M m³');
  assert.equal(millions(-204_466_312.5), '−204.47M m³');
  assert.equal(mmWe(-1614), "−1'614 mm w.e.");
  assert.equal(mmWe(null), 'No observation');
  assert.equal(hydrologicalYear(2025), '2024/25');
});

test('chapter 01 uses the Zürich data rate: one cube per day, no remainder', () => {
  assert.equal(zurich.litresPerResidentDay, 262);
  for (const [days, cubes, volume] of [[1, 1, 0.262], [30, 30, 7.86], [365, 365, 95.63]]) {
    const result = individual(zurich, days);
    close(result.volume, volume);
    assert.equal(result.cubes.count, cubes);
    close(result.cubes.remainder, 0);
  }
});

test('chapter 02 building: 20 m³ cubes with exact remainders', () => {
  const b40 = building(zurich, 40, 30);
  close(b40.volume, 314.4);
  assert.equal(b40.cubes.count, 15);
  close(b40.cubes.remainder, 14.4);
  assert.equal(b40.floors, 4);
  const b60 = building(zurich, 60, 30);
  assert.equal(b60.cubes.count, 23);
  close(b60.cubes.remainder, 11.6);
  const day = building(zurich, 40, 1);
  assert.equal(day.cubes.count, 0);
  close(day.cubes.remainder, 10.48);
});

test('chapter 03 city: Zürich month and all five cities quantify exactly', () => {
  const month = cityScale(zurich, 30);
  close(month.volume, 3_556_029.06);
  assert.equal(month.cubes.count, 102);
  close(month.cubes.remainder, 30_909.06);
  assert.equal(cities.length, 5);
  for (const city of cities) for (const days of [1, 30, 365]) {
    const { volume, cubes } = cityScale(city, days);
    close(cubes.represented + cubes.remainder, volume);
    assert.ok(cubes.remainder < cityUnit);
  }
});

test('chapter 04 macro unit is 27 city cubes, Zürich year vs. Aletsch 2025', () => {
  assert.equal(macroUnit, 933_120);
  close(zurichYear, 43_265_020.23);
  const z = quantify(zurichYear, macroUnit);
  assert.equal(z.count, 46);
  close(z.remainder, 341_500.23);
  const aletsch = seasonal(glacierRecord(records, 'B36-26', 2025), zurichYear);
  assert.equal(aletsch.loss, 122_361_375);
  assert.equal(aletsch.annual.cubes.count, 131);
  close(aletsch.annual.cubes.remainder, 122_655);
  close(aletsch.lossRatio, 2.82818264, 1e-7);
});

test('chapter 05 seasonal split matches the GLAMOS figures', () => {
  const a = seasonal(glacierRecord(records, 'B36-26', 2025), zurichYear);
  assert.equal(a.winter.volume, 82_104_937.5);
  assert.equal(a.summer.volume, -204_466_312.5);
  assert.equal(a.annual.volume, -122_361_375);
  assert.equal(a.winter.cubes.count, 87);
  close(a.winter.cubes.remainder, 923_497.5);
  assert.equal(a.summer.cubes.count, 219);
  close(a.summer.cubes.remainder, 113_032.5);
  close(a.summerRatio, 4.7259, 1e-4);
  const r = seasonal(glacierRecord(records, 'B43-03', 2025), zurichYear);
  assert.equal(r.winter.cubes.count, 18);
  assert.equal(r.summer.cubes.count, 38);
  assert.equal(r.annual.cubes.count, 20);
});

test('net-gain years suppress the loss ratio', () => {
  const gain = seasonal(glacierRecord(records, 'B36-26', 1987), zurichYear);
  assert.ok(gain.netGain);
  assert.equal(gain.lossRatio, null);
  assert.ok(gain.summerRatio > 0);
});

test('40-year window keeps gaps distinct from zero and picks nearest observations', () => {
  const rhone = windowTimeline(records, 'B43-03');
  assert.equal(rhone.length, 41);
  assert.equal(rhone.filter(item => !item.observed).length, 22);
  assert.ok(rhone.filter(item => !item.observed).every(item => item.record === null));
  assert.deepEqual(gapRanges(records, 'B43-03'), [[1985, 2006]]);
  assert.equal(nearestObservedYear(records, 'B43-03', 1990), 2007);
  assert.equal(nearestObservedYear(records, 'B36-26', 1990), 1990);
  assert.equal(nearestObservedYear(records, 'B56-03', 2003), 2005);
  assert.equal(seriesStart(records, 'B43-03'), 1885);
  assert.equal(seriesStart(records, 'A10g-05'), 1915);
  assert.equal(stepObservedYear(records, 'B43-03', 2007, -1), 2007);
  assert.equal(stepObservedYear(records, 'B36-26', 2025, 1), 2025);
  assert.equal(stepObservedYear(records, 'B36-26', 2025, -1), 2024);
});

test('arena lists all five glaciers and marks missing years', () => {
  const y2025 = arena(records, 2025, zurichYear);
  assert.equal(y2025.length, 5);
  assert.ok(y2025.every(entry => entry.observed));
  const y1990 = arena(records, 1990, zurichYear);
  assert.deepEqual(y1990.filter(e => !e.observed).map(e => e.glacier.short), ['Rhône', 'Findelen']);
  assert.deepEqual(y2025.map(e => e.glacier.short), ['Aletsch', 'Rhône', 'Findelen', 'Silvretta', 'Gries']);
  const s = specific(glacierRecord(records, 'B36-26', 2025));
  assert.equal(s.winter.cubes.count, 10);
  assert.equal(s.summer.cubes.count, 26);
  close(s.summer.cubes.remainder, 97);
});

test('pile slots are prefix-stable and every upper cube has support', () => {
  const big = pileSlots(5000);
  const small = pileSlots(300);
  assert.deepEqual(small, big.slice(0, 300));
  assert.deepEqual(pileSlots(50, 'cascade'), pileSlots(400, 'cascade').slice(0, 50));
  assert.ok(pileExtent(300, 'cascade').height > pileExtent(300).height);
  const placed = new Set();
  for (const { x, y, z } of pileSlots(42_000)) {
    const key = `${x},${y},${z}`;
    assert.ok(!placed.has(key));
    if (y) assert.ok(placed.has(`${x},${y - 1},${z}`), key);
    placed.add(key);
  }
});

test('combined five-glacier timeline sums observed volumes and flags incomplete years', async () => {
  const { combinedTimeline } = await import('../src/story-model.js');
  const timeline = combinedTimeline(records);
  assert.equal(timeline.length, 41);
  const last = timeline.at(-1);
  const sum = arena(records, 2025, zurichYear).reduce((t, e) => t + e.volume.annual.volume, 0);
  close(last.value, sum, 1e-3);
  assert.equal(last.partial, false);
  assert.equal(timeline[0].partial, true);
  assert.equal(timeline[0].observedCount, 3);
  assert.ok(timeline.every(d => d.observed));
});

test('screen 01 annual scales and glacier ice body on the shared macro cube', async () => {
  const { annualScale, composition, iceVolume, fillVolume } = await import('../src/story-model.js');
  const r = annualScale(zurich, 0), z = annualScale(zurich, 1), ch = annualScale(zurich, 2);
  close(r.volume, 95.63);
  assert.equal(r.cubes.count, 0); // a resident fills a small part of one fixed cube
  assert.equal(z.cubes.count, 46);
  close(ch.volume, 914e6);
  assert.equal(ch.cubes.count, 979);
  // The fill rests on each milestone and grows geometrically in between.
  close(fillVolume(zurich, 0.1), r.volume);
  close(fillVolume(zurich, 1), z.volume, 1e-3);
  close(fillVolume(zurich, 2), ch.volume, 1);
  close(fillVolume(zurich, 0.5), Math.sqrt(r.volume * z.volume), 1);
  assert.ok(fillVolume(zurich, 1.4) > z.volume && fillVolume(zurich, 1.4) < ch.volume);
  const { macroResidentYears } = await import('../src/story-model.js');
  assert.equal(Math.round(macroResidentYears(zurich)), 9758);
  // Volume–area scaling: 10 km² → 0.034 × 10^1.375 km³ of ice.
  close(iceVolume(10).iceKm3, 0.034 * 10 ** 1.375);
  const a = composition(glacierRecord(records, 'B36-26', 2025));
  close(a.body.volume, iceVolume(a.area).ice * 0.9, 1);
  assert.ok(a.body.cubes.count > 5000 && a.body.cubes.count < 20000, String(a.body.cubes.count));
  assert.equal(a.winter.cubes.count + 0 > 0, true);
});

test('hover tower: fixed 5 × 5 footprint, layers of 25, centred', async () => {
  const { TOWER_SIDE, gridSlot, tileSpan } = await import('../src/pile.js');
  assert.equal(TOWER_SIDE, 5);
  assert.equal(tileSpan(5), 4);
  const first = gridSlot(0, 5), last = gridSlot(24, 5), next = gridSlot(25, 5);
  assert.deepEqual([first.x, first.z, first.y], [-2, -2, 0]);
  assert.deepEqual([last.x, last.z, last.y], [2, 2, 0]);
  assert.equal(next.y, 1);
  // Aletsch-sized body keeps every cube: the tower grows taller, never wider.
  assert.equal(gridSlot(12_687, 5).y, Math.floor(12_687 / 25));
  // Aletsch's 10 × 10 tower: plain rows, layers of 100.
  assert.equal(tileSpan(10), 9);
  assert.equal(gridSlot(100, 10).y, 1);
  assert.equal(tileSpan(6), 5 + 0.45);
});
