import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { NormalizedTraceHop } from '../types.ts';

interface DestWaitChartProps {
  hops: NormalizedTraceHop[];
  anomalousHopIds?: string[];
}

interface ChartDatum {
  id: string;
  label: string;
  service: string;
  operation: string;
  expectedMs: number;
  actualMs: number;
  deltaMs: number;
  isAnomalous: boolean;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
}

function CustomTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-2.5 shadow-sm text-xs">
      <div className="font-semibold text-slate-900 dark:text-slate-100">
        {d.service} / {d.operation}
      </div>
      <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
        Hop {d.id}
      </div>
      <div className="mt-2 space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Expected SLA</span>
          <span className="text-slate-900 dark:text-slate-100">
            {d.expectedMs.toLocaleString()} ms
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500 dark:text-slate-400">Actual Wait</span>
          <span
            className={
              d.isAnomalous
                ? 'font-semibold text-red-700 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-100'
            }
          >
            {d.actualMs.toLocaleString()} ms
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-200 dark:border-slate-800">
          <span className="text-slate-500 dark:text-slate-400">Delta</span>
          <span
            className={
              d.deltaMs > 0
                ? 'font-semibold text-red-700 dark:text-red-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }
          >
            {d.deltaMs > 0 ? `+${d.deltaMs.toLocaleString()}` : d.deltaMs.toLocaleString()} ms
          </span>
        </div>
      </div>
    </div>
  );
}

export function DestWaitChart({ hops, anomalousHopIds = [] }: DestWaitChartProps) {
  if (hops.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-center text-xs text-slate-500 dark:text-slate-400">
        No trace steps available to visualize destination wait comparison.
      </div>
    );
  }

  const data: ChartDatum[] = hops.map((hop) => {
    const isAnomalous =
      anomalousHopIds.includes(hop.id) || hop.status === 'error';
    return {
      id: hop.id,
      label: hop.operation.length > 22 ? `${hop.operation.slice(0, 20)}…` : hop.operation,
      service: hop.service,
      operation: hop.operation,
      expectedMs: hop.expectedDestWaitMs,
      actualMs: hop.destWaitMs,
      deltaMs: hop.destWaitMs - hop.expectedDestWaitMs,
      isAnomalous,
    };
  });

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Expected vs. Actual Destination Wait by Trace Step
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Per-hop <span className="font-mono">dest_wait</span> comparison in milliseconds; anomalous SLA spikes highlighted in crimson.
          </p>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-400 inline-block" />
            Expected SLA
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
            Nominal Actual
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
            Anomalous Spike
          </span>
        </div>
      </div>

      <div className="p-5 h-72 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 8, right: 16, left: 4, bottom: 8 }}
            barGap={4}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="#94A3B8"
              strokeOpacity={0.22}
            />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: '#64748B' }}
              axisLine={{ stroke: '#CBD5E1', strokeOpacity: 0.4 }}
              tickLine={false}
            />
            <YAxis
              tick={{ fontSize: 11, fill: '#64748B' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => `${v.toLocaleString()} ms`}
              width={76}
            />
            <Tooltip
              cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
              content={<CustomTooltip />}
            />
            <Legend wrapperStyle={{ display: 'none' }} />
            <Bar
              dataKey="expectedMs"
              name="Expected SLA"
              fill="#94A3B8"
              radius={[3, 3, 0, 0]}
              maxBarSize={36}
            />
            <Bar
              dataKey="actualMs"
              name="Actual Dest Wait"
              radius={[3, 3, 0, 0]}
              maxBarSize={36}
            >
              {data.map((entry) => (
                <Cell
                  key={entry.id}
                  fill={entry.isAnomalous ? '#DC2626' : '#2563EB'}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
