// D3 bar scrubber for the 40-year window: annual balance (mm w.e.) per hydrological year.
// White bars up = net gain, cyan bars down = net loss, hatched bars = no observation.
// Click a bar to select its year; drag across bars to select a span of years (onBrush([from, to])).
// A plain click clears the span; so does setSpan(null) from outside (Esc, a click elsewhere).
import { axisBottom, line, max, scaleBand, scaleLinear, select } from 'd3';

// Each item: { year, observed, partial?, value? | record.annual }. Values may be mm w.e. or m³.
const valueOf = d => d.value ?? d.record?.annual ?? 0;

// As in the source timeline, a brush starts a new running sum. Gaps break the
// line while later complete years continue the subtotal of available years.
export function cumulativeHistory(history, span = null) {
  const [from, to] = span ?? [-Infinity, Infinity];
  let total = 0;
  return history.map(({ year, value, observed, partial }) => {
    if (year < from || year > to || !observed || partial || !Number.isFinite(value)) {
      return { year, value: null };
    }
    total += value;
    return { year, value: total };
  });
}

export function createHistogram(container, { onSelect, onGap, onHover, onLeave, onBrush, cumulativeToggle, minExtent = 500, id = 'gap-hatch' }) {
  let width = 760, height = 104;
  const margin = { left: 8, right: 8, top: 10, bottom: 22 };
  const svg = select(container).append('svg')
    .attr('viewBox', `0 0 ${width} ${height}`)
    .attr('class', 'histogram-svg')
    .attr('role', 'group');
  const defs = svg.append('defs');
  defs.append('pattern').attr('id', id).attr('patternUnits', 'userSpaceOnUse')
    .attr('width', 5).attr('height', 5).attr('patternTransform', 'rotate(45)')
    .append('line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 5)
    .attr('stroke', 'rgba(148,163,184,0.55)').attr('stroke-width', 1.4);
  const barsGroup = svg.append('g');
  const zero = svg.append('line').attr('class', 'hist-zero');
  const axisGroup = svg.append('g').attr('class', 'hist-axis').attr('transform', `translate(0,${height - margin.bottom})`);
  const brushRect = svg.append('rect').attr('class', 'hist-brush').attr('rx', 2).style('display', 'none');
  const overlay = svg.append('g').attr('class', 'hist-cumulative').attr('pointer-events', 'none').attr('aria-hidden', 'true');
  const cumulativePath = overlay.append('path');
  let cumulativeVisible = false;
  let current;
  let x = null;       // the current band scale
  let span = null;    // [from, to] selected years, or null
  const drag = { id: null, start: null, startX: 0, moved: false, suppress: false };

  // Year under a client x position (nearest band), via the SVG's own transform (letterboxing included).
  function yearAt(clientX) {
    const ctm = svg.node().getScreenCTM();
    if (!ctm || !x) return null;
    const vx = (clientX - ctm.e) / ctm.a;
    let best = null, dist = Infinity;
    for (const year of x.domain()) {
      const d = Math.abs(x(year) + x.bandwidth() / 2 - vx);
      if (d < dist) { dist = d; best = year; }
    }
    return best;
  }
  function drawCumulative(timeline) {
    overlay.attr('display', cumulativeVisible ? null : 'none');
    if (!cumulativeVisible) return;
    const points = cumulativeHistory(timeline, span);
    const first = points.findIndex(point => point.year >= (span?.[0] ?? -Infinity));
    if (points[first]?.value != null) {
      points.splice(first, 0, { year: points[first].year, value: 0, origin: true });
    }
    const values = points.flatMap(point => point.value == null ? [] : [point.value]);
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const y = scaleLinear([low, high || (low ? 0 : 1)], [height - margin.bottom - 2, margin.top]);
    const position = d => x(d.year) + (d.origin ? 0 : x.bandwidth() / 2);
    cumulativePath.attr('d', line().defined(d => d.value != null).x(position).y(d => y(d.value))(points));
    overlay.selectAll('circle').data(points.filter((d, i) => d.value != null &&
      points[i - 1]?.value == null && points[i + 1]?.value == null)).join('circle')
      .attr('cx', position).attr('cy', d => y(d.value)).attr('r', 1.7);
    const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
    overlay.selectAll('text').data(values.length ? [...new Set([high, low])] : []).join('text')
      .attr('x', width - margin.right + 3).attr('y', d => y(d) + 3)
      .text(d => `${compact.format(d * 1000)} L`);
  }

  cumulativeToggle?.addEventListener('click', () => {
    cumulativeVisible = !cumulativeVisible;
    cumulativeToggle.setAttribute('aria-pressed', String(cumulativeVisible));
    cumulativeToggle.textContent = cumulativeVisible ? 'Hide cumulative line' : 'Show cumulative line';
    if (current) render(...current);
  });

  function drawSpan() {
    if (current) drawCumulative(current[0]);
    svg.classed('has-span', Boolean(span));
    barsGroup.selectAll('g.bar').classed('in-span', d => Boolean(span) && d.year >= span[0] && d.year <= span[1]);
    if (!span || !x) { brushRect.style('display', 'none'); return; }
    const pad = x.step() * x.paddingInner() / 2;
    brushRect.style('display', null)
      .attr('x', x(span[0]) - pad).attr('width', x(span[1]) + x.bandwidth() + pad - (x(span[0]) - pad))
      .attr('y', margin.top - 4).attr('height', height - margin.top - margin.bottom + 4);
  }
  function setSpan(next, notify = false) {
    span = next ? [Math.min(...next), Math.max(...next)] : null;
    drawSpan();
    if (notify) onBrush?.(span);
  }
  if (onBrush) {
    svg.on('pointerdown', event => {
      if (event.button !== 0) return;
      Object.assign(drag, { id: event.pointerId, start: yearAt(event.clientX), startX: event.clientX, moved: false });
    });
    svg.on('pointermove', event => {
      if (drag.id !== event.pointerId) return;
      const year = yearAt(event.clientX);
      if (!drag.moved) {
        if (Math.abs(event.clientX - drag.startX) < 6 || year === drag.start) return;
        drag.moved = true;
        svg.classed('brushing', true);
        try { svg.node().setPointerCapture(event.pointerId); } catch { /* ignore */ }
      }
      setSpan([drag.start, year], true);
    });
    const end = event => {
      if (drag.id !== event.pointerId) return;
      drag.id = null;
      svg.classed('brushing', false);
      if (drag.moved) {
        // The click that follows a drag must not select a single year.
        drag.suppress = true;
        setTimeout(() => { drag.suppress = false; }, 0);
      } else if (span) setSpan(null, true); // a plain click starts over
    };
    svg.on('pointerup', end).on('pointercancel', end);
  }

  function render(timeline, selectedYear, glacierName) {
    current = [timeline, selectedYear, glacierName];
    margin.right = cumulativeVisible ? 47 : 8;
    width = container.clientWidth || 760;
    height = width < 500 ? 76 : 104;
    svg.attr('viewBox', `0 0 ${width} ${height}`);
    axisGroup.attr('transform', `translate(0,${height - margin.bottom})`);
    x = scaleBand(timeline.map(d => d.year), [margin.left, width - margin.right]).padding(0.18);
    const extent = Math.max(minExtent, max(timeline, d => Math.abs(valueOf(d))));
    const y = scaleLinear([-extent, extent], [height - margin.bottom - 2, margin.top]);
    zero.attr('x1', margin.left).attr('x2', width - margin.right).attr('y1', y(0)).attr('y2', y(0));
    svg.attr('aria-label', `${glacierName}: annual balance per hydrological year, ${timeline[0].year}–${timeline.at(-1).year}. Select a year with the arrows beside the year, the left and right arrow keys, or by clicking a bar${onBrush ? '; drag across bars to total a span of years' : ''}.${cumulativeVisible ? ' The cumulative line uses the litres scale at right. Missing and incomplete years break the line and are excluded from the subtotal.' : ''}`);

    const bars = barsGroup.selectAll('g.bar').data(timeline, d => d.year).join(enter => {
      const g = enter.append('g').attr('class', 'bar');
      g.append('rect').attr('class', 'hit');
      g.append('rect').attr('class', 'value');
      g.append('rect').attr('class', 'hatch');
      return g;
    });
    bars.attr('data-year', d => d.year)
      .classed('gap', d => !d.observed)
      .classed('partial', d => Boolean(d.partial))
      .attr('aria-label', d => d.partial ? `${d.year}: ${d.observedCount} of 5 glaciers, combined balance unavailable` : null)
      .classed('gain', d => d.observed && valueOf(d) > 0)
      .classed('loss', d => d.observed && valueOf(d) <= 0)
      .classed('selected', d => d.year === selectedYear)
      .on('click', (event, d) => { if (drag.suppress) return; if (d.observed || d.partial) onSelect(d.year); else onGap?.(d.year, event); })
      .on('mouseenter', (event, d) => onHover?.(d.year, event))
      .on('mouseleave', () => onLeave?.());
    bars.select('rect.hit')
      .attr('x', d => x(d.year) - x.step() * x.paddingInner() / 2).attr('width', x.step())
      .attr('y', margin.top).attr('height', height - margin.top - margin.bottom);
    bars.select('rect.value')
      .attr('x', d => x(d.year)).attr('width', x.bandwidth())
      .attr('y', d => !d.observed ? margin.top + 6 : valueOf(d) > 0 ? y(valueOf(d)) : y(0))
      .attr('height', d => !d.observed ? height - margin.top - margin.bottom - 12 : Math.max(1, Math.abs(y(valueOf(d)) - y(0))))
      .attr('fill', d => !d.observed ? `url(#${id})` : null);
    // Incomplete years use the same gap hatch and expose coverage in the reading.
    bars.select('rect.hatch')
      .attr('x', d => x(d.year)).attr('width', x.bandwidth())
      .attr('y', d => valueOf(d) > 0 ? y(valueOf(d)) : y(0))
      .attr('height', d => d.observed && d.partial ? Math.max(1, Math.abs(y(valueOf(d)) - y(0))) : 0)
      .attr('fill', `url(#${id})`);
    // No native <title>: hovering updates the single detail card only.

    const ticks = timeline.map(d => d.year).filter(year => year % (width < 270 ? 10 : 5) === 0);
    axisGroup.call(axisBottom(x).tickValues(ticks).tickSize(3).tickFormat(String));
    drawSpan();
  }

  return { render, setSpan: next => setSpan(next), get span() { return span; } };
}
