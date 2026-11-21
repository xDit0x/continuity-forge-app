import React, { useState } from 'react';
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
import { APP_VERSION } from '../version';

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

/* -------------------------------------------------------------------------- */
/*  Risk vocabulary                                                           */
/* -------------------------------------------------------------------------- */

const RISK_PANEL = { low: 'success', medium: 'warning', high: 'error' };
const RISK_LABEL = { low: 'Riesgo bajo', medium: 'Riesgo medio', high: 'Riesgo alto' };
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
    return 'Sin fecha';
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
    const team = issue.team || 'Sin equipo';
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

const AFFECTED_HEAD = headWith(['Issue', 'Resumen', 'Estado', 'Vencimiento']);
const TEAM_BLOCKED_HEAD = headWith(['Issue', 'Resumen', 'Bloqueado por']);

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
const SimulateForm = () => {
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
  // Changing this number remounts the UserPicker, which is the only way to
  // empty it: UI Kit's UserPicker keeps its selection internally.
  const [formKey, setFormKey] = useState(0);

  const resetSimulation = () => {
    setResult(null);
    setSimulatedRange(null);
    setError('');
    setAssignee('');
    setFrom('');
    setTo('');
    setIsHandedOver(false);
    setFormKey((key) => key + 1);
  };

  const handleSimulate = async () => {
    if (!assignee || !from || !to) {
      setError('Selecciona una persona y las dos fechas.');
      return;
    }

    setError('');
    setResult(null);
    setIsHandedOver(false);
    setIsLoading(true);

    try {
      const response = await invoke('simulate', { assignee, from, to });
      // Range first: the results render as soon as `result` is set, and the
      // "días" card reads the range.
      setSimulatedRange({ from, to });
      setResult(response);
    } catch (err) {
      setError(err?.message || 'No se pudo completar la simulación.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Steps of the flow: Simular -> Impacto -> Traspaso. */
  const steps = [
    {
      id: 'simulate',
      label: 'Simular',
      percentageComplete: result ? 100 : 0,
      status: result ? 'visited' : 'current',
    },
    {
      id: 'impact',
      label: 'Impacto',
      percentageComplete: isHandedOver ? 100 : 0,
      status: !result ? 'unvisited' : isHandedOver ? 'visited' : 'current',
    },
    {
      id: 'handover',
      label: 'Traspaso',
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

  return (
    <Stack space="space.300">
      {/* ------------------------------ Header ------------------------------ */}
      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.200">
        <Stack space="space.050">
          <Heading size="large">Continuity</Heading>
          <Text color="color.text.subtle">Que nada se pare cuando alguien se va</Text>
        </Stack>
        <Stack space="space.050">
          <Box xcss={xcss({ minWidth: '320px' })}>
            <ProgressTracker items={steps} label="Progreso del traspaso" />
          </Box>
          <Text size="small" color="color.text.subtle" align="end">
            v{APP_VERSION}
          </Text>
        </Stack>
      </Inline>

      {/* ------------------------------- Form ------------------------------- */}
      <Box xcss={cardStyle}>
        <Inline space="space.200" alignBlock="end" shouldWrap>
          <Box xcss={fieldStyle('260px', 2)}>
            <UserPicker
              key={`assignee-${formKey}`}
              name="assignee"
              label="Persona ausente"
              placeholder="Busca por nombre o email"
              isRequired
              onChange={(user) => setAssignee(user?.id ?? '')}
            />
          </Box>

          <Box xcss={fieldStyle('160px', 1)}>
            <Stack space="space.050">
              <Label labelFor="absence-from">
                Desde
                <RequiredAsterisk />
              </Label>
              <DatePicker
                id="absence-from"
                name="from"
                value={from}
                placeholder="Primer día"
                dateFormat="DD/MM/YYYY"
                locale="es-ES"
                onChange={(value) => setFrom(value)}
              />
            </Stack>
          </Box>

          <Box xcss={fieldStyle('160px', 1)}>
            <Stack space="space.050">
              <Label labelFor="absence-to">
                Hasta
                <RequiredAsterisk />
              </Label>
              <DatePicker
                id="absence-to"
                name="to"
                value={to}
                placeholder="Último día"
                dateFormat="DD/MM/YYYY"
                locale="es-ES"
                minDate={from || undefined}
                onChange={(value) => setTo(value)}
              />
            </Stack>
          </Box>

          <Button appearance="primary" onClick={handleSimulate} isDisabled={isLoading}>
            {isLoading ? 'Simulando…' : 'Simular ausencia'}
          </Button>
        </Inline>
      </Box>

      {error ? (
        <SectionMessage appearance="error" title="No se pudo simular">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <Inline alignInline="center">
          <Spinner size="large" label="Analizando el impacto" />
        </Inline>
      ) : null}

      {/* --------------------------- Empty state --------------------------- */}
      {!result && !isLoading ? (
        <Box xcss={cardStyle}>
          <EmptyState
            header="¿Qué pasa si alguien se va?"
            description="Elige a una persona y las fechas de su ausencia. Continuity te dirá qué trabajo se queda sin responsable, qué equipos se bloquean y te ayudará a traspasarlo en un clic."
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
                <Lozenge appearance="new">Análisis Continuity AI</Lozenge>
              </Inline>
              <Text>{result.explanation}</Text>
            </Stack>
          </SectionMessage>

          {/* KPI row. */}
          <Inline space="space.200" shouldWrap>
            <Kpi
              value={String(result.affectedIssues.length)}
              label="Issues sin responsable"
              borderColor={RISK_BORDER[result.riskLevel] ?? 'color.border.bold'}
            />
            <Kpi
              value={String(result.blockedIssues.length)}
              label="Bloqueos cross-team"
              borderColor="color.border.warning"
            />
            <Kpi
              value={String(teams.length)}
              label="Equipos afectados"
              borderColor="color.border.brand"
            />
            <Kpi
              value={`${countDays(range.from, range.to)} días`}
              label={`${toSpanishDate(range.from)} – ${toSpanishDate(range.to)}`}
              borderColor="color.border.bold"
            />
          </Inline>

          {/* Chart + most urgent issues. */}
          <Inline space="space.200" shouldWrap>
            <Box xcss={flexCardStyle('320px')}>
              <Stack space="space.150">
                <Heading size="small">Bloqueos por equipo</Heading>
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
                          ariaLabel={`Bloqueos del equipo ${item.team}`}
                        />
                      </Box>
                      <Box xcss={xcss({ width: '32px' })}>
                        <Text weight="bold" align="end">{String(item.count)}</Text>
                      </Box>
                    </Inline>
                  ))
                ) : (
                  <Text color="color.text.subtle">
                    Esta ausencia no bloquea trabajo de otros equipos.
                  </Text>
                )}
              </Stack>
            </Box>

            <Box xcss={flexCardStyle('380px')}>
              <Stack space="space.150">
                <Heading size="small">Lo más urgente</Heading>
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
                  <Text color="color.text.subtle">No hay issues abiertas que traspasar.</Text>
                )}
              </Stack>
            </Box>
          </Inline>

          {/* Detail in tabs instead of one very long page. */}
          <Box xcss={cardStyle}>
            <Tabs id="continuity-results">
              <TabList>
                <Tab>{`Issues afectadas (${result.affectedIssues.length})`}</Tab>
                <Tab>{`Dependencias (${result.blockedIssues.length})`}</Tab>
                <Tab>Traspaso</Tab>
              </TabList>

              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                  {result.affectedIssues.length === 0 ? (
                    <Text>Esta persona no tiene issues abiertas asignadas.</Text>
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
                    <Text>No hay dependencias cross-team bloqueadas.</Text>
                  ) : (
                    <Stack space="space.300">
                      {teams.map((group) => (
                        <Stack key={group.team} space="space.100">
                          <Inline space="space.100" alignBlock="center">
                            <Heading size="xsmall">{`Equipo ${group.team}`}</Heading>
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
                      onComplete={() => setIsHandedOver(true)}
                    />
                  ) : (
                    <Text>No hay nada que traspasar.</Text>
                  )}
                </Box>
              </TabPanel>
            </Tabs>
          </Box>

          <Inline>
            <Button appearance="default" onClick={resetSimulation}>
              Simular otra ausencia
            </Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
};

export default SimulateForm;
