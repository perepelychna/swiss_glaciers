// Derive visible controls and counts from the rendered mode and its chart inputs.
export function viewControls({ chapter, flat, focus }) {
  return {
    scale: chapter === 0 && !flat,
    reference: chapter === 4 && !focus,
    formation: !flat,
    camera: !flat,
    stock: chapter !== 0,
  };
}

export function cubeCounts(bars, separateWater) {
  const counts = new Map();
  for (const bar of bars) {
    for (const part of bar.parts) {
      const key = separateWater ? bar.name : part.kind;
      const current = counts.get(key);
      const known = part.cubes != null;
      counts.set(key, {
        key, kind: part.kind,
        cubes: (current?.cubes ?? 0) + (part.cubes ?? 0),
        signedCubes: (current?.signedCubes ?? 0) + (part.cubes ?? 0) * (part.dir ?? 1),
        available: (current?.available ?? 0) + Number(known),
        total: (current?.total ?? 0) + 1,
      });
    }
  }
  return [...counts.values()];
}

export function chartHeight(top, bottom) {
  return Math.max(0, bottom - top);
}
