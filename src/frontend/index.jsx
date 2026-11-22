import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import SimulateForm from './views/SimulateForm';
import ReturnSummary from './views/ReturnSummary';
import { APP_VERSION } from './version';

/**
 * App shell: product header + a button-style tab bar.
 *
 * UI Kit's `Tab` does not accept `xcss`, so the selected tab cannot be given a
 * blue background directly. Using `Button appearance="primary"` for the active
 * section gives the same effect: blue background, white text.
 */
const VIEWS = [
  { id: 'simulate', label: 'Simulate (what-if)' },
  { id: 'plan', label: 'Plan absence (real)' },
  { id: 'welcome', label: 'Welcome back' },
];

const App = () => {
  const [view, setView] = useState('simulate');

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="end" shouldWrap space="space.200">
        <Stack space="space.050">
          <Heading size="large">Continuity</Heading>
          <Text color="color.text.subtle">Keep things moving when someone is away</Text>
        </Stack>
        <Text size="small" color="color.text.subtle">
          v{APP_VERSION}
        </Text>
      </Inline>

      <Inline space="space.100" shouldWrap>
        {VIEWS.map((item) => (
          <Button
            key={item.id}
            appearance={view === item.id ? 'primary' : 'subtle'}
            onClick={() => setView(item.id)}
          >
            {item.label}
          </Button>
        ))}
      </Inline>

      <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
        {view === 'simulate' ? <SimulateForm readOnly /> : null}
        {view === 'plan' ? <SimulateForm /> : null}
        {view === 'welcome' ? <ReturnSummary /> : null}
      </Box>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
