// CSV sources are bundled into the build as raw strings (Vite `?raw`), so the app never
// needs a network request for data and works in sandboxed previews.
import glacierCsv from '../data/massbalance_2025_r2025/massbalance_fixdate_2025_r2025.csv?raw';
import cityCsv from '../data/residents_cities_water_usage.csv?raw';
import municipalityCsv from '../data/KANTON_ZUERICH_469.csv?raw';
import waterCsv from '../data/processed/swiss_water_cleaned/swiss_water_observations.csv?raw';
import candidateCsv from '../data/processed/swiss_water_cleaned/swiss_city_comparison_candidates.csv?raw';
import populationCsv from '../data/processed/swiss_water_cleaned/swiss_city_population.csv?raw';
import { parseZurichWater } from './swiss-water.js';
import { parseCities, parseGlacierBalances } from './data.js';

export async function loadGlaciers(ids) {
  return parseGlacierBalances(glacierCsv, ids);
}

export async function loadCities() {
  return parseCities(cityCsv, municipalityCsv);
}

export async function loadZurichWater() {
  return parseZurichWater(waterCsv, candidateCsv, populationCsv);
}
