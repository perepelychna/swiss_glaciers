import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWheelGate, flatMode, nextStop, sceneSelection, stepOption, cameraHome } from '../src/story-navigation.js';
import { cubeFaces } from '../src/cube-legend.js';
import { glacierLocations, locationPoint } from '../src/glacier-inset.js';
import { storyGlacierIds, intervalBalance } from '../src/story-model.js';

test('chapter-wheel navigation requires accumulated input and ignores its momentum tail', () => {
  const wheel = createWheelGate();
  assert.deepEqual([wheel(12, 'y', 0), wheel(40, 'y', 20), wheel(43, 'y', 45)], [0, 0, 1]);
  assert.equal(wheel(100, 'y', 100), 0);
  assert.equal(wheel(100, 'y', 350), 0);
  assert.equal(wheel(-110, 'y', 650), -1);
  const stops = [0, 800, 1600, 2500];
  assert.equal(nextStop(stops, 800, 1), 1600);
  assert.equal(nextStop(stops, 800, -1), 0);
  assert.equal(nextStop(stops, 2500, 1), undefined);
  assert.equal(nextStop(stops, 0, -1), undefined);
});

test('idle, reversal and horizontal gestures cannot count toward a vertical chapter step', () => {
  const wheel = createWheelGate();
  assert.equal(wheel(70, 'y', 0), 0);
  assert.equal(wheel(-40, 'y', 25), 0);
  assert.equal(wheel(60, 'x', 50), 0);
  assert.equal(wheel(40, 'y', 70), 0);
  assert.equal(wheel(60, 'y', 300), 0);
  assert.equal(wheel(35, 'y', 330), 1);
});

test('selection persists in a view, clears across chapters and has real locations', () => {
  const selected = sceneSelection(4, 4, null, 'B52-24');
  assert.equal(selected, 'B52-24');
  assert.equal(sceneSelection(4, 4, selected), selected);
  assert.equal(sceneSelection(4, 4, selected, null), null);
  assert.equal(sceneSelection(5, 4, selected), null);
  assert.equal(flatMode(true, true), true);
  assert.equal(flatMode(false, true), false);
  assert.equal(flatMode(false, false), true);
  assert.deepEqual(Object.keys(glacierLocations).sort(), [...storyGlacierIds].sort());
  const points = storyGlacierIds.map(locationPoint);
  assert.ok(points.every(([x, y]) => x >= 0 && x <= 218 && y >= 0 && y <= 135));
  assert.equal(new Set(points.map(String)).size, 5);
});

test('home camera clears user orbit, and the key adapts to side and underside views', () => {
  assert.deepEqual(cameraHome(), { yaw: 0, pitch: 0, zoom: 1 });
  const side = cubeFaces({ right: [1, 0, 0], up: [0, 1, 0], direction: [0, 0, 1] });
  assert.equal((side.match(/<polygon/g) ?? []).length, 1);
  const top = cubeFaces({ right: [1, 0, 0], up: [0, .8, -.6], direction: [0, .6, .8] });
  const underside = cubeFaces({ right: [1, 0, 0], up: [0, .8, .6], direction: [0, -.6, .8] });
  assert.match(top, /class="top"/);
  assert.match(underside, /class="top"/);
  assert.notEqual(top, underside);
});

test('window-local timeline intervals sum signed complete years even when selected backwards', () => {
  const timeline = [
    { year: 2022, value: 0, observed: true },
    { year: 2023, value: -1_250_000, observed: true },
    { year: 2024, value: null, observed: false, partial: true, observedCount: 4 },
    { year: 2025, value: 500_000, observed: true },
  ];
  const interval = intervalBalance(timeline, 2025, 2022);
  assert.equal(interval.volume, -750_000);
  assert.equal(interval.cubes.fraction, .75);
  assert.deepEqual(interval.partial, [2024]);
});

test('timeline step selection moves to adjacent years and respects bounds and gaps', () => {
  const years = [
    { value: 2025, selected: true },
    { value: 2024, disabled: true },
    { value: 2023 },
    { value: 2022 },
  ];
  assert.equal(stepOption(years, 1).value, 2023);
  assert.equal(stepOption(years, -1), undefined);
});
