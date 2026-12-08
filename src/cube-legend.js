const faces = [
  [0, 'right', [[-1, -1], [1, -1], [1, 1], [-1, 1]]],
  [1, 'top', [[-1, -1], [-1, 1], [1, 1], [1, -1]]],
  [2, 'left', [[-1, -1], [1, -1], [1, 1], [-1, 1]]],
];

export function cubeFaces({ right, up, direction }) {
  return faces.map(([axis, tone, corners]) => {
    const sign = Math.sign(direction[axis]);
    if (Math.abs(direction[axis]) < 0.002) return '';
    const points = corners.map(corner => {
      const vertex = [...corner];
      vertex.splice(axis, 0, sign);
      const dot = basis => vertex.reduce((sum, value, i) => sum + value * basis[i], 0);
      return `${(50 + 26 * dot(right)).toFixed(1)},${(50 - 26 * dot(up)).toFixed(1)}`;
    });
    return `<polygon class="${tone}" points="${points.join(' ')}"/>`;
  }).join('');
}
