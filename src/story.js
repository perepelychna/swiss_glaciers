// Main route: three-chapter, two-axis scrollytelling.
// Vertical scroll moves between chapters; steppers, arrow keys and horizontal swipes
// change the parameters inside the active chapter.
import { loadZurichWater, loadGlaciers } from './load.js';
import {
  annualScale, arena, combinedBalance, combinedTimeline, composition, fillSeconds, glacierRecord,
  intervalBalance, macroResidentYears, macroUnit, quantify,
  seasonal, seriesStart, storyGlaciers, storyGlacierIds,
  switzerland, window as yearWindow, windowTimeline, ambientFill,
} from './story-model.js';
import { cubeQuantity, cubicMetres, exactVolume, hydrologicalYear, litres, millions, mmWe, plural, signed, swiss } from './format.js';
import { createHistogram } from './histogram.js';
import { createBars, outlierCap } from './bars.js';
import { TOWER_SIDE } from './pile.js';
import { towerOffset } from './floor-grid.js';
import { terrainModels } from './models.js';
import { createWheelGate, flatMode, nextStop, sceneSelection, stepOption } from './story-navigation.js';
import { chartHeight, cubeCounts, viewControls } from './view-presentation.js';
import { cubeFaces } from './cube-legend.js';
import { glacierLocations, locationInset } from './glacier-inset.js';

const $ = selector => document.querySelector(selector);
const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => reducedQuery.matches;
const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const state = {
  chapter: 0,
  scale: 0, // screen 01 milestone: 0 resident · 1 City of Zürich · 2 Switzerland (per 365-day year)
  fillStart: 0, // screen 01: when the current scale's water started rising (ms, performance.now)
  fillKey: null, // the scale the fill last started for (null off screen 01)
  towerSide: 5, // Tower view footprint: 5 × 5, 8 × 8 or 10 × 10 cubes per layer
  flat: false, // 2D side view: camera level with the 0 m³ plane, no orbit, every pile as its tower
  brush: { ch5: null, ch6: null }, // timeline span selections: [from, to] hydrological years
  showSwiss: true, // Explorer: Switzerland's water pile beside the glaciers; off lets the camera come closer
  showIce: false, // screens 02–03: the light-blue total ice mass, off until the visitor turns it on
  view: 'mountain', // 'mountain' (sculpted piles) or 'tower' (every pile as a counting tower, 5 × 5, 8 × 8 or 10 × 10)
  intro: -1, // index of the intro panel in view, or −1 once the data chapters start
  reference: 2,
  focus: null,
  year: yearWindow.end, // one hydrological year shared by screens 02 and 03
  pinned: null,
};

let zurichWater;
let records = [];
let groupHistory = [];
let stage = null;
let histogram6 = null;
let bars2d = null;
const steppers = {};
const primary = { 0: 'scale', 4: 'reference', 5: 'year6' };
const scaleNames = ['1 Resident', 'Zürich', 'Switzerland'];
const comparisonYear = () => state.chapter === 4 ? yearWindow.end : state.year;
const arenaControls = () => state.chapter === 4 ? $('#ch5-controls') : $('#ch6-controls');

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
      const list = options();
      if (root.childElementCount !== list.length) {
        root.innerHTML = list.map(o => `<button type="button" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('');
      }
      for (const [index, option] of list.entries()) {
        root.children[index].setAttribute('aria-pressed', String(Boolean(option.selected)));
      }
    },
  };
  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-value]');
    if (button) onChange(button.dataset.value);
  });
  steppers[key] = api;
  api.refresh();
  return root;
}

function createStepper(key, label, options, onChange, { reverse = false, plain = false, timeline = false } = {}) {
  const id = `stepper-${key}`;
  const root = document.createElement('div');
  // timeline: a compact ‹ 2024/25 › inside the timeline header, its label kept for screen readers only.
  root.className = timeline ? 'stepper year-step' : 'stepper glass';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-labelledby', `${id}-label`);
  root.dataset.stepper = key;
  root.innerHTML = `
    <button type="button" class="step prev" aria-label="Previous ${esc(label.toLowerCase())}">‹</button>
    <label id="${id}-label" for="${id}"${timeline ? ' class="sr-only"' : ''}>${esc(label)}</label>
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
      const option = stepOption(options(), direction);
      if (option) onChange(option.value);
    },
  };
  prev.addEventListener('click', () => api.step(-1));
  next.addEventListener('click', () => api.step(1));
  select.addEventListener('change', () => onChange(select.value));
  steppers[key] = api;
  return root;
}

function buildControls() {
  const scales = field => () => scaleNames.map((label, value) => ({ label, value, selected: value === state[field] }));
  $('#ch1-controls').append(createSegmented('scale', 'Water reference', scales('scale'), value => scrollToMilestone(Number(value))));
  steppers.scale.step = direction => scrollToMilestone(Math.max(0, Math.min(2, state.scale + direction)));
  const setReference = value => { state.reference = Number(value); showTooltip(null); render(); };
  $('#ch5-controls').append(createSegmented('reference', 'Water reference', scales('reference'), setReference));
  steppers.reference.step = direction => setReference(Math.max(0, Math.min(2, state.reference + direction)));
  for (const [index, id] of ['ch1', 'ch5', 'ch6'].entries()) {
    const controls = $(`#${id}-controls`);
    // One capsule for the shape of the cubes: Mountain / Tower, the tower base and the ice stock.
    const group = document.createElement('div');
    group.className = 'formation-group';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Formation');
    controls.append(group);
    group.append(createSegmented(`view-${id}`, 'Formation', () => ['mountain', 'tower'].map(value => ({
      value, label: value === 'mountain' ? 'Mountain' : 'Tower', selected: state.view === value,
    })), value => {
      state.view = value;
      showTooltip(null);
      render();
    }));
    const base = document.createElement('label');
    base.className = 'stock-control glass base-control';
    base.innerHTML = '<span>Tower base</span><select data-tower-side aria-label="Tower base, cubes per layer">'
      + [5, 8, 10].map(n => `<option value="${n}">${n} × ${n}</option>`).join('') + '</select>';
    base.querySelector('select').addEventListener('change', event => {
      state.towerSide = Number(event.target.value);
      showTooltip(null);
      render();
    });
    group.append(base);
    if (index > 0) {
      const stock = document.createElement('label');
      stock.className = 'stock-control glass';
      stock.innerHTML = '<input type="checkbox" data-stock> Show Ice Stock';
      stock.firstElementChild.addEventListener('change', event => {
        state.showIce = event.target.checked;
        render();
      });
      group.append(stock);
    }
    if (index === 2) {
      const swiss = document.createElement('label');
      swiss.className = 'stock-control glass swiss-control';
      swiss.innerHTML = '<input type="checkbox" data-swiss checked aria-label="Show Switzerland"> Switzerland';
      swiss.firstElementChild.addEventListener('change', event => {
        state.showSwiss = event.target.checked;
        showTooltip(null);
        render();
      });
      controls.insertBefore(swiss, group); // its own pill, first in the bar (where screen 02 has its scale switch)
    }
    controls.append(createSegmented(`projection-${id}`, 'View', () => [
      { value: '3d', label: index === 2 ? '3D Perspective' : '3D View', selected: !state.flat },
      { value: '2d', label: index === 2 ? '2D Side View' : '2D Bars', selected: state.flat },
    ], value => setFlat(value === '2d')));
    controls.querySelector('[data-value="3d"]').disabled = !stage;
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'view-btn glass';
    reset.dataset.cameraControl = '';
    reset.textContent = 'Reset View';
    reset.title = 'Reset View';
    reset.disabled = !stage;
    reset.addEventListener('click', () => stage?.resetView());
    controls.append(reset);
  }
  // Fullscreen: in the toolbar of every chapter with a scene (01, 02 and 03).
  const fullscreenButtons = ['ch1', 'ch5', 'ch6'].map(id => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'view-btn glass fullscreen-btn';
    button.textContent = 'Fullscreen';
    button.title = 'Fullscreen';
    button.setAttribute('aria-pressed', 'false');
    button.disabled = !document.fullscreenEnabled;
    button.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        button.title = 'Fullscreen is unavailable in this browser window';
      }
    });
    $(`#${id}-controls`).append(button);
    return button;
  });
  // The formation pill (Mountain / Tower …) stands at the centre of every chapter's bar; what comes
  // before it lines up to its left and the rest to its right, so switching chapters moves nothing shared.
  for (const id of ['ch1', 'ch5', 'ch6']) {
    const controls = $(`#${id}-controls`);
    const group = controls.querySelector('.formation-group');
    const before = document.createElement('div');
    const after = document.createElement('div');
    before.className = 'controls-side before';
    after.className = 'controls-side after';
    const items = [...controls.children];
    const at = items.indexOf(group);
    before.append(...items.slice(0, at));
    after.append(...items.slice(at + 1));
    controls.prepend(before);
    controls.append(after);
  }
  document.addEventListener('fullscreenchange', () => {
    for (const button of fullscreenButtons) {
      button.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
      button.textContent = document.fullscreenElement ? 'Exit Fullscreen' : 'Fullscreen';
      button.title = button.textContent;
    }
    render({ instant: true });
  });
  if ('ResizeObserver' in window) {
    const fit = new ResizeObserver(() => {
      if (!currentScene || state.intro >= 0 || state.chapter === 0) return;
      const m = models();
      renderBars(m);
      if (!state.flat) {
        currentScene = sceneFor(state.chapter, m);
        stage?.setScene(currentScene);
      }
    });
    fit.observe($('#explorer-bottom'));
    fit.observe($('#glacier-focus'));
  }
  $('#ch6-hist-title').after(createStepper('year6', 'Hydrological year', () => {
    const years = [];
    for (let y = yearWindow.end; y >= yearWindow.start; y--) years.push(y);
    return years.map(y => ({ value: y, label: hydrologicalYear(y), selected: y === state.year }));
  }, value => { state.year = Number(value); render(); }, { reverse: true, plain: true, timeline: true }));
  histogram6 = createHistogram($('#ch6-histogram'), {
    cumulativeToggle: $('#cumulative-toggle'),
    id: 'gap-hatch-6',
    minExtent: 1e6,
    onSelect: year => { state.year = year; render(); },
    onBrush: span => setSpan('ch6', span),
    onHover: (year, event) => showTimelineCard(year, event),
    onLeave: () => showTooltip(null),
  });
  $('#lift').addEventListener('click', () => setLift(!liftUp));
  // Info panel: fold the cube counts away and back.
  $('#cube-legend').addEventListener('click', event => {
    if (!event.target.closest('.ip-toggle')) return;
    rowsCollapsed = !rowsCollapsed;
    $('#cube-legend').classList.toggle('rows-collapsed', rowsCollapsed);
    legendHtml = '';
    renderLegend();
    $('#cube-legend .ip-toggle')?.focus({ preventScroll: true });
  });
  // Reset View appears only once the visitor has turned, moved or zoomed the scene, and goes again after a reset.
  setInterval(() => {
    const moved = Boolean(stage?.orbited);
    if (moved !== document.documentElement.classList.contains('camera-moved')) document.documentElement.classList.toggle('camera-moved', moved);
  }, 200);
  bars2d = createBars($('#bars'), {
    onPick: bar => { if (bar.data?.kind === 'arena') changeFocus(storyGlaciers[bar.data.index].id); },
    onHover: (bar, event, kind) => {
      const html = infoPanelShown() ? '' : hoverCardHtml(bar.data);
      if (html) showHoverCard(html, event.clientX, event.clientY); else hideHoverCard();
      // The legend lights the row of the part under the pointer, as with the 3D piles.
      const part = { winter: 'winter', melt: 'summer', body: 'body' }[kind];
      if (bar.data) setLegendSubject(part ? { ...bar.data, part } : bar.data);
      if (bar.data && infoPanelShown()) showCallout(part ? { ...bar.data, part } : bar.data, event.clientX, event.clientY); else hideCallout();
    },
    onLeave: () => { hideHoverCard(); hideCallout(); setLegendSubject(null); },
  });
  for (const key of ['ch6']) {
    const node = document.createElement('div');
    node.className = 'span-readout';
    node.id = `${key}-span`;
    node.hidden = true;
    node.setAttribute('aria-live', 'polite');
    node.addEventListener('click', event => { if (event.target.closest('.sr-clear')) setSpan(key, null); });
    $(`#${key}-histogram`).after(node);
    const hint = document.createElement('span');
    hint.className = 'sr-hint';
    hint.textContent = ' · drag across years for a total';
    $(`#${key}-hist-title`).parentElement.querySelector('.year-step').after(hint);
  }
}

// ── Timeline span: the cumulative net balance of every observed year in a dragged range ──
function spanBalance(key, m = models()) {
  const span = state.brush[key];
  if (!span) return null;
  const timeline = m.m6t;
  return intervalBalance(timeline, span[0], span[1]);
}
function spanLines(r, key) {
  const range = `${hydrologicalYear(r.from)} – ${hydrologicalYear(r.to)}`;
  const years = plural(r.years, 'year');
  const gain = r.volume > 0;
  const notes = [];
  if (r.missing.length) notes.push(`${plural(r.missing.length, 'year')} not observed, not counted`);
  if (r.partial.length) notes.push(`${plural(r.partial.length, 'year')} with fewer than 5 glaciers, excluded`);
  if (r.volume == null) return { range, years, total: 'No complete balance', cubes: '', notes };
  return {
    range, years, gain,
    total: millions(r.volume),
    cubes: exactVolume(r.volume, { sign: true }),
    who: storyGlaciers.find(g => g.id === state.focus)?.short ?? 'Five glaciers',
    notes,
  };
}
function renderSpans(m) {
  for (const key of ['ch6']) {
    const node = $(`#${key}-span`);
    if (!node) continue;
    const r = spanBalance(key, m);
    histogram6?.setSpan(state.brush[key]);
    node.hidden = !r;
    if (!r) { node.innerHTML = ''; continue; }
    const l = spanLines(r, key);
    node.innerHTML = `<button type="button" class="sr-clear" aria-label="Clear the selected years">Clear ×</button>
      <span class="sr-total ${l.gain ? 'gain' : 'loss'}" title="${l.cubes}">${l.total}</span>
      <div class="sr-mono">${l.who ? `${esc(l.who)} · ` : ''}${l.range} · ${l.years} · cumulative net balance${l.notes.length ? ` · ${l.notes.join(' · ')}` : ''}</div>`;
  }
}
function clearSpans() {
  if (state.brush.ch5) setSpan('ch5', null);
  if (state.brush.ch6) setSpan('ch6', null);
}
function setSpan(key, span) {
  state.brush[key] = span;
  const m = models();
  renderSpans(m);
  renderLegend();
}

const zurich = () => zurichWater;
const edgeOf = volume => Math.cbrt(volume);

// Screen 01 at the current scale: the water rising on its own, on the fixed macro cube.
function fillElapsed() {
  return (performance.now() - state.fillStart) / 1000;
}
function liveScale(z) {
  const target = annualScale(z, state.scale).volume;
  // Until the fill has started for this scale (e.g. the frame screen 01 becomes active), it is empty.
  const elapsed = state.fillKey === state.scale ? fillElapsed() : 0;
  const volume = reduced() ? target : ambientFill(target, elapsed, fillSeconds[state.scale]);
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
  introCache = { year, body: composition(record)?.body ?? null, seasonal: seasonal(record, zurich().annualVolume) };
  return introCache;
}

function models() {
  const z = zurich();
  const zurichYear = z.annualVolume;
  const year = comparisonYear();
  const timeline = state.focus
    ? windowTimeline(records, state.focus).map(({ record, year }) => {
      const value = seasonal(record, null)?.annual.volume ?? null;
      return { year, value, observed: value !== null };
    }) : groupHistory;
  return {
    city: z,
    zurichYear,
    year,
    m1: liveScale(z),
    m6: arena(records, year, zurichYear).map(entry => ({ ...entry, body: composition(entry.record)?.body ?? null })),
    reference: annualScale(z, state.chapter === 4 ? state.reference : 2),
    m6t: timeline,
    intro: introData(),
  };
}

// ───────────────────────────── layout (NDC safe areas) ─────────────────────────────

function isNarrow() {
  return window.innerWidth < 860 || window.innerWidth / window.innerHeight < 1.05;
}

// The cube legend's card: always bottom right, the corner where the Explorer's timeline panel holds it
// (there it is embedded in that panel). Null on narrow screens (compact card under the headline).
const LEGEND_RIGHT = 112, LEGEND_BOTTOM = 24, LEGEND_WIDTH = 272, LEGEND_LEFT = 56;
const infoMode = () => state.chapter === 4 || state.chapter === 5;
function legendBox() {
  if (isNarrow()) return null;
  // Chapters 02–03: the info panel stands bottom left, under the headline, so the piles keep the centre.
  const left = infoMode() ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pad')) || LEGEND_LEFT : null;
  const right = left != null ? left + LEGEND_WIDTH : window.innerWidth - LEGEND_RIGHT;
  // On the Explorer the panel stands left of the timeline panel and shares its bottom edge.
  const dock = state.chapter === 5 && !infoMode() ? $('#explorer-bottom') : null;
  const bottom = dock
    ? window.innerHeight - (parseFloat(getComputedStyle(dock).bottom) || 0) - dock.offsetHeight - 12
    : window.innerHeight - LEGEND_BOTTOM;
  const height = $('#cube-legend').offsetHeight || 110;
  // Screen 01: the cube legend stands left, under the headline, where the eye already is.
  if (state.chapter === 0 && !infoMode() && !state.flat) {
    const hud = $('#ch1 .hud-head');
    const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pad')) || LEGEND_LEFT;
    const top = hud ? hud.getBoundingClientRect().bottom + 40 : 300;
    return { left: pad, width: LEGEND_WIDTH, right: pad + LEGEND_WIDTH, bottom: top + height, top, under: true };
  }
  return { left: right - LEGEND_WIDTH, width: LEGEND_WIDTH, right, bottom, top: bottom - height };
}

function hudTextRight(hud) {
  // Right edge of the headline's visible text (text ranges, not the full-width blocks); the top bar is skipped.
  let right = 0;
  const walk = document.createTreeWalker(hud, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent.trim() || !n.parentElement?.offsetParent) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.width && r.top > 80) right = Math.max(right, r.right);
  }
  for (const e of hud.querySelectorAll('button')) { const r = e.getBoundingClientRect(); if (r.width && r.top > 80) right = Math.max(right, r.right); }
  return right;
}

function waterArea() {
  if (isNarrow()) return { x0: -0.9, x1: 0.9, y0: -0.55, y1: 0, w: -0.42 };
  const box = legendBox();
  // Legend under the headline (left): the cubes keep right of it. Otherwise they stay above it.
  if (box.under) {
    // Up to just under the top bar, a little right of the screen centre. The camera sizes the cubes by this
    // width (1.2 of the 2-unit screen), so the cubes keep their size and only the centre moves.
    const x0 = 2 * (box.right + 90) / window.innerWidth - 1;
    return { x0, x1: Math.min(0.9, x0 + 1.2), y0: -0.86, y1: 1 - 2 * 124 / window.innerHeight, w: -0.4, beside: true };
  }
  const floor = 1 - 2 * (box.top - 16) / window.innerHeight; // keep the cubes above the legend
  return { x0: -0.62, x1: 0.66, y0: Math.max(-0.92, floor), y1: 0.46, w: -0.4 };
}

let boundsOf = null; // injected from stage module

function pileWidth(spec) {
  const b = boundsOf({ ...spec, u: 0 });
  return b ? { width: b.r - b.l, centre: (b.r + b.l) / 2 } : { width: 0, centre: 0 };
}

// One glacier as three stacked parts: light-blue ice body on y = 0, white winter on top, dark-blue melt below.
// Tower view: snow, ice and melt share one footprint (5 × 5, 8 × 8 or 10 × 10, chosen in the toolbar).
// Every glacier uses the same footprint (Aletsch too), so tower heights compare volumes directly.
const towerGrid = (side, start = 0) => ({ side, start, ox: towerOffset(side), oz: towerOffset(side) });
// Tower view, or the 2D side view (equal footprints, so heights compare directly).
const towers = () => state.view === 'tower';
const towerSideFor = () => state.towerSide ?? TOWER_SIDE;
function pileCells(cubes) {
  return { count: cubes ? cubes.count + Number(cubes.fraction > 0) : 0, fill: cubes?.fraction || 1 };
}

function glacierPiles(prefix, s, body, edge, extra, dataFor, side = towerSideFor()) {
  const stock = pileCells(state.showIce ? body?.cubes : null);
  const winter = pileCells(s?.winter.cubes);
  const summer = pileCells(s?.summer.cubes);
  const winterDir = s?.winter.volume < 0 ? -1 : 1;
  const summerDir = s?.summer.volume > 0 ? 1 : -1;
  const winterBase = winterDir > 0 ? stock.count : 0;
  const summerBase = summerDir > 0 ? stock.count + winter.count * Number(winterDir > 0) : winter.count * Number(winterDir < 0);
  const group = [`${prefix}body`, `${prefix}ice`, `${prefix}melt`];
  const ringRadius = stock.count ? pileWidth({ id: 'probe', kind: 'body', shape: 'massif', count: stock.count, edge, dir: 1 }).width / 2 : 0;
  const tower = { group, interactive: true, frameTower: true, aligned: towers(), ...extra };
  return [
    { id: `${prefix}body`, kind: 'body', shape: 'massif', ...stock, edge, dir: 1, grid: towerGrid(side), ...tower, data: dataFor('body') },
    { id: `${prefix}ice`, kind: 'ice', shape: 'massif', ...winter, offset: winterBase, cap: winterBase > 0, edge, dir: winterDir, grid: towerGrid(side, winterBase), ...tower, data: dataFor('winter') },
    { id: `${prefix}melt`, kind: 'melt', ...summer, offset: summerBase, cap: summerBase > 0, edge, dir: summerDir, ringRadius, grid: towerGrid(side, summerBase), ...tower, data: dataFor('summer') },
  ];
}

function tooltipData(kind, m, extra = {}) {
  return { kind, ...extra, m };
}

// Intro scenes (no floor grid): an empty stage for the last question, the Great Aletsch Glacier for the two
// panels in between (its ice body and winter snow, on the shared macro cube).
// Panel 2: the glacier turned a little (radians about the vertical axis) and placed right of centre,
// so its tongue runs below the headline and the ice fields stay clear of it.
const INTRO_X0 = -0.5, INTRO_X1 = 1.0, INTRO_SPIN = -0.45;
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
    const terrain = k === 0 ? { show: 0.45, frame: 1 } : k === 1 ? { show: 1, frame: 0.2 } : k === 2 ? { show: 1, cut: 0.35, water: 1, frame: 0.85, spin: INTRO_SPIN } : { show: 0, water: 0, frame: 0 };
    const tilt = k === 1 ? -0.48 : k === 2 ? 0.12 : 0;
    // Panel 2 (the stored water): the glacier stands large in the middle of the screen.
    const wide = k === 2 && !isNarrow() ? { safe: { x0: INTRO_X0, x1: INTRO_X1, y0: -0.72, y1: 1.58, w: -0.02 }, waterline: -0.02 } : {};
    return { ...base, ...wide, piles: [], terrain, tilt, minHalfHeight: k === 3 ? edge * 14 : 0 };
  }
  const show = state.intro === 1 || state.intro === 2;
  const a = m.intro;
  const edge = edgeOf(macroUnit);
  const piles = glacierPiles('i', show ? a.seasonal : null, show ? a.body : null, edge, { u: 0, interactive: false }, () => null);
  for (const p of piles) { p.interactive = false; p.aligned = false; if (p.kind === 'melt') p.count = 0; }
  return { ...base, piles };
}

// Screens 02–03 look at the glaciers from below the 0 m³ plane (16° below the horizon),
// so the meltwater under the plane and the underside of the ice are visible from the start.
// Reset view and double-click return here, since the orbit is measured from this view.
const HOME_ELEVATION_DEG = 40;
const GLACIER_VIEW = { tilt: -(HOME_ELEVATION_DEG + 16) * Math.PI / 180, frameTilt: true };

function sceneFor(chapter, m) {
  if (state.intro >= 0) return introScene(m);
  let safe = chapter === 0 ? waterArea() : comparisonArea();
  // Screen 01: the cubes stay below the HUD text, whatever its height on this screen size.
  if (chapter === 0 && !safe.beside) {
    const head = $('#ch1 .hud-head')?.getBoundingClientRect();
    const below = head?.height ? 1 - 2 * (head.bottom + 24 + (isNarrow() ? $('#cube-legend').offsetHeight : 0)) / window.innerHeight : 0.3;
    safe = { ...safe, y1: Math.min(safe.y1, Math.max(safe.y0 + 0.16, below)), w: Math.min(safe.w, below - 0.08) };
  }
  // The floor grid appears with the resident's water and stays on: one square = one cube.
  const base = { safe, waterline: safe.w, piles: [], floor: { edge: edgeOf(macroUnit) } };
  if (chapter === 0) {
    // Screen 01: one fixed grid and one fixed cube (1 billion litres, the cube screens 02–03 share).
    // Each scale's water fills the cubes on its own: a resident, then Zürich, then all of Switzerland.
    const a = m.m1;
    const edge = edgeOf(macroUnit);
    const pile = {
      id: 'c1', kind: 'urban', shape: 'mound', ...pileCells(a.cubes), frameCount: pileCells(quantify(a.milestoneVolume, macroUnit)).count, edge, dir: 1, u: 0, interactive: true, data: { kind: 'info', n: 1 },
      fillMode: true,
      // No hover group: hovering the resident's cube shows its card but never re-frames the view
      // (re-framing moved the cube away from the pointer, so it jumped back and forth).
      grid: towerGrid(towerSideFor()), frameTower: towers(), aligned: towers(),
    };
    // autoWaterline: the 0 m³ plane goes where the pile above and its footprint below fit equally,
    // so the cubes sit in the middle of the free space and fill it.
    return { ...base, piles: [pile], minHalfHeight: edge * 1.1, anchor: 0, autoWaterline: true };
  }
  const edge = edgeOf(macroUnit);
  const selected = m.m6.find(e => e.glacier.id === state.focus);
  const referenceId = chapter === 4 ? 'c1' : 'z6';
  const reference = {
    id: referenceId, kind: 'urban', shape: chapter === 4 ? 'mound' : 'massif',
    ...pileCells(!selected ? m.reference.cubes : null), edge, dir: 1, column: 0,
    interactive: true, data: { kind: 'stage', scale: m.reference.scale },
    grid: towerGrid(towerSideFor()), aligned: towers(), frameTower: true,
  };
  // Explorer: 'Show Switzerland' off leaves only the glaciers, so the camera frames them closer.
  const withRef = !(chapter === 5 && !state.showSwiss);
  const piles = withRef ? [reference] : [];
  m.m6.forEach((entry, index) => {
    if (selected && entry !== selected) return;
    const column = index + (withRef ? 1 : 0);
    const placement = selected ? { u: 0 } : { column };
    const data = part => tooltipData('arena', m, { index, part });
    piles.push(...glacierPiles(`a${index}`, entry.volume, entry.body, edge, placement, data, towerSideFor(entry.glacier)));
  });
  liftInfo = selected ? null : towerOverflow(piles, withRef ? reference : null);
  return { ...base, piles, ...GLACIER_VIEW,
    columns: selected ? null : { count: withRef ? 6 : 5, minSpacing: edge * 4, leadGap: withRef ? 1.2 : 0 },
    autoWaterline: true, minHalfHeight: edge * 3 };
}

// ── The lift: in Tower view with the ice stock, a tower many times taller than the rest (Aletsch)
// keeps its true height and runs off the top of the screen, as in the 2D bars; the others are framed
// at a readable size. A button beside it moves the view up to its top and back down. ──
let liftInfo = null; // { ids, up } of the tower that runs off the screen
let liftUp = false;

function towerOverflow(piles, reference) {
  if (!towers() || !state.showIce || state.flat) return null;
  const columns = new Map();
  for (const p of piles) if (p !== reference && p.column != null) {
    if (!columns.has(p.column)) columns.set(p.column, []);
    columns.get(p.column).push(p);
  }
  // A tower's height: every cube above the 0 m³ plane (stock, then any gain stacked on it).
  const height = list => Math.max(0, ...list.filter(p => p.dir > 0).map(p => (p.offset ?? 0) + p.count));
  const totals = [...columns.values()].map(height);
  const cap = outlierCap(reference ? [reference.count, ...totals] : totals);
  if (cap == null || (reference && reference.count > cap)) return null;
  let info = null;
  for (const list of columns.values()) {
    const total = height(list);
    if (total <= cap) continue;
    for (const p of list) if (p.dir > 0) p.frameCount = Math.max(0, Math.min(p.count, cap - (p.offset ?? 0)));
    if (!info || total > info.total) info = { ids: list.map(p => p.id), up: list.filter(p => p.dir > 0 && p.count).map(p => p.id), total };
  }
  return info;
}

function liftAvailable() {
  return Boolean(liftInfo) && (state.chapter === 4 || state.chapter === 5) && state.intro < 0 && !state.flat && !state.focus && towers();
}

function setLift(up) {
  liftUp = up && liftAvailable();
  if (stage) stage.setLift(liftUp ? stage.liftFor(liftInfo.up, 170) : 0);
  document.documentElement.classList.toggle('lift-up', liftUp);
}

function positionLift() {
  const button = $('#lift');
  if (!button) return;
  const show = liftAvailable() && stage;
  if (!show) {
    button.hidden = true;
    if (liftUp) setLift(false);
    return;
  }
  // The tower's own outline (layers only, not the wider resting mound): its right edge and its top.
  let box = null;
  for (const id of liftInfo.up) {
    const sc = stage.layerScreen(id);
    if (sc && sc.align > 0.5) box = box ? { left: Math.min(box.left, sc.left), right: Math.max(box.right, sc.right), top: Math.min(box.top, sc.top), bottom: Math.max(box.bottom, sc.bottom) } : { ...sc };
  }
  if (!box) { button.hidden = true; return; }
  button.hidden = false;
  button.style.left = `${Math.round(Math.min(innerWidth - 220, box.right + 16))}px`;
  button.style.top = `${Math.round(Math.max(96, Math.min(innerHeight - 260, box.top + 8)))}px`;
  // Same wording as the 2D bars' button.
  const label = liftUp ? '↓ Back to baseline' : '↑ See full height';
  if (button.textContent !== label) {
    button.textContent = label;
    button.setAttribute('aria-label', liftUp ? 'Move the view back down to the baseline' : 'Move the view up to see the full height of the tallest tower, at the same scale');
  }
}

// ───────────────────────────── HUD text ─────────────────────────────

let focusOrigin = null;

function changeFocus(id, { restore = false, source = null } = {}) {
  if (state.chapter === 0 || state.intro >= 0 || state.focus === id) return;
  focusOrigin = source?.dataset.focusGlacier ?? id ?? focusOrigin;
  state.focus = sceneSelection(state.chapter, state.chapter, state.focus, id);
  state.brush.ch6 = null;
  showTooltip(null);
  stage?.resetView();
  render();
  if (restore && !state.focus) {
    const origin = arenaControls()?.parentElement.querySelector(`[data-focus-glacier="${focusOrigin}"]`);
    origin?.focus({ preventScroll: true });
    focusOrigin = null;
  }
}

// The glacier's name, location and map now live in the info panel (the cube legend), so this
// separate card stays hidden; the element is kept for the narrow-screen layout code that moves it.
function renderFocus(m) {
  const panel = $('#glacier-focus');
  const item = m.m6.find(e => e.glacier.id === state.focus);
  panel.hidden = true;
  if (panel.hidden || !item) return;
  // Name and location only: the glacier's values are in the legend, the timeline and the Data dialog.
  const { glacier } = item;
  $('#focus-reading').innerHTML = `
    <h3 id="focus-name">${esc(glacier.name)}</h3>
    <p class="focus-context">${esc(glacierLocations[glacier.id] ?? 'Swiss Alps')}</p>
    <figure class="focus-map">${locationInset(glacier.id)}<figcaption><a href="https://doi.org/10.18750/inventory.sgi2023.r2026">SGI 2023</a> · <a href="https://www.swisstopo.admin.ch/en/landscape-model-swissboundaries3d">swisstopo</a></figcaption></figure>`;
}

function comparisonArea() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const explorer = state.chapter === 5;
  const hud = $(explorer ? '#ch6 .hud-head' : '#ch5 .hud-head');
  const smallLegend = !explorer && isNarrow() ? $('#cube-legend').offsetHeight : 0;
  const topOfScene = hud.offsetTop + hud.offsetHeight + 24 + smallLegend;
  let top = topOfScene;
  const dock = $('#explorer-bottom');
  const inset = parseFloat(getComputedStyle(dock).bottom) || 0;
  const bottom = explorer ? height - dock.offsetHeight - inset - 12 : height - 26;
  // The info panel stands bottom right: all piles stay left of it; one selected glacier keeps the centre.
  // Wide screens: the info panel stands bottom left, so the piles start right of it.
  const right = isNarrow() ? width - 20 : width - 104;
  // Screen 02 in 3D: the scene uses the whole width below the headline; the info panel
  // (semi-transparent) may overlap its edge. The Explorer and the 2D bars keep clear of the panel.
  const roomy = !state.flat && !isNarrow();
  // The glacier list stands in the left column (vertical on wide screens), so the scene starts under the text above it.
  const pills = $('#ch5-pills');
  if (!isNarrow() && pills?.parentElement === hud && getComputedStyle(pills).flexDirection === 'column') {
    top = Math.min(top, pills.getBoundingClientRect().top + 8);
  }
  // Tower view: the tall towers stand right of the headline, so the scene may reach up beside it.
  if (roomy && towers()) top = Math.max(136, hud.offsetTop + 48);
  // …and keeps clear of the headline text on the left.
  const textRight = () => hudTextRight(hud);
  const left = roomy && towers() ? textRight() + 32 : roomy && legendBox() ? legendBox().right - 40 : !isNarrow() && legendBox() ? legendBox().right + 24 : 40;
  const panel = $('#glacier-focus');
  if (!panel.hidden) {
    panel.style.setProperty('--focus-top', `${topOfScene}px`);
    // Wide screens: the card sits bottom left (above the Explorer's timeline panel), so the glacier
    // keeps the centre of the scene. Narrow screens: under the headline, as before.
    panel.style.setProperty('--focus-bottom', `${explorer ? dock.offsetHeight + inset + 12 : 24}px`);
    if (!state.flat && isNarrow()) panel.style.setProperty('--focus-max', `${Math.max(68, bottom - topOfScene - 78)}px`);
    else panel.style.removeProperty('--focus-max');
    if (isNarrow()) top = panel.getBoundingClientRect().bottom + 12;
  }
  const available = Math.max(10, bottom - top);
  return {
    x0: 2 * left / width - 1, x1: 2 * right / width - 1,
    y0: 1 - 2 * (top + available) / height, y1: 1 - 2 * top / height,
    w: 1 - (top * 2 + available) / height, pixels: { top, bottom: top + available, left, right },
  };
}

function renderHud(m, { fillOnly = false } = {}) {
  const a = m.m1;
  const z = m.city;
  const copy = [
    ['Annual water use of one resident', 'A share of Zürich’s municipal water use, including commerce and industry.'],
    ['A year of water in Zürich', 'Estimated municipal water use · 2023 rate × 2025 population.'],
    ['A year of water in Switzerland', 'Public drinking-water production in 2024.'],
  ][a.scale];
  if ($('#ch1-title').textContent !== copy[0]) {
    $('#ch1-title').textContent = copy[0];
    $('#ch1-cap').textContent = copy[1];
  }
  $('#ch1-dek').textContent = `One cube = ${litres(macroUnit)} ≈ ${swiss(macroResidentYears(z), 0)} Zürich resident-years.`;
  $('#ch1-hero').textContent = litres(a.volume);
  const readout = $('#ch1-readout');
  readout.innerHTML = `<p class="big">${litres(a.volume)}</p>
    <p class="sub">${a.scale === 2 ? 'Calendar 2024' : '365 days'} · ${scaleNames[a.scale]}</p>
    <p class="mono" title="${exactVolume(a.volume)}">${cubeQuantity(a.cubes)}</p>`;
  if (fillOnly || state.chapter === 0) return;

  const explorer = state.chapter === 5;
  const chapter = explorer ? 'ch6' : 'ch5';
  const hud = $(`#${chapter} .hud`);
  for (const id of ['ch6-arena']) {
    const element = $(`#${id}`);
    if (element.parentElement !== hud) hud.append(element);
  }
  hud.classList.toggle('has-focus', Boolean(state.focus));
  const comparison = combinedBalance(m.m6);
  const kind = ['Zürich resident allocation', 'Zürich municipal use estimate', 'Swiss public drinking-water production'][m.reference.scale];
  $(`#${chapter}-hero`).textContent = comparison.value == null ? 'No complete balance' : millions(comparison.value);
  $(`#${chapter}-cap`).textContent = `Combined annual net balance · ${hydrologicalYear(m.year)}`;
  $(`#${chapter}-dek`).textContent = `${kind} · ${litres(m.reference.volume)}${m.reference.scale === 2 ? ' (2024)' : ''}`;
  document.querySelectorAll('[data-stock]').forEach(input => { input.checked = state.showIce; });
  const selector = $('#ch5-pills');
  if (selector.parentElement !== hud.querySelector('.hud-head')) hud.querySelector('.hud-head').append(selector);
  if (!selector.childElementCount) selector.innerHTML = '<button type="button" class="pill" data-focus-all>All</button>'
    + storyGlaciers.map(g => `<button type="button" class="pill" data-focus-glacier="${g.id}">${esc(g.short)}</button>`).join('');
  selector.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed',
    String('focusAll' in button.dataset ? !state.focus : button.dataset.focusGlacier === state.focus)));

  const referenceId = explorer ? 'z6' : 'c1';
  const reference = `<div class="arena-col"><div class="arena-top" data-track="${referenceId}">
    <button type="button" class="arena-name" data-inspect="${referenceId}">${scaleNames[m.reference.scale]}</button></div></div>`;
  const withRef = !(explorer && !state.showSwiss);
  $('#ch6-arena').innerHTML = state.focus ? '' : (withRef ? reference : '') + m.m6.map(({ glacier, record }, index) => `
    <div class="arena-col"><div class="arena-top" data-track="a${index}" data-column="${index + (withRef ? 1 : 0)}">
      <button type="button" class="arena-name" tabindex="-1" data-focus-glacier="${glacier.id}">${esc(glacier.short)}</button>
      ${record ? '' : `<span class="arena-gap-tag">No data</span>`}
    </div></div>`).join('');
  if (explorer) {
    const name = m.m6.find(e => e.glacier.id === state.focus)?.glacier.short;
    $('#ch6-hist-title').textContent = name ? `${name} · annual net balance` : 'Five glaciers · combined net balance';
    $('#ch6-coverage').textContent = `${comparison.observedCount} of 5 annual balances available.`;
    $('#ch6-scale').textContent = `One cube = ${litres(macroUnit)}`;
    histogram6.render(m.m6t, state.year, name ?? 'Five glaciers combined');
  }
  renderFocus(m);
}
function renderIntro(m) {
  const b = m.intro.body;
  if (!b) return;
  const bn = b.volume / 1e9;
  $('#intro-volume').textContent = swiss(bn, 1); // 1e9 m³ = 1 trillion litres
  $('#intro-year').textContent = hydrologicalYear(m.intro.year);
}

// ───────────────────────────── micro-tooltips ─────────────────────────────
// Every popover is at most three lines: 1 metric · 2 cube math · 3 short source tag.
function micro(metric, math, source) {
  return `<p class="t1" id="tooltip-title">${metric}</p>${math ? `<p class="t2">${math}</p>` : ''}${source ? `<p class="t3">${source}</p>` : ''}`;
}
const bwBs = s => `Bw ${signed(s.winter.mm, 0)} / Bs ${signed(s.summer.mm, 0)} mm w.e.`;
function citySource(city) {
  return `${city.litresPerResidentDay} L/day · Zürich ${city.rateYear}`;
}

function details(n) {
  const m = models();
  const z = zurich();
  const zs = `${z.litresPerResidentDay} L/day · Zürich 2023`;
  if (n === 1) return urbanLegend(m.m1, zs);
  return combinedCard(m.m6, m.year);
}

// Legend & metrics card: what each cube colour means, with the exact numbers.
const km3 = v => litres(v); // volumes are shown in litres only
function legendRows(rows) {
  return `<ul class="legend-rows">${rows.map(r => `<li><i class="sw ${r.sw}"></i><span>${r.label}</span><b>${r.value}</b></li>`).join('')}</ul>`;
}
function glacierLegend(glacier, year, s, body) {
  const rows = [];
  if (body) rows.push({ sw: 'body', label: 'Light blue · estimated ice stock', value: `${km3(body.volume)} · ${cubeQuantity(body.cubes)}` });
  rows.push({ sw: 'winter', label: 'White · winter balance (Bw)', value: `${exactVolume(s.winter.volume, { sign: true })} · ${cubeQuantity(s.winter.cubes)}` });
  rows.push({ sw: 'melt', label: 'Dark blue · summer balance (Bs)', value: `${exactVolume(s.summer.volume, { sign: true })} · ${cubeQuantity(s.summer.cubes)}` });
  return `<p class="t1" id="tooltip-title">${esc(glacier.short)} <span class="t-note">${hydrologicalYear(year)} · net ${exactVolume(s.annual.volume, { sign: true })}</span></p>${legendRows(rows)}
    <p class="t3">1 cube = ${litres(macroUnit)} · GLAMOS ${bwBs(s)}${body ? ` · ice ≈ ${litres(body.volume)} (volume–area estimate)` : ''}</p>`;
}
function urbanLegend(a, source) {
  const z = zurich();
  const who = a.scale === 0 ? 'one Zürich resident' : a.scale === 1 ? `City of Zürich · ${swiss(z.residents, 0)} residents` : 'all of Switzerland';
  const src = a.scale === 2 ? `<a href="${switzerland.url}">${switzerland.source}</a>` : source || citySource(z);
  const q = a.cubes;
  const cubes = cubeQuantity(q);
  return `<p class="t1" id="tooltip-title">${exactVolume(a.volume)} <span class="t-note">${who} · 1 yr</span></p>${
    legendRows([{ sw: 'water', label: a.scale === 2 ? 'Bright blue · water production' : 'Bright blue · municipal use', value: cubes }])}
    <p class="t3">${src} · ${a.scale === 2 ? switzerland.year : '365 days'} · 1 cube = ${litres(macroUnit)} ≈ ${swiss(macroResidentYears(z), 0)} resident-years</p>`;
}

// ───────────────────────────── cube legend (right column, wide screens) ─────────────────────────────
// At rest: what one cube and each colour stand for on this screen. While a glacier, Switzerland or
// the resident's water is hovered: the same legend with that subject's numbers.
let rowsCollapsed = true; // info panel: cube counts folded away by the visitor
let legendSubject = null; // the hovered pile's data ({ kind, part, … })
let legendHtml = '';

// The legend cube is drawn exactly as the 3D cubes are seen at home: 45° azimuth, 40° elevation
// (top diamond 0.64 as tall as wide), with the same three face colours as the 3D palettes.

function setLegendSubject(data) {
  legendSubject = data;
  renderLegend();
}

// Chapters 02–03: one info panel. Name, location and map of the hovered or selected glacier (all five
// when none), what one cube stands for, and its cubes; hovering snow, ice or meltwater lights its row.
function infoPanel(m) {
  const subject = legendSubject;
  const entry = subject?.kind === 'arena' ? m.m6[subject.index]
    : !subject && state.focus ? m.m6.find(e => e.glacier.id === state.focus) : null;
  const reference = !entry && subject?.kind === 'stage';
  const year = hydrologicalYear(m.year);
  const cubes = (q, sign) => {
    if (!q) return 'Unavailable';
    const v = q.count + q.fraction;
    const mark = sign < 0 ? '−' : sign > 0 ? '+' : '';
    return `${v > 0 && v < 0.1 ? `${mark}<0.1` : mark + swiss(v, 1)} cubes`;
  };
  const row = (sw, label, value, on = false) => `<li class="${on ? 'on' : ''}"><i class="sw ${sw}"></i><span>${label}</span><b>${esc(value)}</b></li>`;
  let title, place, rows, net;
  if (entry) {
    const v = entry.volume;
    title = entry.glacier.name;
    place = glacierLocations[entry.glacier.id] ?? 'Swiss Alps';
    rows = [
      ...(state.showIce ? [row('body', 'Estimated stock', entry.body ? cubes(entry.body.cubes, 0) : 'Unavailable', subject?.part === 'body')] : []),
      row('winter', 'Winter balance', cubes(v?.winter.cubes, 1), subject?.part === 'winter'),
      row('melt', 'Summer balance', cubes(v?.summer.cubes, -1), subject?.part === 'summer'),
    ];
    net = v?.annual.volume;
  } else {
    const labels = { winter: 'Winter balance', melt: 'Summer balance', body: 'Estimated stock', water: m.reference.scale === 2 ? 'Water production' : 'Municipal use' };
    title = reference ? scaleNames[m.reference.scale] : 'Five glaciers';
    place = reference ? (m.reference.scale === 2 ? 'Public drinking-water production · 2024' : 'Municipal water use · one year') : 'Valais and Bernese Alps';
    rows = cubeCounts(barsFor(m), false).map(r => {
      const seasonal = r.kind === 'winter' || r.kind === 'melt';
      const value = !r.available ? 'Unavailable' : seasonal ? cubes({ count: Math.abs(r.signedCubes), fraction: 0 }, Math.sign(r.signedCubes)) : cubes({ count: r.cubes, fraction: 0 }, 0);
      return row(r.kind, labels[r.kind] + (r.available > 0 && r.available < r.total ? ' · partial' : ''), value, reference && r.kind === 'water');
    });
    net = combinedBalance(m.m6).value;
  }
  const ids = storyGlaciers.map(g => g.id);
  const tone = { winter: 'winter', summer: 'melt', body: 'body' }[subject?.part] ?? (reference ? 'water' : 'melt');
  return `<div class="ip-head">
      <h3 class="ip-name">${esc(title)}</h3>
      <p class="ip-place">${esc(place)}</p>
      <figure class="ip-map">${locationInset(entry?.glacier.id ?? null, ids)}<figcaption><a href="https://doi.org/10.18750/inventory.sgi2023.r2026">SGI 2023</a> · <a href="https://www.swisstopo.admin.ch/en/landscape-model-swissboundaries3d">swisstopo</a></figcaption></figure>
    </div>
    <div class="cl-unit tone-${tone}">
      <svg class="cl-cube" viewBox="0 0 100 100" aria-hidden="true"></svg>
      <div><strong>Number of cubes · ${year}</strong><p class="cl-num">1 cube = 1 billion litres</p></div>
    </div>
    <div class="ip-rows" id="ip-rows"${rowsCollapsed ? ' hidden' : ''}>
    <ul class="cl-rows">${rows.join('')}
      <li class="ip-net"><i></i><span>${entry ? 'Annual net' : 'Combined net'}</span><b>${net == null ? 'Unavailable' : esc(millions(net))}</b></li>
    </ul>
    ${net == null ? '' : `<p class="ip-exact">${esc(exactVolume(net, { sign: true }))}</p>`}
    </div>
    <button type="button" class="ip-toggle" aria-expanded="${!rowsCollapsed}" aria-controls="ip-rows">${rowsCollapsed ? 'Show cube counts' : 'Hide cube counts'}<span aria-hidden="true"></span></button>`;
}

function legendContent(m) {
  if (infoMode() && legendBox()) return infoPanel(m);
  const separateWater = state.chapter === 0 && state.flat;
  const labels = { winter: 'Winter balance', melt: 'Summer balance', body: 'Estimated stock', water: m.reference?.scale === 2 ? 'Water production' : 'Municipal use' };
  const bars = state.chapter === 0 && !state.flat
    ? [{ name: '', parts: [{ kind: 'water', cubes: m.m1.cubes.count + m.m1.cubes.fraction }] }]
    : barsFor(m);
  // Screen 01 (3D): the label follows the scale shown. Zürich and one resident use the city's municipal
  // water use; only Switzerland is the FSO drinking-water production.
  if (state.chapter === 0 && !state.flat) labels.water = state.scale === 2 ? 'Water production' : state.scale === 1 ? 'Municipal use' : 'Municipal use · 1 resident';
  const rows = cubeCounts(bars, separateWater);
  const tone = { winter: 'winter', summer: 'melt', body: 'body' }[legendSubject?.part]
    ?? (state.chapter === 0 ? 'water' : 'melt');
  return `<div class="cl-unit tone-${tone}">
      <svg class="cl-cube" viewBox="0 0 100 100" aria-hidden="true"></svg>
      <div><strong>Number of cubes</strong><p class="cl-num">1 cube = 1 billion litres</p></div>
    </div>
    <ul class="cl-rows">${rows.map(row => {
      const seasonal = row.kind === 'winter' || row.kind === 'melt';
      const value = seasonal ? row.signedCubes : row.cubes;
      const count = !row.available ? 'Unavailable' : Math.abs(value) > 0 && Math.abs(value) < .1
        ? `${seasonal ? (value < 0 ? '−' : '+') : ''}<0.1`
        : seasonal ? signed(value, 1) : swiss(value, 1);
      return `<li><i class="sw ${row.kind}"></i><span>${esc(separateWater ? row.key : labels[row.kind])}${row.available > 0 && row.available < row.total ? ' · partial' : ''}</span>
        <b>${esc(count)}${row.available ? ' cubes' : ''}</b></li>`;
    }).join('')}</ul>`;
}

const sideBasis = { right: [1, 0, 0], up: [0, 1, 0], direction: [0, 0, 1] };
const homeBasis = { right: [0.707, 0, -0.707], up: [-0.455, 0.766, -0.455], direction: [0.542, 0.643, 0.542] };
let lastFaces = '';

function orientLegend() {
  const icon = $('#cube-legend .cl-cube');
  if (!icon) return;
  const faces = cubeFaces(state.flat ? sideBasis : stage?.cameraBasis ?? homeBasis);
  if (lastFaces !== faces) { icon.innerHTML = faces; lastFaces = faces; }
}

function renderLegend(m = null) {
  const host = $('#cube-legend');
  const embedded = state.chapter === 5 && state.intro < 0 && isNarrow();
  const parent = embedded ? $('#explorer-bottom') : document.body;
  if (host.parentElement !== parent) parent.append(host);
  host.classList.toggle('embedded-legend', embedded);
  host.classList.toggle('info-panel', (state.chapter === 4 || state.chapter === 5) && Boolean(legendBox()));
  document.body.classList.toggle('info-docked', state.chapter === 5 && !embedded);
  host.classList.toggle('on', state.intro < 0);
  host.classList.toggle('rows-collapsed', rowsCollapsed);
  document.body.classList.toggle('has-legend', Boolean(legendBox()) && state.intro < 0);
  if (state.intro >= 0 || !zurich()) return;
  const html = legendContent(m ?? models());
  if (html !== legendHtml) {
    legendHtml = html;
    host.innerHTML = html;
    lastFaces = '';
    orientLegend();
  }
  placeLegend();
}

function placeLegend() {
  const host = $('#cube-legend');
  if (host.classList.contains('embedded-legend')) {
    host.removeAttribute('style');
    return;
  }
  const box = legendBox();
  const hud = $('.chapter.active .hud-head');
  if (box) {
    document.documentElement.style.setProperty('--legend-clear', infoMode() ? '104px' : `${window.innerWidth - box.right}px`);
    host.style.cssText = box.under
      ? `left:${box.left}px;width:${box.width}px;top:${Math.round(box.top)}px;bottom:auto;max-height:calc(100dvh - ${Math.round(box.top) + 24}px)`
      : `left:${box.left}px;width:${box.width}px;top:auto;bottom:${Math.round(window.innerHeight - box.bottom)}px;max-height:calc(100dvh - 140px)`;
    // Bottom left, the info panel must stay under the headline: the map shrinks to the room left.
    const map = infoMode() && hud ? host.querySelector('.ip-map svg') : null;
    if (map) {
      const room = box.bottom - (hud.getBoundingClientRect().bottom + 14);
      host.style.minHeight = '0px';
      map.style.maxHeight = '118px';
      map.parentElement.hidden = false;
      const rest = host.offsetHeight - map.getBoundingClientRect().height;
      const mapHeight = Math.max(0, Math.min(118, room - rest));
      map.style.maxHeight = `${mapHeight}px`;
      map.parentElement.hidden = mapHeight < 44;
      host.style.minHeight = rowsCollapsed ? '0px' : `${Math.min(360, Math.max(0, room))}px`;
    }
  } else {
    host.style.cssText = `left:16px;right:16px;top:${hud ? hud.offsetTop + hud.offsetHeight + 8 : 0}px`;
  }
}

function firstYear(id) {
  const first = records.find(r => r.glacierId === id && r.annual != null)?.year;
  const next = records.find(r => r.glacierId === id && r.year > state.year && r.annual != null)?.year;
  if (first > state.year) return `Series starts ${hydrologicalYear(first)}`;
  return next ? `Observed again from ${hydrologicalYear(next)}` : '';
}

// ───────────────────────────── pile labels, waterline, tooltip ─────────────────────────────

function positionLabels() {
  orientLegend();
  if (stage) {
    const line = $('#waterline');
    line.style.transform = `translateY(${stage.waterlineY()}px)`;
    // The flat waterline only reads correctly from the home angle.
    // No orbit in the intro or while the resident's own water is shown; it returns after that.
    const controls = state.intro < 0 && !state.flat && !(state.chapter === 0 && state.scale === 0);
    stage.setControls(controls);
    document.body.classList.toggle('controls-off', !controls);
    document.body.classList.toggle('orbited', stage.orbited);

    // Anchor the 0 m³ label on the plane just left of the leftmost cubes (or person).
    let left = Infinity;
    for (const p of stagePiles()) { const sc = stage.pileScreen(p.id); if (sc) left = Math.min(left, sc.left); }
    if (currentScene?.building) left = Math.min(left, stage.pointScreen(currentScene.building.u - 9, 0).centre);
    const x = Number.isFinite(left) ? Math.max(isNarrow() ? 12 : 56, left - 64) : 56;
    line.style.setProperty('--datum-x', `${Math.round(x)}px`);
  }
  positionArenaNames();
  positionLayerNotes();
  positionLift();
}

// ── Layer annotations: on hover, each part of a glacier tower gets a label beside it, tied to its
// layers by a leader line (white winter snow on top, light-blue ice mass, dark-blue meltwater below).
let layerNotes = null; // { rows: [{ id, sw, label, value }] }

function layerNotesFor(pile) {
  const d = pile?.data;
  if (!d || !pile.group) return null;
  let s = null, body = null;
  if (d.kind === 'arena' && !state.focus) { const e = d.m.m6[d.index]; s = e?.volume; body = e?.body; }
  if (!s) return null;
  const [bodyId, iceId, meltId] = pile.group;
  const rows = [
    { id: iceId, sw: 'winter', label: 'Winter balance', value: `${millions(s.winter.volume)} · ${cubeQuantity(s.winter.cubes)}` },
    body && state.showIce ? { id: bodyId, sw: 'body', label: 'Estimated ice stock', value: `${km3(body.volume)} · ${cubeQuantity(body.cubes)}` } : null,
    { id: meltId, sw: 'melt', label: 'Summer balance', value: `${millions(s.summer.volume)} · ${cubeQuantity(s.summer.cubes)}` },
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
  const limit = W - 80;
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
    const lx = Math.max(8, Math.min(W - 8 - w, onRight ? x : x - w)); // never off screen
    it.node.style.transform = `translate(${Math.round(lx)}px, ${Math.round(y)}px) translateY(-50%)`;
    const elbow = onRight ? x - gap * 0.45 : x + gap * 0.45;
    const sw = it.node.querySelector('.sw')?.className.split('sw-')[1] ?? 'body';
    paths += `<g class="leader leader-${sw}" style="opacity:${a.toFixed(3)}"><circle cx="${anchor.x.toFixed(1)}" cy="${anchor.y.toFixed(1)}" r="3"/><polyline points="${anchor.x.toFixed(1)},${anchor.y.toFixed(1)} ${elbow.toFixed(1)},${y.toFixed(1)} ${(onRight ? x - 6 : x + 6).toFixed(1)},${y.toFixed(1)}"/></g>`;
  });
  svg.innerHTML = paths;
}

// Orbit buttons and the reset pill (the stage handles drag, pinch and double-click itself).
function setupViewControls() {
  $('#home').addEventListener('click', event => {
    event.preventDefault();
    clearSpans();
    state.focus = null;
    if (stage && state.flat) setFlat(false, false);
    showTooltip(null);
    stage?.resetView();
    smooth.to(0);
    render();
  });
}

// Chapter 05 (arena): each name sits just above its own column, close to the 0 m³ plane.
function positionArenaNames() {
  const on = state.chapter !== 0 && state.intro < 0 && !state.focus && !state.flat && stage;
  const referenceId = state.chapter === 4 ? 'c1' : 'z6';
  document.querySelectorAll('#ch6-arena .arena-top').forEach(node => {
    const key = node.dataset.track;
    const ice = on ? (key === referenceId ? stage.pileScreen(referenceId) : stage.pileScreen(`${key}ice`) ?? stage.pileScreen(`${key}body`)) : null;
    const melt = on && key !== referenceId ? stage.pileScreen(`${key}melt`) : null;
    let ref = ice ?? melt;
    // A glacier without an observation keeps its slot: name and gap tag sit on the plane.
    if (!ref && on && node.dataset.column != null) {
      const u = stage.columnU(Number(node.dataset.column));
      if (u != null) ref = stage.pointScreen(u, 0);
    }
    if (!ref) { node.classList.remove('tracked'); node.style.transform = ''; return; }
    const top = ice ? Math.min(ice.top, ice.bottom) : stage.waterlineY() + (melt || !node.dataset.column ? 0 : 10);
    node.classList.add('tracked');
    node.style.transform = `translate(${Math.round(ref.centre)}px, ${Math.round(top - 30)}px) translateX(-50%)`;
  });
}

// Micro card for one glacier-year (one season when a cube cluster is hovered).
function tooltipHtml(pile) {
  const m = models();
  const d = pile.data;
  if (d.kind === 'info') return details(d.n);
  if (d.kind === 'arena') {
    const entry = m.m6[d.index];
    if (!entry.record) return '';
    return glacierLegend(entry.glacier, m.year, entry.volume, entry.body);
  }
  return urbanLegend(annualScale(zurich(), d.scale ?? 2), '');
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

function combinedCard(entries, year) {
  const { value, observedCount } = combinedBalance(entries);
  const winter = combinedBalance(entries, 'winter').value;
  const summer = combinedBalance(entries, 'summer').value;
  return micro(`${exactVolume(value, { sign: true })} <span class="t-note">Five-glacier net · ${hydrologicalYear(year)}</span>`,
    `Winter ${millions(winter)} · summer ${millions(summer)}`,
    `GLAMOS r2025 · ${observedCount} of 5 annual balances available`);
}

function showTimelineCard(year, event) {
  const entries = arena(records, year, zurich().annualVolume);
  const entry = entries.find(e => e.glacier.id === state.focus);
  const html = entry
    ? entry.volume
      ? glacierLegend(entry.glacier, year, entry.volume, composition(entry.record)?.body)
      : micro('No balance available', '', hydrologicalYear(year))
    : combinedCard(entries, year);
  showHtml(html, event.clientX, event.clientY, { key: 'hover-year6' });
  // The year's card stands right above that year's bar, over the timeline panel.
  const tip = $('#tooltip');
  const column = event.currentTarget?.querySelector?.('rect.hit')?.getBoundingClientRect() ?? event.currentTarget?.getBoundingClientRect?.();
  const panel = (event.currentTarget?.closest?.('.explorer-bottom') ?? event.currentTarget?.closest?.('.histogram'))?.getBoundingClientRect();
  if (column && panel && !tip.hidden) {
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = Math.max(8, Math.min(innerWidth - w - 8, column.left + column.width / 2 - w / 2));
    const top = Math.max(8, panel.top - h - 10);
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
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

function showHtml(html, x, y, { key = null, highlight = null, pinned = false } = {}) {
  clearTimeout(leaveTimer); leaveTimer = 0;
  const tip = $('#tooltip');
  hovered = key;
  stage?.setHighlight(highlight);
  tip.classList.toggle('pinned-reading', pinned);
  setLegendSubject(null);
  tip.innerHTML = `${html}${pinned ? CLOSE : ''}`;
  tip.hidden = false;
  placeTip(tip);
  state.pinned = pinned ? key : null;
  if (pinned) {
    const trigger = document.activeElement;
    const close = tip.querySelector('.tip-close');
    close?.addEventListener('click', () => {
      showTooltip(null);
      trigger?.focus({ preventScroll: true });
    });
    close?.focus({ preventScroll: true });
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
  tip.classList.remove('pinned-reading');
  const html = pile ? tooltipHtml(pile) : '';
  if (!pile || !html) {
    tip.hidden = true;
    stage?.setHighlight(null);
    hideHoverCard();
    alignedGroup = null;
    hoverAnchor = null;
    setLayerNotes(null);
    hideCallout();
    hovered = null;
    state.pinned = null;
    setLegendSubject(null);
    return;
  }
  hovered = pile.id;
  stage.setHighlight(pile.id);
  // Hovering never changes a pile's shape (only the Tower toggle and the 2D side view do): it shows
  // the hover card with the amounts. The hovered group stays 'on' while the pointer is over any part.
  const group = pile.group ?? null;
  hoverAnchor = null;
  // The info panel names the hovered part and lights its row, so the towers carry no labels or leader lines.
  alignedGroup = group;
  setLegendSubject(pile.data);
  const card = infoPanelShown() ? '' : hoverCardHtml(pile.data);
  if (card) { tip.hidden = true; showHoverCard(card, x, y); return; }
  hideHoverCard();
  if (legendBox()) { tip.hidden = true; return; } // the legend card carries the numbers
  tip.innerHTML = html;
  tip.hidden = false;
  placeTip(tip);
  if (pinned) {
    state.pinned = pile.id;
    tip.querySelector('.tip-close')?.addEventListener('click', () => showTooltip(null));
  }
}

// Chapters 02–03 on wide screens: the info panel carries a hovered pile's numbers, so no floating card.
function infoPanelShown() {
  return (state.chapter === 4 || state.chapter === 5) && Boolean(legendBox());
}

// ── Part callout: beside the hovered cubes, a small label tied to them by a leader line, with only
// the hovered part (stock, winter, summer or water use) and its number of cubes. ──
function cubeText(q, sign = 0) {
  if (!q) return 'Unavailable';
  const v = q.count + q.fraction;
  const mark = sign < 0 ? '−' : sign > 0 ? '+' : '';
  return `${v > 0 && v < 0.1 ? `${mark}<0.1` : mark + swiss(v, 1)} cubes`;
}
function calloutContent(d) {
  if (!d) return null;
  const m = models();
  const z = zurich();
  if (d.kind === 'info' || d.kind === 'swiss6' || d.kind === 'stage') {
    const scale = d.kind === 'info' ? state.scale : d.kind === 'swiss6' ? 2 : d.scale;
    const a = annualScale(z, scale);
    // The water reference carries its own source and year (Swiss production: 2024), not the glaciers' 2024/25.
    return { sw: 'water', label: scale === 2 ? 'Water production' : 'Municipal use', value: cubeText(quantify(a.volume, macroUnit)),
      name: ['One Zürich resident', 'City of Zürich', 'Switzerland'][scale], period: scale === 2 ? '2024' : 'per year',
      note: `${['Zürich resident allocation', 'Zürich municipal use estimate', 'Swiss public drinking-water production'][scale]} · ${litres(a.volume)}` };
  }
  const entry = d.kind === 'arena' ? m.m6[d.index] : null;
  if (!entry) return null;
  const name = entry.glacier.short ?? entry.glacier.name;
  if (d.part === 'body') return entry.body ? { sw: 'body', label: 'Estimated stock', value: cubeText(entry.body.cubes), name } : null;
  if (d.part === 'winter') return { sw: 'winter', label: 'Winter balance', value: cubeText(entry.volume?.winter.cubes, 1), name };
  if (d.part === 'summer') return { sw: 'melt', label: 'Summer balance', value: cubeText(entry.volume?.summer.cubes, -1), name };
  return null;
}
function showCallout(d, x, y) {
  const c = calloutContent(d);
  const node = $('#part-callout');
  if (!c || x == null) { hideCallout(); return; }
  const box = node.querySelector('.pc-box');
  const html = `<p class="pc-name">${esc(c.name)} · ${esc(c.period ?? hydrologicalYear(models().year))}</p>
    <p class="pc-row"><i class="sw ${c.sw}"></i><span>${esc(c.label)}</span><b>${esc(c.value)}</b></p>
    ${c.note ? `<p class="pc-note">${esc(c.note)}</p>` : ''}`;
  if (box.innerHTML !== html) box.innerHTML = html;
  node.hidden = false;
  const w = box.offsetWidth, h = box.offsetHeight, pad = 12, dx = 56, dy = 56;
  // Up and to the right of the cubes; flipped left or down near the edges of the screen.
  const right = x + dx + w <= window.innerWidth - pad;
  const up = y - dy - h >= 80;
  const left = right ? x + dx : x - dx - w;
  const top = up ? y - dy - h : y + dy;
  box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  const ex = right ? left : left + w, ey = up ? top + h : top;
  const line = node.querySelector('line');
  line.setAttribute('x1', x); line.setAttribute('y1', y); line.setAttribute('x2', ex); line.setAttribute('y2', ey);
  const dot = node.querySelector('circle');
  dot.setAttribute('cx', x); dot.setAttribute('cy', y);
}
function hideCallout() {
  const node = $('#part-callout');
  if (node) node.hidden = true;
}

// ── Hover card: the amounts of the hovered pile, next to the pointer (styled like the legend) ──
function hoverCardHtml(d) {
  if (!d) return '';
  const m = models();
  const z = zurich();
  const card = (kicker, name, total, rows, foot = '', what = '') => `<p class="hc-kicker">${kicker}</p>
    <p class="hc-name">${name}${what ? ` <span>${what}</span>` : ''}</p><p class="hc-total">${total}</p>
    <ul class="cl-rows">${rows.map(r => `<li class="${r.on ? 'on' : ''}"><i class="sw ${r.sw}"></i><span>${r.label}</span><b>${r.value}</b></li>`).join('')}</ul>
    ${foot ? `<p class="hc-foot">${foot}</p>` : ''}`;
  const water = (a, who) => {
    const q = quantify(a.volume, macroUnit);
    const perDay = a.volume * 1000 / 365;
    const day = a.scale === 0 ? `${z.litresPerResidentDay} litres per day` : `≈ ${perDay >= 1e9 ? `${swiss(perDay / 1e9, 2)} billion` : `${swiss(perDay / 1e6, 0)} million`} litres per day`;
    return card(a.scale === 2 ? `Public drinking-water production · ${switzerland.year}` : 'Municipal water use · 365 days', who, a.volume >= 1e6 ? millions(a.volume, { sign: false }) : cubicMetres(a.volume, 2),
      [{ sw: 'water', label: a.scale === 2 ? 'Water production' : 'Municipal use', value: `${cubeQuantity(q)}` }, { sw: 'water', label: a.scale === 2 ? 'Annual production' : 'Per day', value: a.scale === 2 ? exactVolume(a.volume) : day }],
      `1 cube = ${litres(macroUnit)}`);
  };
  if (d.kind === 'info') {
    const a = annualScale(z, state.scale);
    return water(a, ['One Zürich resident', `City of Zürich · ${swiss(z.residents, 0)} residents`, 'All of Switzerland'][state.scale]);
  }
  if (d.kind === 'swiss6') return water(annualScale(z, 2), 'All of Switzerland');
  if (d.kind === 'stage') return water(annualScale(z, d.scale), ['One Zürich resident', `City of Zürich · ${swiss(z.residents, 0)} residents`, 'All of Switzerland'][d.scale]);
  const item = d.kind === 'arena' ? m.m6[d.index] : null;
  const entry = item ? { ...item, s: item.volume, year: m.year } : null;
  if (!entry?.s) return '';
  const s = entry.s;
  const amount = part => `${millions(part.volume)} · ${cubeQuantity(part.cubes)}`;
  const rows = [];
  if (entry.body && state.showIce) rows.push({ sw: 'body', label: 'Estimated ice stock', value: `${km3(entry.body.volume)} · ${cubeQuantity(entry.body.cubes)}`, on: d.part === 'body' });
  rows.push({ sw: 'winter', label: 'Winter balance', value: amount(s.winter), on: d.part === 'winter' });
  rows.push({ sw: 'melt', label: 'Summer balance', value: amount(s.summer), on: d.part === 'summer' });
  return card(`Water equivalent · ${hydrologicalYear(entry.year)}`, esc(entry.glacier.name),
    millions(s.annual.volume), rows, exactVolume(s.annual.volume, { sign: true }), 'annual net');
}
let hoverCardAt = null;
function showHoverCard(html, x, y) {
  const node = $('#hover-card');
  if (node.innerHTML !== html) node.innerHTML = html;
  node.hidden = false;
  moveHoverCard(x, y);
}
function moveHoverCard(x, y) {
  const node = $('#hover-card');
  if (node.hidden) return;
  if (x == null) { x = window.innerWidth / 2; y = window.innerHeight / 2; }
  hoverCardAt = { x, y };
  const w = node.offsetWidth, h = node.offsetHeight, pad = 12;
  // Beside the pointer, flipped left or up near the edges.
  const limit = window.innerWidth - pad;
  let left = x + 18, top = y + 18;
  if (left + w > limit) left = x - 18 - w;
  if (top + h > window.innerHeight - pad) top = y - 18 - h;
  node.style.transform = `translate(${Math.round(Math.max(pad, left))}px, ${Math.round(Math.max(pad, top))}px)`;
}
function hideHoverCard() {
  const node = $('#hover-card');
  if (node) node.hidden = true;
  hoverCardAt = null;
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

// 2D view (screens 01–03): the 3D scene steps back and a flat bar chart shows the same piles,
// one bar each, height = cubes on one shared scale, gains above the 0 line and melt below it.
function setFlat(on, rerender = true) {
  const wasFlat = state.flat;
  state.flat = flatMode(on, Boolean(stage));
  if (wasFlat && !state.flat && state.chapter === 0 && state.intro < 0) {
    window.scrollTo({ top: milestoneY(state.scale), behavior: 'instant' });
  }
  document.body.classList.toggle('flat-view', state.flat);
  showTooltip(null);
  if (rerender) render();
}

function barsFor(m) {
  const z = zurich();
  const part = (kind, q) => ({
    kind,
    cubes: q ? q.count + q.fraction : null,
    dir: q?.volume < 0 ? -1 : 1,
  });
  const water = k => {
    const a = annualScale(z, k);
    return { id: `s${k}`, name: ['1 Resident', 'Zürich', 'Switzerland'][k], data: { kind: 'stage', scale: k },
      parts: [part('water', a.cubes)] };
  };
  if (state.chapter === 0) return [0, 1, 2].map(water);
  const list = m.m6.flatMap((entry, index) => {
    if (state.focus && state.focus !== entry.glacier.id) return [];
    const parts = [part('winter', entry.volume?.winter.cubes), part('melt', entry.volume?.summer.cubes)];
    if (state.showIce) parts.push(part('body', entry.body?.cubes));
    return [{ id: `a${index}`, name: entry.glacier.short, parts, data: { kind: 'arena', index } }];
  });
  return state.focus ? list : [water(m.reference.scale), ...list];
}

function renderBars(m) {
  const host = $('#bars');
  const show = state.flat && state.intro < 0;
  document.body.classList.toggle('all-water-bars', show && state.chapter === 0);
  if (!show || state.chapter === 0) {
    document.body.classList.remove('scrollable-bars');
    if (host.parentElement !== document.body) document.body.append(host, $('#glacier-focus'));
  }
  host.classList.toggle('on', show);
  if (!show || !bars2d) return;
  const section = sections()[positionOf(state.chapter)];
  const head = section.querySelector('.hud-head');
  const focus = $('#glacier-focus');
  const hud = section.querySelector('.hud');
  const dock = state.chapter === 5 ? $('#explorer-bottom') : null;
  const minimum = 112;
  const compact = state.chapter !== 0 && innerHeight <
    (isNarrow() ? 80 : 138) + head.offsetHeight + (dock?.offsetHeight ?? (isNarrow() ? $('#cube-legend').offsetHeight : 0))
      + (!focus.hidden && isNarrow() ? Math.min(focus.scrollHeight, innerHeight * .28) : 0) + minimum + 36;
  document.body.classList.toggle('scrollable-bars', compact);
  if (compact) {
    focus.style.removeProperty('--focus-max');
    if (host.parentElement !== hud) {
      if (dock) dock.before(focus, host);
      else hud.append(focus, host);
    }
    host.style.cssText = `height:${minimum}px`;
    bars2d.render(barsFor(m), { width: host.clientWidth, height: minimum, ...barOptions() });
    return;
  }
  if (host.parentElement !== document.body) document.body.append(host, focus);
  const area = state.chapter === 0 ? null : comparisonArea().pixels;
  const left = isNarrow() ? 16 : area?.left ?? 56;
  const right = area?.right ?? (legendBox() ? innerWidth - 104 : innerWidth - 16) - 28;
  const top = area?.top ?? head.getBoundingClientRect().bottom + (legendBox() ? 20 : $('#cube-legend').offsetHeight + 20);
  const height = chartHeight(top, area?.bottom ?? (legendBox() ? legendBox().top - 16 : innerHeight - 56));
  Object.assign(host.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${height}px` });
  bars2d.render(barsFor(m), { width: right - left, height, ...barOptions() });
}

// Glacier chapters: exact values on the bars, and the scale fits the regular bars so they stay legible;
// a far taller ice stock keeps its true height and runs off the top. Chapter 01 fits everything in view:
// its point is how far apart a resident, Zürich and Switzerland are.
function barOptions() {
  return { overflowOutliers: state.chapter !== 0, values: state.chapter !== 0 };
}

function render({ instant = false } = {}) {
  document.body.dataset.position = String(positionOf(state.chapter) + 1);
  document.body.classList.toggle('focused-glacier', Boolean(state.focus));
  for (const [index, chapter] of [0, 4, 5].entries()) {
    const id = ['ch1', 'ch5', 'ch6'][index];
    const visible = viewControls({ chapter, flat: state.flat, focus: state.focus });
    if (chapter === 0) steppers.scale.root.hidden = !visible.scale;
    if (chapter === 4) steppers.reference.root.hidden = !visible.reference;
    steppers[`view-${id}`].root.hidden = !visible.formation;
    $(`#${id}-controls [data-camera-control]`).hidden = !visible.camera || (chapter === 0 && state.scale === 0);
    const base = $(`#${id}-controls .base-control`);
    base.hidden = !visible.formation || !towers() || state.flat;
    base.querySelector('select').value = String(state.towerSide);
    const stock = $(`#${id}-controls .stock-control:not(.base-control):not(.swiss-control)`);
    if (stock) stock.hidden = !visible.stock;
    const swiss = $(`#${id}-controls .swiss-control`);
    if (swiss) {
      swiss.hidden = state.flat || Boolean(state.focus);
      swiss.querySelector('input').checked = state.showSwiss;
    }
    const group = $(`#${id}-controls .formation-group`);
    group.hidden = [...group.children].every(child => child.hidden);
  }
  document.querySelectorAll('.chapter').forEach(section => {
    const active = state.intro < 0 && Number(section.dataset.chapter) === state.chapter;
    section.classList.toggle('active', active);
    section.inert = !active;
  });
  const m = models();
  for (const stepper of Object.values(steppers)) stepper.refresh();
  renderHud(m);
  renderIntro(m);
  renderSpans(m);
  if (state.chapter === 0) $('#glacier-focus').hidden = true;
  renderLegend(m);
  renderBars(m);
  if (!state.flat) {
    currentScene = sceneFor(state.chapter, m);
    stage?.setScene(currentScene, { instant });
  }
  document.querySelectorAll('[data-jump]').forEach(el => {
    const active = Number(el.dataset.jump) === positionOf(state.chapter);
    if (active) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
  });
  document.body.dataset.chapter = String(state.chapter + 1);
  document.body.dataset.position = String(positionOf(state.chapter) + 1);
  if (!$('#tooltip').hidden) placeTip($('#tooltip'));
  placeLegend(); // now that the active chapter is marked
  updateNavHint();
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

// ── Navigation hint: a quiet reminder under the toolbar that Shift + drag moves the view. Shown for a
// few seconds on entering a 3D chapter or changing the formation, then it fades. Mouse and trackpad only. ──
let navHintKey = null;
let navHintTimer = 0;
function updateNavHint() {
  const node = $('#nav-hint');
  if (!node) return;
  const on = Boolean(stage) && state.intro < 0 && [0, 4, 5].includes(state.chapter) && !state.flat
    && !(state.chapter === 0 && state.scale === 0) && matchMedia('(pointer: fine)').matches;
  const key = on ? `${state.chapter}|${state.view}` : null;
  if (key === navHintKey) return;
  navHintKey = key;
  clearTimeout(navHintTimer);
  node.classList.toggle('show', on);
  if (on) navHintTimer = setTimeout(() => node.classList.remove('show'), 7000);
}

// Visible chapters in story order (the former "City vs. glacier" chapter is hidden).
const sections = () => [...document.querySelectorAll('.chapter:not([hidden])')];
const positionOf = chapter => Math.max(0, sections().findIndex(s => Number(s.dataset.chapter) === chapter));

function goToChapter(index) {
  const list = sections();
  const target = list[Math.max(0, Math.min(list.length - 1, index))];
  if (!target) return;
  const top = target.getBoundingClientRect().top + window.scrollY;
  smooth.to(top);
}

// Screen 01 is three viewports tall, with one stop per scale at the start, middle and end of its
// scroll span. Wheel input inside the span jumps from stop to stop (see `smooth`); the scale shown is
// the nearest stop. Entering a scale (or screen 01) restarts the ambient fill.
function fillSpan() {
  const section = $('#ch1');
  const top = section.getBoundingClientRect().top + window.scrollY;
  return { top, span: Math.max(1, section.offsetHeight - window.innerHeight) };
}
function milestoneY(k) {
  const { top, span } = fillSpan();
  return top + span * k / 2;
}
function scrollToMilestone(k) {
  smooth.to(milestoneY(k));
}
function updateFill() {
  if (state.flat && state.chapter === 0) return;
  const { top, span } = fillSpan();
  const t = Math.max(0, Math.min(2, (window.scrollY - top) / span * 2));
  const scale = Math.round(t);
  const changed = scale !== state.scale;
  state.scale = scale;
  if (changed) steppers.scale?.refresh();
  const key = state.chapter === 0 && state.intro < 0 ? scale : null;
  if (key === state.fillKey) return;
  state.fillKey = key;
  if (key == null) return;
  state.fillStart = performance.now();
  if (changed) showTooltip(null);
  render({ instant: reduced() });
  if (!fillRunning) { fillRunning = true; requestAnimationFrame(fillFrame); }
}
// One frame of screen 01 at the current fill level (HUD, hero, legend and cubes).
function renderFill() {
  const city = zurich();
  const m = { city, m1: liveScale(city) };
  renderHud(m, { fillOnly: true });
  const cells = { id: 'c1', ...pileCells(m.m1.cubes) };
  stage?.setAccumulation(cells);
  if (currentScene?.piles[0]?.id === cells.id) Object.assign(currentScene.piles[0], cells);
  if (!state.flat) renderLegend(m);
}
let fillRunning = false;
function fillFrame() {
  if (state.fillKey == null || state.chapter !== 0) { fillRunning = false; return; }
  renderFill();
  if (!reduced() && fillElapsed() < fillSeconds[state.scale]) requestAnimationFrame(fillFrame);
  else fillRunning = false;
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
    window.scrollTo({ top: current, behavior: 'instant' });
    if (active) requestAnimationFrame(frame);
  }
  function run() {
    if (active) return;
    active = true;
    current = window.scrollY;
    last = performance.now();
    requestAnimationFrame(frame);
  }
  return {
    get position() { return active ? target : window.scrollY; },
    get moving() { return active; },
    cancel() { target = window.scrollY; },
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
    const bar = hud.querySelector('.hud-head .controls');
    if (reduced()) { hud.style.opacity = ''; hud.style.transform = ''; hud.style.visibility = ''; if (bar) bar.style.transform = ''; continue; }
    const r = section.getBoundingClientRect();
    const inside = mid >= r.top && mid < r.bottom;
    const edge = inside ? Math.min(mid - r.top, r.bottom - mid) / vh : 0;
    const o = Math.max(0, Math.min(1, edge / 0.16));
    const e = o * o * (3 - 2 * o);
    const dir = inside && mid - r.top < r.bottom - mid ? 1 : -1; // entering from below, leaving upward
    hud.style.opacity = e.toFixed(3);
    const drift = e < 1 ? (1 - e) * 36 * dir : 0;
    hud.style.transform = drift ? `translateY(${drift.toFixed(1)}px)` : '';
    hud.style.visibility = e > 0.01 ? 'visible' : 'hidden';
    // The top bar (fixed on wide screens) stays put: it only cross-fades, the text drifts.
    if (bar) bar.style.transform = drift && getComputedStyle(bar).position === 'fixed' ? `translateY(${(-drift).toFixed(1)}px)` : '';
  }
}

// Native scroll still drives the destination’s intro and chapter fades.
function scrollProgress() {
  const list = sections();
  const first = list[0].getBoundingClientRect().top + window.scrollY;
  const last = list.at(-1).getBoundingClientRect().top + window.scrollY;
  const overall = Math.max(0, Math.min(1, (window.scrollY - first) / Math.max(1, last - first)));
  return overall;
}

function applyScroll() {
  updateFill();
  fadeHuds();
  fadeIntro();
  const overall = scrollProgress();
  document.documentElement.style.setProperty('--story-progress', overall.toFixed(4));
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
    const previous = state.chapter;
    state.focus = sceneSelection(active, previous, state.focus);
    if (previous !== active) {
      state.brush.ch6 = null;
      stage?.resetView();
    }
    state.chapter = active;
    showTooltip(null);
    render();
  }
  applyScroll();
}

function setupInput() {
  let scrollQueued = false;
  document.querySelectorAll('[data-skip]').forEach(el => el.addEventListener('click', () => goToChapter(Number(el.dataset.skip))));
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

  // A selected span of years stays until Esc or a click outside the timeline (and the legend showing it).
  document.addEventListener('pointerdown', event => {
    if (event.target.closest?.('.histogram, .cube-legend, .tooltip, .controls, .glacier-focus, dialog, #cumulative-toggle')) return;
    clearSpans();
  });

  document.addEventListener('keydown', event => {
    if ($('#notes').open || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const tag = event.target.tagName;
    if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'Escape') {
      if (state.pinned?.startsWith('info')) $('#tooltip .tip-close')?.click();
      else if (state.focus) changeFocus(null, { restore: true });
      else { showTooltip(null); clearSpans(); }
      return;
    }
    if (event.target.closest?.('button, a, [contenteditable], .glacier-focus') && !event.target.closest('[data-stepper]')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const within = event.target.closest?.('[data-stepper]')?.dataset.stepper;
      const key = within ?? primary[state.chapter];
      if (!steppers[key]?.root.hidden) steppers[key]?.step(event.key === 'ArrowLeft' ? -1 : 1);
      event.preventDefault();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (liftUp) { event.preventDefault(); return; }
      // Screen 01: the arrows step between the three scales before leaving the screen.
      const dir = event.key === 'ArrowDown' ? 1 : -1;
      if (state.chapter === 0 && !state.flat && state.intro < 0 && state.scale + dir >= 0 && state.scale + dir <= 2) {
        scrollToMilestone(state.scale + dir);
        event.preventDefault();
        return;
      }
      goToChapter(positionOf(state.chapter) + dir);
      event.preventDefault();
    }
  });

  const wheelStep = createWheelGate();
  // Chrome sometimes delivers wheel events as uncancelable (mid-glide, trackpad momentum) and scrolls
  // natively past the stop. While a chapter's first screen is pinned, such a scroll is undone.
  let chapterPin = null;
  window.addEventListener('scroll', () => {
    if (!chapterPin) return;
    if (performance.now() > chapterPin.until) { chapterPin = null; return; }
    if (!smooth.moving && Math.abs(window.scrollY - chapterPin.y) > 2) window.scrollTo({ top: chapterPin.y, behavior: 'instant' });
  }, { passive: true });
  window.addEventListener('touchstart', () => { chapterPin = null; }, { passive: true });
  window.addEventListener('keydown', () => { chapterPin = null; });
  window.addEventListener('pointerdown', () => { chapterPin = null; }, { capture: true }); // rail, buttons, scrollbar
  const stopPositions = () => [
    ...[...document.querySelectorAll('.intro-panel')].map(panel => panel.offsetTop + $('#intro').offsetTop),
    ...(state.flat ? [0] : [0, 1, 2]).map(milestoneY),
    ...sections().slice(1).map(section => section.getBoundingClientRect().top + window.scrollY),
  ].sort((a, b) => a - b);
  const interactive = '.controls, .histogram, .glacier-selectors, .cube-legend, .tooltip, .glacier-focus, dialog, .rail, button, input, select, a';
  window.addEventListener('wheel', event => {
    if (event.defaultPrevented || $('#notes').open) return;
    // On the lift the page stays put: no scrolling between chapters until the view is back down.
    if (liftUp) { event.preventDefault(); return; }
    if (event.ctrlKey || event.metaKey) {
      if (event.target.closest('#stage') && stage?.controls) {
        event.preventDefault();
        smooth.cancel();
        stage.zoomBy(Math.exp(event.deltaY * 0.004));
      }
      return;
    }
    if (stage?.dragging) { event.preventDefault(); return; }
    if (event.target.closest(interactive) || event.target.closest('.scrollable-bars .chapter.active .hud')) {
      const local = event.target.closest('dialog, .cube-legend, .glacier-focus, .scrollable-bars .chapter.active .hud');
      if (!local || local.scrollHeight <= local.clientHeight) event.preventDefault();
      return;
    }
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    // Native scrolling still works for touch, the scrollbar, and assistive navigation.
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    const direction = wheelStep((horizontal ? event.deltaX : event.deltaY) * unit, horizontal ? 'x' : 'y', performance.now());
    if (!direction) return;
    if (horizontal) {
      if (state.intro < 0 && !steppers[primary[state.chapter]]?.root.hidden) steppers[primary[state.chapter]]?.step(direction);
      return;
    }
    // From the screen in view, not from where a running glide is heading: a second flick during the
    // glide into a chapter cannot carry on past it.
    const from = smooth.moving ? window.scrollY : smooth.position;
    const stop = nextStop(stopPositions(), from, direction);
    if (stop == null) return;
    smooth.to(stop);
    // Landing on a chapter's first screen: the glide takes ~0.85 s, then the chapter holds ~1 s before the next step.
    const chapterTop = sections().slice(1).some(section => Math.abs(section.getBoundingClientRect().top + window.scrollY - stop) < 2);
    if (chapterTop) {
      wheelStep.holdUntil(performance.now() + 1900);
      chapterPin = { y: stop, until: performance.now() + 1900 };
    } else chapterPin = null;
  }, { passive: false });
  window.addEventListener('touchstart', () => smooth.cancel(), { passive: true });
  document.addEventListener('pointerdown', event => {
    if (event.target.closest(interactive) || event.target.closest('#stage')) smooth.cancel();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-focus-glacier]');
    if (button) changeFocus(button.dataset.focusGlacier, { source: button });
    if (event.target.closest('[data-focus-all]')) changeFocus(null);
  });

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
    showHtml(details(n), r.right + 4, r.bottom + 40, { key: pinned ? `info${n}` : `hover-info${n}`, pinned });
  };
  document.querySelectorAll('[data-info]').forEach(button => {
    const hero = button.parentElement;
    hero.addEventListener('mouseenter', () => { if (!state.pinned) infoAt(button, false); });
    hero.addEventListener('mouseleave', () => { if (!state.pinned) showTooltip(null); });
    button.addEventListener('focus', () => { if (!state.pinned) infoAt(button, false); });
    button.addEventListener('blur', () => { if (!state.pinned) showTooltip(null); });
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (state.pinned === `info${button.dataset.info}`) showTooltip(null);
      else infoAt(button, true);
    });
  });

  const host = $('#stage');
  host.addEventListener('pointermove', event => {
    if (state.flat || !stage || state.pinned || event.pointerType === 'touch') return;
    if (stage.dragging) { host.style.cursor = 'grabbing'; return; } // orbiting: keep the current hover as is
    const pile = stage.pick(event.clientX, event.clientY);
    let spec = pile ? stagePiles().find(p => p.id === pile.id) : null;
    if (spec) {
      clearTimeout(leaveTimer); leaveTimer = 0;
      if (spec.id !== hovered) showTooltip(spec, event.clientX, event.clientY);
      else moveHoverCard(event.clientX, event.clientY);
      if (infoPanelShown()) showCallout(spec.data, event.clientX, event.clientY); else hideCallout();
    } else {
      hideCallout();
      if (hovered) moveHoverCard(event.clientX, event.clientY);
    }
    if (!spec && hovered && !insideAligned(event.clientX, event.clientY)) leaveSoon();
    host.style.cursor = spec ? 'pointer' : 'grab';
  });
  host.addEventListener('pointerleave', () => { hideCallout(); if (!state.pinned && hovered) leaveSoon(); });
  $('#cube-legend').addEventListener('mouseleave', () => { if (hovered) leaveSoon(); });
  host.addEventListener('click', event => {
    if (state.flat || !stage || stage.dragging) return;
    const pile = stage.pick(event.clientX, event.clientY);
    const spec = pile ? stagePiles().find(p => p.id === pile.id) : null;
    if (spec?.data?.kind === 'arena') changeFocus(storyGlaciers[spec.data.index].id);
    else if (spec) showTooltip(spec, event.clientX, event.clientY);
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

// ─────────────────────── Data & sources dialog ───────────────────────

// One "Data" button opens one dialog: balance charts, exact values and the source table.
// The charts are drawn the first time the dialog opens.
function setupDataDialog() {
  const button = $('#data-open');
  const dialog = $('#notes');
  let drawn = false;
  const balance = value => value == null ? 'Missing' : `${value > 0 ? '+' : ''}${value}`;
  const picker = $('#data-glacier');
  picker.innerHTML = storyGlaciers.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
  const fillTable = () => {
    const glacier = storyGlaciers.find(g => g.id === picker.value);
    const rows = records.filter(r => r.glacierId === glacier.id).toReversed();
    $('#data-caption').textContent = `${glacier.name} · ${rows.length} observed years`;
    dialog.querySelector('.history-table tbody').innerHTML = rows.map(r =>
      `<tr><td>${r.year}</td><td>${balance(r.winter)}</td><td>${balance(r.summer)}</td><td>${balance(r.annual)}</td><td>${r.area ?? 'Missing'}</td></tr>`).join('');
  };
  picker.addEventListener('change', fillTable);
  button.addEventListener('click', async () => {
    dialog.showModal();
    if (drawn) return;
    drawn = true;
    fillTable();
    const { renderCharts } = await import('./charts.js');
    renderCharts($('#data-charts'), storyGlaciers, records);
  });
  dialog.addEventListener('close', () => button.focus({ preventScroll: true }));
}

// ───────────────────────────── boot ─────────────────────────────

async function boot() {
  const status = $('#status');
  try {
    [records, zurichWater] = await Promise.all([loadGlaciers(storyGlacierIds), loadZurichWater()]);
    groupHistory = combinedTimeline(records);
  } catch (error) {
    status.textContent = `Data could not be loaded. ${error.message}`;
    return;
  }
  status.textContent = `Loaded ${records.length} GLAMOS r2025 fixed-date estimates for five glaciers and the Zürich water reference.`;
  status.classList.add('done');

  setupDataDialog();

  const { createStage, webglAvailable, pileBounds } = await import('./stage.js');
  boundsOf = pileBounds;
  if (webglAvailable()) {
    try {
      stage = createStage($('#stage'), { reducedMotion: reduced });
      stage.onFrame(positionLabels);
      for (const def of terrainModels) stage.addTerrain(def);
      window.__glacierStage = stage; // exposed for automated checks
    } catch {
      stage = null;
    }
  }
  if (!stage) {
    document.body.classList.add('no-webgl');
    $('#webgl-note').hidden = false;
    state.flat = true;
    document.body.classList.add('flat-view');
  }
  buildControls();
  setupViewControls();
  setupInput();
  const section = sections().find(item => `#${item.id}` === location.hash);
  if (section) {
    window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY, behavior: 'instant' });
  }
  detectChapter();
  render({ instant: true });
}

boot();
