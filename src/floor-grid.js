// Geometry of the 0 m³ floor grid. Pure module: no DOM, no Three.js.
// One grid square is exactly one cube slot (cube edge × spacing). Wider squares of 5, 25 and 125
// cubes take over as the view zooms out, so lines never blur together but always bound whole cubes.

export const gridLevels = [1, 5, 25, 125]; // cubes along one side of a square
export const gridPhase = 2.5; // a bold line runs 2.5 slots from the origin: the edge of a 5 × 5 tower

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Line strength of each level, from the on-screen spacing (px) of one-cube lines.
export function gridWeights(cellPx) {
  return gridLevels.map(n => smooth(5, 7, n * cellPx) * (0.45 + 0.55 * smooth(20, 80, n * cellPx)));
}

// The smallest square that is clearly visible, in cubes per side (for the legend).
export function visibleSquare(cellPx) {
  return gridLevels.find(n => n * cellPx >= 6) ?? gridLevels.at(-1);
}

// Piles are placed along the screen's horizontal, which runs diagonally over the lattice (x and z
// each move by u / √2). Snapping u to `cubes` whole slots on both axes keeps every cube in a square.
export function snapToGrid(u, slot, cubes = 1) {
  const unit = cubes * slot * Math.SQRT2;
  return Math.round(u / unit) * unit;
}

// Offset (slots, on x and z) that puts a tower's footprint on the five-cube lines.
export function towerOffset(side) {
  return (gridPhase + side / 2) % 5;
}
