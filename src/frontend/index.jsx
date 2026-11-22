import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Icon,
  Inline,
  Stack,
  Text,
  xcss,
} from '@forge/react';
import SimulateForm from './views/SimulateForm';
import ReturnSummary from './views/ReturnSummary';
import { APP_VERSION } from './version';

/**
 * Dark "chip" shown in place of the simulator button while the simulator is
 * open. UI Kit buttons have no dark-blue appearance, so the active state is
 * drawn with a Box instead. It is not clickable on purpose: it is the current
 * tab. The background is a light/dark hex pair (navy in light mode, sky blue in
 * dark mode) so the inverse text always keeps a strong contrast.
 */
const activeSimulationTabStyle = xcss({
  backgroundColor: 'color.background.accent.blue.bolder',
  borderRadius: 'radius.small',
  paddingBlock: 'space.075',
  paddingInline: 'space.200',
  borderStyle: 'solid',
  borderWidth: 'border.width.selected',
  borderColor: 'color.border.accent.blue.subtle',
  boxShadow: 'elevation.shadow.raised',
});

/**
 * App shell: product header + a button-style section switcher.
 *
 * UI Kit's `Tab` does not accept `xcss`, so a native tab cannot be painted.
 * Buttons give the same behaviour and can be styled through `appearance`.
 *
 * The simulator is highlighted at all times so it never looks like a real
 * action: blue while closed, darker blue while open. The two real sections stay
 * neutral, with the open one merely outlined (`default`).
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

      <Inline alignInline="center" alignBlock="center" shouldWrap space="space.150">
        {/* What-if tool: blue when closed, dark grey while it is the open tab. */}
        {view === 'simulate' ? (
          <Box xcss={activeSimulationTabStyle}>
            <Inline space="space.075" alignBlock="center">
              <Icon
                glyph="lightbulb"
                label=""
                color="color.icon.inverse"
                size="small"
              />
              <Text color="color.text.inverse" weight="medium">
                Simulate (what-if)
              </Text>
            </Inline>
          </Box>
        ) : (
          <Button
            appearance="primary"
            iconBefore="lightbulb"
            onClick={() => setView('simulate')}
          >
            Simulate (what-if)
          </Button>
        )}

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
