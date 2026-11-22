import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Heading,
  Inline,
  Lozenge,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  xcss,
} from '@forge/react';
import SimulateForm from './views/SimulateForm';
import ReturnSummary from './views/ReturnSummary';
import { APP_VERSION } from './version';

/**
 * App shell: product header + native tabs.
 *
 * Native tabs give a reliable, visible "selected" state (underline + bold
 * label) for free, which the button-based bar never managed to show. The
 * simulator stays visually distinct through its own blue frame and the
 * "Simulation only" banner rendered inside SimulateForm, plus a Lozenge in
 * its tab label. The two real flows keep plain labels.
 */
const App = () => {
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

      <Tabs id="continuity-tabs">
        <TabList>
          <Tab>
            <Inline space="space.075" alignBlock="center">
              <Text>Simulate</Text>
              <Lozenge appearance="new">what-if</Lozenge>
            </Inline>
          </Tab>
          <Tab>Plan absence</Tab>
          <Tab>Welcome back</Tab>
        </TabList>

        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <SimulateForm readOnly />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <SimulateForm />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <ReturnSummary />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);