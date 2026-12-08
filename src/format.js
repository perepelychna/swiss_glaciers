// Swiss number formatting with an apostrophe as the thousands separator.
// Pure functions: no DOM, no renderer.

export function swiss(value, maxDecimals = 2) {
  if (value == null || !Number.isFinite(value)) return '–';
  const factor = 10 ** maxDecimals;
  const rounded = Math.round(Math.abs(value) * factor) / factor;
  let [whole, fraction = ''] = rounded.toFixed(maxDecimals).split('.');
  fraction = fraction.replace(/0+$/, '');
  whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  const sign = value < 0 && rounded !== 0 ? '−' : '';
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function signed(value, maxDecimals = 2) {
  if (value == null || !Number.isFinite(value)) return '–';
  return value > 0 ? `+${swiss(value, maxDecimals)}` : swiss(value, maxDecimals);
}

// Every volume is shown in litres (1 m³ = 1'000 litres): whole litres below a million, then
// readable words, e.g. "95'630 litres", "43.3 billion litres", "11.8 trillion litres".
// Inputs stay in m³, as the data and models use them.
const litreScales = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']];
export function litres(cubicMetresValue, { sign = false } = {}) {
  if (cubicMetresValue == null || !Number.isFinite(cubicMetresValue)) return '–';
  const value = cubicMetresValue * 1000;
  const abs = Math.abs(value);
  let text = `${swiss(abs, abs < 10 ? 1 : 0)} litres`;
  for (const [n, word] of litreScales) {
    if (abs >= n * 0.9995) {
      const v = abs / n;
      text = `${swiss(v, v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${word} litres`;
      break;
    }
  }
  if (text.startsWith('0 ') || text === '0.0 litres') return '0 litres';
  const prefix = value < 0 ? '−' : sign && value > 0 ? '+' : '';
  return `${prefix}${text}`;
}

// Older names, kept so every call site switches to litres at once.
export function cubicMetres(value) {
  return litres(value);
}

export function signedCubicMetres(value) {
  return litres(value, { sign: true });
}

export function millions(value, { sign = true } = {}) {
  return litres(value, { sign });
}

export function mmWe(value) {
  if (value == null) return 'No observation';
  return `${signed(value, 0)} mm w.e.`;
}

export function hydrologicalYear(endYear) {
  return `${endYear - 1}/${String(endYear).slice(-2)}`;
}

export function ratio(value, decimals = 2) {
  return value == null ? null : `${swiss(value, decimals)}×`;
}

export function plural(count, one, many = `${one}s`) {
  return `${swiss(count, 0)} ${count === 1 ? one : many}`;
}

// Exact arithmetic readings at the precision of the fixed-date inputs.
export function exactVolume(value, { sign = false } = {}) {
  if (value == null || !Number.isFinite(value)) return 'Unavailable';
  const format = sign ? signed : swiss;
  return `${format(value, 5)} m³ / ${format(value * 1000, 2)} L`;
}

export function cubeQuantity(cubes) {
  if (!cubes) return 'Unavailable';
  const percent = Math.round(cubes.fraction * 100);
  const full = plural(cubes.count + Number(percent === 100), 'cube');
  if (!cubes.fraction || percent === 100 || (percent === 0 && cubes.count)) return full;
  const partial = percent === 0 ? 'Less than 1% of one cube' : `${percent}% of one cube`;
  return cubes.count ? `${full} + ${partial}` : partial;
}
