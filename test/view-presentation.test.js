import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartHeight, cubeCounts, viewControls } from '../src/view-presentation.js';
import { annualScale, macroUnit } from '../src/story-model.js';

test('controls follow the active projection and units', () => {
  const story = { chapter: 0, flat: true };
  assert.deepEqual(viewControls(story), {
    scale: false, reference: false, formation: false, camera: false, stock: false,
  });
  assert.equal(viewControls({ chapter: 4, focus: 'B36-26' }).reference, false);
  assert.equal(viewControls({ chapter: 5, flat: true }).stock, true);
  assert.equal(viewControls({ chapter: 5, flat: false }).formation, true);
});

test('legend keeps fractional water, signed seasonal categories and stock separate', () => {
  const resident = annualScale({ litresPerResidentDay: 262, residents: 1 }, 0);
  assert.equal(resident.cubes.fraction, 95.63 / macroUnit);
  const water = cubeCounts([
    { name: 'Resident', parts: [{ kind: 'water', cubes: resident.cubes.fraction }] },
    { name: 'Switzerland', parts: [{ kind: 'water', cubes: 916 }] },
  ], true);
  assert.deepEqual(water.map(row => [row.key, row.cubes]), [
    ['Resident', 95.63 / macroUnit], ['Switzerland', 916],
  ]);
  const glaciers = cubeCounts([
    { parts: [{ kind: 'winter', cubes: 2.25 }, { kind: 'melt', cubes: 4.125 }, { kind: 'body', cubes: 800 }] },
    { parts: [{ kind: 'winter', cubes: 0 }, { kind: 'melt', cubes: null }, { kind: 'body', cubes: 200 }] },
  ], false);
  assert.deepEqual(glaciers.map(row => [row.key, row.cubes, row.available, row.total]), [
    ['winter', 2.25, 2, 2], ['melt', 4.125, 1, 2], ['body', 1000, 2, 2],
  ]);
});

test('chart clearance uses the measured bottom edge without a minimum height that overlaps it', () => {
  assert.equal(chartHeight(540, 641), 101);
  assert.equal(chartHeight(540, 579), 39);
  assert.equal(chartHeight(540, 520), 0);
});
