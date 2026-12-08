// One signed volume scale. Every bar has one width; a glacier's stock stacks on its winter gain.
// Optionally (`overflowOutliers`) the scale is fitted to the regular bars, and an ice-stock bar many times
// taller than the rest keeps its true height on that same scale, running off the top of the plot.
// Nothing is cut: every bar's height stays proportional to its value.
import { interpolateNumber, pointer, scaleBand, scaleLinear, select, tickStep } from 'd3';
import { swiss } from './format.js';

const OUTLIER_RATIO = 3; // a value more than 3× the next one is an outlier
const HEADROOM = 1.15;    // the fitted scale leaves 15 % room above the tallest regular bar
const MAY_OVERFLOW = new Set(['body']); // the ice stock is an inventory, shown beside the flows

// The plot's positive ceiling when the largest one or two magnitudes dwarf the rest, else null.
export function outlierCap(magnitudes) {
  const v = magnitudes.filter(x => Number.isFinite(x) && x > 0).sort((a, b) => b - a);
  for (let i = 1; i < Math.min(v.length, 3); i++) {
    if (v[i - 1] > OUTLIER_RATIO * v[i]) return v[i] * HEADROOM;
  }
  return null;
}

// Short exact label for one bar segment, in cubes (1 cube = 1 billion litres).
export function barValue(part) {
  const v = part.cubes;
  if (!Number.isFinite(v)) return '';
  const sign = part.kind === 'winter' ? '+' : part.kind === 'melt' ? '−' : '';
  if (v > 0 && v < 0.1) return `${sign}<0.1`;
  return sign + swiss(v, v < 10 ? 1 : 0);
}

export function barGeometry(bars, width, height, { overflowOutliers = false, values = false } = {}) {
  const left = 8, right = Math.max(left, width - 8);
  const bottom = Math.max(24, height - 24);
  const upper = values ? 34 : 19, lower = Math.max(upper + 1, bottom - 2 - (values ? 14 : 0));
  // Every bar has the same width: the parts of one sign stack on the zero line (winter gain first, the
  // ice stock on top of it; summer melt below).
  const valid = p => Number.isFinite(p.cubes) && p.cubes > 0;
  const sum = (bar, keep) => bar.parts.filter(p => valid(p) && keep(p)).reduce((t, p) => t + p.cubes, 0);
  const ups = bars.map(bar => sum(bar, p => p.dir > 0));
  const downs = bars.map(bar => sum(bar, p => p.dir < 0));
  const rawHigh = Math.max(0, ...ups);
  const low = Math.max(0, ...downs);
  // Only an ice-stock bar may run off the plot: water references and seasonal changes always fit.
  let cap = overflowOutliers ? outlierCap([...ups, ...downs]) : null;
  if (cap != null && bars.some((bar, i) => downs[i] > cap || sum(bar, p => p.dir > 0 && !MAY_OVERFLOW.has(p.kind)) > cap)) cap = null;
  const high = cap != null && cap < rawHigh ? cap : rawHigh;
  const extent = high + low || 1;
  const y = scaleLinear([-low, high || (low ? 0 : 1)], [lower, upper]);
  const x = scaleBand(bars.map(bar => bar.id), [left, right]).paddingInner(.35).paddingOuter(.2);
  const bandWidth = Math.min(x.bandwidth(), 140);
  return {
    left, right, upper, zero: y(0), bandWidth, cap: high < rawHigh ? high : null,
    pixelsPerCube: (lower - upper) / extent,
    groups: bars.map(bar => {
      const base = { 1: 0, [-1]: 0 };
      const shown = bar.parts.filter(valid);
      return {
        ...bar,
        x: x(bar.id) + (x.bandwidth() - bandWidth) / 2,
        name: bar.name.length * 6 > x.step() ? bar.name.slice(0, Math.max(2, Math.floor(x.step() / 6) - 1)) + '…' : bar.name,
        segments: shown.map(p => {
          const start = base[p.dir];
          base[p.dir] += p.cubes;
          const end = base[p.dir];
          const overflows = p.dir > 0 && end > high;
          const from = y(p.dir * start), to = y(p.dir * end);
          const covered = shown.some(other => other !== p && other.dir === p.dir && shown.indexOf(other) > shown.indexOf(p));
          const label = values ? barValue(p) : '';
          const top = Math.min(from, to), segmentHeight = Math.abs(from - to);
          return {
            ...p, width: bandWidth, offset: 0, top, height: segmentHeight, overflows,
            label: label && (covered || label.length * 6.6 <= bandWidth + 8) ? label : '',
            // A segment with another stacked over it is labelled at its side, level with its middle.
            labelX: covered ? -5 : bandWidth / 2,
            labelAnchor: covered ? 'end' : 'middle',
            // An overflowing bar's top is off the plot, so its value sits inside the bar, in view.
            labelY: covered ? top + segmentHeight / 2 + 4
              : p.dir < 0 ? Math.max(from, to) + 12 : overflows ? upper + 14 : top - 5,
          };
        }),
      };
    }),
  };
}

// How far the chart can be moved down to bring the top of the tallest bar (and its label) into view.
export function panLimit(geometry, margin = 40) {
  const top = Math.min(0, ...geometry.groups.flatMap(g => g.segments.map(s => s.top)));
  return top < 0 ? Math.ceil(margin - top) : 0;
}

export function createBars(container, { onHover, onLeave, onPick } = {}) {
  // The chart repeats values given in text elsewhere, so it stays out of the accessibility tree; its pan button does not.
  const svg = select(container).append('svg').attr('class', 'bars-svg').attr('role', 'img').attr('aria-hidden', 'true');
  const defs = svg.append('defs');
  const pattern = defs.append('pattern').attr('id', 'bar-grid').attr('patternUnits', 'userSpaceOnUse').attr('width', 8);
  const gridLine = pattern.append('line').attr('x2', 8).attr('stroke', 'rgba(2, 6, 23, 0.35)');
  // Bars may rise above the chart; when the chart is moved down, what passes its bottom edge is hidden.
  const clip = defs.append('clipPath').attr('id', 'bars-clip').append('rect').attr('x', -1e5).attr('y', -1e6).attr('width', 2e5);
  const layer = svg.append('g').attr('clip-path', 'url(#bars-clip)').append('g').attr('class', 'bars-pan-layer');
  const plot = layer.append('g');
  const axes = layer.append('g').attr('pointer-events', 'none');
  const header = svg.append('g').attr('pointer-events', 'none');
  const panButton = select(container).append('button').attr('type', 'button').attr('class', 'view-btn glass bars-pan').attr('hidden', true);

  // Vertical panning: drag or the button move the chart so a bar taller than the view can be seen whole (the wheel keeps scrolling the story).
  let geometry = null, pan = 0, maxPan = 0, overflowKey = '', dragged = false;
  const clampPan = value => Math.max(0, Math.min(maxPan, value));
  function applyPan() {
    layer.attr('transform', `translate(0,${pan})`);
    // The label of an overflowing bar follows its top, but never leaves the view.
    plot.selectAll('g.seg.overflows .bar-value').attr('y', p => Math.max(p.top - 5, geometry.upper + 14 - pan));
    const atTop = maxPan > 0 && pan >= maxPan - 1;
    // The button stands beside the tallest bar, the one that runs off the top.
    const tall = geometry?.groups.flatMap(d => d.segments.filter(s => s.overflows).map(s => ({ s, x: d.x }))).sort((a, b) => b.s.cubes - a.s.cubes)[0];
    if (tall) panButton.style('left', `${Math.round(tall.x + tall.s.offset + tall.s.width + 12)}px`);
    panButton.attr('hidden', maxPan > 0 ? null : true)
      .text(atTop ? '↓ Back to baseline' : '↑ See full height')
      .attr('aria-label', atTop ? 'Move the chart back to the baseline' : 'Move the chart down to see the full height of the tallest bar, at the same scale');
  }
  function panTo(target, animate = false) {
    svg.interrupt();
    target = clampPan(target);
    if (!animate) { pan = target; applyPan(); return; }
    const step = interpolateNumber(pan, target);
    svg.transition().duration(Math.min(1400, 400 + Math.abs(target - pan) / 4))
      .tween('pan', () => t => { pan = step(t); applyPan(); });
  }
  panButton.on('click', () => panTo(pan >= maxPan - 1 ? 0 : maxPan, true));
  let start = null;
  svg.on('pointerdown', event => {
    if (!maxPan || event.button !== 0) return;
    start = { y: event.clientY, pan, id: event.pointerId };
    dragged = false;
  }).on('pointermove', event => {
    if (!start || event.pointerId !== start.id) return;
    const dy = event.clientY - start.y;
    if (!dragged && Math.abs(dy) < 4) return;
    if (!dragged) { dragged = true; svg.classed('panning', true); svg.node().setPointerCapture?.(start.id); }
    panTo(start.pan + dy);
  }).on('pointerup pointercancel', () => {
    start = null;
    svg.classed('panning', false);
  });

  function render(bars, { width, height, overflowOutliers = false, values = false }) {
    const g = barGeometry(bars, width, height, { overflowOutliers, values });
    geometry = g;
    clip.attr('height', 1e6 + height);
    svg.attr('width', width).attr('height', height).attr('viewBox', `0 0 ${width} ${height}`)
      .attr('aria-label', 'Volume in billion litres on one scale. Ice stock is an inventory stacked on the winter gain.'
        + (g.cap ? ' Bars far taller than the rest keep their true height and continue above the chart.' : ''));
    const step = 10 * g.pixelsPerCube >= 5 ? 10 * g.pixelsPerCube : 100 * g.pixelsPerCube;
    pattern.attr('height', Math.max(1, step)).attr('y', g.zero);
    gridLine.attr('visibility', step >= 5 ? 'visible' : 'hidden');

    const groups = plot.selectAll('g.bar2d').data(g.groups, d => d.id).join(enter => {
      const group = enter.append('g').attr('class', 'bar2d');
      group.append('rect').attr('class', 'hit').attr('fill', 'transparent');
      group.append('text').attr('class', 'bar-name');
      return group;
    });
    groups.attr('transform', d => `translate(${d.x},0)`)
      .on('mouseenter mousemove', function (event, d) {
        const [, py] = pointer(event, this);
        const seg = d.segments.find(s => py >= s.top - 2 && py <= s.top + s.height + 2);
        onHover?.(d, event, seg?.kind ?? null);
      })
      .on('mouseleave', () => onLeave?.())
      .on('click', (event, d) => { if (dragged) { dragged = false; return; } onPick?.(d, event); });
    groups.select('.hit').attr('width', g.bandWidth).attr('height', height);
    groups.select('.bar-name').attr('x', g.bandWidth / 2).attr('y', height - 8).text(d => d.name);
    groups.each(function (d) {
      const segments = select(this).selectAll('g.seg').data(d.segments, part => part.kind).join(enter => {
        const group = enter.append('g');
        group.append('rect').attr('class', 'fill');
        group.append('rect').attr('class', 'grid');
        group.append('text').attr('class', 'bar-value');
        return group;
      }).attr('class', p => `seg ${p.kind}${p.overflows ? ' overflows' : ''}`).attr('pointer-events', 'none');
      segments.attr('transform', p => `translate(${p.offset},0)`);
      // select propagates the freshly joined segment datum to each existing child.
      for (const selector of ['.fill', '.grid']) {
        segments.select(selector).attr('width', p => p.width).attr('y', p => p.top).attr('height', p => p.height);
      }
      segments.select('.grid').attr('fill', p => p.kind === 'body' ? 'none' : 'url(#bar-grid)');
      segments.select('.bar-value')
        .attr('x', p => p.labelX)
        .style('text-anchor', p => p.labelAnchor)
        .attr('y', p => p.labelY)
        .text(p => p.label);
    });
    axes.selectAll('line').data([g.zero]).join('line')
      .attr('class', 'bars-zero').attr('x1', g.left).attr('x2', g.right).attr('y1', y => y).attr('y2', y => y);
    axes.selectAll('text.zero-label').data([g.zero]).join('text').attr('class', 'bar-axis-label zero-label')
      .attr('x', g.right).attr('text-anchor', 'end').attr('y', y => Math.max(20, y - 3)).text('0');
    // When a bar runs off the top, faint levels on the same scale show how high it reaches while panning.
    const tallest = Math.max(0, ...g.groups.flatMap(d => d.segments.filter(s => s.overflows).map(s => s.cubes)));
    const every = tallest ? tickStep(0, tallest, 10) : 0;
    const levels = every ? Array.from({ length: Math.floor(tallest / every) }, (_, i) => (i + 1) * every) : [];
    const level = axes.selectAll('g.bar-level').data(levels, v => v).join(enter => {
      const row = enter.append('g').attr('class', 'bar-level');
      row.append('line');
      row.append('text').attr('class', 'bar-axis-label').attr('text-anchor', 'end');
      return row;
    }).attr('transform', v => `translate(0,${g.zero - v * g.pixelsPerCube})`);
    level.select('line').attr('x1', g.left).attr('x2', g.right);
    level.select('text').attr('x', g.right).attr('y', -3).text(v => `${swiss(v, 0)} cubes`);
    const production = bars.find(d => d.parts.some(p => p.kind === 'water') && d.data?.scale === 2);
    const labels = [{ y: 11, text: production ? `Switzerland · public production (${swiss(production.parts[0].cubes, 0)} billion L)` : 'Water equivalent · billion L' }];
    header.selectAll('text').data(labels).join('text').attr('class', 'bar-axis-label')
      .attr('x', d => d.right ? g.right + (d.x ?? 0) : g.left).attr('text-anchor', d => d.right ? 'end' : 'start')
      .attr('y', d => d.y).text(d => d.text);

    // Keep the pan across re-renders of the same picture; start at the baseline when it changes.
    maxPan = panLimit(g);
    const key = g.groups.flatMap(d => d.segments.filter(s => s.overflows).map(s => `${d.id}:${s.kind}`)).join();
    if (key !== overflowKey) { overflowKey = key; svg.interrupt(); pan = 0; }
    pan = clampPan(pan);
    svg.classed('pannable', maxPan > 0).style('touch-action', maxPan > 0 ? 'none' : null);
    applyPan();
  }
  return { render };
}
