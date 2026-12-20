import { useEffect, useId, useRef, useState } from 'react';
import { Paper, Stack, Text, Title, UnstyledButton, useComputedColorScheme } from '@mantine/core';

import classes from './TimeSeriesChart.module.css';

type ChartSeries = { id: string; name: string; values: readonly (number | null)[] };

const numberFormat = new Intl.NumberFormat('en-US');
const lightColors = ['#1864ab', '#a61e4d', '#087f5b', '#5f3dc4', '#a94b00', '#485977', '#0b7285', '#4a7500'];
const darkColors = ['#74c0fc', '#faa2c1', '#63e6be', '#b197fc', '#ffc078', '#adb5c7', '#66d9e8', '#c0eb75'];
const linePatterns = [
  { dash: [], style: 'solid' },
  { dash: [7, 4], style: 'dashed' },
  { dash: [2, 3], style: 'dotted' },
] as const;

function linePattern(index: number) {
  return linePatterns[Math.floor(index / lightColors.length) % linePatterns.length];
}

export function TimeSeriesChart({
  title,
  description,
  labels,
  series,
  activeIndex,
  activeLabel,
}: {
  title: string;
  description?: string;
  labels: readonly string[];
  series: readonly ChartSeries[];
  activeIndex: number;
  activeLabel: string;
}) {
  const chartRef = useRef<HTMLCanvasElement>(null);
  const headingId = useId();
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const scheme = useComputedColorScheme('light');
  const palette = scheme === 'dark' ? darkColors : lightColors;
  const hasValues = series.some(({ values }) => values.some((value) => value !== null));
  const emphasizedIndex = series.findIndex(({ id }) => id === (hovered ?? highlighted));

  useEffect(() => {
    const canvas = chartRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    function draw(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      const bitmapWidth = Math.round(width * ratio);
      const bitmapHeight = Math.round(height * ratio);
      if (canvas.width !== bitmapWidth) canvas.width = bitmapWidth;
      if (canvas.height !== bitmapHeight) canvas.height = bitmapHeight;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.globalAlpha = 1;

      const css = getComputedStyle(canvas);
      const muted = css.getPropertyValue('--mantine-color-dimmed').trim();
      const border = css.getPropertyValue('--mantine-color-default-border').trim();
      context.font = `12px ${css.fontFamily}`;
      const largest = series.reduce(
        (max, { values }) => values.reduce<number>((peak, value) => Math.max(peak, value ?? 0), max),
        1,
      );
      const interval = Math.pow(10, Math.floor(Math.log10(Math.max(1, largest / 4))));
      const step = ([1, 2, 5].find((factor) => factor * interval >= largest / 4) ?? 10) * interval;
      const ceiling = Math.ceil(largest / step) * step;
      const left = context.measureText(numberFormat.format(ceiling)).width + 10;
      const right = width - 20;
      const top = 12;
      const bottom = height - 28;
      const x = (index: number) => left + (right - left) * (labels.length === 1 ? 0.5 : index / (labels.length - 1));
      const y = (value: number) => bottom - (bottom - top) * (value / ceiling);

      context.lineWidth = 1;
      context.setLineDash([]);
      context.strokeStyle = border;
      context.fillStyle = muted;
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      for (let tick = 0; tick <= ceiling; tick += step) {
        context.beginPath();
        context.moveTo(left, y(tick));
        context.lineTo(right, y(tick));
        context.stroke();
        context.fillText(numberFormat.format(tick), left - 8, y(tick));
      }

      context.textAlign = 'center';
      const intervals = Math.max(1, Math.floor((right - left) / 44));
      const labelEvery = Math.max(1, Math.ceil((labels.length - 1) / intervals));
      labels.forEach((label, index) => {
        const remaining = labels.length - 1 - index;
        if (remaining === 0 || (index % labelEvery === 0 && remaining >= labelEvery)) {
          context.fillText(label, x(index), bottom + 16);
        }
      });

      context.strokeStyle = muted;
      context.setLineDash([2, 4]);
      context.beginPath();
      context.moveTo(x(activeIndex), top);
      context.lineTo(x(activeIndex), bottom);
      context.stroke();

      function drawSeries({ values }: ChartSeries, seriesIndex: number) {
        const emphasized = seriesIndex === emphasizedIndex;
        const color = palette[seriesIndex % palette.length];
        context.strokeStyle = color;
        context.fillStyle = color;
        context.globalAlpha = emphasized ? 1 : emphasizedIndex >= 0 ? 0.2 : 0.85;
        context.lineWidth = emphasized ? 3 : 1.5;
        context.lineJoin = 'round';
        context.setLineDash([...linePattern(seriesIndex).dash]);
        context.beginPath();
        let connected = false;
        values.forEach((value, index) => {
          if (value === null) {
            connected = false;
            return;
          }
          if (connected) context.lineTo(x(index), y(value));
          else context.moveTo(x(index), y(value));
          connected = true;
        });
        context.stroke();
        values.forEach((value, index) => {
          if (value === null) return;
          context.beginPath();
          const radius = index === activeIndex ? 3.5 : 1.5;
          context.arc(x(index), y(value), emphasized ? radius + 1 : radius, 0, Math.PI * 2);
          context.fill();
        });
      }

      series.forEach((entry, index) => {
        if (index !== emphasizedIndex) drawSeries(entry, index);
      });
      if (emphasizedIndex >= 0) drawSeries(series[emphasizedIndex], emphasizedIndex);
    }

    const redraw = () => draw(canvas, context);
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    redraw();
    return () => observer.disconnect();
  }, [activeIndex, emphasizedIndex, hasValues, labels, palette, series]);

  return (
    <Paper component="section" aria-labelledby={headingId} radius="md" withBorder p="md" style={{ minWidth: 0 }}>
      <Stack gap="sm">
        <Title id={headingId} order={3} size="h4">
          {title}
        </Title>
        {description && (
          <Text c="dimmed" size="xs">
            {description}
          </Text>
        )}
        {hasValues ? (
          <>
            <canvas ref={chartRef} aria-hidden="true" style={{ display: 'block', width: '100%', height: 224 }} />
            <Text c="dimmed" fw={600} size="xs" aria-live="polite">
              {activeLabel}
            </Text>
            <ul className={classes.legend} role="list">
              {series.map(({ id, name, values }, index) => {
                const value = values[activeIndex];
                const hasLine = values.some((point) => point !== null);
                const score = value == null ? '—' : numberFormat.format(value);
                return (
                  <li key={id}>
                    <UnstyledButton
                      className={classes.legendItem}
                      aria-label={`${name}, ${value == null ? 'no score' : score}${hasLine ? '. Highlight line' : ''}`}
                      aria-pressed={highlighted === id}
                      disabled={!hasLine}
                      onClick={() => setHighlighted(highlighted === id ? null : id)}
                      onPointerEnter={(event) => {
                        if (event.pointerType === 'mouse' && hasLine) setHovered(id);
                      }}
                      onPointerLeave={() => setHovered(null)}
                    >
                      <span
                        className={classes.swatch}
                        aria-hidden="true"
                        style={{
                          borderTopColor: palette[index % palette.length],
                          borderTopStyle: linePattern(index).style,
                        }}
                      />
                      <span className={classes.name}>{name}</span>
                      <strong>{score}</strong>
                    </UnstyledButton>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <Text c="dimmed" size="sm">
            No scores are available yet.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
