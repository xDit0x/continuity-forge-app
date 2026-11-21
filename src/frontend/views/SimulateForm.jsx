import React, { useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Button,
  DatePicker,
  DynamicTable,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  UserPicker,
  Label,
  RequiredAsterisk,
} from '@forge/react';
import HandoverPanel from './HandoverPanel';

/**
 * Visual mapping for the contract risk levels.
 *
 * UI Kit lozenges only accept a fixed set of appearances, so we translate:
 * low -> success (green), medium -> moved (yellow), high -> removed (red).
 */
const RISK_APPEARANCE = {
  low: 'success',
  medium: 'moved',
  high: 'removed',
};

/**
 * SectionMessage appearance for the explanation panel, per risk level.
 * Same traffic-light idea as the lozenge, but for a whole block.
 */
const RISK_PANEL = {
  low: 'success',
  medium: 'warning',
  high: 'error',
};

const RISK_LABEL = {
  low: 'Riesgo bajo',
  medium: 'Riesgo medio',
  high: 'Riesgo alto',
};

/**
 * Builds the DynamicTable head descriptor.
 *
 * UI Kit has no `Table` component: it must be `DynamicTable`, and both the head
 * and every row need `cells` with a stable `key`.
 *
 * @param {string[]} labels Column headers.
 * @returns {{ cells: { key: string, content: string }[] }} Head descriptor.
 */
const headWith = (labels) => ({
  cells: labels.map((label) => ({
    key: label.toLowerCase(),
    content: label,
  })),
});

const AFFECTED_HEAD = headWith(['Issue', 'Resumen', 'Estado', 'Vencimiento']);
/** Blocked issues are grouped by team, so the team column is not repeated. */
const TEAM_BLOCKED_HEAD = headWith(['Issue', 'Resumen', 'Bloqueado por']);

/**
 * Groups blocked issues by owning team, biggest team first.
 *
 * @param {import('../../types/contracts').BlockedIssue[]} issues
 * @returns {{ team: string, issues: import('../../types/contracts').BlockedIssue[] }[]}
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

/**
 * Rows for one team table (no team column).
 *
 * @param {import('../../types/contracts').BlockedIssue[]} issues
 */
const teamBlockedRows = (issues) =>
  issues.map((issue) => ({
    key: issue.key,
    cells: [
      { key: 'key', content: issue.key },
      { key: 'summary', content: issue.summary },
      { key: 'blockedBy', content: issue.blockedBy.join(', ') },
    ],
  }));


/**
 * Builds the DynamicTable rows for the affected issues.
 *
 * @param {import('../../types/contracts').AffectedIssue[]} issues
 */
const affectedRows = (issues) =>
  issues.map((issue) => ({
    key: issue.key,
    cells: [
      { key: 'key', content: issue.key },
      { key: 'summary', content: issue.summary },
      { key: 'status', content: issue.status },
      { key: 'dueDate', content: issue.dueDate || 'Sin fecha' },
    ],
  }));

/**
 * Week 1 UI: pick a person and a date range, then ask the resolver what breaks.
 *
 * All data comes from the `simulate` resolver through `invoke()`. This component
 * is intentionally self-contained so it can be dropped into the existing
 * global page without touching any other view.
 */
const SimulateForm = () => {
  const [assignee, setAssignee] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  /** @type {[import('../../types/contracts').SimulateResponse | null, Function]} */
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSimulate = async () => {
    if (!assignee || !from || !to) {
      setError('Selecciona una persona y las dos fechas.');
      return;
    }

    setError('');
    setResult(null);
    setIsLoading(true);

    try {
      const response = await invoke('simulate', { assignee, from, to });
      setResult(response);
    } catch (err) {
      // The resolver rejects with a plain message, which is what we show.
      setError(err?.message || 'No se pudo completar la simulación.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Stack space="space.300">
      <Heading size="medium">Simular ausencia</Heading>
      <Text>
        Elige quién se ausenta y el rango de fechas. Verás qué issues se quedan
        sin responsable y qué dependencias cross-team se bloquean.
      </Text>

      <UserPicker
        name="assignee"
        label="Persona ausente"
        placeholder="Busca por nombre o email"
        isRequired
        onChange={(user) => setAssignee(user?.id ?? '')}
      />

            <Stack space="space.050">
        <Label labelFor="absence-from">
          Desde
          <RequiredAsterisk />
        </Label>
        <DatePicker
          id="absence-from"
          name="from"
          value={from}
          placeholder="Primer día de ausencia"
          dateFormat="DD/MM/YYYY"
          locale="es-ES"
          onChange={(value) => setFrom(value)}
        />
      </Stack>

      <Stack space="space.050">
        <Label labelFor="absence-to">
          Hasta
          <RequiredAsterisk />
        </Label>
        <DatePicker
          id="absence-to"
          name="to"
          value={to}
          placeholder="Último día de ausencia"
          dateFormat="DD/MM/YYYY"
          locale="es-ES"
          minDate={from || undefined}
          onChange={(value) => setTo(value)}
        />
      </Stack>

      <Button
        appearance="primary"
        onClick={handleSimulate}
        isDisabled={isLoading}
      >
        {isLoading ? 'Simulando…' : 'Simular ausencia'}
      </Button>

      {isLoading ? <Spinner size="medium" /> : null}

      {error ? (
        <SectionMessage appearance="error" title="No se pudo simular">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {result ? (
        <Stack space="space.200">
          {/*
            Summary panel: the colour carries the risk, the lozenges give the
            three numbers at a glance and the text is the LLM explanation.
          */}
          <SectionMessage
            appearance={RISK_PANEL[result.riskLevel] ?? 'information'}
            title={RISK_LABEL[result.riskLevel] ?? result.riskLevel}
          >
            <Stack space="space.150">
              <Inline space="space.100" shouldWrap>
                <Lozenge appearance={RISK_APPEARANCE[result.riskLevel] ?? 'default'}>
                  {`${result.affectedIssues.length} sin responsable`}
                </Lozenge>
                <Lozenge appearance="default">
                  {`${result.blockedIssues.length} bloqueos cross-team`}
                </Lozenge>
                <Lozenge appearance="default">
                  {`${groupByTeam(result.blockedIssues).length} equipo(s) afectado(s)`}
                </Lozenge>
              </Inline>
              <Text>{result.explanation}</Text>
            </Stack>
          </SectionMessage>

          {result.affectedIssues.length === 0 ? (
            <SectionMessage appearance="information" title="Sin issues afectados">
              <Text>
                Esta persona no tiene issues abiertos asignados. No hay nada que
                traspasar.
              </Text>
            </SectionMessage>
          ) : (
            <>
              <Heading size="small">
                Issues sin responsable ({result.affectedIssues.length})
              </Heading>
              <DynamicTable
                head={AFFECTED_HEAD}
                rows={affectedRows(result.affectedIssues)}
                rowsPerPage={10}
                isFixedSize
              />
            </>
          )}

          {result.blockedIssues.length > 0 ? (
            <>
              <Heading size="small">
                Dependencias bloqueadas ({result.blockedIssues.length})
              </Heading>
              {groupByTeam(result.blockedIssues).map((group) => (
                <Stack key={group.team} space="space.050">
                  <Heading size="xsmall">
                    {`Equipo ${group.team} (${group.issues.length})`}
                  </Heading>
                  <DynamicTable
                    head={TEAM_BLOCKED_HEAD}
                    rows={teamBlockedRows(group.issues)}
                    rowsPerPage={5}
                    isFixedSize
                  />
                </Stack>
              ))}
            </>
          ) : null}

          {result.affectedIssues.length > 0 ? (
            // `key` changes with every simulation so the panel starts with a
            // fresh pre-selection instead of the previous run's issue keys.
            <HandoverPanel
              key={result.explanation}
              issues={result.affectedIssues}
            />
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
};

export default SimulateForm;
