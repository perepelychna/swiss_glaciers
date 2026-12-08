// Pure calculations for the glacier story. No DOM, no Three.js.
import { litresToCubicMetres, waterEquivalentVolume, waterUseLitres } from './data.js';
import { quantifyVolume } from './cube-layout.js';

export const periods = [
  { days: 1, label: 'Day', short: 'day' },
  { days: 30, label: '30-day month', short: '30-day month' },
  { days: 365, label: '365-day year', short: '365-day year' },
];

export const residentSteps = [40, 50, 60, 70, 80];
export const residentsPerFloor = 10;
export const buildingUnit = 20; // m³ per cube
export const cityUnit = 34_560; // m³ per cube
// Screens 01–03 share one rounded cube: 100 × 100 × 100 m = 1'000'000 m³ = 1 billion litres.
// Amounts show as whole cubes, the last one partly filled.
export const macroUnit = 1_000_000;
export const specificUnit = 100; // mm w.e. per cube in the arena's specific-balance view
export const window = { start: 1985, end: 2025 };

// The five glaciers of the Variant 03 story (the overview page keeps its own set in data.js).
export const storyGlaciers = [
  { id: 'B36-26', name: 'Grosser Aletschgletscher', short: 'Aletsch' },
  { id: 'B52-29', name: 'Allalingletscher', short: 'Allalin' },
  { id: 'B52-24', name: 'Schwarzberggletscher', short: 'Schwarzberg' },
  { id: 'B82-14', name: 'Glacier du Giétro', short: 'Giétro' },
  { id: 'B45-04', name: 'Griesgletscher', short: 'Gries' },
];
export const storyGlacierIds = storyGlaciers.map(glacier => glacier.id);

export function seriesStart(records, glacierId) {
  return records.find(row => row.glacierId === glacierId && row.annual != null)?.year ?? null;
}

export function cityNameEn(name) {
  return name === 'Zurich' ? 'Zürich' : name;
}

export function quantify(volume, unit) {
  if (volume == null) return null;
  const result = quantifyVolume(Math.abs(volume), unit, Infinity);
  return { ...result, unit, volume, fraction: result.remainder / unit };
}

export function cityVolume(city, days, residents = city.residents) {
  return litresToCubicMetres(waterUseLitres(residents, city.litresPerResidentDay, days));
}

// Chapter 01: one cube is one day of one resident's use.
export function individual(city, days) {
  const unit = litresToCubicMetres(city.litresPerResidentDay);
  const volume = cityVolume(city, days, 1);
  return { litresPerDay: city.litresPerResidentDay, days, volume, cubes: quantify(volume, unit) };
}

// Chapter 02: illustrative building, one floor per ten residents.
export function building(city, residents, days) {
  const volume = cityVolume(city, days, residents);
  return { residents, floors: residents / residentsPerFloor, days, volume, cubes: quantify(volume, buildingUnit) };
}

// Chapter 03: whole city.
export function cityScale(city, days) {
  const volume = cityVolume(city, days);
  return { city, days, volume, cubes: quantify(volume, cityUnit) };
}

export function glacierRecord(records, glacierId, year) {
  return records.find(row => row.glacierId === glacierId && row.year === year) ?? null;
}

// Signed seasonal and annual water-equivalent volumes. Missing values stay null.
export function seasonal(record, cityAnnualVolume, unit = macroUnit) {
  if (!record) return null;
  const part = mm => {
    const volume = waterEquivalentVolume(mm, record.area);
    return { mm, volume, cubes: quantify(volume, unit) };
  };
  const winter = part(record.winter);
  const summer = part(record.summer);
  const annual = part(record.annual);
  const netGain = record.annual != null && record.annual > 0;
  const loss = annual.volume == null ? null : Math.max(0, -annual.volume);
  return {
    glacierId: record.glacierId,
    year: record.year,
    area: record.area,
    winter, summer, annual,
    netGain,
    loss,
    // Summer melt compared with a city's annual use. Always defined when observed.
    summerRatio: summer.volume == null || summer.volume >= 0 || !cityAnnualVolume ? null : -summer.volume / cityAnnualVolume,
    // Net-loss ratio is suppressed in net-gain years.
    lossRatio: netGain || loss == null || loss <= 0 || !cityAnnualVolume ? null : loss / cityAnnualVolume,
    summerDays: summer.volume == null || summer.volume >= 0 || !cityAnnualVolume ? null : -summer.volume / (cityAnnualVolume / 365),
  };
}

// Specific balance view: cubes count mm w.e. instead of volume.
export function specific(record) {
  if (!record) return null;
  const part = mm => ({ mm, volume: mm, cubes: mm == null ? null : quantify(mm, specificUnit) });
  return { winter: part(record.winter), summer: part(record.summer), annual: part(record.annual) };
}

// Every year of the window: observed records or an explicit gap (never zero).
export function windowTimeline(records, glacierId, range = window) {
  const out = [];
  for (let year = range.start; year <= range.end; year++) {
    const record = glacierRecord(records, glacierId, year);
    out.push(record ? { year, record, observed: record.annual != null } : { year, record: null, observed: false });
  }
  return out;
}

export function observedYears(records, glacierId, range = window) {
  return windowTimeline(records, glacierId, range).filter(item => item.observed).map(item => item.year);
}

// Keep the selected year when observed, otherwise the nearest observed year (later wins ties).
export function nearestObservedYear(records, glacierId, year, range = window) {
  const years = observedYears(records, glacierId, range);
  if (!years.length) return null;
  if (years.includes(year)) return year;
  return years.reduce((best, candidate) => {
    const d = Math.abs(candidate - year), bd = Math.abs(best - year);
    return d < bd || (d === bd && candidate > best) ? candidate : best;
  });
}

export function stepObservedYear(records, glacierId, year, direction, range = window) {
  const years = observedYears(records, glacierId, range);
  if (!years.length) return null;
  const index = years.indexOf(nearestObservedYear(records, glacierId, year, range));
  return years[Math.max(0, Math.min(years.length - 1, index + direction))];
}

export function gapRanges(records, glacierId, range = window) {
  const gaps = [];
  let start = null;
  for (const item of windowTimeline(records, glacierId, range)) {
    if (!item.observed && start === null) start = item.year;
    if (item.observed && start !== null) { gaps.push([start, item.year - 1]); start = null; }
  }
  if (start !== null) gaps.push([start, range.end]);
  return gaps;
}

export function arena(records, year, cityAnnualVolume) {
  return storyGlaciers.map(glacier => {
    const record = glacierRecord(records, glacier.id, year);
    const volume = seasonal(record, cityAnnualVolume);
    return {
      glacier,
      record,
      observed: volume != null && volume.annual.volume != null,
      volume,
      specific: specific(record),
    };
  });
}

export function stepIndex(length, index, direction) {
  return Math.max(0, Math.min(length - 1, index + direction));
}

// A group total requires one valid volume for each of the five glaciers.
export function combinedBalance(entries, key = 'annual') {
  const values = entries.map(entry => entry.volume?.[key].volume).filter(Number.isFinite);
  return {
    observedCount: values.length,
    value: values.length === storyGlaciers.length ? values.reduce((sum, value) => sum + value, 0) : null,
  };
}

export function combinedTimeline(records, range = window) {
  const out = [];
  for (let year = range.start; year <= range.end; year++) {
    const { value, observedCount } = combinedBalance(arena(records, year, null));
    out.push({ year, observed: value !== null, partial: observedCount > 0 && value === null, observedCount, value });
  }
  return out;
}

// Total glacier ice, estimated from the observed area by volume–area scaling
// (Bahr et al. 1997; c = 0.034 km^(3−2γ), γ = 1.375), shown as water equivalent
// (ice density 900 kg/m³) so it shares the cube with urban water and seasonal balances.
export const volumeArea = { c: 0.034, gamma: 1.375, iceDensity: 900 };
export const annualResidents = 40; // the illustrative building on screen 01

export function iceVolume(areaKm2) {
  if (!Number.isFinite(areaKm2) || areaKm2 <= 0) return null;
  const iceKm3 = volumeArea.c * areaKm2 ** volumeArea.gamma;
  const ice = iceKm3 * 1e9; // m³ of ice
  return { iceKm3, ice, volume: ice * volumeArea.iceDensity / 1000 };
}

// Ice body, winter gain and summer melt of one glacier-year on one cube unit.
export function composition(record, unit = macroUnit) {
  if (!record) return null;
  const body = iceVolume(record.area);
  const s = seasonal(record, null, unit);
  return { ...s, body: body && { ...body, cubes: quantify(body.volume, unit) } };
}

// Screen 01: one resident, one building or the whole city, per 365-day year.
// Human-scale unit: one cube is one resident's 365-day water use (95.63 m³ in Zürich).
export function residentYear(city) {
  return cityVolume(city, 365, 1);
}

// Macro cube of screens 01–03 expressed in resident-years (≈ 10'457 for Zürich).
export function macroResidentYears(city) {
  return macroUnit / residentYear(city);
}

// City of Zürich in the story: the 2023 per-resident rate (262 L/day) × the 2025 population
// (FSO, permanent residents). A cross-year modelled estimate, not a measured 2025 total
// (data/processed/swiss_water_cleaned): 440'935 × 262 L × 365 = 42'166'614 m³.
export const zurichPopulation = { residents: 440_935, year: 2025, source: 'FSO, permanent residents 2025' };
export function zurich2025(city) {
  return city ? { ...city, residents: zurichPopulation.residents, residentsYear: zurichPopulation.year } : city;
}

export const switzerland = {
  volume: 916_000_000,
  year: 2024,
  source: 'FSO · public drinking-water production',
  url: 'https://dam-api.bfs.admin.ch/hub/api/dam/assets/36768514/master#page=2',
  scope: 'Public drinking-water production. Excludes self-supply by commerce, industry and agriculture.',
};

// Screen 01 milestones on one fixed cube (the 1 billion litre macro cube that screens 02–03 share):
// 0 one Zürich resident · 1 the City of Zürich · 2 all of Switzerland, each per 365-day year.
export function annualScale(city, scale) {
  const volume = scale === 0 ? residentYear(city) : scale === 1 ? city.annualVolume ?? cityVolume(city, 365) : switzerland.volume;
  const residents = scale === 0 ? 1 : scale === 1 ? city.residents : null;
  return { scale, residents, volume, cubes: quantify(volume, macroUnit) };
}

// Screen 01 fills on its own: entering a scale, the water rises from empty to that scale's annual
// volume and then holds. Larger scales take a little longer, so a thousand cubes don't rush in.
export const fillSeconds = [2.5, 4, 6];
export function ambientFill(target, elapsedSeconds, duration) {
  if (!(duration > 0)) return target;
  const t = Math.max(0, Math.min(1, elapsedSeconds / duration));
  const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; // ease in and out
  return target * e;
}

// Signed sum of the annual net balances over a span of hydrological years (both ends included).
// Items are timeline entries: { year, observed, partial?, value? (m³) | record { annual mm, area km² } }.
// Unobserved years add nothing and are listed, so the total never hides a gap.
export function intervalBalance(items, from, to, unit = macroUnit) {
  const a = Math.min(from, to), b = Math.max(from, to);
  let volume = 0, mm = 0, observed = 0, hasMm = true;
  const missing = [], partial = [];
  for (const item of items) {
    if (item.year < a || item.year > b) continue;
    if (item.partial) { partial.push(item.year); continue; }
    const value = item.value ?? (item.record && waterEquivalentVolume(item.record.annual, item.record.area));
    if (!item.observed || value == null) { missing.push(item.year); continue; }
    observed++;
    volume += value;
    if (item.value != null) hasMm = false;
    else mm += item.record.annual;
  }
  const years = b - a + 1;
  return {
    from: a, to: b, years, observed, missing, partial,
    volume: observed ? volume : null,
    mm: observed && hasMm ? mm : null,
    cubes: observed ? quantify(volume, unit) : null,
  };
}
