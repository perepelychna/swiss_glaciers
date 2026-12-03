// Main route: six-chapter, two-axis scrollytelling.
// Vertical scroll moves between chapters; steppers, arrow keys and horizontal swipes
// change the parameters inside the active chapter.
import { loadCities, loadGlaciers } from './load.js';
import {
  arena, building, cityNameEn, cityScale, cityUnit, glacierRecord, individual, macroGrouping, macroUnit,
  nearestObservedYear, periods, quantify, residentSteps, seasonal, specificUnit, stepIndex, stepObservedYear,
  storyGlaciers, storyGlacierIds, seriesStart, observedYears, window as yearWindow, windowTimeline, buildingUnit, cityVolume,
  combinedTimeline, annualScale, annualResidents, fillVolume, switzerland, composition, iceVolume, macroResidentYears, residentYear,
} from './story-model.js';
import { cubicMetres, hydrologicalYear, millions, mmWe, plural, signed, signedCubicMetres, swiss } from './format.js';
import { createHistogram } from './histogram.js';
import { TOWER_SIDE } from './pile.js';
import { towerOffset } from './floor-grid.js';
import { terrainModels } from './models.js';

const $ = selector => document.querySelector(selector);
const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => reducedQuery.matches;
const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const state = {
  chapter: 0,
  scale: 0, // screen 01 milestone: 0 resident · 1 City of Zürich · 2 Switzerland (per 365-day year)
  fillT: 0, // screen 01 scroll position, 0 → 2 across the three milestones
  showIce: true, // screens 02–03: show the deep-blue total ice mass
  view: 'mountain', // 'mountain' (sculpted piles) or 'tower' (every pile as its 5 × 5 counting tower)
  intro: -1, // index of the intro panel in view, or −1 once the data chapters start
  glacier5: 0,
  year: yearWindow.end, // one hydrological year shared by screens 02 and 03
  mode6: 'volume',
  pinned: null,
};

let cities = [];
let records = [];
let stage = null;
let histogram = null;
let histogram6 = null;
const steppers = {};
const primary = ['scale', null, null, null, 'year5', 'year6'];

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
  // Screen 01: one segmented switch, every option visible, all per 365-day year.
  // The pills jump the scroll to a milestone; scrolling fills the cube grid in between.
  const scaleOptions = () => [0, 1, 2].map(i => {
    const a = annualScale(zurich(), i);
    const label = i === 0 ? `1 Resident · ${swiss(a.volume, 2)} m³/yr` : i === 1 ? `City of Zürich · ${swiss(a.volume / 1e6, 2)}M m³/yr` : `Switzerland · ${swiss(a.volume / 1e6, 0)}M m³/yr`;
    return { value: i, label, selected: i === state.scale };
  });
  $('#ch1-controls').append(createSegmented('scale', 'Scale', scaleOptions, value => scrollToMilestone(Number(value))));
  const scaleApi = steppers.scale;
  scaleApi.step = direction => scrollToMilestone(Math.max(0, Math.min(2, state.scale + direction)));
  // Screens 02–03: total ice mass on or off (winter and summer stay).
  const iceOptions = () => [{ value: 'on', label: 'Total ice: On', selected: state.showIce }, { value: 'off', label: 'Off', selected: !state.showIce }];
  for (const id of ['ch5', 'ch6']) {
    $(`#${id}-controls`).append(createSegmented(`ice-${id}`, 'Total glacier ice', iceOptions, value => {
      state.showIce = value === 'on';
      steppers['ice-ch5']?.refresh(); steppers['ice-ch6']?.refresh();
      showTooltip(null);
      render();
    }));
  }
  // Mountain / Tower: every pile on screens 01–03 switches at once (hover still works in both).
  const viewOptions = () => [{ value: 'mountain', label: 'Mountain', selected: state.view === 'mountain' }, { value: 'tower', label: 'Tower', selected: state.view === 'tower' }];
  for (const id of ['ch1', 'ch5', 'ch6']) {
    $(`#${id}-controls`).append(createSegmented(`view-${id}`, 'View', viewOptions, value => {
      state.view = value;
      for (const k of ['view-ch1', 'view-ch5', 'view-ch6']) steppers[k]?.refresh();
      showTooltip(null);
      render();
    }));
  }
  const glacierOptions = key => () => storyGlaciers.map((g, i) => ({ value: i, label: g.name, selected: i === state[key] }));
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
  }, value => { state.year = Number(value); render(); }, { reverse: true, plain: true }));
  $('#ch6-controls').append(createStepper('year6', 'Hydrological year', () => {
    const years = [];
    for (let y = yearWindow.end; y >= yearWindow.start; y--) years.push(y);
    return years.map(y => ({ value: y, label: hydrologicalYear(y), selected: y === state.year }));
  }, value => { state.year = Number(value); render(); }, { reverse: true, plain: true }));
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

  histogram = createHistogram($('#ch5-histogram'), {
    onSelect: year => { state.year = year; render(); },
    onGap: (year, event) => showGapCard(year, event.clientX, event.clientY),
    onHover: (year, event) => { if (!state.pinned) showYearCard(year, event); },
    onLeave: () => { if (!state.pinned) showTooltip(null); },
  });
  // Chapter 05: combined five-glacier net balance; a click moves all five glaciers to that year.
  histogram6 = createHistogram($('#ch6-histogram'), {
    id: 'gap-hatch-6',
    minExtent: 1e6,
    onSelect: year => { state.year = year; render(); },
    onHover: (year, event) => showCombinedCard(year, event),
    onLeave: () => showTooltip(null),
  });
}

function selectGlacier5(index) {
  state.glacier5 = index;
  render();
}

function shownYear5() {
  return nearestObservedYear(records, storyGlaciers[state.glacier5].id, state.year);
}

// ───────────────────────────── models ─────────────────────────────

const zurich = () => cities.find(c => c.name === 'Zurich');
const edgeOf = volume => Math.cbrt(volume);

// Screen 01 at the current scroll position: the live volume, on the fixed macro cube.
function liveScale(z) {
  const volume = fillVolume(z, state.fillT);
  const milestone = annualScale(z, state.scale);
  return { ...milestone, milestoneVolume: milestone.volume, volume, cubes: quantify(volume, macroUnit) };
}

// The Great Aletsch Glacier in its latest observed year, for the intro.
let introCache = null;
function introData() {
  if (introCache) return introCache;
  const id = storyGlaciers[0].id;
  const year = [...records].reverse().find(r => r.glacierId === id && r.annual != null)?.year;
  const record = glacierRecord(records, id, year);
  introCache = { year, body: composition(record)?.body ?? null, seasonal: seasonal(record, cityVolume(zurich(), 365)) };
  return introCache;
}

function models() {
  const z = zurich();
  const zurichYear = cityVolume(z, 365);
  const g5 = storyGlaciers[state.glacier5];
  const year5 = shownYear5();
  const record5 = glacierRecord(records, g5.id, year5);
  return {
    city: z,
    zurichYear,
    m1: liveScale(z),
    m5: {
      glacier: g5,
      year: year5,
      seasonal: seasonal(record5, zurichYear),
      body: composition(record5)?.body ?? null,
      zurich: quantify(zurichYear, macroUnit),
      timeline: windowTimeline(records, g5.id),
    },
    m6: arena(records, state.year, zurichYear).map(entry => ({ ...entry, body: composition(entry.record)?.body ?? null })),
    m6z: quantify(switzerland.volume, macroUnit),
    m6t: combinedTimeline(records),
    intro: introData(),
  };
}

// ───────────────────────────── layout (NDC safe areas) ─────────────────────────────

function isNarrow() {
  return window.innerWidth < 860 || window.innerWidth / window.innerHeight < 1.05;
}

// The cube legend's column: left of the chapter rail. Null on narrow screens (compact card instead).
function legendBox() {
  if (isNarrow()) return null;
  const width = Math.round(Math.max(220, Math.min(290, window.innerWidth * 0.2)));
  return { left: window.innerWidth - 96 - width, width };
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
      { x0: -0.7, x1: 0.9, y0: -0.5, y1: -0.06, w: -0.24 },
    ][chapter];
  }
  // Right edge of the free space: the cube legend keeps its own column.
  const free = 2 * (legendBox().left - 28) / window.innerWidth - 1;
  return [
    { x0: -0.3, x1: Math.min(0.6, free), y0: -0.6, y1: 0.22, w: -0.34 },
    { x0: -0.3, x1: 0.6, y0: -0.6, y1: 0.22, w: -0.34 },
    { x0: -0.1, x1: 0.6, y0: -0.6, y1: 0.22, w: -0.34 },
    { x0: -0.5, x1: 0.62, y0: -0.6, y1: 0.22, w: -0.3 },
    { x0: -0.36, x1: Math.min(0.86, free), y0: -0.52, y1: 0.78, w: -0.22 },
    // On low screens the glaciers stay below the controls, names included.
    { x0: -0.88, x1: Math.min(0.86, free), y0: -0.52, y1: Math.max(0, Math.min(0.18, 1 - 700 / window.innerHeight)), w: -0.26 },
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

// One glacier as three stacked parts: deep-blue ice body on y = 0, white winter on top, cyan melt below.
// Hover tower: snow, ice and melt share the fixed 5 × 5 footprint, however tall that makes it.
// Aletsch alone uses 10 × 10, so its ~12'600 cubes read as a tall tower rather than a needle.
const towerGrid = (side, start = 0) => ({ side, start, ox: towerOffset(side), oz: towerOffset(side) });
const towerSideFor = glacier => (glacier?.id === 'B36-26' ? 10 : TOWER_SIDE);
function glacierPiles(prefix, s, body, edge, extra, dataFor, side = TOWER_SIDE) {
  const nBody = state.showIce ? body?.cubes?.count ?? 0 : 0;
  const nWinter = s?.winter.cubes?.count ?? 0;
  const nMelt = s?.summer.cubes?.count ?? 0;
  const group = [`${prefix}body`, `${prefix}ice`, `${prefix}melt`];
  // Waterline rings ripple out from where the ice body meets y = 0.
  const ringRadius = nBody ? pileWidth({ id: 'probe', kind: 'body', shape: 'massif', count: nBody, edge, dir: 1 }).width / 2 : 0;
  const tower = { group, interactive: true, frameTower: true, aligned: state.view === 'tower', ...extra };
  return [
    { id: `${prefix}body`, kind: 'body', shape: 'massif', count: nBody, edge, dir: 1, grid: towerGrid(side), ...tower, data: dataFor('body') },
    { id: `${prefix}ice`, kind: 'ice', shape: 'massif', offset: nBody, cap: nBody > 0, count: nWinter, edge, dir: 1, grid: towerGrid(side, nBody), ...tower, data: dataFor('winter') },
    { id: `${prefix}melt`, kind: 'melt', count: nMelt, edge, dir: -1, ringRadius, grid: towerGrid(side), ...tower, data: dataFor('summer') },
  ];
}

function tooltipData(kind, m, extra = {}) {
  return { kind, ...extra, m };
}

// Intro scenes (no floor grid): an empty stage for the last question, the Great Aletsch Glacier for the two
// panels in between (its ice body and winter snow, on the shared macro cube).
function introScene(m) {
  // Aletsch sits in the middle of the screen; the statements read over it.
  const safe = isNarrow() ? { x0: -0.9, x1: 0.9, y0: -0.6, y1: 0.0, w: -0.4 } : { x0: -0.72, x1: 0.72, y0: -0.6, y1: 0.55, w: -0.3 };
  const base = { safe, waterline: safe.w, piles: [], minHalfHeight: edgeOf(macroUnit) * 14 };
  if (terrainModels.length) {
    // With the real mountain: panel 1 pushes in close, so the slopes fill the screen ("inside the
    // mountain"); panel 2 cuts it open and the glacier's water stands inside as cubes; panel 3 lets
    // the mountain fade away for "How much water do you use?".
    // The radar-surveyed Aletsch: ice surface and bedrock; on panel 2 its water rises in cubes.
    const k = state.intro;
    const edge = edgeOf(macroUnit);
    const terrain = k === 0 ? { show: 0.45, frame: 1 } : k === 1 ? { show: 1, frame: 0.2 } : k === 2 ? { show: 1, cut: 0.35, water: 1, frame: 0.85 } : { show: 0, water: 0, frame: 0 };
    const tilt = k === 1 ? -0.48 : k === 2 ? 0.12 : 0;
    return { ...base, piles: [], terrain, tilt, minHalfHeight: k === 3 ? edge * 14 : 0 };
  }
  const show = state.intro === 1 || state.intro === 2;
  const a = m.intro;
  const edge = edgeOf(macroUnit);
  const piles = glacierPiles('i', show ? a.seasonal : null, show ? a.body : null, edge, { u: 0, interactive: false }, () => null);
  for (const p of piles) { p.interactive = false; p.aligned = false; if (p.kind === 'melt') p.count = 0; }
  const w = Math.max(...piles.map(p => pileWidth(p).width), edge * 4);
  return { ...base, piles, valley: show ? { u: 0, width: Math.max(w * 2.6, edge * 16), height: Math.max(edge * 8, w * 0.8), depth: w * 1.4 } : null };
}

function sceneFor(chapter, m) {
  if (state.intro >= 0) return introScene(m);
  const safe = safeArea(chapter);
  // The floor grid appears with the resident's water and stays on: one square = one cube.
  const base = { safe, waterline: safe.w, piles: [], floor: { edge: edgeOf(macroUnit) } };
  if (chapter === 0) {
    // Screen 01: one fixed grid and one fixed cube (933'120 m³, the cube screens 02–03 share).
    // Scrolling fills the cubes with water: a resident, then Zürich, then all of Switzerland.
    const a = m.m1;
    const edge = edgeOf(macroUnit);
    const full = a.cubes.count, rest = a.cubes.remainder / macroUnit;
    const count = full + (rest > 1e-9 ? 1 : 0);
    const pile = {
      id: 'c1', kind: 'urban', count, edge, dir: 1, u: 0, interactive: true, data: { kind: 'info', n: 1 },
      fillMode: true, fill: rest > 1e-9 ? rest : 1,
      // No hover group: hovering the resident's cube shows its card but never re-frames the view
      // (re-framing moved the cube away from the pointer, so it jumped back and forth).
      grid: towerGrid(TOWER_SIDE), frameTower: true, aligned: state.view === 'tower',
    };
    const w = pileWidth(pile);
    const t = state.fillT;
    const scene = { ...base, piles: [pile, { id: 'c2', kind: 'urban', count: 0, edge, dir: 1 }, { id: 'c3', kind: 'urban', count: 0, edge, dir: 1 }],
      minHalfHeight: edge * 1.6 };
    // The resident (true scale) stands beside the first cube; no city models, only the water.
    if (t < 0.6) scene.person = { u: w.centre - w.width / 2 - edge * 0.6 };
    return scene;
  }
  if (chapter === 4) {
    // Screen 02: the whole glacier: ice body, winter gain on top, summer melt below y = 0.
    const edge = edgeOf(macroUnit);
    const piles = glacierPiles('g5', m.m5.seasonal, m.m5.body, edge, { u: 0 }, part => tooltipData('glacier5', m, { part }), towerSideFor(m.m5.glacier));
    const w = Math.max(...piles.map(p => pileWidth(p).width), edge * 4);
    return {
      ...base,
      piles,
      valley: { u: 0, width: Math.max(w * 2.6, edge * 16), height: Math.max(edge * 8, w * 0.8), depth: w * 1.4 },
      minHalfHeight: edge * 6,
    };
  }
  // Screen 03: all of Switzerland's year beside five whole glaciers on one shared cube.
  const volume = state.mode6 === 'volume';
  const edge = edgeOf(macroUnit);
  const z = { id: 'z6', kind: 'urban', shape: 'massif', count: volume ? m.m6z.count : 0, edge, dir: 1, column: 0, interactive: true, data: { kind: 'swiss6' } };
  z.grid = towerGrid(TOWER_SIDE);
  z.aligned = state.view === 'tower';
  z.frameTower = true;
  z.group = ['z6'];
  const piles = [z];
  m.m6.forEach((entry, index) => {
    const column = index + 1;
    const data = part => tooltipData('arena', m, { index, part });
    if (volume) {
      piles.push(...glacierPiles(`a${index}`, entry.observed ? entry.volume : null, entry.observed ? entry.body : null, edge, { column }, data, towerSideFor(entry.glacier)));
    } else {
      const sp = entry.observed ? entry.specific : null;
      piles.push({ id: `a${index}body`, kind: 'body', count: 0, edge, dir: 1, column });
      piles.push({ id: `a${index}ice`, kind: 'ice', count: sp?.winter.cubes?.count ?? 0, edge, dir: 1, column, interactive: true, data: data('winter') });
      piles.push({ id: `a${index}melt`, kind: 'melt', count: sp?.summer.cubes?.count ?? 0, edge, dir: -1, column, interactive: true, data: data('summer') });
    }
  });
  return { ...base, piles, columns: { count: 6, minSpacing: edge * 5, leadGap: volume ? 1.2 : 0 }, minHalfHeight: edge * 5 };
}

// ───────────────────────────── HUD text ─────────────────────────────

function cubeLine(cubes, unitLabel) {
  return `${plural(cubes.count, 'cube')} × ${unitLabel} = ${cubicMetres(cubes.represented)} shown`;
}

function renderHud(m) {
  const z = zurich();
  const a = m.m1;

  // 01
  const ry = macroResidentYears(z);
  const titles = ['One Resident, One Year', 'A Year of Water in Zürich', 'A Year of Water in Switzerland'];
  $('#ch1-title').textContent = titles[a.scale];
  const deks = [
    `${z.litresPerResidentDay} L per resident per day × 365 days · City of Zürich, 2023. Scroll to fill the grid: Zürich, then all of Switzerland.`,
    `${swiss(z.residents, 0)} residents × ${z.litresPerResidentDay} L × 365 days · an estimate for the City of Zürich.`,
    `Public water supply of all of Switzerland, ${switzerland.year} (FSO, via BAFU).`,
  ];
  $('#ch1-dek').textContent = `${deks[a.scale]} One cube = ${swiss(macroUnit, 0)} m³ ≈ ${swiss(ry, 0)} resident-years.`;
  const q = a.cubes;
  $('#ch1-readout').innerHTML = `
    <p class="big">${a.volume >= 1e6 ? millions(a.volume).replace(/^\+/, '') : cubicMetres(a.volume, 2)}</p>
    <p class="sub">per 365-day year · ${['one resident', `${swiss(z.residents, 0)} residents`, 'all of Switzerland'][a.scale]}</p>
    <p class="mono">${q.count ? `${plural(q.count, 'full cube')}${q.remainder > 0 ? ' + 1 filling' : ''}` : `${swiss(a.volume / macroUnit * 100, 3)}% of one cube`}</p>`;
  $('#ch1-alt').innerHTML = '';

  // 05
  const s5 = m.m5.seasonal;
  const g5 = m.m5.glacier;
  const y5 = m.m5.year;
  const requestedNote = y5 !== state.year ? ` (${hydrologicalYear(state.year)} not observed for ${g5.short}; nearest observation shown)` : '';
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
    <button type="button" class="inspect" data-inspect="g5ice">Inspect winter snow</button>` : '';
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
  $('#ch6-dek').textContent = `Winter ice gain vs. summer melt · ${hydrologicalYear(state.year)} · ${observedCount} of 5 glaciers observed`;
  const late = storyGlaciers.map(g => ({ g, first: observedYears(records, g.id)[0] }))
    .filter(({ first }) => first > yearWindow.start)
    .map(({ g, first }) => `${g.short} from ${hydrologicalYear(first)}`);
  $('#ch6-coverage').textContent = `Series coverage: ${late.join(' · ') || 'all five observed'} · ${hydrologicalYear(yearWindow.start)}–${hydrologicalYear(yearWindow.end)} window. Click a glacier name or its cubes for the X-ray.`;
  const zurichCol = volume ? `<div class="arena-col zurich-col"><div class="arena-top" data-track="z6">
      <button type="button" class="arena-name" data-inspect="z6"><span class="long">Switzerland (1 yr)</span><span class="short">Switzerland</span></button></div></div>` : '';
  $('#ch6-arena').innerHTML = zurichCol + m.m6.map((entry, i) => {
    const g = entry.glacier;
    if (!entry.observed) {
      return `<div class="arena-col missing">
        <div class="arena-top" data-track="a${i}" data-column="${i + 1}"><button type="button" class="arena-name" disabled><span class="long">${esc(g.name)}</span><span class="short">${esc(g.short)}</span></button>
          <button type="button" class="arena-gap-tag" data-gap="${state.year}">No data</button></div>
        <div class="arena-bottom"></div></div>`;
    }
    const s = volume ? entry.volume : entry.specific;
    const fmt = v => volume ? millions(v) : mmWe(v);
    const net = volume ? millions(entry.volume.annual.volume) : mmWe(entry.record.annual);
    return `<div class="arena-col">
      <div class="arena-top" data-track="a${i}">
        <button type="button" class="arena-name" data-inspect="a${i}body"><span class="long">${esc(g.name)}</span><span class="short">${esc(g.short)}</span></button>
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

  histogram6.render(m.m6t, state.year, 'Five glaciers combined');

  renderHero(m);
  // labels attached to piles
  pileLabels();
}

function renderIntro(m) {
  const b = m.intro.body;
  if (!b) return;
  const bn = b.volume / 1e9;
  $('#intro-volume').textContent = swiss(bn, 1);
  $('#intro-litres').textContent = `${swiss(bn, 1)} trillion litres`;
  $('#intro-year').textContent = hydrologicalYear(m.intro.year);
}

function renderHero(m) {
  const set = (n, hero, cap) => { $(`#ch${n}-hero`).textContent = hero; $(`#ch${n}-cap`).textContent = cap; };
  const a = m.m1;
  const who = ['One Zürich resident', `City of Zürich · ${swiss(m.city.residents, 0)} residents`, `All of Switzerland · public water supply ${switzerland.year}`][a.scale];
  const fillText = a.cubes.count ? `${plural(a.cubes.count, 'full cube')}${a.cubes.remainder > 0 ? ' + 1 filling' : ''}` : `fills ${swiss(a.volume / macroUnit * 100, 3)}% of one cube`;
  set(1, a.volume >= 1e6 ? millions(a.volume).replace(/^\+/, '') : cubicMetres(a.volume, 2), `${who} · ${fillText} · 1 cube = ${swiss(macroUnit, 0)} m³`);
  const s5 = m.m5.seasonal;
  const b5 = m.m5.body;
  set(5, s5 ? millions(s5.annual.volume) : 'No observation',
    `${m.m5.glacier.short} net balance · ${hydrologicalYear(m.m5.year)}${b5 ? ` · ice body ≈ ${swiss(b5.iceKm3, 2)} km³` : ''}`);
  const observed = m.m6.filter(e => e.observed);
  const total = observed.reduce((sum, e) => sum + e.volume.annual.volume, 0);
  set(6, observed.length ? millions(total) : 'No observation',
    `Five glaciers net · ${hydrologicalYear(state.year)}${observed.length < 5 ? ` · ${observed.length} of 5 observed` : ''} · Switzerland: ${millions(switzerland.volume).replace(/^\+/, '')}/yr`);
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
  if (n === 1) return urbanLegend(m.m1, zs);
  if (n === 5) {
    const s = m.m5.seasonal;
    if (!s) return micro('No observation', '', `GLAMOS · ${esc(m.m5.glacier.short)}`);
    return glacierLegend(m.m5.glacier, m.m5.year, s, m.m5.body);
  }
  const observed = m.m6.filter(e => e.observed);
  const sum = key => observed.reduce((t, e) => t + e.volume[key].volume, 0);
  return micro(observed.length ? millions(sum('annual')) : 'No observation',
    observed.length ? `Winter ${millions(sum('winter'))} · summer ${millions(sum('summer'))}` : '',
    `GLAMOS ${hydrologicalYear(state.year)} · ${observed.length} of 5 glaciers`);
}

// Legend & metrics card: what each cube colour means, with the exact numbers.
const km3 = v => `${swiss(v / 1e9, 2)} km³`;
function legendRows(rows) {
  return `<ul class="legend-rows">${rows.map(r => `<li><i class="sw ${r.sw}"></i><span>${r.label}</span><b>${r.value}</b></li>`).join('')}</ul>`;
}
function glacierLegend(glacier, year, s, body) {
  const rows = [];
  if (body) rows.push({ sw: 'body', label: 'Deep blue · total ice mass', value: `${km3(body.volume)} w.e. · ${plural(body.cubes.count, 'cube')}` });
  rows.push({ sw: 'winter', label: 'White · winter snow +Bw', value: `${millions(s.winter.volume)} · ${plural(s.winter.cubes.count, 'cube')}` });
  rows.push({ sw: 'melt', label: 'Cyan · summer melt −Bs', value: `${millions(s.summer.volume)} · ${plural(s.summer.cubes.count, 'cube')}` });
  return `<p class="t1" id="tooltip-title">${esc(glacier.short)} <span class="t-note">${hydrologicalYear(year)} · net ${millions(s.annual.volume)}</span></p>${legendRows(rows)}
    <p class="t3">1 cube = ${swiss(macroUnit, 0)} m³ w.e. · GLAMOS ${bwBs(s)}${body ? ` · ice ≈ ${swiss(body.iceKm3, 2)} km³ (volume–area estimate)` : ''}</p>`;
}
function urbanLegend(a, source) {
  const z = zurich();
  const who = a.scale === 0 ? 'one Zürich resident' : a.scale === 1 ? `City of Zürich · ${swiss(z.residents, 0)} residents` : 'all of Switzerland';
  const src = a.scale === 2 ? switzerland.source : source || citySource(z);
  const q = a.cubes;
  const cubes = q.count ? `${plural(q.count, 'full cube')}${q.remainder > 0 ? ` + ${swiss(q.remainder / macroUnit * 100, 1)}% of one` : ''}` : `${swiss(a.volume / macroUnit * 100, 3)}% of one cube`;
  return `<p class="t1" id="tooltip-title">${a.volume >= 1e6 ? millions(a.volume).replace(/^\+/, '') : cubicMetres(a.volume, 2)} <span class="t-note">${who} · 1 yr</span></p>${
    legendRows([{ sw: 'body', label: 'Deep blue · water used', value: cubes }])}
    <p class="t3">${src} · 365 days · 1 cube = ${swiss(macroUnit, 0)} m³ ≈ ${swiss(macroResidentYears(z), 0)} resident-years</p>`;
}

// ───────────────────────────── cube legend (right column, wide screens) ─────────────────────────────
// At rest: what one cube and each colour stand for on this screen. While a glacier, Switzerland or
// the resident's water is hovered: the same legend with that subject's numbers.
let legendSubject = null; // the hovered pile's data ({ kind, part, … })
let legendSquare = 1;     // cubes along one side of the smallest visible grid square
let legendHtml = '';
let legendAbout = false;  // the note at the bottom stays open while the contents change

const CUBE_ICON = `<svg class="cl-cube" viewBox="0 0 90 90" aria-hidden="true"><path class="top" d="M45 1 89 22 45 44 1 22Z"/><path class="left" d="M1 22 45 44V89L1 67Z"/><path class="right" d="M89 22 45 44V89L89 67Z"/></svg>`;

function setLegendSubject(data) {
  legendSubject = data;
  renderLegend();
}

function waterSubject(a) {
  const z = zurich();
  const share = a.cubes.count
    ? `${plural(a.cubes.count, 'full cube')}${a.cubes.remainder > 0 ? ` + ${swiss(a.cubes.remainder / macroUnit * 100, 1)}% of one` : ''}`
    : `${swiss(a.volume / macroUnit * 100, 3)}% of one cube`;
  const filling = a.milestoneVolume != null && Math.abs(a.volume / a.milestoneVolume - 1) > 1e-6;
  return {
    name: ['One Zürich resident', 'City of Zürich', 'Switzerland'][a.scale],
    note: filling ? 'cubes still filling' : a.scale === 2 ? `public supply, ${switzerland.year}` : 'one 365-day year',
    total: a.volume >= 1e6 ? millions(a.volume, { sign: false }) : cubicMetres(a.volume, 2),
    // Between two milestones the cubes are still filling, so no per-person sum applies.
    line: filling || a.scale === 2 ? '' : a.scale === 0 ? `${z.litresPerResidentDay} litres per day × 365 days` : `${swiss(z.residents, 0)} residents × ${z.litresPerResidentDay} litres per day`,
    share,
  };
}

function legendContent() {
  const m = models();
  const specificMode = state.chapter === 5 && state.mode6 === 'specific';
  const d = legendSubject;
  const part = d?.part ?? null;
  let subject = null, rows, zero = '', about;
  if (state.chapter === 0 || d?.kind === 'swiss6') {
    const a = d?.kind === 'swiss6' ? annualScale(zurich(), 2) : m.m1;
    const w = waterSubject(a);
    if (d) subject = w;
    rows = [{ sw: 'body', label: 'Water used', value: d ? w.share : '' }];
    if (state.chapter === 0 && a.cubes.remainder > 0) rows.push({ sw: 'empty', label: 'Outline: one full cube', value: '' });
    if (!d) zero = 'Scroll to fill the cubes. Hover the water for its numbers.';
    about = ['About the water use', a.scale === 2
      ? `Public water supply of all of Switzerland, ${switzerland.year}: ${millions(switzerland.volume, { sign: false })}. Source: FSO 2023, via BAFU.`
      : `${zurich().litresPerResidentDay} litres per resident per day, City of Zürich, 2023. One cube equals about ${swiss(macroResidentYears(zurich()), 0)} resident-years.`];
  } else {
    const entry = d?.kind === 'arena' ? m.m6[d.index] : d?.kind === 'glacier5' ? { glacier: m.m5.glacier, volume: m.m5.seasonal, body: m.m5.body } : null;
    const s = entry?.volume ?? null;
    const unitPart = key => (specificMode ? entry.specific[key] : s[key]);
    const value = key => {
      if (!s) return '';
      const q = unitPart(key);
      return `${specificMode ? mmWe(q.mm) : millions(q.volume)} · ${plural(q.cubes.count, 'cube')}`;
    };
    if (s) {
      subject = {
        name: esc(entry.glacier.short), note: hydrologicalYear(s.year),
        total: specificMode ? mmWe(s.annual.mm) : millions(s.annual.volume),
        line: `annual net${s.netGain ? ' gain' : ' loss'}: winter + summer`,
      };
    }
    rows = [
      { sw: 'winter', part: 'winter', label: 'Winter balance', value: value('winter') },
      { sw: 'melt', part: 'summer', label: 'Summer balance', value: value('summer') },
    ];
    if (!specificMode && state.showIce) rows.unshift({ sw: 'body', part: 'body', label: 'Estimated ice stock', value: s && entry.body ? `${km3(entry.body.volume)} w.e. · ${plural(entry.body.cubes.count, 'cube')}` : '' });
    if (state.chapter === 5 && !specificMode && !s) rows.push({ sw: 'body', label: 'Switzerland’s water use', value: '' });
    if (!s) zero = `Zero plane · winter balance sits above it${!specificMode && state.showIce ? ', on the ice body' : ''}. Summer balance extends below. Annual net is the signed sum of both seasons.`;
    about = specificMode
      ? ['About specific balance', 'Balance per square metre of glacier (GLAMOS), so large and small glaciers compare directly. 1 mm w.e. is 1 litre per m².']
      : ['About the ice-stock estimate', `Estimated from each year’s observed area by volume–area scaling (V = 0.034 · A<sup>1.375</sup> km³, Bahr et al. 1997), as water at 900 kg/m³. Not a measured thickness.`];
  }
  const n = legendSquare;
  const grid = n === 1 ? '1 grid square = 1 cube' : `1 grid square = ${n} × ${n} cubes`;
  const tone = { winter: 'winter', summer: 'melt' }[part] ?? (state.chapter === 0 || d ? 'body' : 'melt');
  return `<div class="cl-unit tone-${tone}">${CUBE_ICON}<div>
      <p class="cl-kicker">${specificMode ? 'Specific balance' : 'Water equivalent'} / one full cube</p>
      <p class="cl-num">${specificMode ? `${specificUnit} mm` : `${swiss(macroUnit, 0)} m³`}</p>
      <p class="cl-mono">${specificMode ? `${specificUnit} litres per m²` : `${swiss(macroUnit * 1000, 0)} litres`}</p>
    </div></div>
    ${subject ? `<div class="cl-subject"><p class="cl-name">${subject.name} <span>${subject.note}</span></p><p class="cl-total">${subject.total}</p>${subject.line ? `<p>${subject.line}</p>` : ''}</div>` : `<p class="cl-text">${zero}</p>`}
    <p class="cl-grid">${grid}</p>
    <ul class="cl-rows">${rows.map(r => `<li class="${part && r.part === part ? 'on' : ''}"><i class="sw ${r.sw}"></i><span>${r.label}</span>${r.value ? `<b>${r.value}</b>` : ''}</li>`).join('')}</ul>
    <details${legendAbout ? ' open' : ''}><summary>${about[0]}</summary><p>${about[1]}</p></details>`;
}

function renderLegend() {
  const host = $('#cube-legend');
  const box = legendBox();
  const on = Boolean(box && stage && state.intro < 0);
  legendSquare = stage?.gridSquare ?? 1;
  host.classList.toggle('on', on);
  document.body.classList.toggle('has-legend', on);
  if (box) document.documentElement.style.setProperty('--legend-clear', `${window.innerWidth - box.left + 24}px`);
  if (!on) return;
  const html = legendContent();
  if (html !== legendHtml) {
    legendHtml = html;
    host.innerHTML = html;
    host.querySelector('details').addEventListener('toggle', event => { legendAbout = event.target.open; placeLegend(); });
  }
  placeLegend();
}

// Below any chapter heading or control that reaches into the legend's column; the timeline ends beside it.
function placeLegend() {
  const host = $('#cube-legend'), box = legendBox();
  if (!box) return;
  const hud = document.querySelector('.chapter.active .hud');
  let top = 84;
  const bottom = window.innerHeight - 24;
  if (hud) {
    const y0 = hud.getBoundingClientRect().top; // the panel drifts while it fades in
    const range = document.createRange();
    for (const el of hud.querySelectorAll('.hud-head h2, .hud-head .controls > *')) {
      if (el.matches('h2')) range.selectNodeContents(el);
      const r = (el.matches('h2') ? range : el).getBoundingClientRect();
      if (r.width && r.right > box.left - 12) top = Math.max(top, r.bottom - y0 + 16);
    }
  }
  host.style.left = `${box.left}px`;
  host.style.width = `${box.width}px`;
  host.style.top = `${Math.round(top)}px`;
  host.style.maxHeight = `${Math.max(120, Math.round(bottom - top))}px`;
  host.classList.toggle('scrolls', host.scrollHeight > host.clientHeight + 1);
}

function firstYear(id) {
  const first = records.find(r => r.glacierId === id && r.annual != null)?.year;
  const next = records.find(r => r.glacierId === id && r.year > state.year && r.annual != null)?.year;
  if (first > state.year) return `Series starts ${hydrologicalYear(first)}`;
  return next ? `Observed again from ${hydrologicalYear(next)}` : '';
}

// ───────────────────────────── pile labels, waterline, tooltip ─────────────────────────────

let labelSpec = [];
function pileLabels() {
  labelSpec = [
    { chapter: 0, person: true, text: `One resident · ${zurich().litresPerResidentDay} L/day` },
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
    // The flat waterline and divider only read correctly from the home angle.
    // No orbit in the intro or while the resident's own water is shown; it returns after that.
    const controls = state.intro < 0 && !(state.chapter === 0 && state.fillT < 0.5);
    stage.setControls(controls);
    document.body.classList.toggle('controls-off', !controls);
    document.body.classList.toggle('orbited', stage.orbited);
    $('#view-reset').hidden = !stage.orbited;
    // Anchor the 0 m³ label on the plane just left of the leftmost cubes (or person).
    let left = Infinity;
    for (const p of stagePiles()) { const sc = stage.pileScreen(p.id); if (sc) left = Math.min(left, sc.left); }
    if (currentScene?.person) left = Math.min(left, stage.pointScreen(currentScene.person.u - 1.2, 0).centre);
    if (currentScene?.building) left = Math.min(left, stage.pointScreen(currentScene.building.u - 9, 0).centre);
    const x = Number.isFinite(left) ? Math.max(isNarrow() ? 12 : 56, left - 64) : 56;
    line.style.setProperty('--datum-x', `${Math.round(x)}px`);
  }
  if (stage && stage.gridSquare !== legendSquare) renderLegend();
  positionArenaNames();
  positionLayerNotes();
}

// ── Layer annotations: on hover, each part of a glacier tower gets a label beside it, tied to its
// layers by a leader line (white winter snow on top, deep-blue ice mass, cyan meltwater below).
let layerNotes = null; // { rows: [{ id, sw, label, value }] }

function layerNotesFor(pile) {
  const d = pile?.data;
  if (!d || !pile.group) return null;
  let s = null, body = null;
  if (d.kind === 'glacier5') ({ seasonal: s, body } = d.m.m5);
  else if (d.kind === 'arena' && state.mode6 === 'volume') { const e = d.m.m6[d.index]; s = e?.observed ? e.volume : null; body = e?.observed ? e.body : null; }
  if (!s) return null;
  const [bodyId, iceId, meltId] = pile.group;
  const rows = [
    { id: iceId, sw: 'winter', label: 'Winter snow', value: `${millions(s.winter.volume)} · ${plural(s.winter.cubes.count, 'cube')}` },
    body && state.showIce ? { id: bodyId, sw: 'body', label: 'Total glacier ice mass', value: `${km3(body.volume)} w.e. · ${plural(body.cubes.count, 'cube')}` } : null,
    { id: meltId, sw: 'melt', label: 'Summer meltwater', value: `${millions(s.summer.volume)} · ${plural(s.summer.cubes.count, 'cube')}` },
  ].filter(Boolean);
  return { rows };
}

function setLayerNotes(next) {
  layerNotes = next;
  const host = $('#layer-notes');
  host.innerHTML = next ? next.rows.map(r => `<div class="layer-note" data-id="${esc(r.id)}"><span class="sw sw-${r.sw}"></span><span class="ln-label">${esc(r.label)}</span><span class="ln-value">${esc(r.value)}</span></div>`).join('') : '';
  $('#layer-leaders').innerHTML = '';
}

function positionLayerNotes() {
  const svg = $('#layer-leaders');
  if (!layerNotes || !stage) { if (svg.innerHTML) svg.innerHTML = ''; return; }
  const nodes = [...document.querySelectorAll('#layer-notes .layer-note')];
  const items = layerNotes.rows.map((r, i) => ({ node: nodes[i], ls: stage.layerScreen(r.id) })).filter(it => it.node && it.ls);
  nodes.forEach(n => n.classList.toggle('on', items.some(it => it.node === n)));
  if (!items.length) { svg.innerHTML = ''; return; }
  const W = window.innerWidth, gap = 56;
  const right = Math.max(...items.map(it => it.ls.right)), left = Math.min(...items.map(it => it.ls.left));
  const widest = Math.max(...items.map(it => it.node.offsetWidth));
  // Labels go to the right of the tower unless that would run off screen (or into the chapter rail).
  const limit = legendBox() ? legendBox().left - 12 : W - 80;
  const onRight = right + gap + widest < limit || left - gap - widest < 16;
  const x = onRight ? right + gap : left - gap;
  // Stack top to bottom in layer order, keeping a minimum spacing and staying on screen.
  const minGap = 40;
  let prev = -Infinity;
  const ys = items.map(it => { const anchor = onRight ? it.ls.anchorR : it.ls.anchorL; const y = Math.max(anchor.y, prev + minGap); prev = y; return y; });
  const overflow = ys.length ? ys[ys.length - 1] - (window.innerHeight - 24) : 0;
  if (overflow > 0) for (let i = ys.length - 1, limit = window.innerHeight - 24; i >= 0; i--, limit -= minGap) ys[i] = Math.min(ys[i], limit);
  let paths = '';
  items.forEach((it, i) => {
    const anchor = onRight ? it.ls.anchorR : it.ls.anchorL;
    const y = Math.max(16, ys[i]);
    const a = Math.max(0, Math.min(1, (it.ls.align - 0.3) / 0.6));
    it.node.style.opacity = a.toFixed(3);
    const w = it.node.offsetWidth;
    const lx = Math.max(8, Math.min((legendBox() ? limit : W - 8) - w, onRight ? x : x - w)); // never off screen
    it.node.style.transform = `translate(${Math.round(lx)}px, ${Math.round(y)}px) translateY(-50%)`;
    const elbow = onRight ? x - gap * 0.45 : x + gap * 0.45;
    const sw = it.node.querySelector('.sw')?.className.split('sw-')[1] ?? 'body';
    paths += `<g class="leader leader-${sw}" style="opacity:${a.toFixed(3)}"><circle cx="${anchor.x.toFixed(1)}" cy="${anchor.y.toFixed(1)}" r="3"/><polyline points="${anchor.x.toFixed(1)},${anchor.y.toFixed(1)} ${elbow.toFixed(1)},${y.toFixed(1)} ${(onRight ? x - 6 : x + 6).toFixed(1)},${y.toFixed(1)}"/></g>`;
  });
  svg.innerHTML = paths;
}

// Orbit buttons and the reset pill (the stage handles drag, pinch and double-click itself).
function setupViewControls() {
  document.querySelectorAll('#view-controls [data-zoom]').forEach(button => button.addEventListener('click', () => stage?.zoomBy(Number(button.dataset.zoom))));
  $('#view-reset').addEventListener('click', () => stage?.resetView());
}

// Chapter 05 (arena): each name sits just above its own column, close to the 0 m³ plane.
// A thin divider separates Zürich's column from the five glaciers.
function positionArenaNames() {
  const on = state.chapter === 5 && stage;
  document.querySelectorAll('#ch6-arena .arena-top').forEach(node => {
    const key = node.dataset.track;
    const ice = on ? (key === 'z6' ? stage.pileScreen('z6') : stage.pileScreen(`${key}ice`) ?? stage.pileScreen(`${key}body`)) : null;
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
  const a = on ? (stage.pileScreen('a0body') ?? stage.pileScreen('a0ice') ?? stage.pileScreen('a0melt')) : null;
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
  if (d.kind === 'glacier5') return m.m5.seasonal ? glacierLegend(m.m5.glacier, m.m5.year, m.m5.seasonal, m.m5.body) : '';
  if (d.kind === 'arena') {
    const entry = m.m6[d.index];
    if (!entry.observed) return '';
    if (state.mode6 === 'specific') return glacierCard(entry.glacier, state.year, entry.volume, d.part, entry.specific, entry.record.area);
    return glacierLegend(entry.glacier, state.year, entry.volume, entry.body);
  }
  return urbanLegend(annualScale(zurich(), 2), '');
}

let hovered = null;
let alignedGroup = null;
let hoverAnchor = null; // where the pointer first entered the aligned group

// The camera zooms out while a tower aligns, so the screen moves under a resting pointer:
// stay on the group while the pointer stays near where it entered.
function nearAnchor(x, y) {
  return Boolean(hoverAnchor && Math.hypot(x - hoverAnchor.x, y - hoverAnchor.y) < 120);
}

// While a cluster is aligned, the pointer stays 'on' it anywhere inside its screen box,
// so the grid doesn't flicker back when the pointer falls between the moving cubes.
function insideAligned(x, y) {
  if (!alignedGroup || !stage) return false;
  if (nearAnchor(x, y)) return true;
  return alignedGroup.some(id => {
    const b = stage.pileScreen(id);
    return b && x >= b.left - 16 && x <= b.right + 16 && y >= Math.min(b.top, b.bottom) - 16 && y <= Math.max(b.top, b.bottom) + 16;
  });
}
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
  // Narrow screens: a pile's card lies over the timeline, so it never covers the glaciers.
  if (hist && !(narrow && legendSubject)) {
    const r = hist.getBoundingClientRect();
    const top = r.top - hist.closest('.hud').getBoundingClientRect().top; // ignore the fade-in drift
    if (r.height && top < H) bottom = Math.max(bottom, H - top + 12);
  }
  const left = narrow ? 12 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pad')) || 56;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(H - tip.offsetHeight - bottom)}px)`;
}

function showHtml(html, x, y, { key = null, highlight = null } = {}) {
  clearTimeout(leaveTimer); leaveTimer = 0;
  const pinned = false; // the detail card is strictly hover-only
  const tip = $('#tooltip');
  hovered = key;
  stage?.setHighlight(highlight);
  setLegendSubject(null);
  tip.innerHTML = `${html}${pinned ? CLOSE : ''}`;
  tip.hidden = false;
  placeTip(tip);
  state.pinned = pinned ? key : null;
  if (pinned) {
    tip.querySelector('.tip-close')?.addEventListener('click', () => showTooltip(null));
    tip.querySelector('.tip-close')?.focus();
  }
}

// Leaving a pile keeps its legend for a moment, so the pointer can travel to the legend itself.
let leaveTimer = 0;
function leaveSoon() {
  if (leaveTimer) return;
  leaveTimer = setTimeout(() => { leaveTimer = 0; if (!$('#cube-legend').matches(':hover')) showTooltip(null); }, 450);
}

function showTooltip(pile, x, y) {
  clearTimeout(leaveTimer); leaveTimer = 0;
  const pinned = false; // hover-only
  const tip = $('#tooltip');
  const html = pile ? tooltipHtml(pile) : '';
  if (!pile || !html) {
    tip.hidden = true;
    stage?.setHighlight(null);
    stage?.setAligned([]);
    alignedGroup = null;
    hoverAnchor = null;
    setLayerNotes(null);
    hovered = null;
    state.pinned = null;
    setLegendSubject(null);
    return;
  }
  hovered = pile.id;
  stage.setHighlight(pile.id);
  // Hovered cluster: its cubes settle into a countable grid until the pointer leaves.
  const group = pile.group ?? null;
  if (group?.join() !== alignedGroup?.join()) hoverAnchor = x != null ? { x, y } : null;
  if (group?.join() !== alignedGroup?.join() || !layerNotes) setLayerNotes(layerNotesFor(pile));
  alignedGroup = group;
  stage.setAligned(alignedGroup ?? []);
  setLegendSubject(pile.data);
  if (legendBox()) { tip.hidden = true; return; } // the legend on the right carries the numbers
  tip.innerHTML = html;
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
  renderIntro(m);
  currentScene = sceneFor(state.chapter, m);
  stage?.setScene(currentScene, { instant });
  renderLegend();
  document.querySelectorAll('[data-jump]').forEach(el => {
    const active = Number(el.dataset.jump) === positionOf(state.chapter);
    if (active) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
  });
  document.querySelectorAll('.chapter').forEach(section => section.classList.toggle('active', Number(section.dataset.chapter) === state.chapter));
  document.body.dataset.chapter = String(state.chapter + 1);
  document.body.dataset.position = String(positionOf(state.chapter) + 1);
  if (!$('#tooltip').hidden) placeTip($('#tooltip'));
  placeLegend(); // now that the active chapter is marked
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
  smooth.to(top);
}

// Screen 01 is three viewports tall: its scroll span drives the fill from 0 (resident) to 2
// (Switzerland). A milestone sits at the start, middle and end of that span.
function fillSpan() {
  const section = $('#ch1');
  const top = section.getBoundingClientRect().top + window.scrollY;
  return { top, span: Math.max(1, section.offsetHeight - window.innerHeight) };
}
function scrollToMilestone(k) {
  const { top, span } = fillSpan();
  smooth.to(top + span * k / 2);
}
function updateFill() {
  const { top, span } = fillSpan();
  const t = Math.max(0, Math.min(2, (window.scrollY - top) / span * 2));
  if (Math.abs(t - state.fillT) < 1e-4) return;
  state.fillT = t;
  const scale = Math.max(0, Math.min(2, Math.round(t)));
  const changed = scale !== state.scale;
  state.scale = scale;
  if (state.chapter !== 0) return;
  if (changed) steppers.scale?.refresh();
  const m = models();
  renderHud(m);
  renderHero(m);
  currentScene = sceneFor(0, m);
  stage?.setScene(currentScene);
  renderLegend();
}

// Lenis-style smooth scrolling: wheel input moves a target, and the page eases toward it every
// frame, so camera framing, fills and text fades all interpolate continuously. Touch, keyboard and
// scrollbar keep native scrolling; reduced motion turns it off.
const smooth = (() => {
  let target = 0, current = 0, active = false, last = 0;
  const max = () => document.documentElement.scrollHeight - window.innerHeight;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    current += (target - current) * (1 - Math.exp(-dt * 9));
    if (Math.abs(target - current) < 0.5) { current = target; active = false; }
    window.scrollTo(0, current);
    if (active) requestAnimationFrame(frame);
  }
  function run() {
    if (active) return;
    active = true;
    current = window.scrollY;
    last = performance.now();
    requestAnimationFrame(frame);
  }
  window.addEventListener('wheel', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || reduced()) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return; // sideways swipes step parameters
    if (event.target.closest?.('.table-scroll, select, .tooltip, .sources, .cube-legend.scrolls')) return;
    event.preventDefault();
    if (!active) target = window.scrollY;
    const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? window.innerHeight : 1;
    target = Math.max(0, Math.min(max(), target + event.deltaY * unit));
    run();
  }, { passive: false });
  // Any native scroll (keys, scrollbar, touch) re-seats the target when we're idle.
  window.addEventListener('scroll', () => { if (!active) target = current = window.scrollY; }, { passive: true });
  return {
    to(y) {
      target = Math.max(0, Math.min(max(), y));
      if (reduced()) { window.scrollTo(0, target); return; }
      run();
    },
  };
})();

// Intro statements: each fades in, holds, and leaves upward with a slight scale, tied to scroll.
function fadeIntro() {
  const vh = window.innerHeight, mid = vh / 2;
  document.querySelectorAll('.intro-panel').forEach(panel => {
    const text = panel.querySelector('.intro-text');
    const r = panel.getBoundingClientRect();
    const d = (r.top + r.height / 2 - mid) / vh; // 0 when centred, ±1 one screen away
    const o = Math.max(0, 1 - Math.max(0, Math.abs(d) - 0.12) / 0.3);
    const e = reduced() ? (Math.abs(d) < 0.5 ? 1 : 0) : o * o * (3 - 2 * o);
    text.style.opacity = e.toFixed(3);
    text.style.transform = reduced() ? '' : `translateY(${(d * -60).toFixed(1)}px) scale(${(1 - Math.min(0.06, Math.abs(d) * 0.08)).toFixed(4)})`;
    text.style.visibility = e > 0.01 ? 'visible' : 'hidden';
  });
  const cue = document.querySelector('.intro-cue');
  if (cue) cue.style.opacity = state.intro >= 0 ? '1' : '0';
}

// Continuous chapter text: each chapter's panel fades and drifts in and out with the scroll
// position instead of switching at a cut.
function fadeHuds() {
  const vh = window.innerHeight, mid = vh / 2;
  for (const section of sections()) {
    const hud = section.querySelector('.hud');
    if (!hud) continue;
    if (reduced()) { hud.style.opacity = ''; hud.style.transform = ''; hud.style.visibility = ''; continue; }
    const r = section.getBoundingClientRect();
    const inside = mid >= r.top && mid < r.bottom;
    const edge = inside ? Math.min(mid - r.top, r.bottom - mid) / vh : 0;
    const o = Math.max(0, Math.min(1, edge / 0.16));
    const e = o * o * (3 - 2 * o);
    const dir = inside && mid - r.top < r.bottom - mid ? 1 : -1; // entering from below, leaving upward
    hud.style.opacity = e.toFixed(3);
    hud.style.transform = e < 1 ? `translateY(${((1 - e) * 36 * dir).toFixed(1)}px)` : '';
    hud.style.visibility = e > 0.01 ? 'visible' : 'hidden';
  }
}

// Continuous scroll: each chapter is one viewport tall. The position inside the active chapter
// (−0.5 … +0.5 around its start) drives a gentle camera push and the glacier reveal on screen 02.
function scrollProgress() {
  const vh = window.innerHeight;
  const list = sections();
  const first = list[0].getBoundingClientRect().top + window.scrollY;
  const last = list.at(-1).getBoundingClientRect().top + window.scrollY;
  const overall = Math.max(0, Math.min(1, (window.scrollY - first) / Math.max(1, last - first)));
  // Position inside the active chapter (−0.5 … +0.5 viewports around its start).
  const section = list[positionOf(state.chapter)];
  const local = section ? Math.max(-0.5, Math.min(0.5, -section.getBoundingClientRect().top / vh)) : 0;
  return { overall, local };
}

function applyScroll() {
  updateFill();
  fadeHuds();
  fadeIntro();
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
  stage.setSplit(['g5body', 'g5ice', 'g5melt'], split);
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
  // Intro: which full-screen statement crosses the middle line (−1 once chapter 01 begins).
  let intro = -1;
  if (list[0].getBoundingClientRect().top > middle) {
    document.querySelectorAll('.intro-panel').forEach((panel, i) => {
      const r = panel.getBoundingClientRect();
      if (r.top <= middle && r.bottom > middle) intro = i;
    });
    if (intro < 0) intro = 3;
  }
  const introChanged = intro !== state.intro;
  state.intro = intro;
  document.body.classList.toggle('in-intro', intro >= 0);
  if (active !== state.chapter || introChanged) {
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
    if (legendBox() && n !== 6) { // the same numbers live in the legend on wide screens
      clearTimeout(leaveTimer); leaveTimer = 0;
      setLegendSubject(n === 1 ? { kind: 'info', n: 1 } : { kind: 'glacier5' });
      return;
    }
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
    if (stage.dragging) { host.style.cursor = 'grabbing'; return; } // orbiting: keep the current hover as is
    const pile = stage.pick(event.clientX, event.clientY);
    let spec = pile ? stagePiles().find(p => p.id === pile.id) : null;
    // While the view zooms, other piles slide under the pointer: keep the current tower near its anchor.
    if (spec && alignedGroup && !alignedGroup.includes(spec.id) && nearAnchor(event.clientX, event.clientY)) spec = stagePiles().find(p => p.id === hovered) ?? spec;
    if (spec) {
      clearTimeout(leaveTimer); leaveTimer = 0;
      if (spec.id !== hovered) showTooltip(spec, event.clientX, event.clientY);
    }
    else if (hovered && !insideAligned(event.clientX, event.clientY)) leaveSoon();
    host.style.cursor = spec ? 'pointer' : 'grab';
  });
  host.addEventListener('pointerleave', () => { if (!state.pinned && hovered) leaveSoon(); });
  $('#cube-legend').addEventListener('mouseleave', () => { if (hovered) leaveSoon(); });
  host.addEventListener('click', event => {
    if (!stage || stage.dragging) return;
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
  status.textContent = `Loaded ${records.length} glacier-year observations for 5 glaciers and water use for ${cities.length} cities.`;
  status.classList.add('done');

  const { createStage, webglAvailable, pileBounds } = await import('./stage.js');
  boundsOf = pileBounds;
  if (webglAvailable()) {
    try {
      stage = createStage($('#stage'), { reducedMotion: reduced });
      stage.onFrame(positionLabels);
      setupViewControls();
      for (const def of terrainModels) stage.addTerrain(def);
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
