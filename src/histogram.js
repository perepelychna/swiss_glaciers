// D3 bar scrubber for the 40-year window: annual balance (mm w.e.) per hydrological year.
// White bars up = net gain, cyan bars down = net loss, hatched bars = no observation.
import { axisBottom, max, scaleBand, scaleLinear, select } from 'd3';

// Each item: { year, observed, partial?, value? | record.annual }. Values may be mm w.e. or m³.
const valueOf = d => d.value ?? d.record?.annual ?? 0;

export function createHistogram(container, { onSelect, onGap, onHover, onLeave, minExtent = 500, id = 'gap-hatch' }) {
  const width = 760, height = 132;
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

  function render(timeline, selectedYear, glacierName) {
    const x = scaleBand(timeline.map(d => d.year), [margin.left, width - margin.right]).padding(0.18);
    const extent = Math.max(minExtent, max(timeline, d => Math.abs(valueOf(d))));
    const y = scaleLinear([-extent, extent], [height - margin.bottom - 2, margin.top]);
    zero.attr('x1', margin.left).attr('x2', width - margin.right).attr('y1', y(0)).attr('y2', y(0));
    svg.attr('aria-label', `${glacierName}: annual balance per hydrological year, ${timeline[0].year}–${timeline.at(-1).year}. Select a year with the controls above or by clicking a bar.`);

    const bars = barsGroup.selectAll('g.bar').data(timeline, d => d.year).join(enter => {
      const g = enter.append('g').attr('class', 'bar');
      g.append('rect').attr('class', 'hit');
      g.append('rect').attr('class', 'value');
      g.append('rect').attr('class', 'hatch');
      return g;
    });
    bars.attr('data-year', d => d.year)
      .classed('gap', d => !d.observed)
      .classed('partial', d => d.observed && Boolean(d.partial))
      .classed('gain', d => d.observed && valueOf(d) > 0)
      .classed('loss', d => d.observed && valueOf(d) <= 0)
      .classed('selected', d => d.year === selectedYear)
      .on('click', (event, d) => { if (d.observed) onSelect(d.year); else onGap?.(d.year, event); })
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
    // Incomplete years (some series missing) keep their height but carry a hatch overlay.
    bars.select('rect.hatch')
      .attr('x', d => x(d.year)).attr('width', x.bandwidth())
      .attr('y', d => valueOf(d) > 0 ? y(valueOf(d)) : y(0))
      .attr('height', d => d.observed && d.partial ? Math.max(1, Math.abs(y(valueOf(d)) - y(0))) : 0)
      .attr('fill', `url(#${id})`);
    // No native <title>: hovering updates the single detail card only.

    const ticks = timeline.map(d => d.year).filter(year => year % 5 === 0);
    axisGroup.call(axisBottom(x).tickValues(ticks).tickSize(3).tickFormat(String));
  }

  return { render };
}
