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
 * App shell: product header + a button-style section switcher.
 *
 * UI Kit's `Tab` does not accept `xcss`, so a native tab cannot be painted.
 * Buttons give the same behaviour and can be styled through `appearance`.
 *
 * The simulator is intentionally always blue (`primary`): it must never look
 * like a real action, even while another section is open. The two real
 * sections stay neutral, with the open one merely outlined (`default`).
 */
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

      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.200">
        {/* What-if tool: permanently highlighted so it stands apart. */}
        <Button
          appearance="primary"
          iconBefore="lightbulb"
          onClick={() => setView('simulate')}
        >
          Simulate (what-if)
        </Button>

        {/* Real actions: neutral buttons grouped under an explicit label. */}
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtle">
            Real actions:
          </Text>
          <Button
            appearance={view === 'plan' ? 'default' : 'subtle'}
            onClick={() => setView('plan')}
          >
            Plan absence
          </Button>
          <Button
            appearance={view === 'welcome' ? 'default' : 'subtle'}
            onClick={() => setView('welcome')}
          >
            Welcome back
          </Button>
        </Inline>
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
