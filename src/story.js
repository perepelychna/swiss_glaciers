// Main route: six-chapter, two-axis scrollytelling.
// Vertical scroll moves between chapters; steppers, arrow keys and horizontal swipes
// change the parameters inside the active chapter.
import { loadCities, loadGlaciers } from './load.js';
import {
  arena, building, cityNameEn, cityScale, cityUnit, glacierRecord, individual, macroGrouping, macroUnit,
  nearestObservedYear, periods, quantify, residentSteps, seasonal, specificUnit, stepIndex, stepObservedYear,
  storyGlaciers, storyGlacierIds, seriesStart, observedYears, window as yearWindow, windowTimeline, buildingUnit, cityVolume,
  combinedTimeline,
} from './story-model.js';
import { cubicMetres, hydrologicalYear, millions, mmWe, plural, signed, signedCubicMetres, swiss } from './format.js';
import { createHistogram } from './histogram.js';

const $ = selector => document.querySelector(selector);
const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => reducedQuery.matches;
const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const state = {
  chapter: 0,
  period: 1, // index into periods; shared by chapters 01–03
  residents: 0, // index into residentSteps
  city: 0,
  glacier4: 0,
  glacier5: 0,
  year5: yearWindow.end, // requested year; the shown year is the nearest observation
  year6: yearWindow.end,
  mode6: 'volume',
  pinned: null,
};

let cities = [];
let records = [];
let stage = null;
let histogram = null;
let histogram6 = null;
const steppers = {};
const primary = ['period', 'residents', null, 'glacier4', 'year5', 'year6'];

// ───────────────────────────── controls ─────────────────────────────

// Segmented toggle (chapters 01–03): every option visible, no dropdown.
function createSegmented(key, label, options, onChange) {
  const root = document.createElement('div');
  root.className = 'segmented glass';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', label);
  const api = {
    root,
    refresh() {
      root.innerHTML = options().map(o => `<button type="button" data-value="${esc(o.value)}" aria-pressed="${o.selected}">${esc(o.label)}</button>`).join('');
    },
  };
  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-value]');
    if (button) onChange(button.dataset.value);
  });
  steppers[key] = api;
  return root;
}

function createStepper(key, label, options, onChange, { reverse = false, plain = false } = {}) {
  const id = `stepper-${key}`;
  const root = document.createElement('div');
  root.className = 'stepper glass';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-labelledby', `${id}-label`);
  root.dataset.stepper = key;
  root.innerHTML = `
    <button type="button" class="step prev" aria-label="Previous ${esc(label.toLowerCase())}">‹</button>
    <label id="${id}-label" for="${id}">${esc(label)}</label>
    ${plain ? `<output id="${id}" class="step-value" aria-live="polite"></output>` : `<select id="${id}"></select>`}
    <button type="button" class="step next" aria-label="Next ${esc(label.toLowerCase())}">›</button>`;
  const select = root.querySelector('select, output');
  const prev = root.querySelector('.prev');
  const next = root.querySelector('.next');

  const api = {
    root,
    refresh() {
      const list = options();
      if (plain) select.textContent = list.find(o => o.selected)?.label ?? '';
      else select.innerHTML = list.map(o => `<option value="${esc(o.value)}"${o.disabled ? ' disabled' : ''}${o.selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
      const index = list.findIndex(o => o.selected);
      const before = list.slice(0, index).some(o => !o.disabled);
      const after = list.slice(index + 1).some(o => !o.disabled);
      prev.disabled = reverse ? !after : !before;
      next.disabled = reverse ? !before : !after;
    },
    step(direction) {
      if (reverse) direction = -direction;
      const list = options();
      let index = list.findIndex(o => o.selected);
      do index += direction; while (index >= 0 && index < list.length && list[index].disabled);
      if (index >= 0 && index < list.length) onChange(list[index].value);
    },
  };
  prev.addEventListener('click', () => api.step(-1));
  next.addEventListener('click', () => api.step(1));
  select.addEventListener('change', () => onChange(select.value));
  steppers[key] = api;
  return root;
}

function buildControls() {
  const periodOptions = () => periods.map((p, i) => ({ value: i, label: ['Day', 'Month', 'Year'][i] ?? p.label, selected: i === state.period }));
  const setPeriod = value => { state.period = Number(value); render(); };
  // Each chapter 01–03 has its own period stepper, sharing one state.
  for (const n of [1, 2]) {
    const key = n === 1 ? 'period' : `period${n}`;
    $(`#ch${n}-controls`).append(createSegmented(key, 'Period', periodOptions, setPeriod));
  }
  $('#ch2-controls').prepend(createStepper('residents', 'Residents',
    () => residentSteps.map((r, i) => ({ value: i, label: `${r} residents`, selected: i === state.residents })),
    value => { state.residents = Number(value); render(); }, { plain: true }));
  const glacierOptions = key => () => storyGlaciers.map((g, i) => ({ value: i, label: g.name, selected: i === state[key] }));
  $('#ch4-controls').append(createStepper('glacier4', 'Glacier', glacierOptions('glacier4'),
    value => { state.glacier4 = Number(value); render(); }, { plain: true }));
  $('#ch5-controls').append(createStepper('glacier5', 'Glacier', glacierOptions('glacier5'), value => selectGlacier5(Number(value)), { plain: true }));
  $('#ch5-controls').append(createStepper('year5', 'Hydrological year', () => {
    const glacier = storyGlaciers[state.glacier5];
    const shown = shownYear5();
    return windowTimeline(records, glacier.id).toReversed().map(item => ({
      value: item.year,
      label: item.observed ? hydrologicalYear(item.year) : `${hydrologicalYear(item.year)} · no observation`,
      disabled: !item.observed,
      selected: item.year === shown,
    }));
  }, value => { state.year5 = Number(value); render(); }, { reverse: true, plain: true }));
  $('#ch6-controls').append(createStepper('year6', 'Hydrological year', () => {
    const years = [];
    for (let y = yearWindow.end; y >= yearWindow.start; y--) years.push(y);
    return years.map(y => ({ value: y, label: hydrologicalYear(y), selected: y === state.year6 }));
  }, value => { state.year6 = Number(value); render(); }, { reverse: true, plain: true }));
  const toggle = document.createElement('div');
  toggle.className = 'toggle glass';
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', 'Unit');
  toggle.innerHTML = `
    <button type="button" data-mode="volume">Volume (M m³)</button>
    <button type="button" data-mode="specific">Specific Balance (mm w.e.)</button>`;
  toggle.addEventListener('click', event => {
    const mode = event.target.closest('button')?.dataset.mode;
    if (mode) { state.mode6 = mode; render(); }
  });
  $('#ch6-controls').append(toggle);

  $('#ch5-pills').innerHTML = storyGlaciers.map((g, i) => `<button type="button" class="pill" data-glacier="${i}">${esc(g.short)}</button>`).join('');
  $('#ch5-pills').addEventListener('click', event => {
    const button = event.target.closest('[data-glacier]');
    if (button) selectGlacier5(Number(button.dataset.glacier));
  });

  $('#ch4-cta').addEventListener('click', () => {
    state.glacier5 = state.glacier4;
    goToChapter(4);
    render();
  });

  histogram = createHistogram($('#ch5-histogram'), {
    onSelect: year => { state.year5 = year; render(); },
    onGap: (year, event) => showGapCard(year, event.clientX, event.clientY),
    onHover: (year, event) => { if (!state.pinned) showYearCard(year, event); },
    onLeave: () => { if (!state.pinned) showTooltip(null); },
  });
  // Chapter 05: combined five-glacier net balance; a click moves all five glaciers to that year.
  histogram6 = createHistogram($('#ch6-histogram'), {
    id: 'gap-hatch-6',
    minExtent: 1e6,
    onSelect: year => { state.year6 = year; render(); },
    onHover: (year, event) => showCombinedCard(year, event),
    onLeave: () => showTooltip(null),
  });
}

function selectGlacier5(index) {
  state.glacier5 = index;
  render();
}

function shownYear5() {
  return nearestObservedYear(records, storyGlaciers[state.glacier5].id, state.year5);
}

// ───────────────────────────── models ─────────────────────────────

const zurich = () => cities.find(c => c.name === 'Zurich');
const edgeOf = volume => Math.cbrt(volume);

function models() {
  const period = periods[state.period];
  const city = zurich(); // the story is Zürich only
  const zurichYear = cityVolume(zurich(), 365);
  const cityYear = cityVolume(city, 365);
  const g4 = storyGlaciers[state.glacier4];
  const g5 = storyGlaciers[state.glacier5];
  const year5 = shownYear5();
  return {
    period,
    city,
    zurichYear,
    cityYear,
    m1: individual(zurich(), period.days),
    m2: building(zurich(), residentSteps[state.residents], period.days),
    m3: { city: zurich(), volume: zurichYear, cubes: quantify(zurichYear, macroUnit) },
    m4: {
      glacier: g4,
      city: quantify(cityYear, macroUnit),
      seasonal: seasonal(glacierRecord(records, g4.id, yearWindow.end), cityYear),
    },
    m5: {
      glacier: g5,
      year: year5,
      seasonal: seasonal(glacierRecord(records, g5.id, year5), zurichYear),
      zurich: quantify(zurichYear, macroUnit),
      timeline: windowTimeline(records, g5.id),
    },
    m6: arena(records, state.year6, zurichYear),
    m6z: quantify(zurichYear, macroUnit),
    m6t: combinedTimeline(records),
  };
}

// ───────────────────────────── layout (NDC safe areas) ─────────────────────────────

function isNarrow() {
  return window.innerWidth < 860 || window.innerWidth / window.innerHeight < 1.05;
}

function safeArea(chapter) {
  if (isNarrow()) {
    const wide = { x0: -0.9, x1: 0.9 };
    return [
      { ...wide, y0: -0.55, y1: 0.0, w: -0.42 },
      { ...wide, y0: -0.55, y1: 0.0, w: -0.42 },
      { ...wide, y0: -0.55, y1: 0.0, w: -0.42 },
      { ...wide, y0: -0.55, y1: -0.02, w: -0.42 },
      { x0: -0.72, x1: 0.9, y0: -0.56, y1: -0.04, w: -0.22 },
      { ...wide, y0: -0.5, y1: -0.06, w: -0.24 },
    ][chapter];
  }
  return [
    { x0: -0.3, x1: 0.6, y0: -0.6, y1: 0.22, w: -0.34 },
    { x0: -0.3, x1: 0.6, y0: -0.6, y1: 0.22, w: -0.34 },
    { x0: -0.1, x1: 0.6, y0: -0.6, y1: 0.22, w: -0.34 },
    { x0: -0.5, x1: 0.62, y0: -0.6, y1: 0.22, w: -0.3 },
    { x0: -0.1, x1: 0.86, y0: -0.5, y1: 0.7, w: 0.34 },
    { x0: -0.86, x1: 0.84, y0: -0.5, y1: 0.24, w: -0.08 },
  ][chapter];
}

// Place items left-to-right along the waterline, centred on 0, with a gap.
function row(items, gap) {
  const total = items.reduce((sum, item) => sum + item.width, 0) + gap * (items.length - 1);
  let cursor = -total / 2;
  return items.map(item => {
    const u = cursor + item.width / 2 - item.centre;
    cursor += item.width + gap;
    return u;
  });
}

let boundsOf = null; // injected from stage module

function pileWidth(spec) {
  const b = boundsOf({ ...spec, u: 0 });
  return b ? { width: b.r - b.l, centre: (b.r + b.l) / 2 } : { width: 0, centre: 0 };
}

function tooltipData(kind, m, extra = {}) {
  return { kind, ...extra, m };
}

function sceneFor(chapter, m) {
  const safe = safeArea(chapter);
  const base = { safe, waterline: safe.w, piles: [], glass: 0.42 };
  if (chapter === 0) {
    const edge = edgeOf(m.m1.cubes.unit);
    const pile = { id: 'c1', kind: 'urban', count: m.m1.cubes.count, edge, dir: 1, interactive: true, data: { kind: 'info', n: 1 } };
    const w = pileWidth(pile);
    const [uPerson, uPile] = row([{ width: 1.2, centre: 0 }, w], Math.max(1.6, w.width * 0.35));
    return { ...base, piles: [{ ...pile, u: uPile }], person: { u: uPerson }, minHalfHeight: 2.4 };
  }
  if (chapter === 1) {
    const edge = edgeOf(buildingUnit);
    const pile = { id: 'c2', kind: 'urban', count: m.m2.cubes.count, edge, dir: 1, interactive: true, data: { kind: 'info', n: 2 } };
    const w = pileWidth(pile);
    const [uBuilding, uPile] = row([{ width: 17, centre: 0 }, w.width ? w : { width: edge, centre: 0 }], 12);
    return { ...base, piles: [{ ...pile, u: uPile }], building: { u: uBuilding, floors: m.m2.floors }, person: { u: uBuilding - 17 / 2 - 1.8 }, minHalfHeight: 26 };
  }
  if (chapter === 2) {
    const edge = edgeOf(macroUnit);
    return { ...base, piles: [{ id: 'c3', kind: 'urban', count: m.m3.cubes.count, edge, dir: 1, u: 0, interactive: true, data: { kind: 'info', n: 3 } }], minHalfHeight: edge * 4 };
  }
  if (chapter === 3) {
    const edge = edgeOf(macroUnit);
    const city = { id: 'city', kind: 'urban', count: m.m4.city.count, edge, dir: 1, interactive: true, data: tooltipData('city4', m) };
    const loss = m.m4.seasonal?.annual.cubes && m.m4.seasonal.annual.volume < 0 ? m.m4.seasonal.annual.cubes.count : 0;
    const glacier = { id: 'g4', kind: 'melt', count: loss, edge, dir: 1, interactive: true, data: tooltipData('glacier4', m) };
    const wc = pileWidth(city), wg = pileWidth(glacier);
    const gap = Math.max(wc.width, wg.width) * 0.55 + edge * 3;
    const [uc, ug] = row([wc, wg], gap);
    const old = { id: 'c3', kind: 'urban', count: 0, edge, dir: 1, u: uc };
    const height = Math.max(4, Math.cbrt(Math.max(loss, m.m4.city.count))) * edge * 1.6;
    return {
      ...base,
      piles: [old, { ...city, u: uc }, { ...glacier, u: ug, depth: 0 }],
      valley: { u: ug, width: Math.max(wg.width * 3.2, edge * 14), height: height * 1.25, depth: Math.max(wg.width, edge * 4) * 1.3 },
      minHalfHeight: edge * 4,
    };
  }
  if (chapter === 4) {
    const edge = edgeOf(macroUnit);
    const s = m.m5.seasonal;
    const ice = { id: 'g5ice', kind: 'ice', count: s?.winter.cubes?.count ?? 0, edge, dir: 1, interactive: true, data: tooltipData('winter5', m) };
    const melt = { id: 'g5melt', kind: 'melt', count: s?.summer.cubes?.count ?? 0, edge, dir: -1, interactive: true, data: tooltipData('summer5', m) };
    const wi = pileWidth(ice), wm = pileWidth(melt);
    const glacierWidth = { width: Math.max(wi.width, wm.width), centre: 0 };
    const ug = 0; // the glacier owns the stage: no city reference pile
    return {
      ...base,
      piles: [{ ...ice, u: ug }, { ...melt, u: ug }],
      valley: { u: ug, width: Math.max(glacierWidth.width * 3, edge * 16), height: Math.max(edge * 8, glacierWidth.width * 0.9), depth: glacierWidth.width * 1.4 },
      minHalfHeight: edge * 6,
    };
  }
  // Chapter 06: five columns on one shared scale.
  const volume = state.mode6 === 'volume';
  const edge = edgeOf(macroUnit);
  // Column 0: Zürich residents' year, on the same 933'120 m³ cube, set apart by a divider gap.
  const piles = [{ id: 'z6', kind: 'urban', shape: 'peak', count: volume ? m.m6z.count : 0, edge, dir: 1, column: 0, interactive: true, data: { kind: 'zurich6' } }];
  m.m6.forEach((entry, index) => {
    const column = index + 1;
    const source = volume ? entry.volume : entry.specific;
    const winter = entry.observed ? source?.winter.cubes?.count ?? 0 : 0;
    const summer = entry.observed ? source?.summer.cubes?.count ?? 0 : 0;
    const data = tooltipData('arena', m, { index });
    piles.push({ id: `a${index}ice`, kind: 'ice', count: winter, edge, dir: 1, column, interactive: true, data: { ...data, season: 'winter' } });
    // No drips here: the meltwater stays one cohesive column under its glacier.
    piles.push({ id: `a${index}melt`, kind: 'melt', count: summer, edge, dir: -1, column, drip: false, interactive: true, data: { ...data, season: 'summer' } });
  });
  return { ...base, piles, columns: { count: 6, minSpacing: edge * 5, leadGap: volume ? 1.2 : 0 }, minHalfHeight: edge * 5 };
}

// ───────────────────────────── HUD text ─────────────────────────────

function cubeLine(cubes, unitLabel) {
  return `${plural(cubes.count, 'cube')} × ${unitLabel} = ${cubicMetres(cubes.represented)} shown`;
}

function renderHud(m) {
  const { period } = m;
  const z = zurich();

  // 01
  $('#ch1-dek').textContent = `${z.litresPerResidentDay} L per resident per day · City of Zürich, 2023 (Canton of Zürich, indicator 469). One cube = one day.`;
  $('#ch1-readout').innerHTML = `
    <p class="big">${cubicMetres(m.m1.volume, 3)}</p>
    <p class="sub">per ${period.short} · one resident</p>
    <p class="mono">${plural(m.m1.cubes.count, 'cube')} × ${swiss(m.m1.cubes.unit, 3)} m³</p>
    <p class="mono">${cubicMetres(m.m1.cubes.remainder)} remainder</p>`;
  $('#ch1-alt').innerHTML = periods.filter(p => p !== period).map(p => {
    const alt = individual(z, p.days);
    return `${esc(p.label)} → ${cubicMetres(alt.volume, 3)} · ${plural(alt.cubes.count, 'cube')}`;
  }).join('<br>');

  // 02
  const residents = residentSteps[state.residents];
  $('#ch2-dek').textContent = `${residents} residents on ${m.m2.floors} illustrative floors (10 per floor), each using ${z.litresPerResidentDay} L a day. One cube = ${buildingUnit} m³.`;
  $('#ch2-residents').innerHTML = `<p class="mono">${residents} residents</p><div class="resident-grid">${
    Array.from({ length: m.m2.floors }, () => `<div class="floor-row">${'<span class="resident"></span>'.repeat(10)}</div>`).reverse().join('')}</div>`;
  $('#ch2-readout').innerHTML = `
    <p class="big">${cubicMetres(m.m2.volume)}</p>
    <p class="sub">per ${period.short} · ${residents} residents</p>
    <p class="mono">${cubeLine(m.m2.cubes, `${buildingUnit} m³`)}</p>
    <p class="mono">${cubicMetres(m.m2.cubes.remainder)} remainder</p>`;

  // 03: City of Zürich, one 365-day year on the macro cube shared with chapters 04–05.
  $('#ch3-dek').textContent = `${swiss(z.residents, 0)} residents × ${z.litresPerResidentDay} L per day × 365 days. One cube = ${swiss(macroUnit, 0)} m³, the same cube the glaciers use.`;
  $('#ch3-readout').innerHTML = `
    <p class="big">${cubicMetres(m.m3.volume)}</p>
    <p class="sub">per 365-day year · City of Zürich (estimate)</p>
    <p class="mono">${cubeLine(m.m3.cubes, `${swiss(macroUnit, 0)} m³`)}</p>
    <p class="mono">${cubicMetres(m.m3.cubes.remainder)} remainder</p>`;
  const cityName = 'Zürich';

  // 04
  const s4 = m.m4.seasonal;
  const g4 = m.m4.glacier;
  $('#ch4-dek').textContent = `${cityName}’s 365-day water use beside the 2024/25 annual net loss of ${g4.name}. ${macroGrouping} city cubes regroup into 1 macro cube of ${swiss(macroUnit, 0)} m³.`;
  let ratioText = 'No net loss in this year.';
  if (s4?.lossRatio != null) {
    ratioText = s4.lossRatio >= 1
      ? `${g4.short}’s net loss = <b>${swiss(s4.lossRatio, 2)}×</b> ${esc(cityName)}’s annual water use`
      : `${g4.short}’s net loss = <b>${swiss(s4.lossRatio * 100, 1)}%</b> of ${esc(cityName)}’s annual water use`;
  }
  $('#ch4-readout').innerHTML = `
    <p class="mono scale">1 cube = ${swiss(macroUnit, 0)} m³ · ${macroGrouping} × ${swiss(cityUnit, 0)} m³</p>
    <div class="pair">
      <div><p class="label urban">${esc(cityName)} · 365-day year</p><p class="mid">${cubicMetres(m.cityYear)}</p>
        <p class="mono">${plural(m.m4.city.count, 'cube')} · ${cubicMetres(m.m4.city.remainder)} remainder</p></div>
      <div><p class="label melt">${esc(g4.name)} · net balance 2024/25</p><p class="mid">${s4 ? signedCubicMetres(s4.annual.volume) : 'No observation'}</p>
        <p class="mono">${s4 ? `Ba ${mmWe(s4.annual.mm)} · ${swiss(s4.area, 2)} km²` : ''}</p>
        <p class="mono">${s4?.annual.cubes ? `${plural(s4.annual.cubes.count, 'cube')} · ${cubicMetres(s4.annual.cubes.remainder)} remainder` : ''}</p></div>
    </div>
    <p class="ratio">${ratioText}</p>`;

  // 05
  const s5 = m.m5.seasonal;
  const g5 = m.m5.glacier;
  const y5 = m.m5.year;
  const requestedNote = y5 !== state.year5 ? ` (${hydrologicalYear(state.year5)} not observed for ${g5.short}; nearest observation shown)` : '';
  $('#ch5-dek').textContent = s5
    ? `In ${hydrologicalYear(y5)}, ${g5.short} gained ${millions(s5.winter.volume)} of ice in winter and lost ${millions(s5.summer.volume)} of water in summer.${requestedNote}`
    : `No observation for ${g5.short}.`;
  document.querySelectorAll('#ch5-pills .pill').forEach((pill, i) => pill.setAttribute('aria-pressed', String(i === state.glacier5)));
  const remainderLine = part => part.cubes ? `${plural(part.cubes.count, 'cube')} · ${cubicMetres(part.cubes.remainder)} remainder` : 'No observation';
  $('#ch5-winter').innerHTML = s5 ? `
    <p class="big">${millions(s5.winter.volume)}</p>
    <p class="sub">Winter ice gain · Bw ${mmWe(s5.winter.mm)}</p>
    <p class="mono">${signedCubicMetres(s5.winter.volume)}</p>
    <p class="mono">${remainderLine(s5.winter)}</p>
    <button type="button" class="inspect" data-inspect="g5ice">Inspect winter ice</button>` : '';
  $('#ch5-summer').innerHTML = s5 ? `
    <p class="big cyan">${millions(s5.summer.volume)}</p>
    <p class="sub">Summer water melt · Bs ${mmWe(s5.summer.mm)}</p>
    <p class="mono">${signedCubicMetres(s5.summer.volume)}</p>
    <p class="mono">${remainderLine(s5.summer)}</p>
    <button type="button" class="inspect" data-inspect="g5melt">Inspect summer melt</button>` : '';
  $('#ch5-hist-title').textContent = `${g5.short} · annual balance`;
  histogram.render(m.m5.timeline, y5, g5.name);
  if (s5) {
    const equivalence = s5.netGain
      ? 'Net gain year: the loss equivalence is not shown.'
      : `Summer melt = <b>${swiss(s5.summerRatio, 2)}×</b> Zürich’s annual water use (≈ ${swiss(s5.summerDays, 0)} days)`;
    $('#ch5-net').innerHTML = `
      <p class="eyebrow">Net annual balance · ${hydrologicalYear(y5)}</p>
      <p class="mid ${s5.netGain ? 'gain' : 'loss'}">${signedCubicMetres(s5.annual.volume)}</p>
      <p>${equivalence}</p>
      <p class="mono">Ba ${mmWe(s5.annual.mm)} · ${plural(s5.annual.cubes.count, 'cube')} net ${s5.netGain ? 'gain' : 'loss'} + ${cubicMetres(s5.annual.cubes.remainder)} · ${swiss(s5.area, 2)} km² · GLAMOS ${g5.id}</p>
      <p class="mono">Zürich anchor: 365-day year = ${plural(m.m5.zurich.count, 'cube')} · 1 cube = ${swiss(macroUnit, 0)} m³</p>`;
  }

  // 06
  const volume = state.mode6 === 'volume';
  document.querySelectorAll('#ch6-controls .toggle button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode6)));
  const observedCount = m.m6.filter(e => e.observed).length;
  $('#ch6-dek').textContent = `Winter ice gain vs. summer melt · ${hydrologicalYear(state.year6)} · ${observedCount} of 5 glaciers observed`;
  const late = storyGlaciers.map(g => ({ g, first: observedYears(records, g.id)[0] }))
    .filter(({ first }) => first > yearWindow.start)
    .map(({ g, first }) => `${g.short} from ${hydrologicalYear(first)}`);
  $('#ch6-coverage').textContent = `Series coverage: ${late.join(' · ') || 'all five observed'} · ${hydrologicalYear(yearWindow.start)}–${hydrologicalYear(yearWindow.end)} window. Click a glacier name or its cubes for the X-ray.`;
  const zurichCol = volume ? `<div class="arena-col zurich-col"><div class="arena-top" data-track="z6">
      <button type="button" class="arena-name" data-inspect="z6"><span class="long">Zürich Residents (1 yr)</span><span class="short">Zürich (1 yr)</span></button></div></div>` : '';
  $('#ch6-arena').innerHTML = zurichCol + m.m6.map((entry, i) => {
    const g = entry.glacier;
    if (!entry.observed) {
      return `<div class="arena-col missing">
        <div class="arena-top" data-track="a${i}" data-column="${i + 1}"><button type="button" class="arena-name" disabled><span class="long">${esc(g.name)}</span><span class="short">${esc(g.short)}</span></button>
          <button type="button" class="arena-gap-tag" data-gap="${state.year6}">No observation · gap, not zero</button></div>
        <div class="arena-bottom"></div></div>`;
    }
    const s = volume ? entry.volume : entry.specific;
    const fmt = v => volume ? millions(v) : mmWe(v);
    const net = volume ? millions(entry.volume.annual.volume) : mmWe(entry.record.annual);
    return `<div class="arena-col">
      <div class="arena-top" data-track="a${i}">
        <button type="button" class="arena-name" data-inspect="a${i}ice"><span class="long">${esc(g.name)}</span><span class="short">${esc(g.short)}</span></button>
        <p class="mono">${swiss(entry.record.area, 2)} km²</p>
        <p class="winter-val">${fmt(s.winter.volume)}</p>
      </div>
      <div class="arena-bottom">
        <p class="summer-val">${fmt(s.summer.volume)}</p>
        <p class="net">Net ${net}</p>
        <p class="mono">${s.winter.cubes.count} white / ${s.summer.cubes.count} cyan</p>
      </div></div>`;
  }).join('');
  $('#ch6-scale').innerHTML = volume
    ? `Shared volume scale · 1 cube = ${swiss(macroUnit, 0)} m³ (water equivalent)`
    : `Specific balance · 1 cube = ${specificUnit} mm w.e. per square metre, independent of glacier size`;

  histogram6.render(m.m6t, state.year6, 'Five glaciers combined');

  renderHero(m);
  // labels attached to piles
  pileLabels(m);
}

function renderHero(m) {
  const set = (n, hero, cap) => { $(`#ch${n}-hero`).textContent = hero; $(`#ch${n}-cap`).textContent = cap; };
  const p = m.period.short;
  set(1, cubicMetres(m.m1.volume, 3), `One Zürich resident · per ${p}`);
  set(2, cubicMetres(m.m2.volume), `${residentSteps[state.residents]} residents · per ${p}`);
  set(3, millions(m.m3.volume).replace(/^\+/, ''), `${swiss(m.city.residents, 0)} residents · 365-day year · ${plural(m.m3.cubes.count, 'cube')}`);
  const s4 = m.m4.seasonal;
  set(4, s4 ? millions(s4.annual.volume) : 'No observation',
    `${m.m4.glacier.short} net balance 2024/25${s4?.lossRatio != null ? ` · ${swiss(s4.lossRatio, 2)}× ${cityNameEn(m.city.name)}’s year` : ''}`);
  const s5 = m.m5.seasonal;
  set(5, s5 ? millions(s5.annual.volume) : 'No observation', `${m.m5.glacier.short} net balance · ${hydrologicalYear(m.m5.year)}`);
  const observed = m.m6.filter(e => e.observed);
  const total = observed.reduce((sum, e) => sum + e.volume.annual.volume, 0);
  set(6, observed.length ? millions(total) : 'No observation',
    `Five glaciers · ${hydrologicalYear(state.year6)}${observed.length < 5 ? ` · ${observed.length} of 5 observed` : ''} · Zürich: ${millions(m.zurichYear).replace(/^\+/, '')}/yr`);
}

// ───────────────────────────── micro-tooltips ─────────────────────────────
// Every popover is at most three lines: 1 metric · 2 cube math · 3 short source tag.
function micro(metric, math, source) {
  return `<p class="t1" id="tooltip-title">${metric}</p>${math ? `<p class="t2">${math}</p>` : ''}${source ? `<p class="t3">${source}</p>` : ''}`;
}
const unitM3 = (v, d = 3) => `${swiss(v, d)} m³`;
function cubeMath(q, unit, d = 0) {
  const remDigits = unit >= 1000 ? 0 : 3;
  const rem = q.remainder > 0.0005 ? ` + ${cubicMetres(q.remainder, remDigits)} rem.` : '';
  return `${plural(q.count, 'cube')} × ${unitM3(unit, d)}${rem}`;
}
const bwBs = s => `Bw ${signed(s.winter.mm, 0)} / Bs ${signed(s.summer.mm, 0)} mm w.e.`;
function citySource(city) {
  return city.name === 'Zurich' ? `${city.litresPerResidentDay} L/day · Zürich 2023` : `${city.litresPerResidentDay} L/day · ${esc(cityNameEn(city.name))}`;
}

function details(n) {
  const m = models();
  const z = zurich();
  const zs = `${z.litresPerResidentDay} L/day · Zürich 2023`;
  if (n === 1) return micro(cubicMetres(m.m1.volume, 3), cubeMath(m.m1.cubes, m.m1.cubes.unit, 3), zs);
  if (n === 2) return micro(cubicMetres(m.m2.volume), cubeMath(m.m2.cubes, buildingUnit), `${residentSteps[state.residents]} residents · ${zs}`);
  if (n === 3) return micro(cubicMetres(m.m3.volume), cubeMath(m.m3.cubes, macroUnit), `${swiss(m.city.residents, 0)} residents · ${zs} · 365 days`);
  if (n === 4) {
    const s = m.m4.seasonal;
    if (!s) return micro('No observation', '', `GLAMOS 2024/25 · ${esc(m.m4.glacier.short)}`);
    const ratio = s.lossRatio != null ? ` · ${swiss(s.lossRatio, 2)}× city year` : '';
    return micro(millions(s.annual.volume), cubeMath(s.annual.cubes, macroUnit), `GLAMOS 2024/25 · Ba ${signed(s.annual.mm, 0)} mm w.e.${ratio}`);
  }
  if (n === 5) {
    const s = m.m5.seasonal;
    if (!s) return micro('No observation', '', `GLAMOS · ${esc(m.m5.glacier.short)}`);
    return micro(millions(s.annual.volume), `+${s.winter.cubes.count} / −${s.summer.cubes.count} cubes × ${unitM3(macroUnit, 0)}`,
      `GLAMOS ${hydrologicalYear(m.m5.year)} · ${bwBs(s)}`);
  }
  const observed = m.m6.filter(e => e.observed);
  const sum = key => observed.reduce((t, e) => t + e.volume[key].volume, 0);
  return micro(observed.length ? millions(sum('annual')) : 'No observation',
    observed.length ? `Winter ${millions(sum('winter'))} · summer ${millions(sum('summer'))}` : '',
    `GLAMOS ${hydrologicalYear(state.year6)} · ${observed.length} of 5 glaciers`);
}

function firstYear(id) {
  const first = records.find(r => r.glacierId === id && r.annual != null)?.year;
  const next = records.find(r => r.glacierId === id && r.year > state.year6 && r.annual != null)?.year;
  if (first > state.year6) return `Series starts ${hydrologicalYear(first)}`;
  return next ? `Observed again from ${hydrologicalYear(next)}` : '';
}

// ───────────────────────────── pile labels, waterline, tooltip ─────────────────────────────

let labelSpec = [];
function pileLabels(m) {
  const cityName = cityNameEn(m.city.name);
  labelSpec = [
    { chapter: 0, person: true, text: `One resident · ${zurich().litresPerResidentDay} L/day` },
    { chapter: 3, id: 'city', text: `${cityName} · 1 year = ${plural(m.m4.city.count, 'cube')}` },
    { chapter: 3, id: 'g4', text: `${m.m4.glacier.short} · net loss 2024/25` },
    { chapter: 4, id: 'city', text: `Zürich anchor · 1 year = ${plural(m.m5.zurich.count, 'cube')}` },
  ];
  const host = $('#pile-labels');
  host.innerHTML = labelSpec.map((l, i) => `<span class="pile-label" data-i="${i}">${esc(l.text)}</span>`).join('');
}

function positionLabels() {
  const nodes = document.querySelectorAll('.pile-label');
  labelSpec.forEach((l, i) => {
    const node = nodes[i];
    if (!node) return;
    const screen = l.chapter !== state.chapter || !stage ? null
      : l.person ? (currentScene?.person ? stage.pointScreen(currentScene.person.u, 0) : null)
      : stage.pileScreen(l.id);
    node.classList.toggle('on', Boolean(screen));
    if (screen) node.style.transform = `translate(${screen.centre}px, ${screen.bottom + 12}px) translateX(-50%)`;
  });
  if (stage) {
    const line = $('#waterline');
    line.style.transform = `translateY(${stage.waterlineY()}px)`;
    // Anchor the 0 m³ label on the plane just left of the leftmost cubes (or person).
    let left = Infinity;
    for (const p of stagePiles()) { const sc = stage.pileScreen(p.id); if (sc) left = Math.min(left, sc.left); }
    if (currentScene?.person) left = Math.min(left, stage.pointScreen(currentScene.person.u - 1.2, 0).centre);
    if (currentScene?.building) left = Math.min(left, stage.pointScreen(currentScene.building.u - 9, 0).centre);
    const x = Number.isFinite(left) ? Math.max(isNarrow() ? 12 : 56, left - 64) : 56;
    line.style.setProperty('--datum-x', `${Math.round(x)}px`);
  }
  positionArenaNames();
}

// Chapter 05 (arena): each name sits just above its own column, close to the 0 m³ plane.
// A thin divider separates Zürich's column from the five glaciers.
function positionArenaNames() {
  const on = state.chapter === 5 && stage;
  document.querySelectorAll('#ch6-arena .arena-top').forEach(node => {
    const key = node.dataset.track;
    const ice = on ? stage.pileScreen(key === 'z6' ? 'z6' : `${key}ice`) : null;
    const melt = on && key !== 'z6' ? stage.pileScreen(`${key}melt`) : null;
    let ref = ice ?? melt;
    // A glacier without an observation keeps its slot: name and gap tag sit on the plane.
    if (!ref && on && node.dataset.column) {
      const u = stage.columnU(Number(node.dataset.column));
      if (u != null) ref = stage.pointScreen(u, 0);
    }
    if (!ref) { node.classList.remove('tracked'); node.style.transform = ''; return; }
    const top = ice ? Math.min(ice.top, ice.bottom) : stage.waterlineY() + (melt || !node.dataset.column ? 0 : 10);
    node.classList.add('tracked');
    node.style.transform = `translate(${Math.round(ref.centre)}px, ${Math.round(top - 30)}px) translateX(-50%)`;
  });
  const divider = $('#ch6-divider');
  const z = on ? stage.pileScreen('z6') : null;
  const a = on ? (stage.pileScreen('a0ice') ?? stage.pileScreen('a0melt')) : null;
  if (divider) {
    divider.classList.toggle('on', Boolean(z && a));
    if (z && a) {
      const y = stage.waterlineY();
      divider.style.transform = `translate(${Math.round((z.right + a.left) / 2)}px, ${Math.round(y - 150)}px)`;
    }
  }
}

// Micro card for one glacier-year (one season when a cube cluster is hovered).
function glacierCard(glacier, year, s, season, specificEntry, area = null) {
  const name = esc(glacier.short);
  const tag = area ? `GLAMOS · ${swiss(area, 1)} km² · ${bwBs(s)}` : `GLAMOS ${hydrologicalYear(year)} · ${bwBs(s)}`;
  if (specificEntry && season) {
    const part = specificEntry[season];
    return micro(`${signed(s[season].mm, 0)} mm w.e. <span class="t-note">${name} ${season}</span>`,
      `${plural(part.cubes.count, 'cube')} × ${specificUnit} mm w.e.`, tag);
  }
  if (season) {
    const part = s[season];
    return micro(`${millions(part.volume)} <span class="t-note">${name} ${season}</span>`, cubeMath(part.cubes, macroUnit), tag);
  }
  return micro(`${millions(s.annual.volume)} <span class="t-note">${name} net</span>`,
    `+${s.winter.cubes.count} / −${s.summer.cubes.count} cubes × ${unitM3(macroUnit, 0)}`, tag);
}

function tooltipHtml(pile) {
  const m = models();
  const d = pile.data;
  if (d.kind === 'info') return details(d.n);
  if (d.kind === 'winter5' || d.kind === 'summer5') {
    return glacierCard(m.m5.glacier, m.m5.year, m.m5.seasonal, d.kind === 'winter5' ? 'winter' : 'summer');
  }
  if (d.kind === 'arena') {
    const entry = m.m6[d.index];
    if (!entry.observed) return '';
    return glacierCard(entry.glacier, state.year6, entry.volume, d.season, state.mode6 === 'specific' ? entry.specific : null, entry.record.area);
  }
  if (d.kind === 'glacier4') return details(4);
  const isZ = d.kind === 'zurich5' || d.kind === 'zurich6';
  if (d.kind === 'zurich6') return micro(`${millions(m.zurichYear).replace(/^\+/, '')} <span class="t-note">Zürich residents · 1 yr</span>`, cubeMath(quantify(m.zurichYear, macroUnit), macroUnit), `${swiss(zurich().residents, 0)} residents · ${citySource(zurich())}`);
  const city = isZ ? zurich() : m.city;
  const vol = isZ ? m.zurichYear : m.cityYear;
  return micro(`${millions(vol)} <span class="t-note">${esc(cityNameEn(city.name))} · 365 days</span>`, cubeMath(quantify(vol, macroUnit), macroUnit), citySource(city));
}

let hovered = null;
const CLOSE = '<button type="button" class="tip-close" aria-label="Close">×</button>';

// Micro card for a year without observations: a gap, never zero.
function gapHtml(year) {
  const missing = storyGlaciers.filter(g => !glacierRecord(records, g.id, year));
  const notes = missing.map(g => {
    const start = seriesStart(records, g.id);
    const next = records.find(r => r.glacierId === g.id && r.year > year && r.annual != null)?.year;
    return start > year ? `${esc(g.short)} from ${hydrologicalYear(start)}` : next ? `${esc(g.short)} resumes ${hydrologicalYear(next)}` : esc(g.short);
  });
  return micro(`${hydrologicalYear(year)} · no observation`, 'Gap, not zero', `GLAMOS · ${notes.slice(0, 2).join(' · ')}`);
}

function showGapCard(year, x, y, pinned = false) {
  showHtml(gapHtml(year), x, y, { pinned, key: pinned ? 'gap' : 'hover-gap' });
}

function showYearCard(year, event) {
  const g = storyGlaciers[state.glacier5];
  const record = glacierRecord(records, g.id, year);
  if (!record || record.annual == null) { showGapCard(year, event.clientX, event.clientY, false); return; }
  const s = seasonal(record, models().zurichYear);
  showHtml(glacierCard(g, year, s, null), event.clientX, event.clientY, { key: 'hover-year' });
}

function showCombinedCard(year, event) {
  const entries = arena(records, year, models().zurichYear).filter(e => e.observed);
  if (!entries.length) { showGapCard(year, event.clientX, event.clientY); return; }
  const sum = key => entries.reduce((t, e) => t + e.volume[key].volume, 0);
  const missing = storyGlaciers.filter(g => !entries.some(e => e.glacier.id === g.id)).map(g => esc(g.short));
  showHtml(micro(`${millions(sum('annual'))} <span class="t-note">5 glaciers net · ${hydrologicalYear(year)}</span>`,
    `Winter ${millions(sum('winter'))} · summer ${millions(sum('summer'))}`,
    missing.length ? `GLAMOS · ${entries.length} of 5 observed · no ${missing.join(', ')}` : 'GLAMOS · all 5 glaciers observed'),
  event.clientX, event.clientY, { key: 'hover-year6' });
}

// One fixed detail card, bottom-left (above the timeline in chapter 05). It never follows the pointer.
function placeTip(tip) {
  const H = window.innerHeight;
  const narrow = isNarrow();
  let bottom = narrow ? 16 : 32;
  const hist = document.querySelector('.chapter.active .histogram');
  if (hist) {
    const r = hist.getBoundingClientRect();
    if (r.height && r.top < H) bottom = Math.max(bottom, H - r.top + 12);
  }
  const left = narrow ? 12 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pad')) || 56;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(H - tip.offsetHeight - bottom)}px)`;
}

function showHtml(html, x, y, { key = null, highlight = null } = {}) {
  const pinned = false; // the detail card is strictly hover-only
  const tip = $('#tooltip');
  hovered = key;
  stage?.setHighlight(highlight);
  tip.innerHTML = `${html}${pinned ? CLOSE : ''}`;
  tip.hidden = false;
  placeTip(tip);
  state.pinned = pinned ? key : null;
  if (pinned) {
    tip.querySelector('.tip-close')?.addEventListener('click', () => showTooltip(null));
    tip.querySelector('.tip-close')?.focus();
  }
}

function showTooltip(pile, x, y) {
  const pinned = false; // hover-only
  const tip = $('#tooltip');
  const html = pile ? tooltipHtml(pile) : '';
  if (!pile || !html) {
    tip.hidden = true;
    stage?.setHighlight(null);
    hovered = null;
    state.pinned = null;
    return;
  }
  hovered = pile.id;
  stage.setHighlight(pile.id);
  tip.innerHTML = `${html}${pinned ? CLOSE : ''}`;
  tip.hidden = false;
  placeTip(tip);
  if (pinned) {
    state.pinned = pile.id;
    tip.querySelector('.tip-close')?.addEventListener('click', () => showTooltip(null));
  }
}

function inspectById(id) {
  const screen = stage?.pileScreen(id);
  const pile = stagePiles().find(p => p.id === id);
  if (!pile) return;
  const x = screen ? screen.right : window.innerWidth / 2;
  const y = screen ? screen.tip.y : window.innerHeight / 2;
  showTooltip(pile, x, y, true);
  $('#tooltip .tip-close')?.focus();
}

let currentScene = null;
function stagePiles() {
  return currentScene?.piles.filter(p => p.interactive && p.count > 0) ?? [];
}

// ───────────────────────────── render & navigation ─────────────────────────────

function render({ instant = false } = {}) {
  const m = models();
  for (const s of Object.values(steppers)) s.refresh();
  renderHud(m);
  currentScene = sceneFor(state.chapter, m);
  stage?.setScene(currentScene, { instant });
  document.querySelectorAll('[data-jump]').forEach(el => {
    const active = Number(el.dataset.jump) === positionOf(state.chapter);
    if (active) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
  });
  document.querySelectorAll('.chapter').forEach(section => section.classList.toggle('active', Number(section.dataset.chapter) === state.chapter));
  document.body.dataset.chapter = String(state.chapter + 1);
  document.body.dataset.position = String(positionOf(state.chapter) + 1);
  if (state.pinned === 'gap' || state.pinned?.startsWith?.('info')) showTooltip(null);
  else if (state.pinned && !stagePiles().some(p => p.id === state.pinned)) showTooltip(null);
  else if (state.pinned) {
    const tip = $('#tooltip');
    const pile = stagePiles().find(p => p.id === state.pinned);
    if (pile && !tip.hidden) {
      const html = tooltipHtml(pile);
      tip.innerHTML = `${html}${CLOSE}`;
      tip.querySelector('.tip-close').addEventListener('click', () => showTooltip(null));
    }
  }
}

// Visible chapters in story order (the former "City vs. glacier" chapter is hidden).
const sections = () => [...document.querySelectorAll('.chapter:not([hidden])')];
const chapterAt = position => Number(sections()[position]?.dataset.chapter ?? 0);
const positionOf = chapter => Math.max(0, sections().findIndex(s => Number(s.dataset.chapter) === chapter));

function goToChapter(index) {
  const list = sections();
  const target = list[Math.max(0, Math.min(list.length - 1, index))];
  if (!target) return;
  const top = target.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({ top, behavior: reduced() ? 'auto' : 'smooth' });
}

// Continuous scroll: each chapter is one viewport tall. The position inside the active chapter
// (−0.5 … +0.5 around its start) drives a gentle camera push and the 04 → 05 glacier split.
function scrollProgress() {
  const vh = window.innerHeight;
  const list = sections();
  const first = list[0].getBoundingClientRect().top + window.scrollY;
  const c = (window.scrollY - first) / vh;
  const total = Math.max(1e-6, list.length - 1);
  return { overall: Math.max(0, Math.min(1, c / total)), local: Math.max(-0.5, Math.min(0.5, c - positionOf(state.chapter))) };
}

function applyScroll() {
  if (!stage) return;
  const { overall, local } = scrollProgress();
  document.documentElement.style.setProperty('--story-progress', overall.toFixed(4));
  stage.setZoom(reduced() ? 1 : 1 - 0.07 * local);
  // 04 → 05: the single deficit pile fractures along the 0 m³ plane as chapter 05 scrolls in.
  let split = 1;
  if (state.chapter === 4 && !reduced()) {
    const t = Math.max(0, Math.min(1, (local + 0.5) / 0.45));
    split = 0.08 + 0.92 * (1 - (1 - t) ** 3);
  }
  stage.setSplit(['g5ice', 'g5melt'], split);
}

function detectChapter() {
  const middle = window.innerHeight * 0.5;
  let active = state.chapter;
  const list = sections();
  for (const section of list) {
    const rect = section.getBoundingClientRect();
    if (rect.top <= middle && rect.bottom > middle) active = Number(section.dataset.chapter);
  }
  // Above the first or below the last chapter (the sources card), clamp to the nearest one.
  if (list[0].getBoundingClientRect().top > middle) active = Number(list[0].dataset.chapter);
  if (list.at(-1).getBoundingClientRect().bottom <= middle) active = Number(list.at(-1).dataset.chapter);
  if (active !== state.chapter) {
    state.chapter = active;
    showTooltip(null);
    render();
  }
  applyScroll();
}

function setupInput() {
  let scrollQueued = false;
  document.querySelectorAll('[data-skip]').forEach(el => el.addEventListener('click', () => goToChapter(Number(el.dataset.skip))));
  // When the sources card scrolls in, the 3D view steps back so nothing sits under the text.
  const footer = document.querySelector('.sources');
  if (footer && 'IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => document.body.classList.toggle('at-sources', entry.isIntersecting), { rootMargin: '0px 0px -35% 0px' }).observe(footer);
  }
  // The chapter whose section crosses the viewport's middle line is active.
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(() => detectChapter(), { rootMargin: '-50% 0px -50% 0px', threshold: 0 });
    sections().forEach(section => observer.observe(section));
  }
  window.addEventListener('scroll', () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => { scrollQueued = false; detectChapter(); });
  }, { passive: true });

  document.querySelectorAll('[data-jump]').forEach(el => el.addEventListener('click', event => {
    event.preventDefault();
    goToChapter(Number(el.dataset.jump));
    if (event.detail > 0) el.blur(); // a mouse click shouldn't leave a focus ring on the old dot
  }));

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const tag = event.target.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'Escape') { showTooltip(null); return; }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const within = event.target.closest?.('[data-stepper]')?.dataset.stepper;
      const key = within ?? primary[state.chapter];
      steppers[key]?.step(event.key === 'ArrowLeft' ? -1 : 1);
      event.preventDefault();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      goToChapter(state.chapter + (event.key === 'ArrowDown' ? 1 : -1));
      event.preventDefault();
    }
  });

  // Horizontal trackpad swipe steps the active chapter's main parameter.
  let accumulated = 0;
  let cooldown = 0;
  window.addEventListener('wheel', event => {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || Math.abs(event.deltaX) < 1) return;
    if (event.target.closest?.('.table-scroll, select')) return;
    event.preventDefault();
    const now = performance.now();
    if (now < cooldown) return;
    accumulated += event.deltaX;
    if (Math.abs(accumulated) > 70) {
      steppers[primary[state.chapter]]?.step(accumulated > 0 ? 1 : -1);
      accumulated = 0;
      cooldown = now + 420;
    }
  }, { passive: false });

  // Glacier names and gap markers show the detail card while hovered or focused, never pinned.
  const reveal = event => {
    const button = event.target.closest('[data-inspect]');
    if (button) inspectById(button.dataset.inspect);
    const gap = event.target.closest('[data-gap]');
    if (gap) { const r = gap.getBoundingClientRect(); showGapCard(Number(gap.dataset.gap), r.left + r.width / 2, r.top); }
  };
  const conceal = event => {
    if (event.target.closest('[data-inspect], [data-gap]') && !event.relatedTarget?.closest?.('[data-inspect], [data-gap]')) showTooltip(null);
  };
  for (const type of ['click', 'mouseover', 'focusin']) document.addEventListener(type, reveal);
  for (const type of ['mouseout', 'focusout']) document.addEventListener(type, conceal);

  const infoAt = (button, pinned) => {
    const n = Number(button.dataset.info);
    const r = button.getBoundingClientRect();
    showHtml(details(n), r.right + 4, r.bottom + 40, { pinned, key: pinned ? `info${n}` : `hover-info${n}` });
  };
  document.querySelectorAll('[data-info]').forEach(button => {
    const hero = button.parentElement;
    hero.addEventListener('mouseenter', () => { if (!state.pinned) infoAt(button, false); });
    hero.addEventListener('mouseleave', () => { if (!state.pinned) showTooltip(null); });
    button.addEventListener('focus', () => { if (!state.pinned) infoAt(button, false); });
    button.addEventListener('blur', () => { if (!state.pinned) showTooltip(null); });
    button.addEventListener('click', event => { event.stopPropagation(); infoAt(button, false); });
  });

  const host = $('#stage');
  host.addEventListener('pointermove', event => {
    if (!stage || state.pinned || event.pointerType === 'touch') return;
    const pile = stage.pick(event.clientX, event.clientY);
    const spec = pile ? stagePiles().find(p => p.id === pile.id) : null;
    if (spec) showTooltip(spec, event.clientX, event.clientY);
    else if (hovered) showTooltip(null);
    host.style.cursor = spec ? 'pointer' : '';
  });
  host.addEventListener('pointerleave', () => { if (!state.pinned) showTooltip(null); });
  host.addEventListener('click', event => {
    if (!stage) return;
    const pile = stage.pick(event.clientX, event.clientY);
    const spec = pile ? stagePiles().find(p => p.id === pile.id) : null;
    if (spec) showTooltip(spec, event.clientX, event.clientY);
    else showTooltip(null);
  });

  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; render({ instant: true }); });
  });
  reducedQuery.addEventListener?.('change', () => render({ instant: true }));
}

// ───────────────────────────── boot ─────────────────────────────

async function boot() {
  const status = $('#status');
  try {
    [records, cities] = await Promise.all([loadGlaciers(storyGlacierIds), loadCities()]);
  } catch (error) {
    status.textContent = `Data could not be loaded. ${error.message}`;
    return;
  }
  state.city = Math.max(0, cities.findIndex(c => c.name === 'Zurich'));
  status.textContent = `Loaded ${records.length} glacier-year observations for 5 glaciers and water use for ${cities.length} cities.`;
  status.classList.add('done');

  const { createStage, webglAvailable, pileBounds } = await import('./stage.js');
  boundsOf = pileBounds;
  if (webglAvailable()) {
    try {
      stage = createStage($('#stage'), { reducedMotion: reduced });
      stage.onFrame(positionLabels);
      window.__glacierStage = stage; // exposed for automated checks
    } catch {
      stage = null;
    }
  }
  if (!stage) {
    document.body.classList.add('no-webgl');
    $('#webgl-note').hidden = false;
  }
  buildControls();
  setupInput();
  detectChapter();
  render({ instant: true });
  if (location.hash) {
    const section = sections().find(s => `#${s.id}` === location.hash);
    if (section) { state.chapter = Number(section.dataset.chapter); render({ instant: true }); }
  }
}

boot();
