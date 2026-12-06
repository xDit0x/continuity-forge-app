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
import TeamworkGraph from './views/TeamworkGraph';
import { APP_VERSION } from './version';

/**
 * App shell: product header + native tabs.
 *
 * The Simulate tab keeps a blue "pill" so it never looks like a real action.
 * Its shade changes with the selection: a lighter blue while closed and a
 * darker blue while it is the open tab (the darkest blue token Forge exposes
 * in light mode). Native tabs still provide the underline/bold selected cue.
 */
const App = () => {
  const [selected, setSelected] = useState(0);
  const simulateBg =
    selected === 0
      ? 'color.background.accent.blue.bolder'
      : 'color.background.accent.blue.subtle';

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

      <Tabs
        id="continuity-tabs"
        selected={selected}
        onChange={(index) => setSelected(index)}
      >
        <TabList>
          <Tab>
            <Box
              xcss={xcss({
                backgroundColor: simulateBg,
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Text color="color.text.inverse" weight="medium">
                  Simulate
                </Text>
                <Lozenge appearance="new">what-if</Lozenge>
              </Inline>
            </Box>
          </Tab>
          <Tab>Plan absence</Tab>
          <Tab>Welcome back</Tab>
          <Tab>Teamwork graph</Tab>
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
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <TeamworkGraph />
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