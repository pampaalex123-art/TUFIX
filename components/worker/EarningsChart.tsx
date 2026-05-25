import React from 'react';

interface ChartData {
  label: string;
  value: number;
}

interface EarningsChartProps {
  data: ChartData[];
  t: (key: string) => string;
}

export const EarningsChart: React.FC<EarningsChartProps> = ({ data, t }) => {
  if (!data || data.length === 0) {
    return <div className="flex items-center justify-center h-full text-slate-500">{t('no_earnings_data')}</div>;
  }

  const maxValueRaw = Math.max(0, ...data.map(d => d.value));
  const maxValue = maxValueRaw === 0 ? 100 : maxValueRaw;
  const chartHeight = 350;
  const yAxisWidth = 50;
  const xAxisHeight = 40;
  const topPadding = 45;
  const graphHeight = chartHeight - xAxisHeight - topPadding;

  const numYAxisTicks = 5;
  const yAxisTicks = Array.from({ length: numYAxisTicks + 1 }, (_, i) => {
    const value = (maxValue / numYAxisTicks) * i;
    return {
      value,
      y: topPadding + graphHeight - (value / maxValue) * graphHeight,
    };
  });

  const totalWidth = Math.max(500, data.length * 80 + yAxisWidth);

  return (
    <div className="w-full h-full overflow-x-auto">
      <svg viewBox={`0 0 ${totalWidth} ${chartHeight}`} className="w-full h-full min-w-[500px]">
        {/* Y-axis ticks and labels */}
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
              x={yAxisWidth - 8}
              y={tick.y + 4}
              textAnchor="end"
              className="text-xs fill-current text-slate-500 font-semibold"
            >
              ${Math.round(tick.value)}
            </text>
          </g>
        ))}

        {/* Bars and X-axis labels */}
        {data.map((d, i) => {
          const barWidth = 35;
          const barSpacing = 45;
          const barHeight = (d.value / maxValue) * graphHeight;
          const x = yAxisWidth + i * (barWidth + barSpacing) + barSpacing / 2;
          const y = topPadding + graphHeight - barHeight;

          return (
            <g key={d.label}>
              <title>{d.label}: ${d.value.toFixed(2)}</title>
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
                className="text-xs font-semibold fill-current text-slate-500"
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
