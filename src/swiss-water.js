import { csvParse } from 'd3';
import { litresToCubicMetres, waterUseLitres } from './data.js';

const zurichId = '0261';

export const zurichRateSource = 'https://opendata.swiss/en/dataset/wasserverbrauch-pro-tag-und-kopf-liter/resource/e405521e-d9eb-415b-aa42-f9f4c3510c3e';
export const zurichPopulationSource = 'https://statistik.admin.ch/de/news/2026-0167';

// Read the same normalized inputs as the source Atlas. Keep the published rate and
// population alongside the calculated estimate and check both against the reference row.
export function parseZurichWater(observationsCsv, candidatesCsv, populationCsv) {
  const selectZurich = csv => csvParse(csv).filter(row => row.bfs_code === zurichId);
  const observations = selectZurich(observationsCsv);
  const rate = observations.find(row => row.period === 'daily' && row.year === '2023');
  const estimate = observations.find(row => row.period === 'annual' && row.is_estimate === 'true' && row.usable_as_city_total === 'true');
  const [candidate] = selectZurich(candidatesCsv);
  const [population] = selectZurich(populationCsv);
  if (!rate || !estimate || !candidate || !population) throw new Error('Missing Zürich water reference');

  const residents = Number(population.population);
  const litresPerResidentDay = Number(rate.per_capita_liters_day);
  const annualVolume = litresToCubicMetres(waterUseLitres(residents, litresPerResidentDay, 365));
  if (!Number.isInteger(residents) || residents <= 0 || !Number.isFinite(litresPerResidentDay) || litresPerResidentDay <= 0 ||
      annualVolume !== Number(estimate.water_volume_m3) || annualVolume !== Number(candidate.annual_water_volume_m3) ||
      estimate.measurement_type !== candidate.measurement_type || estimate.geographic_scope !== candidate.geographic_scope ||
      estimate.year !== candidate.reference_year || estimate.population_used !== population.population ||
      estimate.population_year !== population.year || rate.city !== population.city || candidate.city !== population.city) {
    throw new Error('Zürich water tables disagree');
  }
  return {
    name: population.city,
    municipalityId: zurichId,
    residents,
    residentsYear: Number(population.year),
    litresPerResidentDay,
    rateYear: Number(rate.year),
    annualVolume,
    scope: estimate.geographic_scope,
    rateSource: zurichRateSource,
    populationSource: zurichPopulationSource,
  };
}
