import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  Checkbox,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  User,
  xcss,
} from '@forge/react';
import { plural } from '../utils/text';

/* -------------------------------------------------------------------------- */
/*  Styles (same tokens as SimulateForm so both tabs look like one product)   */
/* -------------------------------------------------------------------------- */

const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'radius.large',
  padding: 'space.250',
});

const flexCardStyle = (minWidth) =>
  xcss({
    backgroundColor: 'elevation.surface.raised',
    boxShadow: 'elevation.shadow.raised',
    borderRadius: 'radius.large',
    padding: 'space.250',
    flexGrow: 1,
    minWidth,
  });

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


/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

/** "2026-11-23" -> "23/11/2026". The contract always sends ISO dates. */
const formatDate = (iso) => {
  if (!iso) {
    return 'No date';
  }
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
};

const isOverdue = (iso) => Boolean(iso) && Date.parse(iso) < Date.now();

/** Today as "YYYY-MM-DD" in the user's local timezone. */
const todayIso = () => {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};

/** Day after an ISO date, i.e. the first day back at work. */
const dayAfter = (iso) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

/**
 * Where the person is right now, relative to a registered absence.
 *
 * @param {import('../../types/contracts').AbsenceRecord} absence
 */
const absenceStatus = (absence) => {
  const today = todayIso();
  if (today < absence.from) {
    return { label: `leaves ${formatDate(absence.from)}`, appearance: 'default' };
  }
  if (today <= absence.to) {
    return { label: `away until ${formatDate(absence.to)}`, appearance: 'moved' };
  }
  return { label: `back since ${formatDate(dayAfter(absence.to))}`, appearance: 'success' };
};


/**
 * Banner title for the summary, depending on where the person is today.
 * Same three cases as `absenceStatus`, so badge and title never disagree.
 */
const summaryTitle = (absence) => {
  const today = todayIso();
  if (today < absence.from) {
    return `${absence.assigneeName} has not left yet. Here is what will be waiting`;
  }
  if (today <= absence.to) {
    return `${absence.assigneeName} is still away. Here is what happened so far`;
  }
  return `Welcome back, ${absence.assigneeName}! Here is what you missed`;
};

/**
 * Labels of the KPI cards and lists, worded for where the absence stands
 * today (same three cases as `absenceStatus`).
 */
const phaseLabels = (absence) => {
  const today = todayIso();
  if (today < absence.from) {
    return {
      waiting: 'Open now (will need an owner)',
      done: 'Done so far',
      doneEmpty: 'The absence has not started yet.',
    };
  }
  if (today <= absence.to) {
    return {
      waiting: 'Waiting so far',
      done: 'Done since they left',
      doneEmpty: 'None of their issues were closed so far.',
    };
  }
  return {
    waiting: 'Waiting for you',
    done: 'Done while you were away',
    doneEmpty: 'None of your issues were closed during the absence.',
  };
};

/** Stable id of an absence (same person + start date = same absence). */
const absenceId = (absence) => `${absence.assignee}:${absence.from}`;

const issueLink = (key) => <Link href={`/browse/${key}`}>{key}</Link>;

const WAITING_HEAD = {
  cells: ['Issue', 'Summary', 'Status', 'Due date'].map((label) => ({
    key: label.toLowerCase(),
    content: label,
  })),
};

/** @param {import('../../types/contracts').AffectedIssue[]} issues */
const waitingRows = (issues) =>
  issues.map((issue) => ({
    key: issue.key,
    cells: [
      { key: 'key', content: issueLink(issue.key) },
      { key: 'summary', content: issue.summary },
      { key: 'status', content: <Lozenge>{issue.status}</Lozenge> },
      {
        key: 'dueDate',
        content: isOverdue(issue.dueDate) ? (
          <Lozenge appearance="removed">{formatDate(issue.dueDate)}</Lozenge>
        ) : (
          formatDate(issue.dueDate)
        ),
      },
    ],
  }));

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
/*  View                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * "Welcome back" screen: what happened while someone was away.
 *
 * Calls the `returnSummary` resolver (ReturnSummaryRequest ->
 * ReturnSummaryResponse, see `src/types/contracts.js`). The request has the
 * same shape as `simulate`, so the form is the same three fields.
 */
const ReturnSummary = ({ isActive = true }) => {
  /** @type {[import('../../types/contracts').AbsenceRecord[], Function]} */
  const [absences, setAbsences] = useState([]);
  const [isListLoading, setIsListLoading] = useState(true);
  const [selectedId, setSelectedId] = useState('');

  /** @type {[import('../../types/contracts').ReturnSummaryResponse | null, Function]} */
  const [result, setResult] = useState(null);
  /** Absence the summary on screen belongs to. */
  const [summarized, setSummarized] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // "Take my work back": which handed-over issues the user ticked, and the
  // result of giving them back.
  const [takeBackKeys, setTakeBackKeys] = useState([]);
  const [isTakingBack, setIsTakingBack] = useState(false);
  const [takeBackResult, setTakeBackResult] = useState(null);
  const [takeBackError, setTakeBackError] = useState('');
  // Current state of each handed-over issue, by key: { 'EO-4': { isDone, assigneeId, ... } }.
  const [handedStatus, setHandedStatus] = useState({});

  /** Reads the registered absences (also used by the "Refresh" button). */
  const loadAbsences = async () => {
    setIsListLoading(true);
    try {
      setAbsences(await invoke('listAbsences'));
    } catch (err) {
      setError(err?.message || 'Could not read the registered absences.');
    } finally {
      setIsListLoading(false);
    }
  };

  // Reload every time the tab is opened: an absence may have been planned
  // or cancelled in another tab since the last visit.
  useEffect(() => {
    if (isActive) {
      loadAbsences();
    }
  }, [isActive]);

  const options = absences.map((absence) => ({
    label: `${absence.assigneeName} · ${formatDate(absence.from)} → ${formatDate(absence.to)} · ${
      absenceStatus(absence).label
    }`,
    value: absenceId(absence),
  }));
  const selected = absences.find((absence) => absenceId(absence) === selectedId) ?? null;

  const handleSummary = async () => {
    if (!selected) {
      setError('Pick who is coming back.');
      return;
    }
    // A new summary starts with nothing ticked from the previous one.
    clearTakeBack();

    setError('');
    setResult(null);
    setIsLoading(true);

    try {
      // Same payload as before; the dates now come from the registered absence.
      const response = await invoke('returnSummary', {
        assignee: selected.assignee,
        from: selected.from,
        to: selected.to,
      });
      // Absence first: the results read it as soon as `result` is set.
      setSummarized(selected);
      setResult(response);
            // Ask Jira how the handed-over issues are doing *now*. If this fails the
      // summary is still useful, so we just show them without a state.
      const handedKeys = (selected.handedOver ?? []).map((item) => item.key);
      if (handedKeys.length > 0) {
        try {
          const { issues } = await invoke('handedOverStatus', { keys: handedKeys });
          setHandedStatus(Object.fromEntries(issues.map((issue) => [issue.key, issue])));
        } catch (err) {
          setHandedStatus({});
        }
      }
    } catch (err) {
      setError(err?.message || 'Could not build the summary.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Ticks or unticks one handed-over issue. */
  const toggleTakeBack = (key) => {
    setTakeBackKeys((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
    );
  };

  /**
   * Gives the ticked issues back to the person who returned. It is just
   * another handover, with that person as the new owner of every issue.
   */
  const handleTakeBack = async () => {
    if (takeBackKeys.length === 0) {
      setTakeBackError('Tick at least one issue.');
      return;
    }
    setTakeBackError('');
    setIsTakingBack(true);
    try {
      const response = await invoke('handover', {
        assignments: takeBackKeys.map((key) => ({ key, assignee: summarized.assignee })),
      });
      setTakeBackResult(response);

            // Note it in the absence record, so "Welcome back" can show who gave
      // what back and when. If this fails the issues are already reassigned,
      // so we keep going and only lose the note.
      try {
        const updated = await invoke('recordHandBack', {
          assignee: summarized.assignee,
          from: summarized.from,
          keys: takeBackKeys,
        });
        setSummarized(updated);
        setAbsences((list) =>
          list.map((absence) => (absenceId(absence) === absenceId(updated) ? updated : absence))
        );
      } catch (err) {
        console.error('Could not record the hand-back:', err?.message);
      }
    } catch (err) {
      setTakeBackError(err?.message || 'Could not take the work back.');
      setHandedStatus({});
    } finally {
      setIsTakingBack(false);
    }
  };

  /** Forgets the take-back state (new summary or reset). */
  const clearTakeBack = () => {
    setTakeBackKeys([]);
    setTakeBackResult(null);
    setTakeBackError('');
  };

  const reset = () => {
    clearTakeBack();
    setResult(null);
    setSummarized(null);
    setSelectedId('');
    setError('');
  };

    // "Back with you" has two sources:
  // 1. given back from Continuity -> stored in the record, with who and when;
  // 2. given back directly in Jira -> not stored, but Jira says it is theirs now.
  const backInApp = summarized?.handedBack ?? [];
  const backInAppKeys = new Set(backInApp.map((item) => item.key));
  const backInJira = (summarized?.handedOver ?? []).filter((item) => {
    const info = handedStatus[item.key];
    return (
      Boolean(info) &&
      !info.isDone &&
      info.assigneeId === summarized.assignee &&
      !backInAppKeys.has(item.key)
    );
  });

  const overdueCount = result
    ? result.openIssues.filter((issue) => isOverdue(issue.dueDate)).length
    : 0;

  return (
    <Stack space="space.300">
      {/* ------------------------------ Picker ------------------------------ */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline space="space.200" alignBlock="end" shouldWrap>
            <Box xcss={xcss({ flexGrow: 1, minWidth: '320px' })}>
              <Stack space="space.050">
                <Text weight="bold" size="small">
                  Who is coming back?
                </Text>
                <Select
                  inputId="returning-absence"
                  placeholder={
                    isListLoading ? 'Loading absences…' : 'Pick a registered absence'
                  }
                  options={options}
                  value={options.find((option) => option.value === selectedId) ?? null}
                  isLoading={isListLoading}
                  isDisabled={isListLoading || absences.length === 0}
                  onChange={(option) => {
                    setSelectedId(option?.value ?? '');
                    setResult(null);
                  }}
                />
              </Stack>
            </Box>
            <Button appearance="primary" onClick={handleSummary} isDisabled={isLoading || !selected}>
              {isLoading ? 'Catching up…' : 'Catch me up'}
            </Button>
            <Button appearance="subtle" onClick={loadAbsences} isDisabled={isListLoading}>
              Refresh
            </Button>
          </Inline>
          <Text size="small" color="color.text.subtle">
            Absences are registered automatically when a handover is confirmed in the Plan absence tab.
          </Text>
        </Stack>
      </Box>

      {error ? (
        <SectionMessage appearance="error" title="Could not build the summary">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <Inline alignInline="center">
          <Spinner size="large" label="Reading what happened" />
        </Inline>
      ) : null}

      {!result && !isLoading && !isListLoading ? (
        <Box xcss={cardStyle}>
          {absences.length === 0 ? (
            <EmptyState
              header="No absences registered yet"
              description="Plan an absence and confirm its handover in the Plan absence tab. It will appear here, ready for the day that person comes back."
              width="wide"
            />
          ) : (
            <EmptyState
              header="Welcome back!"
              description="Pick who is coming back. You will get a short AI summary, what is waiting for them and what the team finished while they were out."
              width="wide"
            />
          )}
        </Box>
      ) : null}

      {/* ----------------------------- Results ----------------------------- */}
      {result ? (
        <Stack space="space.300">
          <SectionMessage
            appearance="information"
            title={summaryTitle(summarized)}
          >
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance="new">Continuity AI summary</Lozenge>
                <User accountId={summarized.assignee} />
                <Lozenge appearance={absenceStatus(summarized).appearance}>
                  {absenceStatus(summarized).label}
                </Lozenge>
              </Inline>
              <Text>{result.explanation}</Text>
              {summarized.handoverPageUrl ? (
                <Box>
                  <Link href={summarized.handoverPageUrl} openNewTab>
                    Open the handover page in Confluence
                  </Link>
                </Box>
              ) : null}
            </Stack>
          </SectionMessage>

                    {/* Back with you: issues already given back (from Continuity or in Jira). */}
          {backInApp.length + backInJira.length > 0 ? (
            <SectionMessage appearance="success" title="Back with you">
              <DynamicTable
                head={{
                  cells: [
                    { key: 'issue', content: 'Issue' },
                    { key: 'how', content: 'How' },
                    { key: 'by', content: 'By' },
                    { key: 'when', content: 'When' },
                  ],
                }}
                rows={[
                  // Given back from Continuity: we know who and when.
                  ...backInApp.map((item) => ({
                    key: item.key,
                    cells: [
                      { key: 'issue', content: issueLink(item.key) },
                      { key: 'how', content: <Lozenge appearance="success">Continuity</Lozenge> },
                      { key: 'by', content: <User accountId={item.by} /> },
                      { key: 'when', content: formatDate(item.at.slice(0, 10)) },
                    ],
                  })),
                  // Given back directly in Jira: only Jira knows the details.
                  ...backInJira.map((item) => ({
                    key: item.key,
                    cells: [
                      { key: 'issue', content: issueLink(item.key) },
                      { key: 'how', content: <Lozenge>Directly in Jira</Lozenge> },
                      { key: 'by', content: '—' },
                      { key: 'when', content: '—' },
                    ],
                  })),
                ]}
              />
            </SectionMessage>
          ) : null}

          <Inline space="space.200" shouldWrap>
            <Kpi
              value={`${result.absentDays} days`}
              label={`Away ${formatDate(summarized.from)} – ${formatDate(summarized.to)}`}
              borderColor="color.border.bold"
            />
            <Kpi
              value={String(result.openIssues.length)}
              label={
                overdueCount > 0
                  ? `${phaseLabels(summarized).waiting} (${overdueCount} overdue)`
                  : phaseLabels(summarized).waiting
              }
              borderColor={overdueCount > 0 ? 'color.border.danger' : 'color.border.brand'}
            />
            <Kpi
              value={String(result.completedWhileAway.length)}
              label={phaseLabels(summarized).done}
              borderColor="color.border.success"
            />
          </Inline>

          <Inline space="space.200" shouldWrap alignBlock="start">
            <Box xcss={flexCardStyle('420px')}>
              <Stack space="space.150">
                <Heading size="small">{phaseLabels(summarized).waiting}</Heading>
                {result.openIssues.length === 0 ? (
                  <Text color="color.text.subtle">Nothing open is assigned to you. Enjoy!</Text>
                ) : (
                  <DynamicTable
                    head={WAITING_HEAD}
                    rows={waitingRows(result.openIssues)}
                    rowsPerPage={8}
                    isFixedSize
                  />
                )}
              </Stack>
            </Box>

            <Box xcss={flexCardStyle('300px')}>
              <Stack space="space.150">
                <Heading size="small">{phaseLabels(summarized).done}</Heading>
                {result.completedWhileAway.length === 0 ? (
                  <Text color="color.text.subtle">{phaseLabels(summarized).doneEmpty}</Text>
                ) : (
                  result.completedWhileAway.slice(0, 10).map((issue) => (
                    <Inline key={issue.key} space="space.100" alignBlock="center">
                      <Lozenge appearance="success">Done</Lozenge>
                      {issueLink(issue.key)}
                      <Text maxLines={1}>{issue.summary}</Text>
                    </Inline>
                  ))
                )}
                {result.completedWhileAway.length > 10 ? (
                  <Text size="small" color="color.text.subtle">
                    {`…and ${result.completedWhileAway.length - 10} more.`}
                  </Text>
                ) : null}
              </Stack>
            </Box>
          </Inline>

          {/* Take my work back: issues handed over during the absence. */}
          {(summarized.handedOver ?? []).length > 0 ? (
            <SectionMessage appearance="discovery" title="Your work while you were away">
              <Stack space="space.150">
                {takeBackResult ? (
                  <Stack space="space.100">
                    <Text>{`${plural(takeBackResult.reassigned.length, 'issue')} ${takeBackResult.reassigned.length === 1 ? 'is' : 'are'} yours again.`}</Text>
                    <Link href={takeBackResult.confluencePageUrl} openNewTab>
                      Open the hand-back page
                    </Link>
                  </Stack>
                ) : (
                  <>
                  <Text>Finished work stays where it is. Pick the open issues you want back.</Text>
                  <DynamicTable
                      head={{
                        cells: [
                          { key: 'issue', content: 'Issue' },
                          { key: 'status', content: 'Status' },
                          { key: 'with', content: 'Now with' },
                        ],
                      }}
                      rows={summarized.handedOver.map((item) => {
                        const info = handedStatus[item.key];
                        const isDone = Boolean(info?.isDone);
                        // Already assigned back to the person who returned.
                        const isYours = Boolean(info) && !isDone && info.assigneeId === summarized.assignee;
                        return {
                          key: item.key,
                          cells: [
                            {
                              key: 'issue',
                              // Same checkbox in every row keeps the table aligned;
                              // finished or already-yours issues just can't be ticked.
                              content: (
                                <Checkbox
                                  label={item.key}
                                  isChecked={takeBackKeys.includes(item.key)}
                                  isDisabled={isDone || isYours}
                                  onChange={() => toggleTakeBack(item.key)}
                                />
                              ),
                            },
                            {
                              key: 'status',
                              content: isDone ? (
                                <Lozenge appearance="success">Done</Lozenge>
                              ) : isYours ? (
                                <Lozenge appearance="inprogress">Already yours</Lozenge>
                              ) : (
                                <Lozenge>{info?.status ?? 'Unknown'}</Lozenge>
                              ),
                            },
                            { key: 'with', content: <User accountId={info?.assigneeId || item.to} /> },
                          ],
                        };
                      })}
                    />
                    <Inline>
                      <Button appearance="primary" onClick={handleTakeBack} isDisabled={isTakingBack}>
                        {isTakingBack ? 'Taking it back…' : `Take ${takeBackKeys.length || ''} back`}
                      </Button>
                    </Inline>
                  </>
                )}
                {takeBackError ? <Text color="color.text.danger">{takeBackError}</Text> : null}
              </Stack>
            </SectionMessage>
          ) : null}

          <Inline>
            <Button appearance="default" onClick={reset}>
              Check another absence
            </Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
};

export default ReturnSummary;
