import React, { useMemo, useState } from 'react';
import {
  CameraStream,
  PPE_TYPES,
  PpeObservation,
  PpeType,
  TimeframeRange,
} from '../types';

interface AnalyticsChartsProps {
  cameras: CameraStream[];
  observations: PpeObservation[];
  timeframe?: TimeframeRange;
  onTimeframeChange?: (tf: TimeframeRange) => void;
}

const PPE_COLORS: Record<PpeType, string> = {
  Hardhat: '#0B4DD8',
  'High-Vis Vest': '#0E7A20',
  'Safety Goggles': '#0284C7',
  Gloves: '#D97706',
  'Safety Boots': '#334155',
  Respirator: '#DC2626',
};

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({
  cameras,
  observations,
  timeframe: controlledTimeframe,
  onTimeframeChange,
}) => {
  const [barGroupBy, setBarGroupBy] = useState<'ppe' | 'location'>('ppe');
  const [internalTimeframe, setInternalTimeframe] = useState<TimeframeRange>('month');
  const timeframe = controlledTimeframe ?? internalTimeframe;
  const setTimeframe = (next: TimeframeRange) => {
    if (onTimeframeChange) {
      onTimeframeChange(next);
    } else {
      setInternalTimeframe(next);
    }
  };
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [hoveredPie, setHoveredPie] = useState<PpeType | null>(null);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    observations.forEach((o) => {
      if (o.monthKey) set.add(o.monthKey);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [observations]);

  const monthFilteredObs = useMemo(() => {
    if (selectedMonth === 'all') return observations;
    return observations.filter((o) => o.monthKey === selectedMonth);
  }, [observations, selectedMonth]);

  // 1. Bar chart data (bifurcated by PPE type or Location)
  const barData = useMemo(() => {
    if (barGroupBy === 'ppe') {
      return PPE_TYPES.map((ppe) => {
        const subset = monthFilteredObs.filter((o) => o.ppeType === ppe);
        const compliant = subset.filter((o) => o.status === 'compliant').length;
        const violation = subset.filter((o) => o.status === 'violation').length;
        return { label: ppe, compliant, violation, total: compliant + violation };
      });
    }
    const locs = Array.from(
      new Set([
        ...cameras.map((c) => c.locationName),
        ...monthFilteredObs.map((o) => o.locationName),
      ])
    );
    return locs.map((loc) => {
      const subset = monthFilteredObs.filter((o) => o.locationName === loc);
      const compliant = subset.filter((o) => o.status === 'compliant').length;
      const violation = subset.filter((o) => o.status === 'violation').length;
      return {
        label: loc.replace(/^Location \d+ · /, ''),
        compliant,
        violation,
        total: compliant + violation,
      };
    });
  }, [barGroupBy, cameras, monthFilteredObs]);

  const maxBarValue = useMemo(
    () => Math.max(1, ...barData.map((d) => d.total)),
    [barData]
  );

  // 2. Pie chart data (PPE bifurcation)
  const pieData = useMemo(() => {
    const total = Math.max(1, monthFilteredObs.length);
    let cumulative = 0;
    return PPE_TYPES.map((ppe) => {
      const count = monthFilteredObs.filter((o) => o.ppeType === ppe).length;
      const violations = monthFilteredObs.filter(
        (o) => o.ppeType === ppe && o.status === 'violation'
      ).length;
      const share = count / total;
      const start = cumulative;
      cumulative += share;
      return {
        ppe,
        count,
        violations,
        pct: monthFilteredObs.length > 0 ? Math.round(share * 100) : 0,
        start,
        end: cumulative,
        color: PPE_COLORS[ppe],
      };
    });
  }, [monthFilteredObs]);

  // 3. Heat map matrix: Locations vs PPE Types (filtered by Month)
  const locationsList = useMemo(() => {
    const locs = Array.from(
      new Set([
        ...cameras.map((c) => c.locationName),
        ...monthFilteredObs.map((o) => o.locationName),
      ])
    );
    return locs;
  }, [cameras, monthFilteredObs]);

  const heatmapMatrix = useMemo(() => {
    return locationsList.map((loc) => {
      const cells = PPE_TYPES.map((ppe) => {
        const subset = monthFilteredObs.filter(
          (o) => o.locationName === loc && o.ppeType === ppe
        );
        const violations = subset.filter((o) => o.status === 'violation').length;
        const compliant = subset.filter((o) => o.status === 'compliant').length;
        return { ppe, total: subset.length, violations, compliant };
      });
      return { locationName: loc, cells };
    });
  }, [locationsList, monthFilteredObs]);

  // 4. Observation Trend (24 hrs, week, month, year)
  const trendSeries = useMemo(() => {
    const now = new Date();
    const buckets: Array<{ label: string; compliant: number; violation: number }> = [];

    if (timeframe === '24h') {
      for (let i = 7; i >= 0; i--) {
        const end = new Date(now.getTime() - i * 3 * 3600 * 1000);
        const start = new Date(end.getTime() - 3 * 3600 * 1000);
        const label = `${String(end.getHours()).padStart(2, '0')}:00`;
        const inBucket = observations.filter((o) => {
          const t = new Date(o.observedAt).getTime();
          return t >= start.getTime() && t <= end.getTime();
        });
        buckets.push({
          label,
          compliant: inBucket.filter((o) => o.status === 'compliant').length,
          violation: inBucket.filter((o) => o.status === 'violation').length,
        });
      }
    } else if (timeframe === 'week') {
      for (let i = 6; i >= 0; i--) {
        const day = new Date(now.getTime() - i * 24 * 3600 * 1000);
        const key = day.toISOString().slice(0, 10);
        const label = day.toLocaleDateString('en-US', { weekday: 'short' });
        const inBucket = observations.filter((o) => o.observedAt.slice(0, 10) === key);
        buckets.push({
          label,
          compliant: inBucket.filter((o) => o.status === 'compliant').length,
          violation: inBucket.filter((o) => o.status === 'violation').length,
        });
      }
    } else if (timeframe === 'month') {
      for (let i = 3; i >= 0; i--) {
        const end = new Date(now.getTime() - i * 7 * 24 * 3600 * 1000);
        const start = new Date(end.getTime() - 7 * 24 * 3600 * 1000);
        const label = `Wk ${4 - i}`;
        const inBucket = observations.filter((o) => {
          const t = new Date(o.observedAt).getTime();
          return t >= start.getTime() && t <= end.getTime();
        });
        buckets.push({
          label,
          compliant: inBucket.filter((o) => o.status === 'compliant').length,
          violation: inBucket.filter((o) => o.status === 'violation').length,
        });
      }
    } else {
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const label = d.toLocaleDateString('en-US', { month: 'short' });
        const inBucket = observations.filter((o) => o.monthKey === monthKey);
        buckets.push({
          label,
          compliant: inBucket.filter((o) => o.status === 'compliant').length,
          violation: inBucket.filter((o) => o.status === 'violation').length,
        });
      }
    }

    return buckets;
  }, [observations, timeframe]);

  const maxTrend = useMemo(
    () =>
      Math.max(
        2,
        ...trendSeries.map((b) => Math.max(b.compliant, b.violation))
      ),
    [trendSeries]
  );

  // SVG Trend Path helper
  const buildPolyline = (values: number[], width: number, height: number, pad: number) => {
    if (values.length === 0) return '';
    const usableW = width - pad * 2;
    const usableH = height - pad * 2;
    return values
      .map((val, idx) => {
        const x = pad + (values.length === 1 ? usableW / 2 : (idx / (values.length - 1)) * usableW);
        const y = pad + usableH - (val / maxTrend) * usableH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const chartW = 520;
  const chartH = 190;
  const chartPad = 24;

  const compliantPoints = buildPolyline(
    trendSeries.map((d) => d.compliant),
    chartW,
    chartH,
    chartPad
  );
  const violationPoints = buildPolyline(
    trendSeries.map((d) => d.violation),
    chartW,
    chartH,
    chartPad
  );

  return (
    <div className="space-y-6">
      {/* Row 1: Bar Chart + Pie Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Bar Chart */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Bifurcated PPE Observations
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Compliant vs. violation breakdown across active detections
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setBarGroupBy('ppe')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  barGroupBy === 'ppe'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By PPE Type
              </button>
              <button
                type="button"
                onClick={() => setBarGroupBy('location')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  barGroupBy === 'location'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Location
              </button>
            </div>
          </div>

          <div className="mt-5 space-y-3.5">
            {barData.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No observations recorded for this filter.
              </p>
            ) : (
              barData.map((row) => {
                const compPct = (row.compliant / maxBarValue) * 100;
                const violPct = (row.violation / maxBarValue) * 100;
                return (
                  <div key={row.label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 truncate max-w-[60%]">
                        {row.label}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {row.compliant} compliant ·{' '}
                        <span className={row.violation > 0 ? 'text-red-600 font-semibold' : ''}>
                          {row.violation} violation
                        </span>
                      </span>
                    </div>
                    <div className="h-3 w-full bg-slate-100 rounded-sm overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-300"
                        style={{ width: `${compPct}%` }}
                        title={`Compliant: ${row.compliant}`}
                      />
                      <div
                        className="h-full bg-red-600 transition-all duration-300"
                        style={{ width: `${violPct}%` }}
                        title={`Violations: ${row.violation}`}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-5 pt-3 border-t border-slate-100 flex items-center gap-5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
              Compliant
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
              PPE Violation
            </span>
          </div>
        </section>

        {/* Pie Chart */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div className="pb-4 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              PPE Category Distribution
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Share of observations per equipment class
            </p>
          </div>

          <div className="my-5 flex flex-col sm:flex-row items-center gap-6">
            <div className="relative w-40 h-40 shrink-0">
              <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                <circle
                  cx="60"
                  cy="60"
                  r="44"
                  fill="none"
                  stroke="#F1F5F9"
                  strokeWidth="18"
                />
                {monthFilteredObs.length > 0 &&
                  pieData.map((slice) => {
                    if (slice.count === 0) return null;
                    const circumference = 2 * Math.PI * 44;
                    const dash = (slice.end - slice.start) * circumference;
                    const offset = -slice.start * circumference;
                    const isHovered = hoveredPie === slice.ppe;
                    return (
                      <circle
                        key={slice.ppe}
                        cx="60"
                        cy="60"
                        r="44"
                        fill="none"
                        stroke={slice.color}
                        strokeWidth={isHovered ? 21 : 18}
                        strokeDasharray={`${dash} ${circumference}`}
                        strokeDashoffset={offset}
                        className="transition-all duration-150 cursor-pointer"
                        onMouseEnter={() => setHoveredPie(slice.ppe)}
                        onMouseLeave={() => setHoveredPie(null)}
                      />
                    );
                  })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {hoveredPie
                    ? pieData.find((p) => p.ppe === hoveredPie)?.count ?? 0
                    : monthFilteredObs.length}
                </span>
                <span className="text-[11px] text-slate-500 max-w-[76px] truncate">
                  {hoveredPie ?? 'Total obs'}
                </span>
              </div>
            </div>

            <div className="flex-1 w-full space-y-2">
              {pieData.map((slice) => (
                <div
                  key={slice.ppe}
                  onMouseEnter={() => setHoveredPie(slice.ppe)}
                  onMouseLeave={() => setHoveredPie(null)}
                  className={`flex items-center justify-between text-xs px-2 py-1 rounded-md transition-colors cursor-default ${
                    hoveredPie === slice.ppe ? 'bg-slate-100' : ''
                  }`}
                >
                  <span className="inline-flex items-center gap-2 text-slate-700 truncate">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: slice.color }}
                    />
                    {slice.ppe}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 shrink-0">
                    {slice.count} ({slice.pct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 text-xs text-slate-500">
            Hover a category or ring segment to inspect observation volume.
          </div>
        </section>
      </div>

      {/* Row 2: Heat Map (Location vs PPE Types & Month) + Observation Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Heat Map */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Location vs. PPE Heat Map
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Violation &amp; inspection density by camera zone, PPE class, and month
              </p>
            </div>
            <select
              aria-label="Filter heatmap by month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-2 focus-visible:outline-[#0B4DD8]"
            >
              <option value="all">All Months</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-4 overflow-x-auto">
            {heatmapMatrix.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                Add RTSP camera locations to generate the PPE heat map.
              </p>
            ) : (
              <table className="w-full text-xs border-separate border-spacing-1">
                <thead>
                  <tr>
                    <th className="text-left font-medium text-slate-500 pb-2 pr-2">
                      Location
                    </th>
                    {PPE_TYPES.map((ppe) => (
                      <th
                        key={ppe}
                        className="font-medium text-slate-500 pb-2 text-center whitespace-nowrap px-1"
                      >
                        {ppe.replace('High-Vis ', 'HV ').replace('Safety ', '')}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {heatmapMatrix.map((row) => (
                    <tr key={row.locationName}>
                      <td className="font-medium text-slate-700 pr-2 py-1 whitespace-nowrap max-w-[140px] truncate">
                        {row.locationName.replace(/^Location \d+ · /, '')}
                      </td>
                      {row.cells.map((cell) => {
                        let cellStyle = 'bg-slate-50 text-slate-400 border-slate-100';
                        if (cell.violations >= 2) {
                          cellStyle = 'bg-red-600 text-white border-red-700';
                        } else if (cell.violations === 1) {
                          cellStyle = 'bg-amber-100 text-amber-900 border-amber-300';
                        } else if (cell.compliant > 0) {
                          cellStyle = 'bg-emerald-50 text-emerald-800 border-emerald-200';
                        }
                        return (
                          <td key={cell.ppe} className="p-0">
                            <div
                              title={`${row.locationName} · ${cell.ppe}: ${cell.compliant} compliant, ${cell.violations} violations`}
                              className={`h-9 rounded-md border flex flex-col items-center justify-center font-mono tabular-nums text-[11px] ${cellStyle}`}
                            >
                              {cell.total === 0 ? '—' : `${cell.violations}/${cell.total}`}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
            <span>Cell format: violations / total</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 bg-emerald-100 border border-emerald-200 rounded-xs inline-block" />
              Compliant
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 bg-amber-100 border border-amber-300 rounded-xs inline-block" />
              1 Violation
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 bg-red-600 rounded-xs inline-block" />
              2+ Violations
            </span>
          </div>
        </section>

        {/* Observation Trend */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Observation Trend
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Temporal compliance and violation velocity
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: '24h', label: '24 Hours' },
                  { id: 'week', label: 'Week' },
                  { id: 'month', label: 'Month' },
                  { id: 'year', label: 'Year' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTimeframe(t.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    timeframe === t.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4">
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="w-full h-48 overflow-visible">
              {/* Horizontal grid lines */}
              {[0, 0.5, 1].map((ratio) => {
                const y = chartPad + (chartH - chartPad * 2) * ratio;
                const val = Math.round(maxTrend * (1 - ratio));
                return (
                  <g key={ratio}>
                    <line
                      x1={chartPad}
                      x2={chartW - chartPad}
                      y1={y}
                      y2={y}
                      stroke="#E2E8F0"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={4}
                      y={y + 4}
                      fontSize="10"
                      fill="#64748B"
                      className="font-mono tabular-nums"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {compliantPoints && (
                <polyline
                  fill="none"
                  stroke="#16A34A"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={compliantPoints}
                />
              )}
              {violationPoints && (
                <polyline
                  fill="none"
                  stroke="#DC2626"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={violationPoints}
                />
              )}

              {/* Data points & X-axis labels */}
              {trendSeries.map((pt, idx) => {
                const usableW = chartW - chartPad * 2;
                const usableH = chartH - chartPad * 2;
                const x =
                  chartPad +
                  (trendSeries.length === 1
                    ? usableW / 2
                    : (idx / (trendSeries.length - 1)) * usableW);
                const yComp = chartPad + usableH - (pt.compliant / maxTrend) * usableH;
                const yViol = chartPad + usableH - (pt.violation / maxTrend) * usableH;
                return (
                  <g key={pt.label}>
                    <circle cx={x} cy={yComp} r="3.5" fill="#16A34A" />
                    <circle cx={x} cy={yViol} r="3.5" fill="#DC2626" />
                    <text
                      x={x}
                      y={chartH - 4}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#64748B"
                      className="font-mono"
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-emerald-600 inline-block" />
                Compliant
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-red-600 inline-block" />
                Violations
              </span>
            </div>
            <span className="font-mono tabular-nums text-slate-500">
              {observations.length} total logged
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
