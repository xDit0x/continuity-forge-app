import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Heading,
  Icon,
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
 * Every tab is rendered as its own colored "pill" so the four screens are easy
 * to tell apart at a glance, even when only the label is compared:
 * - Simulate (what-if) -> blue;
 * - Plan absence      -> green;
 * - Welcome back      -> teal;
 * - Teamwork graph   -> gold.
 * The shade changes with the selection: the stronger accent colour while the
 * tab is open, the softer one while closed. The pill content pairs a native
 * UI Kit icon with the label and a small lozenge badge.
 */
const App = () => {
  const [selected, setSelected] = useState(0);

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
                backgroundColor:
                  selected === 0
                    ? 'color.background.accent.blue.bolder'
                    : 'color.background.accent.blue.subtle',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Text
                  color={
                    selected === 0
                      ? 'color.text.inverse'
                      : 'color.text.accent.blue.bolder'
                  }
                  weight="medium"
                >
                  Simulate
                </Text>
                <Lozenge appearance="new">what-if</Lozenge>
              </Inline>
            </Box>
          </Tab>
          <Tab>
            <Box
              xcss={xcss({
                backgroundColor:
                  selected === 1
                    ? 'color.background.accent.green.bolder'
                    : 'color.background.accent.green.subtle',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  icon="calendar"
                  label=""
                  size="small"
                  color={
                    selected === 1
                      ? 'color.text.inverse'
                      : 'color.text.accent.green.bolder'
                  }
                />
                <Text
                  color={
                    selected === 1
                      ? 'color.text.inverse'
                      : 'color.text.accent.green.bolder'
                  }
                  weight="medium"
                >
                  Plan absence
                </Text>
                <Lozenge appearance="new">plan</Lozenge>
              </Inline>
            </Box>
          </Tab>
          <Tab>
            <Box
              xcss={xcss({
                backgroundColor:
                  selected === 2
                    ? 'color.background.accent.teal.bolder'
                    : 'color.background.accent.teal.subtle',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  icon="undo"
                  label=""
                  size="small"
                  color={selected === 2 ? 'color.text.inverse' : 'color.text.accent.teal.bolder'}
                />
                <Text
                  color={
                    selected === 2
                      ? 'color.text.inverse'
                      : 'color.text.accent.teal.bolder'
                  }
                  weight="medium"
                >
                  Welcome back
                </Text>
                <Lozenge appearance="new">return</Lozenge>
              </Inline>
            </Box>
          </Tab>
          <Tab>
            <Box
              xcss={xcss({
                backgroundColor:
                  selected === 3
                    ? 'color.background.accent.yellow.bolder'
                    : 'color.background.accent.yellow.subtler',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  icon="people"
                  label=""
                  size="small"
                  color={
                    selected === 3
                      ? 'color.text.inverse'
                      : 'color.text.accent.yellow.bolder'
                  }
                />
                <Text
                  color={
                    selected === 3
                      ? 'color.text.inverse'
                      : 'color.text.accent.yellow.bolder'
                  }
                  weight="medium"
                >
                  Teamwork graph
                </Text>
                <Lozenge appearance="new">graph</Lozenge>
              </Inline>
            </Box>
          </Tab>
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