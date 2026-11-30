// CSV sources are bundled into the build as raw strings (Vite `?raw`), so the app never
// needs a network request for data and works in sandboxed previews. The parser is unchanged.
import glacierCsv from '../data/massbalance_2025_r2025/massbalance_fixdate_2025_r2025.csv?raw';
import cityCsv from '../data/residents_cities_water_usage.csv?raw';
import municipalityCsv from '../data/KANTON_ZUERICH_469.csv?raw';
import { parseCities, parseGlacierBalances } from './data.js';

export async function loadGlaciers(ids) {
  return parseGlacierBalances(glacierCsv, ids);
}

export async function loadCities() {
  return parseCities(cityCsv, municipalityCsv);
}
