import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cumulativeHistory } from '../src/histogram.js';

const history = [
  { year: 2020, value: -9, observed: true },
  { year: 2021, value: null, observed: false },
  { year: 2022, value: 100, observed: true, partial: true },
  { year: 2023, value: 4, observed: true },
  { year: 2024, value: 0, observed: true },
  { year: 2025, value: -7, observed: true },
];

test('signed running changes skip incomplete years and keep zero observations', () => {
  assert.deepEqual(cumulativeHistory(history).map(d => d.value), [-9, null, null, -5, -5, -12]);
});

test('brushing starts at zero and excludes years outside the interval', () => {
  assert.deepEqual(cumulativeHistory(history, [2021, 2024]).map(d => d.value), [null, null, null, 4, 4, null]);
});

test('using the focused glacier history recomputes coverage and totals', () => {
  const focused = history.map(d => d.year === 2022 ? { year: 2022, value: -3, observed: true } : d);
  assert.deepEqual(cumulativeHistory(focused).map(d => d.value), [-9, null, -12, -8, -8, -15]);
});
