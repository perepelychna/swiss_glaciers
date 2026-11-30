// Deterministic "organic stepped pyramid" slot order for any cube count.
// Pure module: integer grid slots, independent of Three.js.
// The order is a global ranking, so the first N slots never change when N grows:
// adding cubes only ever adds new slots on top of the existing pile.

const radial = 1;
// Mound: a broad stepped pyramid (urban water). Peak and cascade: compact, tall glacier columns
// (winter ice above 0 m³, meltwater hanging below) so volumes read vertically.
export const shapes = { mound: 1.3, peak: 0.42, cascade: 0.3 };

function noise(x, z) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function priority(x, y, z, vertical) {
  return Math.hypot(x * 0.95, z * 1.05) * radial + y * vertical + noise(x, z) * 0.8;
}

const caches = {};

function build(radius, height, vertical) {
  const slots = [];
  for (let x = -radius; x <= radius; x++) {
    for (let z = -radius; z <= radius; z++) {
      for (let y = 0; y < height; y++) slots.push({ x, y, z, p: priority(x, y, z, vertical) });
    }
  }
  slots.sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x || a.z - b.z);
  // Any slot outside this grid has at least this priority, so earlier slots are final.
  const bound = Math.min((radius + 1) * 0.95 * radial, height * vertical);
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
