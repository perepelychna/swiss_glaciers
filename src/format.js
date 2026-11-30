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

export function cubicMetres(value, maxDecimals = 2) {
  return `${swiss(value, maxDecimals)} m³`;
}

export function signedCubicMetres(value, maxDecimals = 2) {
  return `${signed(value, maxDecimals)} m³`;
}

// Compact millions, e.g. +82.10M m³.
export function millions(value, { sign = true } = {}) {
  if (value == null || !Number.isFinite(value)) return '–';
  const [whole, fraction] = Math.abs(value / 1e6).toFixed(2).split('.');
  const text = `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, "'")}.${fraction}`;
  const prefix = value < 0 && text !== '0.00' ? '−' : sign && value > 0 ? '+' : '';
  return `${prefix}${text}M m³`;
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
