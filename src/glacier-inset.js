import geography from '../data/processed/swiss-glacier-map.json' with { type: 'json' };

// Both the national outline and SGI glacier points are in Swiss LV95.
const project = ([east, north]) => [8 + (east - 2_480_000) / 1800, 8 + (1_300_000 - north) / 1800];
const boundary = geography.polygons.flatMap(polygon => polygon.map(ring => {
  const points = ring.map(point => project(point).map(value => value.toFixed(1)).join(','));
  return `M${points.join('L')}Z`;
})).join('');
export const glacierLocations = {
  'B36-26': 'Bernese Alps · Valais',
  'B52-29': 'Saas Valley · Valais',
  'B52-24': 'Saas Valley · Valais',
  'B82-14': 'Val de Bagnes · Valais',
  'B45-04': 'Upper Valais · Italian border',
};

export function locationPoint(id) {
  return geography.locations[id] ? project(geography.locations[id]) : null;
}

// Switzerland with glacier points: `others` as faint dots, `id` (if any) as the bright selected one.
export function locationInset(id, others = []) {
  const dot = (gid, cls, r) => {
    const point = locationPoint(gid);
    return point ? `<circle class="${cls}" cx="${point[0]}" cy="${point[1]}" r="${r}"/>` : '';
  };
  const label = id ? 'Location of the selected glacier in Switzerland' : 'Locations of the glaciers in Switzerland';
  return `<svg viewBox="0 0 218 135" role="img" aria-label="${label}">
    <path class="inset-outline" d="${boundary}" fill-rule="evenodd"/>
    ${others.filter(g => g !== id).map(g => dot(g, id ? 'inset-other' : 'inset-glacier', id ? 2.6 : 3.4)).join('')}
    ${id ? dot(id, 'inset-glacier', 4) : ''}
  </svg>`;
}
