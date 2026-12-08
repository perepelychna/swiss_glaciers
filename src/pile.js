// Deterministic "organic stepped pyramid" slot order for any cube count.
// Pure module: integer grid slots, independent of Three.js.
// The order is a global ranking, so the first N slots never change when N grows:
// adding cubes only ever adds new slots on top of the existing pile.

const radial = 1;
// Mound: a broad stepped pyramid (urban water). Peak and cascade: compact, tall glacier columns
// (winter ice above 0 m³, meltwater hanging below) so volumes read vertically.
export const shapes = { mound: 1.3, peak: 0.42, cascade: 0.3, massif: 0.62 };

function noise(x, z) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function columnProfile(x, z, vertical) {
  const radius = Math.hypot(x * 0.95, z * 1.05);
  const angle = Math.atan2(z, x);
  const shoulder = 1 + 0.055 * Math.sin(angle * 2 + 0.6) + 0.075 * Math.cos(angle * 3 - 0.8);
  const slope = vertical * (1 + 0.14 * Math.sin(angle + 0.45) * Math.min(1, radius / 4));
  return { base: radius * shoulder * radial + noise(x, z) * 0.8, slope };
}

const caches = {};

function build(radius, height, vertical) {
  const slots = [];
  for (let x = -radius; x <= radius; x++) {
    for (let z = -radius; z <= radius; z++) {
      const { base, slope } = columnProfile(x, z, vertical);
      for (let y = 0; y < height; y++) slots.push({ x, y, z, p: base + y * slope });
    }
  }
  slots.sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x || a.z - b.z);
  // Any slot outside this grid has at least this priority, so earlier slots are final.
  const bound = Math.min((radius + 1) * 0.95 * 0.87 * radial, height * vertical * 0.86);
  let valid = 0;
  while (valid < slots.length && slots[valid].p < bound) valid++;
  return { slots, valid };
}

export function pileSlots(count, shape = 'mound') {
  const vertical = shapes[shape];
  const cache = caches[shape];
  if (cache && count <= cache.valid) return cache.slots.slice(0, count);
  let radius = Math.ceil(Math.cbrt(count * 1.6)) + 3;
  for (;;) {
    const height = Math.ceil(radius / vertical) + 3;
    const result = build(radius, height, vertical);
    if (result.valid >= count) {
      caches[shape] = result;
      return result.slots.slice(0, count);
    }
    radius = Math.ceil(radius * 1.3) + 1;
  }
}

// Footprint and height of the first `count` slots, in slot units.
const extents = new Map();
export function pileExtent(count, shape = 'mound') {
  const key = `${shape}:${count}`;
  if (extents.has(key)) return extents.get(key);
  if (extents.size > 2000) extents.clear();
  const slots = pileSlots(count, shape);
  let minX = 0, maxX = 0, minZ = 0, maxZ = 0, maxY = 0;
  for (const s of slots) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
    maxY = Math.max(maxY, s.y + 1);
  }
  const result = { minX, maxX, minZ, maxZ, height: count ? maxY : 0 };
  extents.set(key, result);
  return result;
}

// Snow cap: `count` cubes laid over the top of the first `base` slots of a shape, one per
// column, summit first, so winter accumulation reads as a white layer on the ice body.
const capCache = new Map();
export function capSlots(base, count, shape = 'massif') {
  const key = `${shape}:${base}`;
  let order = capCache.get(key);
  if (!order || order.length < count) {
    const heights = new Map();
    for (const s of pileSlots(base, shape)) {
      const k = `${s.x},${s.z}`;
      heights.set(k, Math.max(heights.get(k) ?? 0, s.y + 1));
    }
    if (!heights.size) heights.set('0,0', 0);
    const columns = [...heights].map(([k, h]) => { const [x, z] = k.split(',').map(Number); return { x, z, h }; });
    columns.sort((a, b) => b.h - a.h || Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || a.x - b.x || a.z - b.z);
    order = [];
    for (let layer = 0; order.length < count; layer++) {
      for (const c of columns) { order.push({ x: c.x, y: c.h + layer, z: c.z }); if (order.length >= count) break; }
    }
    if (capCache.size > 200) capCache.clear();
    capCache.set(key, order);
  }
  return order.slice(0, count);
}

// ── Counting grid (hover) ──
// Layers are built from 3 × 3 tiles (9 cubes) with a small gap between tiles, so nines can be counted.
export const tileGap = 0.45;

// Towers share one fixed 8 × 8 footprint (layers of 64), Aletsch included, so heights compare; never widened to fit the
// screen: the camera zooms out instead. Footprints that are multiples of 3 keep their 3 × 3 tiles.
export const TOWER_SIDE = 8;
const tiled = side => side % 3 === 0;

export function tileSpan(side) {
  return (side - 1) + (tiled(side) ? (side / 3 - 1) * tileGap : 0);
}

export function gridSlot(k, side) {
  const ix = k % side, iz = Math.floor(k / side) % side;
  const span = tileSpan(side);
  const gx = tiled(side) ? Math.floor(ix / 3) * tileGap : 0, gz = tiled(side) ? Math.floor(iz / 3) * tileGap : 0;
  return { x: ix + gx - span / 2, z: iz + gz - span / 2, y: Math.floor(k / (side * side)) };
}

// Keep the full cell footprint, with the signed fill anchored at its inner edge.
export function cellFill(slotY, spacing, size, direction, fraction) {
  const height = size * fraction;
  return { height, y: direction * (slotY * spacing + height / 2) };
}
