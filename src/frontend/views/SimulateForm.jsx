import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  DatePicker,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Pressable,
  ProgressBar,
  ProgressTracker,
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  UserPicker,
  xcss,
} from '@forge/react';
import HandoverPanel from './HandoverPanel';
import { rangesOverlap } from '../utils/overlap';

/* -------------------------------------------------------------------------- */
/*  Styles                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * UI Kit has no CSS: visual styling goes through `xcss()` on a <Box>.
 * Every value is an Atlassian design token, so the app follows Jira's
 * light/dark theme automatically.
 */
const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'radius.large',
  padding: 'space.250',
});

/** Same card, but it grows to share a row with its siblings. */
const flexCardStyle = (minWidth) =>
  xcss({
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderRadius: 'radius.large',
    padding: 'space.250',
    flexGrow: 1,
    minWidth,
  });

/** KPI card: a coloured top border tells which number is the alarming one. */
const kpiStyle = (borderColor) =>
  xcss({
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderRadius: 'radius.large',
    padding: 'space.200',
    flexGrow: 1,
    minWidth: '180px',
    borderTopStyle: 'solid',
    borderTopWidth: 'border.width.selected',
    borderTopColor: borderColor,
  });

/** Form fields inside the search card. */
const fieldStyle = (minWidth, grow) => xcss({ flexGrow: grow, minWidth });

/**
 * Frame around the read-only "Simulate (what-if)" tab: a different surface and
 * an accent border so it is obvious that this view changes nothing.
 */
const simulationFrameStyle = xcss({
  backgroundColor: 'color.background.accent.blue.subtlest',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border.accent.gray.subtle',
  borderRadius: 'radius.large',
  padding: 'space.250',
});

/**
 * Gold call-to-action used to jump to the Handover tab.
 *
 * UI Kit's <Button> only exposes Atlassian appearances (no gold), so this is
 * a <Pressable> with design tokens: soft gold surface (same family as the
 * "Next step" lozenge), dark gold text and a light gold border. Hover/pressed
 * use the matching yellow tokens, keeping the interaction state visible and
 * theme-safe.
 */
const goldButtonStyle = xcss({
  borderRadius: 'radius.medium',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border.accent.yellow.subtle',
  ':hover': {
    backgroundColor: 'color.background.accent.yellow.subtler.hovered',
  },
  ':active': {
    backgroundColor: 'color.background.accent.yellow.subtler.pressed',
  },
});

/* -------------------------------------------------------------------------- */
/*  Risk vocabulary                                                           */
/* -------------------------------------------------------------------------- */

const RISK_PANEL = { low: 'success', medium: 'warning', high: 'error' };
const RISK_LABEL = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };
const RISK_BORDER = {
  low: 'color.border.success',
  medium: 'color.border.warning',
  high: 'color.border.danger',
};

/* -------------------------------------------------------------------------- */
/*  Data helpers                                                              */
/* -------------------------------------------------------------------------- */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Calendar days of the absence, both ends included. */
const countDays = (from, to) =>
  Math.floor((Date.parse(to) - Date.parse(from)) / MS_PER_DAY) + 1;

/** "2026-11-23" -> "23/11/2026" (the contract always sends ISO dates). */
const toSpanishDate = (iso) => {
  if (!iso) {
    return 'No date';
  }
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
};

/** True when the due date is already in the past. */
const isOverdue = (iso) => Boolean(iso) && Date.parse(iso) < Date.now();

/**
 * Groups blocked issues by owning team, biggest team first.
 *
 * @param {import('../../types/contracts').BlockedIssue[]} issues
 */
const groupByTeam = (issues) => {
  const groups = new Map();
  for (const issue of issues) {
    const team = issue.team || 'No team';
    if (!groups.has(team)) {
      groups.set(team, []);
    }
    groups.get(team).push(issue);
  }
  return Array.from(groups, ([team, items]) => ({ team, issues: items })).sort(
    (a, b) => b.issues.length - a.issues.length
  );
};

/** Issue key as a link that opens the issue in Jira (same tab). */
const issueLink = (key) => <Link href={`/browse/${key}`}>{key}</Link>;

const headWith = (labels) => ({
  cells: labels.map((label) => ({ key: label.toLowerCase(), content: label })),
});

const AFFECTED_HEAD = headWith(['Issue', 'Summary', 'Status', 'Due date']);
const TEAM_BLOCKED_HEAD = headWith(['Issue', 'Summary', 'Blocked by']);

/** @param {import('../../types/contracts').AffectedIssue[]} issues */
const affectedRows = (issues) =>
  issues.map((issue) => ({
    key: issue.key,
    cells: [
      { key: 'key', content: issueLink(issue.key) },
      { key: 'summary', content: issue.summary },
      { key: 'status', content: <Lozenge>{issue.status}</Lozenge> },
      {
        key: 'dueDate',
        content: isOverdue(issue.dueDate) ? (
          <Lozenge appearance="removed">{toSpanishDate(issue.dueDate)}</Lozenge>
        ) : (
          toSpanishDate(issue.dueDate)
        ),
      },
    ],
  }));

/** @param {import('../../types/contracts').BlockedIssue[]} issues */
const teamBlockedRows = (issues) =>
  issues.map((issue) => ({
    key: issue.key,
    cells: [
      { key: 'key', content: issueLink(issue.key) },
      { key: 'summary', content: issue.summary },
      {
        key: 'blockedBy',
        content: (
          <Inline space="space.050" shouldWrap>
            {issue.blockedBy.map((key) => (
              <React.Fragment key={key}>{issueLink(key)}</React.Fragment>
            ))}
          </Inline>
        ),
      },
    ],
  }));

/* -------------------------------------------------------------------------- */
/*  Small presentational pieces                                               */
/* -------------------------------------------------------------------------- */

/** One big number with its caption. */
const Kpi = ({ value, label, borderColor }) => (
  <Box xcss={kpiStyle(borderColor)}>
    <Stack space="space.050">
      <Heading size="xlarge">{value}</Heading>
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
    </Stack>
  </Box>
);

/* -------------------------------------------------------------------------- */
/*  Main view                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Continuity main screen: pick a person and a date range, see what breaks and
 * hand the work over. All data comes from the `simulate` and `handover`
 * resolvers through `invoke()`.
 */
const SimulateForm = ({ readOnly = false, onSimulated }) => {
  // Two instances may be mounted at once (one per top-level tab), so every
  // id/name is prefixed to avoid duplicate DOM ids.
  const idPrefix = readOnly ? 'simulate' : 'plan';
  const [assignee, setAssignee] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  /** @type {[import('../../types/contracts').SimulateResponse | null, Function]} */
  const [result, setResult] = useState(null);
  // Dates of the simulation currently on screen (the form may change later).
  const [simulatedRange, setSimulatedRange] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // True once the handover finished: drives step 3 of the progress tracker.
  const [isHandedOver, setIsHandedOver] = useState(false);
  // True once a preview handover ran (read-only mode only).
  const [isPreviewed, setIsPreviewed] = useState(false);
  // Result of registering the absence after the handover: 'saved', an error
  // message, or '' while nothing happened yet.
  const [absenceStatus, setAbsenceStatus] = useState('');
  // Changing this number remounts the UserPicker, which is the only way to
  // empty it: UI Kit's UserPicker keeps its selection internally.
  const [formKey, setFormKey] = useState(0);
  // Which detail tab is open: 0 affected issues, 1 dependencies, 2 handover.
  const [activeResultTab, setActiveResultTab] = useState(0);

    // Registered absences, to warn about receivers who will also be away.
  const [absences, setAbsences] = useState([]);

  // Load them once when the screen opens. If it fails we simply show no
  // warnings: the handover itself does not depend on this list.
  /** Reads the registered absences (on open, and again before each analysis). */
  /** Reloads the registered absences and also returns them, for checks. */
  const loadAbsences = () =>
    invoke('listAbsences')
      .then((list) => {
        const absences = Array.isArray(list) ? list : [];
        setAbsences(absences);
        return absences;
      })
      .catch(() => {
        setAbsences([]);
        return [];
      });

  useEffect(() => {
    loadAbsences();
  }, []);

  const resetSimulation = () => {
    setResult(null);
    setSimulatedRange(null);
    setAbsenceStatus('');
    setError('');
    setAssignee('');
    setFrom('');
    setTo('');
    setIsHandedOver(false);
    setIsPreviewed(false);
    setActiveResultTab(0);
    setFormKey((key) => key + 1);
  };

  const handleSimulate = async () => {
    if (!assignee || !from || !to) {
      setError('Select a person and both dates.');
      return;
    }

    setError('');
    setResult(null);
    setIsHandedOver(false);
    setIsLoading(true);
    setActiveResultTab(0);

    try {
      // Refresh the absence list: someone may have registered one since the
      // screen was opened (e.g. in another tab).
      const latest = await loadAbsences();

      // Planning for real: one person cannot be away twice on the same day.
      // Checked here, before the handover, because the handover writes to
      // Jira and the absence is only registered after it.
      const clash = readOnly
        ? null
        : latest.find(
            (absence) =>
              absence.assignee === assignee && rangesOverlap(absence.from, absence.to, from, to)
          );
      if (clash) {
        setError(
          `${clash.assigneeName || 'This person'} is already away ${toSpanishDate(clash.from)} – ${toSpanishDate(clash.to)}. ` +
            'Pick other dates, or cancel that absence in Team calendar first.'
        );
        return;
      }

      const response = await invoke('simulate', { assignee, from, to });
      // Range first: the results render as soon as `result` is set, and the
      // The "days" card reads the range.
      // The person is stored too: the picker may change before the handover.
      setSimulatedRange({ from, to, assignee });
      setResult(response);
      // Feed the affected issue keys to the Teamwork graph tab so it can
      // build the graph over the issues that matter for this absence.
      onSimulated?.(response, { from, to });
    } catch (err) {
      setError(err?.message || 'Could not analyse this absence.');
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * After a confirmed handover the absence is real: register it so it shows up
   * in "Welcome back". A failure here never undoes the handover, it only shows
   * a warning.
   */
  const handleHandoverDone = async (response) => {
    if (readOnly) {
      setIsPreviewed(true);
      return;
    }
    setIsHandedOver(true);
    if (!simulatedRange) {
      return;
    }
    try {
      await invoke('registerAbsence', {
        assignee: simulatedRange.assignee,
        from: simulatedRange.from,
        to: simulatedRange.to,
        handoverPageUrl: response?.confluencePageUrl ?? '',
        handedOver: response?.reassigned ?? [],
      });
      setAbsenceStatus('saved');
    } catch (err) {
      setAbsenceStatus(err?.message || 'Could not register the absence.');
    }
  };

  /**
   * Registers the absence without a handover: for people with nothing to
   * hand over (or to save it before distributing the work). It still shows
   * up in the team calendar, clash warnings and Welcome back.
   */
  const handleRegisterOnly = async () => {
    if (!simulatedRange) {
      return;
    }
    try {
      await invoke('registerAbsence', {
        assignee: simulatedRange.assignee,
        from: simulatedRange.from,
        to: simulatedRange.to,
        handedOver: [],
      });
      setAbsenceStatus('saved');
    } catch (err) {
      setAbsenceStatus(err?.message || 'Could not register the absence.');
    }
  };

  /** Steps of the flow. Read-only mode adds a preview handover step. */
  const steps = readOnly
    ? [
        {
          id: 'simulate',
          label: 'Simulate',
          percentageComplete: result ? 100 : 0,
          status: result ? 'visited' : 'current',
        },
        {
          id: 'impact',
          label: 'Impact',
          percentageComplete: isPreviewed ? 100 : 0,
          status: !result ? 'unvisited' : isPreviewed ? 'visited' : 'current',
        },
        {
          id: 'handover',
          label: 'Handover (preview)',
          percentageComplete: 0,
          status: isPreviewed ? 'current' : 'unvisited',
        },
      ]
    : [
        {
          id: 'simulate',
          label: 'Absence',
          percentageComplete: result ? 100 : 0,
          status: result ? 'visited' : 'current',
        },
        {
          id: 'impact',
          label: 'Impact',
          percentageComplete: isHandedOver ? 100 : 0,
          status: !result ? 'unvisited' : isHandedOver ? 'visited' : 'current',
        },
        {
          id: 'handover',
          label: 'Handover',
          percentageComplete: 0,
          status: isHandedOver ? 'current' : 'unvisited',
        },
      ];

  const teams = result ? groupByTeam(result.blockedIssues) : [];
  const chartData = teams.map((group) => ({
    team: group.team,
    count: group.issues.length,
  }));
  const urgent = result ? result.affectedIssues.slice(0, 5) : [];
  // Biggest team count, used to scale the bars (at least 1 to avoid / 0).
  const maxTeamCount = Math.max(1, ...chartData.map((item) => item.count));
  // Defensive fallback: never read `.from` on null, even for one render.
  const range = simulatedRange ?? { from, to };

  // The real tab must never mention simulations: its wording always talks
  // about analysing and planning a real absence.
  const idleActionLabel = readOnly ? 'Simulate absence' : 'Analyse absence';
  const loadingActionLabel = readOnly ? 'Simulating…' : 'Analysing…';

  return (
    <Box xcss={readOnly ? simulationFrameStyle : undefined}>
    <Stack space="space.300">
      {readOnly ? (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance="new">Simulation only</Lozenge>
          <Text color="color.text.accent.blue.bolder" weight="bold">
            What-if analysis — nothing is written to Jira or Confluence.
          </Text>
        </Inline>
      ) : null}

      {/* ------------------------------ Header ------------------------------ */}
      {/* The product title and version live in the app shell (index.jsx). */}
      <Inline alignInline="end">
        <Box xcss={xcss({ minWidth: '320px' })}>
          <ProgressTracker items={steps} label="Handover progress" />
        </Box>
      </Inline>

      {/* ------------------------------- Form ------------------------------- */}
      <Box xcss={cardStyle}>
        <Inline space="space.200" alignBlock="end" shouldWrap>
          <Box xcss={fieldStyle('260px', 2)}>
            <UserPicker
              key={`${idPrefix}-assignee-${formKey}`}
              name={`${idPrefix}-assignee`}
              label="Absent person"
              placeholder="Search by name or email"
              isRequired
              onChange={(user) => setAssignee(user?.id ?? '')}
            />
          </Box>

          <Box xcss={fieldStyle('160px', 1)}>
            <Stack space="space.050">
              <Label labelFor={`${idPrefix}-absence-from`}>
                From
                <RequiredAsterisk />
              </Label>
              <DatePicker
                id={`${idPrefix}-absence-from`}
                name={`${idPrefix}-from`}
                value={from}
                placeholder="First day"
                dateFormat="DD/MM/YYYY"
                locale="en-GB"
                onChange={(value) => setFrom(value)}
              />
            </Stack>
          </Box>

          <Box xcss={fieldStyle('160px', 1)}>
            <Stack space="space.050">
              <Label labelFor={`${idPrefix}-absence-to`}>
                To
                <RequiredAsterisk />
              </Label>
              <DatePicker
                id={`${idPrefix}-absence-to`}
                name={`${idPrefix}-to`}
                value={to}
                placeholder="Last day"
                dateFormat="DD/MM/YYYY"
                locale="en-GB"
                minDate={from || undefined}
                onChange={(value) => setTo(value)}
              />
            </Stack>
          </Box>

          <Button appearance="primary" onClick={handleSimulate} isDisabled={isLoading}>
            {isLoading ? loadingActionLabel : idleActionLabel}
          </Button>
        </Inline>
      </Box>

      {error ? (
        <SectionMessage
          appearance="error"
          title={readOnly ? 'Could not simulate' : 'Could not analyse the absence'}
        >
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <Inline alignInline="center">
          <Spinner
            size="large"
            label={readOnly ? 'Running the simulation' : 'Analysing the impact'}
          />
        </Inline>
      ) : null}

      {/* --------------------------- Empty state --------------------------- */}
      {!result && !isLoading ? (
        <Box xcss={cardStyle}>
          <EmptyState
            header={readOnly ? 'What happens if someone is away?' : "Plan someone's absence"}
            description={
              readOnly
                ? 'Pick a person and the dates of their absence. Continuity will tell you which work is left without an owner, which teams get blocked, and help you hand it over in one click.'
                : 'Pick a person and the dates of their absence. Continuity will show the work left without an owner and the teams that get blocked, then let you hand it all over in one click and register the absence.'
            }
            width="wide"
          />
        </Box>
      ) : null}

      {/* ----------------------------- Results ----------------------------- */}
      {result ? (
        <Stack space="space.300">
          {/* Risk banner with the LLM explanation. */}
          <SectionMessage
            appearance={RISK_PANEL[result.riskLevel] ?? 'information'}
            title={RISK_LABEL[result.riskLevel] ?? result.riskLevel}
          >
            <Stack space="space.100">
              <Inline>
                <Lozenge appearance="new">Continuity AI analysis</Lozenge>
              </Inline>
              <Text>{result.explanation}</Text>
              {/*
                Register the absence right here, without scrolling down: useful
                when there is little or nothing to hand over (e.g. low risk).
                Once saved, the button turns into a confirmation badge.
              */}
              {!readOnly ? (
                <Inline space="space.100" alignBlock="center">
                  {absenceStatus === 'saved' ? (
                    <Lozenge appearance="success">Absence registered</Lozenge>
                  ) : (
                    // UI Kit buttons can't be styled directly, so a white box
                    // behind the (semi-transparent) default button makes it
                    // stand out on the coloured risk banner.
                    <Box
                      xcss={xcss({
                        backgroundColor: 'elevation.surface',
                        borderRadius: 'radius.small',
                        boxShadow: 'elevation.shadow.raised',
                      })}
                    >
                      <Button appearance="default" onClick={handleRegisterOnly}>
                        Register absence only
                      </Button>
                    </Box>
                  )}
                </Inline>
              ) : null}
            </Stack>
          </SectionMessage>

          {/* KPI row. */}
          <Inline space="space.200" shouldWrap>
            <Kpi
              value={String(result.affectedIssues.length)}
              label="Issues without owner"
              borderColor={RISK_BORDER[result.riskLevel] ?? 'color.border.bold'}
            />
            <Kpi
              value={String(result.blockedIssues.length)}
              label="Cross-team blocks"
              borderColor="color.border.warning"
            />
            <Kpi
              value={String(teams.length)}
              label="Affected teams"
              borderColor="color.border.brand"
            />
            <Kpi
              value={`${countDays(range.from, range.to)} days`}
              label={`${toSpanishDate(range.from)} – ${toSpanishDate(range.to)}`}
              borderColor="color.border.bold"
            />
          </Inline>

          {/* Chart + most urgent issues. */}
          <Inline space="space.200" shouldWrap>
            <Box xcss={flexCardStyle('320px')}>
              <Stack space="space.150">
                <Heading size="small">Blocks by team</Heading>
                {chartData.length > 0 ? (
                  // One bar per team, scaled to the most blocked team (= 100%).
                  chartData.map((item) => (
                    <Inline key={item.team} space="space.150" alignBlock="center" grow="fill">
                      <Box xcss={xcss({ width: '64px' })}>
                        <Text weight="bold">{item.team}</Text>
                      </Box>
                      <Box xcss={xcss({ flexGrow: 1 })}>
                        <ProgressBar
                          value={item.count / maxTeamCount}
                          ariaLabel={`Blocks by team ${item.team}`}
                        />
                      </Box>
                      <Box xcss={xcss({ width: '32px' })}>
                        <Text weight="bold" align="end">{String(item.count)}</Text>
                      </Box>
                    </Inline>
                  ))
                ) : (
                  <Text color="color.text.subtle">
                    This absence does not block other teams' work.
                  </Text>
                )}
              </Stack>
            </Box>

            <Box xcss={flexCardStyle('380px')}>
              <Stack space="space.150">
                <Heading size="small">Most urgent</Heading>
                {urgent.length > 0 ? (
                  urgent.map((issue) => (
                    <Inline key={issue.key} space="space.150" alignBlock="center" spread="space-between">
                      <Inline space="space.100" alignBlock="center">
                        {issueLink(issue.key)}
                        <Text maxLines={1}>{issue.summary}</Text>
                      </Inline>
                      <Lozenge appearance={isOverdue(issue.dueDate) ? 'removed' : 'default'}>
                        {toSpanishDate(issue.dueDate)}
                      </Lozenge>
                    </Inline>
                  ))
                ) : (
                  <Text color="color.text.subtle">No open issues to hand over.</Text>
                )}
              </Stack>
            </Box>
          </Inline>

          {/* Detail in tabs instead of one very long page. */}
          <Box xcss={cardStyle}>
            {/* UI Kit only accepts a plain string as a Tab label, so the tab
                itself cannot be styled. This gold call-to-action sits above
                the tab list and jumps straight to Handover: it stays visible
                while the user is on the read-only tabs and disappears once
                Handover is already open. */}
            {activeResultTab !== 2 && (
              <Box xcss={xcss({ paddingBottom: 'space.150' })}>
                <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
                  <Inline space="space.075" alignBlock="center">
                    <Lozenge appearance="accent-yellow" isBold>
                      Next step
                    </Lozenge>
                    <Text size="small" color="color.text.subtle">
                      Distribute the work in Handover
                    </Text>
                  </Inline>
                  <Pressable
                    onClick={() => setActiveResultTab(2)}
                    backgroundColor="color.background.accent.yellow.subtler"
                    paddingBlock="space.100"
                    paddingInline="space.200"
                    xcss={goldButtonStyle}
                  >
                    <Text color="color.text.accent.yellow.bolder" weight="bold">
                      Open Handover →
                    </Text>
                  </Pressable>
                </Inline>
              </Box>
            )}
            <Tabs
              id={`${idPrefix}-results`}
              selected={activeResultTab}
              onChange={(index) => setActiveResultTab(index)}
            >
              <TabList>
                <Tab>{`Affected issues (${result.affectedIssues.length})`}</Tab>
                <Tab>{`Dependencies (${result.blockedIssues.length})`}</Tab>
                <Tab>Handover</Tab>
              </TabList>

              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                  {result.affectedIssues.length === 0 ? (
                    <Text>This person has no open issues assigned.</Text>
                  ) : (
                    <DynamicTable
                      head={AFFECTED_HEAD}
                      rows={affectedRows(result.affectedIssues)}
                      rowsPerPage={10}
                      isFixedSize
                    />
                  )}
                </Box>
              </TabPanel>

              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                  {teams.length === 0 ? (
                    <Text>No cross-team dependencies blocked.</Text>
                  ) : (
                    <Stack space="space.300">
                      {teams.map((group) => (
                        <Stack key={group.team} space="space.100">
                          <Inline space="space.100" alignBlock="center">
                            <Heading size="xsmall">{`Team ${group.team}`}</Heading>
                            <Lozenge appearance="inprogress">{String(group.issues.length)}</Lozenge>
                          </Inline>
                          <DynamicTable
                            head={TEAM_BLOCKED_HEAD}
                            rows={teamBlockedRows(group.issues)}
                            rowsPerPage={5}
                            isFixedSize
                          />
                        </Stack>
                      ))}
                    </Stack>
                  )}
                </Box>
              </TabPanel>

              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                  {result.affectedIssues.length > 0 ? (
                    // `key` changes with every simulation so the panel starts empty.
                    <HandoverPanel
                      key={result.explanation}
                      issues={result.affectedIssues}
                      absentAssignee={simulatedRange?.assignee ?? assignee}
                      absences={absences}
                      absenceRange={simulatedRange}
                      preview={readOnly}
                      onComplete={handleHandoverDone}
                    />
                  ) : (
                    <Text>Nothing to hand over.</Text>
                  )}
                </Box>
              </TabPanel>
            </Tabs>
          </Box>

          {!readOnly && absenceStatus === 'saved' ? (
            <SectionMessage appearance="success" title="Absence registered">
              <Text>
                It now appears in the Welcome back tab, ready for the day this person returns.
              </Text>
            </SectionMessage>
          ) : null}
          {!readOnly && absenceStatus && absenceStatus !== 'saved' ? (
            <SectionMessage appearance="warning" title="Absence not registered">
              <Text>{absenceStatus}</Text>
            </SectionMessage>
          ) : null}

          {/* Action row: both buttons side by side. */}
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Button appearance="default" onClick={resetSimulation}>
              {readOnly ? 'Simulate another absence' : 'Plan another absence'}
            </Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
    </Box>
  );
};

export default SimulateForm;
