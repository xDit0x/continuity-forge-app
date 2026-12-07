import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  User,
  xcss,
} from '@forge/react';
import { isAwayOn } from '../utils/overlap';
import { plural } from '../utils/text';

/** Lozenge colour and label for each risk level coming from the resolver. */
const LEVEL = {
  high: { appearance: 'removed', label: 'Critical' },
  medium: { appearance: 'moved', label: 'Watch' },
  low: { appearance: 'success', label: 'Covered' },
};

const HEAD = {
  cells: [
    { key: 'person', content: 'Person' },
    { key: 'level', content: 'If away tomorrow' },
    { key: 'open', content: 'Open issues' },
    { key: 'due', content: 'Due in 14 days' },
    { key: 'blocks', content: 'Blocks other teams' },
    { key: 'weight', content: 'Share of the risk' },
  ],
};

const today = () => new Date().toISOString().slice(0, 10);

/** "100+" when Jira stopped reading at the cap, so the real number is higher. */
const openLabel = (person) => `${person.openCount}${person.openCapped ? '+' : ''}`;

const TeamRisk = ({ isActive = true }) => {
  const [projects, setProjects] = useState([]);
  const [projectKey, setProjectKey] = useState('');
  const [absences, setAbsences] = useState([]);
  const [result, setResult] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  // Projects for the picker, once.
  useEffect(() => {
    invoke('listProjects')
      .then((response) => setProjects(response?.projects ?? []))
      .catch((err) => setError(err?.message ?? 'Could not load projects.'));
  }, []);

  // Absences for the "away now" badge, every time the tab is opened.
  useEffect(() => {
    if (!isActive) {
      return;
    }
    invoke('listAbsences')
      .then((response) => setAbsences(Array.isArray(response) ? response : []))
      .catch(() => setAbsences([]));
  }, [isActive]);

  const analyze = async () => {
    setIsLoading(true);
    setError('');
    setResult(null);
    try {
      setResult(await invoke('teamRisk', { projectKey }));
    } catch (err) {
      setError(err?.message ?? 'Could not analyse the team.');
    } finally {
      setIsLoading(false);
    }
  };

  const options = projects.map((project) => ({
    label: `${project.name} (${project.key})`,
    value: project.key,
  }));

  const people = result?.people ?? [];
  const critical = people.filter((person) => person.level === 'high');
  const top = people[0];
  const awayNow = (accountId) =>
    isAwayOn(
      absences.filter((absence) => absence.assignee === accountId),
      today()
    );

  const rows = people.map((person) => {
    const level = LEVEL[person.level] ?? LEVEL.low;
    const share = person.share ?? 0;
    return {
      key: person.accountId,
      cells: [
        {
          key: 'person',
          content: (
            <Stack space="space.050">
              <User accountId={person.accountId} />
              {awayNow(person.accountId) ? (
                <Box>
                  <Lozenge appearance="inprogress">away now</Lozenge>
                </Box>
              ) : null}
            </Stack>
          ),
        },
        { key: 'level', content: <Lozenge appearance={level.appearance}>{level.label}</Lozenge> },
        { key: 'open', content: <Text>{openLabel(person)}</Text> },
        {
          key: 'due',
          content: (
            <Text color={person.overdueCount > 0 ? 'color.text.danger' : 'color.text'}>
              {person.dueSoonCount}
              {person.overdueCount > 0 ? ` (${person.overdueCount} overdue)` : ''}
            </Text>
          ),
        },
        {
          key: 'blocks',
          content:
            person.blockedCount > 0 ? (
              <Text color="color.text.danger">
                {plural(person.blockedCount, 'issue')} · {person.blockedTeams.join(', ')}
              </Text>
            ) : (
              <Text color="color.text.subtlest">—</Text>
            ),
        },
        {
          key: 'weight',
          content: (
            <Box xcss={xcss({ width: '120px' })}>
              <ProgressBar
                value={share}
                appearance={person.level === 'high' ? 'default' : 'success'}
                ariaLabel={`${Math.round(share * 100)}% of the team risk`}
              />
            </Box>
          ),
        },
      ],
    };
  });

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Heading size="medium">Who's critical?</Heading>
        <Text color="color.text.subtle">
          See who the team depends on before anyone books time off: open work, close due dates
          and issues that block other teams.
        </Text>
      </Stack>

      <Inline space="space.100" alignBlock="end">
        <Box xcss={xcss({ width: '320px' })}>
          <Select
            inputId="team-risk-project"
            placeholder={projects.length === 0 ? 'Loading projects…' : 'Pick a project'}
            options={options}
            value={options.find((option) => option.value === projectKey) ?? null}
            onChange={(option) => setProjectKey(option?.value ?? '')}
          />
        </Box>
        <Button appearance="primary" isDisabled={!projectKey || isLoading} onClick={analyze}>
          Analyze team
        </Button>
      </Inline>

      {error ? (
        <SectionMessage appearance="error" title="Something went wrong">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" />
          <Text color="color.text.subtle">Reading everyone's open work in Jira…</Text>
        </Inline>
      ) : null}

      {result && people.length === 0 ? (
        <SectionMessage appearance="information" title="No one to analyse">
          <Text>Nobody can be assigned issues in {result.projectKey}.</Text>
        </SectionMessage>
      ) : null}

      {result && people.length > 0 ? (
        <Stack space="space.200">
          {critical.length > 0 ? (
            <SectionMessage
              appearance="warning"
              title={`${plural(critical.length, 'person', 'people')} the team can't lose right now`}
            >
              <Text>
                {awayNow(top.accountId)
                  ? `${top.name} is already away: ${openLabel(top)} open ${top.openCount === 1 ? 'issue has' : 'issues have'} no owner right now`
                  : `If ${top.name} is away tomorrow, ${openLabel(top)} open ${top.openCount === 1 ? 'issue loses its' : 'issues lose their'} owner`}
                {top.blockedCount > 0
                  ? ` and ${plural(top.blockedCount, 'issue')} in ${top.blockedTeams.join(', ')} ${top.blockedCount === 1 ? 'is' : 'are'} blocked`
                  : ''}
                {awayNow(top.accountId)
                  ? '. Hand that work over in Plan absence.'
                  : '. Plan a handover before they book time off.'}
              </Text>
            </SectionMessage>
          ) : (
            <SectionMessage appearance="success" title="No single point of failure">
              <Text>Work in {result.projectKey} is spread well enough for anyone to be away.</Text>
            </SectionMessage>
          )}

          <DynamicTable head={HEAD} rows={rows} rowsPerPage={10} isFixedSize />

          <Text color="color.text.subtlest" size="small">
            Score = open issues + 2 × due in 14 days + 3 × blocks another team. Critical: 20% or more of the team's score; Watch: 10% or more.
            {result.truncated ? ' Showing the first 15 people of the project.' : ''}
          </Text>
        </Stack>
      ) : null}
    </Stack>
  );
};

export default TeamRisk;
