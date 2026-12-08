import test from 'node:test';
import assert from 'node:assert/strict';
import { gridLevels, gridPhase, gridWeights, snapToGrid, towerOffset, visibleSquare } from '../src/floor-grid.js';
import { capSlots, gridSlot, pileSlots } from '../src/pile.js';

const whole = v => Math.abs(v - Math.round(v)) < 1e-9;

test('every mountain and tower cube fills exactly one grid square', () => {
  // One-cube lines run at half-integer slots, so a cube fills a square when its centre is an integer.
  for (const s of [...pileSlots(3000, 'massif'), ...capSlots(3000, 200), ...pileSlots(300, 'cascade')]) assert.ok(whole(s.x) && whole(s.z));
  for (const side of [5, 8, 10]) {
    const o = towerOffset(side);
    for (let i = 0; i < side * side; i++) { const g = gridSlot(i, side); assert.ok(whole(g.x + o) && whole(g.z + o)); }
  }
});

test('towers start on a five-cube line (both edges when the side is a multiple of 5)', () => {
  for (const side of [5, 8, 10]) {
    assert.ok(whole((-side / 2 + towerOffset(side) - gridPhase) / 5));
    if (side % 5 === 0) assert.ok(whole((side / 2 + towerOffset(side) - gridPhase) / 5));
  }
});

test('snapped piles move by whole slots on both axes', () => {
  const slot = 1.045 * Math.cbrt(1_000_000);
  for (const cubes of [1, 5]) for (const u of [-8123.4, -3, 0, 777.7, 15000]) {
    const snapped = snapToGrid(u, slot, cubes);
    assert.ok(whole(snapped / Math.SQRT2 / slot / cubes));
    assert.ok(Math.abs(snapped - u) <= cubes * slot * Math.SQRT2 / 2 + 1e-6);
  }
});

test('the named grid square is always a visible one', () => {
  for (let px = 0.2; px < 400; px *= 1.1) assert.ok(gridWeights(px)[gridLevels.indexOf(visibleSquare(px))] > 0.2, `${px}`);
});
