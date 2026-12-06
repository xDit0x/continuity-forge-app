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
 * Every tab is rendered as its own pill. The unselected state uses a neutral
 * gray so the four tabs do not fight visually; the selected one keeps a soft
 * accent tint of its own hue. The pill content pairs a native UI Kit icon with
 * the label and a small lozenge badge.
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
                  selected === 2
                    ? 'color.background.accent.teal.subtler'
                    : 'color.background.accent.gray.subtlest',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  glyph="undo"
                  label=""
                  size="small"
                  color={selected === 2 ? 'color.text.accent.teal.bolder' : 'color.text.accent.gray'}
                />
                <Text
                  color={
                    selected === 2
                      ? 'color.text.accent.teal.bolder'
                      : 'color.text.accent.gray'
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
                  selected === 0
                    ? 'color.background.accent.blue.subtler'
                    : 'color.background.accent.gray.subtlest',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Text
                  color={
                    selected === 0
                      ? 'color.text.accent.blue.bolder'
                      : 'color.text.accent.gray'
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
                    ? 'color.background.accent.green.subtler'
                    : 'color.background.accent.gray.subtlest',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  glyph="calendar"
                  label=""
                  size="small"
                  color={
                    selected === 1
                      ? 'color.text.accent.green.bolder'
                      : 'color.text.accent.gray'
                  }
                />
                <Text
                  color={
                    selected === 1
                      ? 'color.text.accent.green.bolder'
                      : 'color.text.accent.gray'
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
                    ? 'color.background.accent.teal.subtler'
                    : 'color.background.accent.gray.subtlest',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  glyph="undo"
                  label=""
                  size="small"
                  color={selected === 2 ? 'color.text.accent.teal.bolder' : 'color.text.accent.gray'}
                />
                <Text
                  color={
                    selected === 2
                      ? 'color.text.accent.teal.bolder'
                      : 'color.text.accent.gray'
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
                    ? 'color.background.accent.yellow.subtler'
                    : 'color.background.accent.gray.subtlest',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  glyph="teams"
                  label=""
                  size="small"
                  color={
                    selected === 3
                      ? 'color.text.accent.yellow.bolder'
                      : 'color.text.accent.gray'
                  }
                />
                <Text
                  color={
                    selected === 3
                      ? 'color.text.accent.yellow.bolder'
                      : 'color.text.accent.gray'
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
            <ReturnSummary />
          </Box>
        </TabPanel>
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