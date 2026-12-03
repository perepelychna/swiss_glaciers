// Pure calculations for the six-chapter story. No DOM, no Three.js.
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
export const macroGrouping = 27; // 3 × 3 × 3 city cubes
export const macroUnit = cityUnit * macroGrouping; // 933'120 m³ per cube
export const specificUnit = 100; // mm w.e. per cube in the arena's specific-balance view
export const window = { start: 1985, end: 2025 };

// The five glaciers of the Variant 03 story (the overview page keeps its own set in data.js).
export const storyGlaciers = [
  { id: 'B36-26', name: 'Grosser Aletschgletscher', short: 'Aletsch' },
  { id: 'B43-03', name: 'Rhônegletscher', short: 'Rhône' },
  { id: 'B56-03', name: 'Findelengletscher', short: 'Findelen' },
  { id: 'A10g-05', name: 'Silvrettagletscher', short: 'Silvretta' },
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
  return { ...result, unit, volume };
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
    summerRatio: summer.volume == null || !cityAnnualVolume ? null : -summer.volume / cityAnnualVolume,
    // Net-loss ratio is suppressed in net-gain years.
    lossRatio: netGain || loss == null || loss <= 0 || !cityAnnualVolume ? null : loss / cityAnnualVolume,
    summerDays: summer.volume == null || !cityAnnualVolume ? null : -summer.volume / (cityAnnualVolume / 365),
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
    return {
      glacier,
      record,
      observed: Boolean(record && record.annual != null),
      volume: seasonal(record, cityAnnualVolume),
      specific: specific(record),
    };
  });
}

export function stepIndex(length, index, direction) {
  return Math.max(0, Math.min(length - 1, index + direction));
}

// Combined five-glacier net balance (m³ water equivalent) per hydrological year.
// A year is `partial` when fewer than five series are observed; it is a gap only when none are.
export function combinedTimeline(records, range = window) {
  const out = [];
  for (let year = range.start; year <= range.end; year++) {
    let value = 0, observedCount = 0;
    for (const glacier of storyGlaciers) {
      const record = glacierRecord(records, glacier.id, year);
      if (!record || record.annual == null) continue;
      value += waterEquivalentVolume(record.annual, record.area);
      observedCount++;
    }
    out.push({ year, observed: observedCount > 0, partial: observedCount > 0 && observedCount < storyGlaciers.length, observedCount, value: observedCount ? value : null });
  }
  return out;
}

// Total glacier ice, estimated from the observed area by volume–area scaling
// (Bahr et al. 1997; c = 0.034 km^(3−2γ), γ = 1.375), shown as water equivalent
// (ice density 900 kg/m³) so it shares the cube with urban water and seasonal balances.
export const volumeArea = { c: 0.034, gamma: 1.375, iceDensity: 900 };
export const annualResidents = 40; // the illustrative building on screen 01

export function iceVolume(areaKm2) {
  if (areaKm2 == null || !(areaKm2 > 0)) return null;
  const iceKm3 = volumeArea.c * areaKm2 ** volumeArea.gamma;
  const ice = iceKm3 * 1e9; // m³ of ice
  return { iceKm3, ice, volume: ice * volumeArea.iceDensity / 1000 };
}

// Ice body, winter gain and summer melt of one glacier-year on one cube unit.
export function composition(record, unit = macroUnit) {
  if (!record || record.annual == null) return null;
  const body = iceVolume(record.area);
  const s = seasonal(record, null, unit);
  return { ...s, body: { ...body, cubes: quantify(body.volume, unit) } };
}

// Screen 01: one resident, one building or the whole city, per 365-day year.
// Human-scale unit: one cube is one resident's 365-day water use (95.63 m³ in Zürich).
export function residentYear(city) {
  return cityVolume(city, 365, 1);
}

// Macro cube of screens 02–03 expressed in resident-years (≈ 9'758 for Zürich).
export function macroResidentYears(city) {
  return macroUnit / residentYear(city);
}

// All of Switzerland: the public water supply delivered 914 million m³ in 2021, the latest national
// figure (FSO 2023, cited by BAFU "Water use", based on SVGW statistics).
export const switzerland = { volume: 914e6, year: 2021, source: 'FSO 2023 via BAFU · public water supply 2021' };

// Screen 01 milestones on one fixed cube (the 933'120 m³ macro cube that screens 02–03 share):
// 0 one Zürich resident · 1 the City of Zürich · 2 all of Switzerland, each per 365-day year.
export function annualScale(city, scale) {
  const volume = scale === 0 ? residentYear(city) : scale === 1 ? cityVolume(city, 365) : switzerland.volume;
  const residents = scale === 0 ? 1 : scale === 1 ? city.residents : null;
  return { scale, residents, volume, cubes: quantify(volume, macroUnit) };
}

// Scroll-driven fill between the milestones: t runs 0 → 2 (resident → Zürich → Switzerland). Each
// step rests on its milestone for the first and last quarter, and the volume between them grows
// geometrically, so the fill keeps a steady visual pace across six orders of magnitude.
export function fillVolume(city, t) {
  const v = [0, 1, 2].map(k => annualScale(city, k).volume);
  const s = Math.max(0, Math.min(2, t));
  const k = Math.min(1, Math.floor(s));
  const f = s - k;
  const e = f <= 0.25 ? 0 : f >= 0.75 ? 1 : (x => x * x * (3 - 2 * x))((f - 0.25) / 0.5);
  return Math.exp(Math.log(v[k]) + (Math.log(v[k + 1]) - Math.log(v[k])) * e);
}
