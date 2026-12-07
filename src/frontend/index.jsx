import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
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
import TeamCalendar from './views/TeamCalendar';
import TeamRisk from './views/TeamRisk';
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
  const [teamworkIssueKeys, setTeamworkIssueKeys] = useState([]);
  /** Dates of the last simulated absence, so the graph shows the absences that overlap it. */
  const [teamworkWindow, setTeamworkWindow] = useState(null);

  /** Feeds the affected issue keys of a simulation into the Teamwork tab. */
  const handleSimulated = (response, range) => {
    setTeamworkWindow(range ?? null);
    setTeamworkIssueKeys((response?.affectedIssues ?? []).map((issue) => issue.key));
  };

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="end" shouldWrap space="space.200">
        <Stack space="space.050">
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
                  color={selected === 0 ? 'color.text.accent.teal.bolder' : 'color.text.accent.gray'}
                />
                <Text
                  color={
                    selected === 0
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
                  selected === 1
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
                    selected === 1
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
                  selected === 2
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
                    selected === 2
                      ? 'color.text.accent.green.bolder'
                      : 'color.text.accent.gray'
                  }
                />
                <Text
                  color={
                    selected === 2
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
          <Tab>
            <Box
              xcss={xcss({
                backgroundColor:
                  selected === 4
                    ? 'color.background.accent.red.subtler'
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
                  color={selected === 4 ? 'color.text.accent.red.bolder' : 'color.text.accent.gray'}
                />
                <Text
                  color={selected === 4 ? 'color.text.accent.red.bolder' : 'color.text.accent.gray'}
                  weight="medium"
                >
                  Team calendar
                </Text>
                <Lozenge appearance="new">who's away</Lozenge>
              </Inline>
            </Box>
          </Tab>
          <Tab>
            <Box
              xcss={xcss({
                backgroundColor:
                  selected === 5
                    ? 'color.background.accent.orange.subtler'
                    : 'color.background.accent.gray.subtlest',
                borderRadius: 'radius.small',
                paddingBlock: 'space.050',
                paddingInline: 'space.100',
              })}
            >
              <Inline space="space.075" alignBlock="center">
                <Icon
                  glyph="warning"
                  label=""
                  size="small"
                  color={selected === 5 ? 'color.text.accent.orange.bolder' : 'color.text.accent.gray'}
                />
                <Text
                  color={selected === 5 ? 'color.text.accent.orange.bolder' : 'color.text.accent.gray'}
                  weight="medium"
                >
                  Who's critical
                </Text>
                <Lozenge appearance="new">bus factor</Lozenge>
              </Inline>
            </Box>
          </Tab>
        </TabList>

        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <ReturnSummary isActive={selected === 0} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <SimulateForm readOnly onSimulated={handleSimulated} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <SimulateForm onSimulated={handleSimulated} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <TeamworkGraph
              initialIssueKeys={teamworkIssueKeys}
              absenceWindow={teamworkWindow}
              isActive={selected === 3}
            />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <TeamCalendar isActive={selected === 4} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
            <TeamRisk isActive={selected === 5} />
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