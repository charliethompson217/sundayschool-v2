import { Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';

/** Displays the time remaining until a deadline in Unix milliseconds. */
export default function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let timer = window.setTimeout(tick, 0);

    function tick() {
      const currentTime = Date.now();
      setNow(currentTime);

      const remaining = deadline - currentTime;
      if (remaining > 0) {
        // Update when the displayed second changes, including at the deadline.
        timer = window.setTimeout(tick, remaining % 1000 || 1000);
      }
    }

    return () => window.clearTimeout(timer);
  }, [deadline]);

  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const units = [
    { label: 'Days', value: Math.floor(seconds / 86_400) },
    { label: 'Hours', value: Math.floor(seconds / 3600) % 24 },
    { label: 'Minutes', value: Math.floor(seconds / 60) % 60 },
    { label: 'Seconds', value: seconds % 60 },
  ];

  return (
    <SimpleGrid cols={4} spacing={{ base: 6, xs: 'sm' }} role="timer" aria-label="Time remaining">
      {units.map(({ label, value }) => (
        <Paper key={label} withBorder radius="md" py={{ base: 'xs', xs: 'sm' }}>
          <Stack gap={4} align="center">
            <Text fw={700} fz="clamp(1.25rem, 5vw, 2.25rem)" lh={1} style={{ fontVariantNumeric: 'tabular-nums' }}>
              {String(value).padStart(2, '0')}
            </Text>
            <Text size="xs" c="dimmed">
              {label}
            </Text>
          </Stack>
        </Paper>
      ))}
    </SimpleGrid>
  );
}
