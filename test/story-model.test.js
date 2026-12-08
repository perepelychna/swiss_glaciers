import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseCities, parseGlacierBalances } from '../src/data.js';
import {
  arena, building, cityScale, cityVolume, gapRanges, glacierRecord, individual, macroUnit,
  nearestObservedYear, quantify, storyGlacierIds, seriesStart, seasonal, specific, stepObservedYear, windowTimeline, cityUnit,
} from '../src/story-model.js';
import { cubicMetres, litres, millions, mmWe, signed, swiss, hydrologicalYear } from '../src/format.js';
import { pileExtent, pileSlots } from '../src/pile.js';

const read = path => readFileSync(new URL(`../data/${path}`, import.meta.url), 'utf8');
const cities = parseCities(read('residents_cities_water_usage.csv'), read('KANTON_ZUERICH_469.csv'));
const records = parseGlacierBalances(read('massbalance_2025_r2025/massbalance_fixdate_2025_r2025.csv'), storyGlacierIds);
// Rhône and Findelen (gappy series, no longer in the story) still exercise the gap handling.
const gappy = parseGlacierBalances(read('massbalance_2025_r2025/massbalance_fixdate_2025_r2025.csv'), ['B43-03', 'B56-03', 'B36-26', 'A10g-05']);
const zurich = cities.find(city => city.name === 'Zurich');
const zurichYear = cityVolume(zurich, 365);
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test('Swiss apostrophe formatting keeps signs and trims decimals', () => {
  // Volumes are shown in litres only (inputs in m³).
  assert.equal(cubicMetres(43_265_020.23), '43.3 billion litres');
  assert.equal(litres(95.63), "95'630 litres");
  assert.equal(litres(1_000_000), '1 billion litres');
  assert.equal(litres(933_120), '933 million litres');
  assert.equal(litres(11.8e9), '11.8 trillion litres');
  assert.equal(litres(-1.5e6, { sign: true }), '−1.5 billion litres');
  assert.equal(litres(0.0042), '4.2 litres');
  assert.equal(litres(null), '–');
  assert.equal(swiss(314.4), '314.4');
  assert.equal(swiss(-122_361_375), "−122'361'375");
  assert.equal(signed(82_104_937.5), "+82'104'937.5");
  assert.equal(millions(82_104_937.5), '+82.1 billion litres');
  assert.equal(millions(-204_466_312.5), '−204 billion litres');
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

test('macro unit is a rounded 1 billion litre cube, Zürich year vs. Aletsch 2025', () => {
  assert.equal(macroUnit, 1_000_000); // 100 × 100 × 100 m
  close(zurichYear, 43_265_020.23);
  const z = quantify(zurichYear, macroUnit);
  assert.equal(z.count, 43);
  close(z.remainder, 265_020.23);
  const aletsch = seasonal(glacierRecord(records, 'B36-26', 2025), zurichYear);
  assert.equal(aletsch.loss, 122_361_375);
  assert.equal(aletsch.annual.cubes.count, 122);
  close(aletsch.annual.cubes.remainder, 361_375);
  close(aletsch.lossRatio, 2.82818264, 1e-7);
});

test('chapter 05 seasonal split matches the GLAMOS figures', () => {
  const a = seasonal(glacierRecord(records, 'B36-26', 2025), zurichYear);
  assert.equal(a.winter.volume, 82_104_937.5);
  assert.equal(a.summer.volume, -204_466_312.5);
  assert.equal(a.annual.volume, -122_361_375);
  assert.equal(a.winter.cubes.count, 82);
  close(a.winter.cubes.remainder, 104_937.5);
  assert.equal(a.summer.cubes.count, 204);
  close(a.summer.cubes.remainder, 466_312.5);
  close(a.summerRatio, 4.7259, 1e-4);
  const r = seasonal(glacierRecord(gappy, 'B43-03', 2025), zurichYear);
  assert.equal(r.winter.cubes.count, 17);
  assert.equal(r.summer.cubes.count, 36);
  assert.equal(r.annual.cubes.count, 18);
});

test('net-gain years suppress the loss ratio', () => {
  const gain = seasonal(glacierRecord(records, 'B36-26', 1987), zurichYear);
  assert.ok(gain.netGain);
  assert.equal(gain.lossRatio, null);
  assert.ok(gain.summerRatio > 0);
});

test('41-year window keeps gaps distinct from zero and picks nearest observations', () => {
  const rhone = windowTimeline(gappy, 'B43-03');
  assert.equal(rhone.length, 41); // 1984/85–2024/25
  assert.equal(rhone.filter(item => !item.observed).length, 22);
  assert.ok(rhone.filter(item => !item.observed).every(item => item.record === null));
  assert.deepEqual(gapRanges(gappy, 'B43-03'), [[1985, 2006]]);
  assert.equal(nearestObservedYear(gappy, 'B43-03', 1990), 2007);
  assert.equal(nearestObservedYear(records, 'B36-26', 1990), 1990);
  assert.equal(nearestObservedYear(gappy, 'B56-03', 2003), 2005);
  assert.equal(seriesStart(gappy, 'B43-03'), 1885);
  assert.equal(seriesStart(records, 'B52-24'), 1956);
  assert.equal(stepObservedYear(gappy, 'B43-03', 2007, -1), 2007);
  // The five story glaciers have no gap in the window.
  for (const id of storyGlacierIds) assert.deepEqual(gapRanges(records, id), [], id);
  assert.equal(stepObservedYear(records, 'B36-26', 2026, 1), 2025);
  assert.equal(stepObservedYear(records, 'B36-26', 2025, 1), 2025);
  assert.equal(stepObservedYear(records, 'B36-26', 2025, -1), 2024);
});

test('arena lists all five glaciers, observed in every year of the window', () => {
  const y2025 = arena(records, 2025, zurichYear);
  assert.equal(y2025.length, 5);
  assert.ok(y2025.every(entry => entry.observed));
  const y1990 = arena(records, 1990, zurichYear);
  assert.ok(y1990.every(e => e.observed));
  assert.deepEqual(y2025.map(e => e.glacier.short), ['Aletsch', 'Allalin', 'Schwarzberg', 'Giétro', 'Gries']);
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

test('combined five-glacier timeline sums complete group volumes and flags incomplete years', async () => {
  const { combinedTimeline } = await import('../src/story-model.js');
  const timeline = combinedTimeline(records);
  assert.equal(timeline.length, 41);
  const last = timeline.at(-1);
  assert.equal(last.year, 2025);
  const sum = arena(records, 2025, zurichYear).reduce((t, e) => t + e.volume.annual.volume, 0);
  close(last.value, sum, 1e-3);
  assert.equal(last.partial, false);
  assert.ok(timeline.every(d => !d.partial && d.observedCount === 5)); // complete: no incomplete years
  assert.ok(timeline.every(d => d.observed));
  assert.equal(records.length, 374);
  close(last.value, -149_502_458.53);
  const [partial] = combinedTimeline(records.filter(r => r.glacierId !== 'B52-24'), { start: 2025, end: 2025 });
  assert.deepEqual(partial, { year: 2025, observed: false, partial: true, observedCount: 4, value: null });
});

test('Zürich in the story: 2023 rate × 2025 population, and the pinned 2024/25 GLAMOS year', async () => {
  const { zurich2025, zurichPopulation } = await import('../src/story-model.js');
  const z = zurich2025(zurich);
  assert.equal(z.residents, 440_935);
  assert.equal(zurichPopulation.year, 2025);
  close(cityVolume(z, 365), 42_166_614.05, 0.01); // ≈ 42.17 billion litres
  assert.equal(quantify(cityVolume(z, 365), macroUnit).count, 42);
  const a = seasonal(glacierRecord(records, 'B36-26', 2025), cityVolume(z, 365));
  assert.equal(a.annual.volume, -1614 * 75.8125 * 1000);
  assert.equal(a.annual.cubes.count, 122);
});

test('screen 01 annual scales and glacier ice body on the shared macro cube', async () => {
  const { annualScale, composition, iceVolume, ambientFill, fillSeconds } = await import('../src/story-model.js');
  const r = annualScale(zurich, 0), z = annualScale(zurich, 1), ch = annualScale(zurich, 2);
  close(r.volume, 95.63);
  assert.equal(r.cubes.count, 0); // a resident fills a small part of one fixed cube
  assert.equal(z.cubes.count, 43);
  close(ch.volume, 916e6);
  assert.equal(ch.cubes.count, 916);
  // The ambient fill starts empty, eases up to the scale's volume and then holds there.
  assert.equal(ambientFill(z.volume, 0, fillSeconds[1]), 0);
  close(ambientFill(z.volume, fillSeconds[1] / 2, fillSeconds[1]), z.volume / 2, 1e-6);
  assert.equal(ambientFill(z.volume, fillSeconds[1], fillSeconds[1]), z.volume);
  assert.equal(ambientFill(ch.volume, 99, fillSeconds[2]), ch.volume);
  assert.equal(ambientFill(ch.volume, 0, 0), ch.volume); // reduced motion: no duration, final level
  assert.ok(ambientFill(z.volume, 1, 4) < ambientFill(z.volume, 2, 4));
  const { macroResidentYears } = await import('../src/story-model.js');
  assert.equal(Math.round(macroResidentYears(zurich)), 10_457);
  // Volume–area scaling: 10 km² → 0.034 × 10^1.375 km³ of ice.
  close(iceVolume(10).iceKm3, 0.034 * 10 ** 1.375);
  const a = composition(glacierRecord(records, 'B36-26', 2025));
  close(a.body.volume, iceVolume(a.area).ice * 0.9, 1);
  assert.equal(a.body.cubes.count, 11_758); // Aletsch ice as water, 2025
  assert.equal(a.winter.cubes.count + 0 > 0, true);
});

test('towers: one fixed 8 × 8 footprint for every pile, layers of 64, centred', async () => {
  const { TOWER_SIDE, gridSlot, tileSpan } = await import('../src/pile.js');
  assert.equal(TOWER_SIDE, 8);
  assert.equal(tileSpan(8), 7);
  assert.deepEqual([gridSlot(0, 8).x, gridSlot(63, 8).x, gridSlot(64, 8).y], [-3.5, 3.5, 1]);
  assert.equal(gridSlot(12_687, 8).y, Math.floor(12_687 / 64)); // Aletsch: ≈ 198 layers, every cube kept
  assert.equal(tileSpan(5), 4);
  const first = gridSlot(0, 5), last = gridSlot(24, 5), next = gridSlot(25, 5);
  assert.deepEqual([first.x, first.z, first.y], [-2, -2, 0]);
  assert.deepEqual([last.x, last.z, last.y], [2, 2, 0]);
  assert.equal(next.y, 1);
  // Aletsch-sized body keeps every cube: the tower grows taller, never wider.
  assert.equal(gridSlot(12_687, 5).y, Math.floor(12_687 / 25));
  // Other sides keep working (10 × 10: plain rows, layers of 100).
  assert.equal(tileSpan(10), 9);
  assert.equal(gridSlot(100, 10).y, 1);
  assert.equal(tileSpan(6), 5 + 0.45);
});

test('cumulative balance over a selected span of years', async () => {
  const { intervalBalance, windowTimeline, combinedTimeline, macroUnit } = await import('../src/story-model.js');
  const items = [
    { year: 2000, observed: true, value: -3e6 },
    { year: 2001, observed: false, value: null },
    { year: 2002, observed: true, partial: true, value: 1e6 },
    { year: 2003, observed: true, value: -5e6 },
  ];
  const r = intervalBalance(items, 2003, 2000); // order of the ends does not matter
  assert.equal(r.from, 2000); assert.equal(r.to, 2003); assert.equal(r.years, 4);
  assert.equal(r.volume, -8e6);
  assert.deepEqual(r.missing, [2001]);
  assert.deepEqual(r.partial, [2002]);
  assert.equal(r.observed, 2);
  assert.equal(r.mm, null); // volumes only: no per-area sum
  assert.equal(r.cubes.count, Math.floor(8e6 / macroUnit));
  assert.equal(intervalBalance(items, 2001, 2001).volume, null);
  // One glacier: sums of mm w.e. and of m³ agree with the single years.
  const timeline = windowTimeline(records, 'B36-26');
  const span = intervalBalance(timeline, 2020, 2022);
  const single = [2020, 2021, 2022].map(y => intervalBalance(timeline, y, y));
  close(span.volume, single.reduce((a, s) => a + (s.volume ?? 0), 0), 1);
  close(span.mm, single.reduce((a, s) => a + (s.mm ?? 0), 0), 1e-9);
  // The five-glacier timeline carries m³ directly.
  const all = intervalBalance(combinedTimeline(records), 1985, 2025);
  assert.ok(all.volume < 0);
});

test('normalized Zürich and national references share the exact destination cube encoding', async () => {
  const { parseZurichWater } = await import('../src/swiss-water.js');
  const { annualScale, switzerland } = await import('../src/story-model.js');
  const { cubeQuantity, exactVolume } = await import('../src/format.js');
  const files = ['swiss_water_observations', 'swiss_city_comparison_candidates', 'swiss_city_population'];
  const z = parseZurichWater(...files.map(file => read(`processed/swiss_water_cleaned/${file}.csv`)));
  const [resident, city, country] = [0, 1, 2].map(scale => annualScale(z, scale));
  assert.deepEqual([z.municipalityId, z.rateYear, z.residentsYear], ['0261', 2023, 2025]);
  assert.equal(resident.volume, 95.63);
  assert.equal(cubeQuantity(resident.cubes), 'Less than 1% of one cube');
  assert.equal(city.volume, 42_166_614.05);
  assert.equal(city.cubes.count, 42);
  close(city.cubes.fraction, 0.16661405, 1e-12);
  assert.equal(exactVolume(city.volume), "42'166'614.05 m³ / 42'166'614'050 L");
  assert.equal(switzerland.year, 2024);
  assert.equal(country.cubes.count, 916);
  assert.equal(country.cubes.fraction, 0);
});

test('stock and signed seasonal components remain available independently of annual net', async () => {
  const { composition, combinedTimeline } = await import('../src/story-model.js');
  const row = { glacierId: 'B36-26', year: 2025, area: 10, winter: 0, summer: -225, annual: null };
  const model = composition(row);
  assert.ok(model.body.volume > 0);
  assert.equal(model.winter.volume, 0);
  assert.equal(model.winter.cubes.fraction, 0);
  assert.equal(model.summer.volume, -2_250_000);
  assert.equal(model.summer.cubes.fraction, 0.25);
  assert.equal(model.annual.volume, null);
  assert.equal(model.annual.cubes, null);
  assert.equal(composition({ ...row, area: null }).body, null);
  const incomplete = records.map(record => record.glacierId === 'B36-26' && record.year === 2025
    ? { ...record, area: null } : record);
  const [year] = combinedTimeline(incomplete, { start: 2025, end: 2025 });
  assert.deepEqual([year.observedCount, year.partial, year.value], [4, true, null]);
});

test('fractional cells retain the same footprint and grow from the correct signed edge', async () => {
  const { cellFill } = await import('../src/pile.js');
  assert.deepEqual(cellFill(2, 104.5, 100, 1, 0.25), { height: 25, y: 221.5 });
  assert.deepEqual(cellFill(2, 104.5, 100, -1, 0.25), { height: 25, y: -221.5 });
  close(cellFill(0, 104.5, 100, 1, 95.63 / macroUnit).height, 0.009563, 1e-12);
});
