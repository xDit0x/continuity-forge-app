import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  CodeBlock,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  xcss,
} from '@forge/react';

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

/* -------------------------------------------------------------------------- */
/*  Main view                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Teamwork graph screen: builds hidden context for a set of issues.
 *
 * It is the in-app home of Task 5. The resolver stays the single source of
 * truth (labels, links, mentions, edges, bottlenecks, absences, `after`), so
 * Rovo and this screen share the exact same backend logic.
 */
const TeamworkGraph = ({ initialIssueKeys }) => {
  const [issueKeys, setIssueKeys] = useState('');
  const [graph, setGraph] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [showComparison, setShowComparison] = useState(false);
  const [proposedAssignmentsInput, setProposedAssignmentsInput] = useState('');
  const [comparisonResult, setComparisonResult] = useState(null);

  const runTest = async () => {
    setIsLoading(true);
    try {
      const res = await invoke('testTeamworkGraph');
      setTestResult(res);
    } catch (err) {
      setTestResult({ error: err?.message || 'Test failed' });
    } finally {
      setIsLoading(false);
    }
  };

  const runComparison = async () => {
    setIsLoading(true);
    try {
      // Parse "KEY=accountId,KEY=accountId" format
      const pairs = proposedAssignmentsInput
        .split(',')
        .map((pair) => pair.split('=').map((s) => s.trim()))
        .filter((parts) => parts.length === 2 && parts[0] && parts[1]);

      if (pairs.length === 0) {
        setError('Enter at least one KEY=accountId pair, for example "ITO-9632=5b10ac8d82e05b22cc7d4ef5".');
        setIsLoading(false);
        return;
      }

      const assignments = pairs.map(([key, accountId]) => ({ key, assignee: accountId }));

      const response = await invoke('getTeamworkGraph', {
        issueKeys: issueKeys.split(/[\s,]+/).map((k) => k.trim()).filter(Boolean),
        proposedAssignments: assignments,
      });

      setError('');
      setShowComparison(false);
      setGraph(response);
      setComparisonResult({
        people: {
          before: Object.keys(graph?.people ?? {}).length,
          after: Object.keys(response?.people ?? {}).length,
        },
        edges: {
          before: Array.isArray(graph?.edges) ? graph.edges.length : 0,
          after: Array.isArray(response?.edges) ? response.edges.length : 0,
        },
        bottlenecks: {
          before: Array.isArray(graph?.bottlenecks) ? graph.bottlenecks.length : 0,
          after: Array.isArray(response?.bottlenecks) ? response.bottlenecks.length : 0,
        },
      });
    } catch (err) {
      setError(err?.message || 'Could not run comparison.');
    } finally {
      setIsLoading(false);
    }
  };

  // When a simulation hands us the affected issue keys, build the graph over
  // them right away, so the Teamwork tab is never empty during a demo.
  useEffect(() => {
    const keys = (initialIssueKeys ?? [])
      .map((key) => String(key ?? '').trim().toUpperCase())
      .filter(Boolean);

    if (keys.length === 0) {
      setIssueKeys('');
      return undefined;
    }

    const joined = keys.join(', ');
    setIssueKeys(joined);

    let cancelled = false;
    const run = async () => {
      setError('');
      setGraph(null);
      setIsLoading(true);
      try {
        const response = await invoke('getTeamworkGraph', { issueKeys: keys });
        if (!cancelled) {
          setGraph(response);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Could not build the teamwork graph.');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [initialIssueKeys]);

  const buildGraph = async () => {
    const keys = String(issueKeys ?? '')
      .split(/[\s,]+/)
      .map((key) => key.trim().toUpperCase())
      .filter(Boolean);

    if (keys.length === 0) {
      setError('Add at least one issue key, for example "MS-1".');
      return;
    }

    setError('');
    setGraph(null);
    setIsLoading(true);

    try {
      const response = await invoke('getTeamworkGraph', { issueKeys: keys });
      setGraph(response);
    } catch (err) {
      setError(err?.message || 'Could not build the teamwork graph.');
    } finally {
      setIsLoading(false);
    }
  };

  const issueEntries = Object.entries(graph?.issues ?? {});
  const peopleEntries = Object.entries(graph?.people ?? {});
  const edgeEntries = Array.isArray(graph?.edges) ? graph.edges : [];
  const bottleneckEntries = Array.isArray(graph?.bottlenecks) ? graph.bottlenecks : [];
  const absenceEntries = Object.entries(graph?.absences ?? {});

  /** Display name of a person, looking it up in the graph people map. */
  const personName = (accountId) =>
    (accountId && graph?.people?.[accountId]?.name) || accountId || 'Unknown';

  return (
    <Stack space="space.300">
      <Stack space="space.050">
        <Heading size="medium">Teamwork graph</Heading>
        <Text color="color.text.subtle">
          Who works with whom: collaboration links, bottlenecks and registered absences.
        </Text>
      </Stack>

      {/* ------------------------------- Form ------------------------------- */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline space="space.200" shouldWrap alignBlock="end">
            <Box xcss={xcss({ flexGrow: 1, minWidth: '320px' })}>
              <Textfield
                id="teamwork-issue-keys"
                name="teamwork-issue-keys"
                label="Issue keys"
                placeholder="MS-1, MOBL-12"
                value={issueKeys}
                onChange={(event) => setIssueKeys(event?.target?.value ?? '')}
              />
            </Box>
            <Button appearance="primary" onClick={buildGraph} isDisabled={isLoading}>
              {isLoading ? 'Building…' : 'Build graph'}
            </Button>
          </Inline>

          {/* Comparison toggle: a real Button, because Lozenge has no onClick. */}
          {showComparison ? (
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="end" shouldWrap>
                <Box xcss={xcss({ flexGrow: 1, minWidth: '320px' })}>
                  <Textfield
                    id="proposed-assignments"
                    name="proposed-assignments"
                    label="Proposed assignments (KEY=accountId)"
                    placeholder="ITO-9632=5b10ac8d82e05b22cc7d4ef5"
                    value={proposedAssignmentsInput}
                    onChange={(event) => setProposedAssignmentsInput(event?.target?.value ?? '')}
                  />
                </Box>
                <Button appearance="primary" onClick={runComparison} isDisabled={isLoading}>
                  {isLoading ? 'Comparing…' : 'Run comparison'}
                </Button>
                <Button appearance="subtle" onClick={() => setShowComparison(false)}>
                  Cancel
                </Button>
              </Inline>
            </Stack>
          ) : (
            <Inline space="space.100" alignBlock="center">
              <Button appearance="subtle" onClick={() => setShowComparison(true)}>
                Compare mode off
              </Button>
              <Text size="small" color="color.text.subtle">
                Compare the graph before and after a proposed handover.
              </Text>
            </Inline>
          )}
        </Stack>
      </Box>

      {error ? (
        <SectionMessage appearance="error" title="Could not build the graph">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <Inline alignInline="center">
          <Spinner size="large" label="Building the graph" />
        </Inline>
      ) : null}

      {comparisonResult ? (
        <SectionMessage appearance="success" title="Comparison result">
          <Stack space="space.050">
            <Text>
              People: {comparisonResult.people.before} → {comparisonResult.people.after}
            </Text>
            <Text>
              Edges: {comparisonResult.edges.before} → {comparisonResult.edges.after}
            </Text>
            <Text>
              Bottlenecks: {comparisonResult.bottlenecks.before} →{' '}
              {comparisonResult.bottlenecks.after}
            </Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {!graph && !isLoading ? (
        <Box xcss={cardStyle}>
          <EmptyState
            header="See who works with whom"
            description="Add the issue keys involved and Continuity will show the collaboration graph: people, edges, bottlenecks and absences."
            width="wide"
          />
        </Box>
      ) : null}

      {graph ? (
        <Stack space="space.300">
          {/* ------------------------------ Issues ------------------------------ */}
          <Box xcss={cardStyle}>
            <Stack space="space.100">
              <Heading size="small">Issues</Heading>
              {issueEntries.length === 0 ? (
                <Text>No issues found.</Text>
              ) : (
                issueEntries.map(([key, issue]) => (
                  <Stack key={key} space="space.050">
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{key}</Text>
                      <Text>{issue.summary}</Text>
                    </Inline>
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text size="small" color="color.text.subtle">
                        Owner: {personName(issue.assignee)}
                      </Text>
                      {issue.blockedBy?.length ? (
                        <Text size="small" color="color.text.subtle">
                          Blocked by: {issue.blockedBy.join(', ')}
                        </Text>
                      ) : null}
                      {issue.blocks?.length ? (
                        <Text size="small" color="color.text.subtle">
                          Blocks: {issue.blocks.join(', ')}
                        </Text>
                      ) : null}
                    </Inline>
                  </Stack>
                ))
              )}
            </Stack>
          </Box>

          {/* ------------------------------- People ------------------------------ */}
          <Box xcss={cardStyle}>
            <Stack space="space.100">
              <Heading size="small">People</Heading>
              {peopleEntries.length === 0 ? (
                <Text>No people found.</Text>
              ) : (
                peopleEntries.map(([accountId, person]) => (
                  <Inline key={accountId} space="space.100" alignBlock="center" shouldWrap>
                    <Text weight="bold">{person.name ?? accountId}</Text>
                    {Array.isArray(person.issues) && person.issues.length > 0 ? (
                      <Text size="small" color="color.text.subtle">
                        Issues: {person.issues.join(', ')}
                      </Text>
                    ) : null}
                    {person.absent ? (
                      <Lozenge appearance="warning">Absent</Lozenge>
                    ) : null}
                  </Inline>
                ))
              )}
            </Stack>
          </Box>

          {/* ------------------------------ Edges ------------------------------ */}
          {edgeEntries.length > 0 ? (
            <Box xcss={cardStyle}>
              <Stack space="space.100">
                <Heading size="small">Collaboration edges</Heading>
                <Stack space="space.050">
                  {edgeEntries.map((edge, index) => (
                    <Inline key={index} space="space.100" alignBlock="center" shouldWrap>
                      <Text>{edge.fromName}</Text>
                      <Text weight="bold">↔</Text>
                      <Text>{edge.toName}</Text>
                      <Text size="small" color="color.text.subtle">
                        Weight: {edge.weight}
                      </Text>
                    </Inline>
                  ))}
                </Stack>
              </Stack>
            </Box>
          ) : null}

          {/* --------------------------- Bottlenecks --------------------------- */}
          {bottleneckEntries.length > 0 ? (
            <Box xcss={cardStyle}>
              <Stack space="space.100">
                <Heading size="small">Bottlenecks</Heading>
                <Stack space="space.050">
                  {bottleneckEntries.map((entry, index) => (
                    <Inline key={index} space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{entry.name ?? entry.accountId}</Text>
                      <Text size="small" color="color.text.subtle">
                        Blocking: {entry.blocking ?? 0} · Blocked: {entry.blocked ?? 0} · Total:{' '}
                        {entry.total ?? 0}
                      </Text>
                    </Inline>
                  ))}
                </Stack>
              </Stack>
            </Box>
          ) : null}

          {/* ----------------------------- API Test ----------------------------- */}
          <Stack space="space.150">
            <Inline space="space.100" alignBlock="center">
              <Button onClick={runTest} loading={isLoading}>
                Test Teamwork Graph API
              </Button>
              {testResult && (
                <Lozenge appearance={testResult.error ? 'removed' : 'success'}>
                  {testResult.error ? 'Error' : 'Success'}
                </Lozenge>
              )}
            </Inline>
            {testResult && (
              <Box xcss={cardStyle}>
                <CodeBlock text={JSON.stringify(testResult, null, 2)} language="json" />
              </Box>
            )}
          </Stack>

          {/* ---------------------------- Absences ---------------------------- */}
          {absenceEntries.length > 0 ? (
            <Box xcss={cardStyle}>
              <Stack space="space.100">
                <Heading size="small">Absences</Heading>
                <Stack space="space.050">
                  {absenceEntries.map(([accountId, absence]) => (
                    <Inline key={accountId} space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{accountId}</Text>
                      <Text size="small" color="color.text.subtle">
                        {`${absence?.from ?? '?'} → ${absence?.to ?? '?'}`}
                      </Text>
                    </Inline>
                  ))}
                </Stack>
              </Stack>
            </Box>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
};

/* -------------------------------------------------------------------------- */
/*  Exported                                                                  */
/* -------------------------------------------------------------------------- */

export default TeamworkGraph;
