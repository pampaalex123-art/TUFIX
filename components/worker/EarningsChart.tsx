import React from 'react';
import { formatCurrency } from '../../constants';

interface ChartData {
  label: string;
  value: number;
}

interface EarningsChartProps {
  data: ChartData[];
  currency: string;
  t: (key: string) => string;
}

export const EarningsChart: React.FC<EarningsChartProps> = ({ data, currency, t }) => {
  if (!data || data.length === 0) {
    return <div className="flex items-center justify-center h-full text-slate-500">{t('no_earnings_data')}</div>;
  }

  const maxValueRaw = Math.max(0, ...data.map(d => d.value));
  const maxValue = maxValueRaw === 0 ? 100 : maxValueRaw;
  const chartHeight = 280;
  const yAxisWidth = 64;
  const xAxisHeight = 40;
  const topPadding = 28;
  const graphHeight = chartHeight - xAxisHeight - topPadding;

  const numYAxisTicks = 4;
  const yAxisTicks = Array.from({ length: numYAxisTicks + 1 }, (_, i) => {
    const value = (maxValue / numYAxisTicks) * i;
    return {
      value,
      y: topPadding + graphHeight - (value / maxValue) * graphHeight,
    };
  });

  const totalWidth = Math.max(320, data.length * 56 + yAxisWidth);

  return (
    <div className="w-full h-full overflow-x-auto">
      <svg viewBox={`0 0 ${totalWidth} ${chartHeight}`} className="w-full h-full min-w-0" role="img">
        {yAxisTicks.map(tick => (
          <g key={tick.value}>
            <line
              x1={yAxisWidth}
              x2={totalWidth}
              y1={tick.y}
              y2={tick.y}
              className="stroke-current text-slate-200"
              strokeDasharray="2,2"
            />
            <text
              x={yAxisWidth - 6}
              y={tick.y + 4}
              textAnchor="end"
              className="text-[10px] fill-current text-slate-500 font-semibold"
            >
              {formatCurrency(tick.value, currency)}
            </text>
          </g>
        ))}

        {data.map((d, i) => {
          const barWidth = 28;
          const barSpacing = 28;
          const barHeight = (d.value / maxValue) * graphHeight;
          const x = yAxisWidth + i * (barWidth + barSpacing) + barSpacing / 2;
          const y = topPadding + graphHeight - barHeight;

          return (
            <g key={d.label}>
              <title>{d.label}: {formatCurrency(d.value, currency)}</title>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                className="fill-current text-purple-600 hover:text-purple-700 transition-colors"
                rx="4"
              />
              <text
                x={x + barWidth / 2}
                y={topPadding + graphHeight + 18}
                textAnchor="middle"
                className="text-[10px] font-semibold fill-current text-slate-500"
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
