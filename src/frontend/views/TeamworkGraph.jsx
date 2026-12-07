import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  CodeBlock,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { plural } from '../utils/text';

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
/** "2026-12-16" -> "16/12/2026", the date format used in every other tab. */
const dayMonthYear = (iso) => {
  if (!iso) {
    return '?';
  }
  const [year, month, day] = String(iso).split('-');
  return `${day}/${month}/${year}`;
};

const TeamworkGraph = ({ initialIssueKeys, absenceWindow = null, isActive = true }) => {
  const [issueKeys, setIssueKeys] = useState('');
  const [graph, setGraph] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [showComparison, setShowComparison] = useState(false);
  const [proposedAssignmentsInput, setProposedAssignmentsInput] = useState('');
  const [comparisonResult, setComparisonResult] = useState(null);
  const [showApiTest, setShowApiTest] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [isSearching, setIsSearching] = useState(false);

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

      const keys = issueKeys
        .split(/[\s,]+/)
        .map((k) => k.trim())
        .filter(Boolean);

      const assignments = pairs.map(([key, accountId]) => ({ key, assignee: accountId }));

      // "Before" snapshot: if the tab has no graph yet, build one without
      // proposals first. Otherwise reuse what is already on screen.
      let before = graph;
      if (!before) {
        before = await invoke('getTeamworkGraph', { issueKeys: keys, window: absenceWindow });
      }

      const response = await invoke('getTeamworkGraph', {
        issueKeys: keys,
        proposedAssignments: assignments,
        window: absenceWindow,
      });

      // The resolver returns the *before* graph at the top level and the
      // proposed one under `after`. Comparing `response.people` with itself
      // would always show zero difference, so read `response.after` here.
      const after = response?.after ?? response;

      const count = (value) => Object.keys(value ?? {}).length;
      const length = (value) => (Array.isArray(value) ? value.length : 0);
      const beforePeople = before?.people ?? {};
      const afterPeople = after?.people ?? {};
      const beforeEdges = Array.isArray(before?.edges) ? before.edges : [];
      const afterEdges = Array.isArray(after?.edges) ? after.edges : [];

      // Edges are undirected, so build a stable key from the sorted pair.
      const edgeKey = (edge) => [edge.from, edge.to].sort().join('|');
      const edgeLabel = (edge) => `${edge.fromName} ↔ ${edge.toName}`;
      const beforeEdgesByKey = new Map(beforeEdges.map((edge) => [edgeKey(edge), edge]));
      const afterEdgesByKey = new Map(afterEdges.map((edge) => [edgeKey(edge), edge]));

      const peopleAdded = Object.keys(afterPeople)
        .filter((accountId) => !beforePeople[accountId])
        .map((accountId) => afterPeople[accountId]?.name ?? accountId);
      const peopleRemoved = Object.keys(beforePeople)
        .filter((accountId) => !afterPeople[accountId])
        .map((accountId) => beforePeople[accountId]?.name ?? accountId);

      const edgesAdded = afterEdges
        .filter((edge) => !beforeEdgesByKey.has(edgeKey(edge)))
        .map((edge) => `${edgeLabel(edge)} (${edge.weight})`);
      const edgesRemoved = beforeEdges
        .filter((edge) => !afterEdgesByKey.has(edgeKey(edge)))
        .map((edge) => `${edgeLabel(edge)} (${edge.weight})`);
      const edgesChanged = afterEdges
        .filter((edge) => {
          const previous = beforeEdgesByKey.get(edgeKey(edge));
          return previous && previous.weight !== edge.weight;
        })
        .map((edge) => {
          const previous = beforeEdgesByKey.get(edgeKey(edge));
          return `${edgeLabel(edge)} (${previous.weight} → ${edge.weight})`;
        });

      setError('');
      setShowComparison(false);
      // Keep the "before" graph on screen: `after` only contains people, edges
      // and bottlenecks, so the Issues cards would still show the old owners.
      setGraph(before);
      setComparisonResult({
        people: {
          before: count(beforePeople),
          after: count(afterPeople),
        },
        edges: {
          before: length(beforeEdges),
          after: length(afterEdges),
        },
        bottlenecks: {
          before: length(before?.bottlenecks),
          after: length(after?.bottlenecks),
        },
        details: {
          peopleAdded,
          peopleRemoved,
          edgesAdded,
          edgesRemoved,
          edgesChanged,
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
        const response = await invoke('getTeamworkGraph', { issueKeys: keys, window: absenceWindow });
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
  }, [initialIssueKeys, absenceWindow]);

  // Issue key autocomplete: search the last comma-separated token, debounced so
  // we do not hit Jira on every keystroke. Results are filtered to hide keys
  // that are already fully written in the field.
  useEffect(() => {
    const raw = String(issueKeys ?? '');
    const token = raw.split(',').pop()?.trim() ?? '';

    if (token.length < 2) {
      setSuggestions([]);
      setIsSearching(false);
      return undefined;
    }

    // Clear the previous list immediately so stale suggestions never show
    // while the new search is in flight.
    setSuggestions([]);
    setIsSearching(true);

    const existingKeys = new Set(
      raw
        .split(/[\s,]+/)
        .map((key) => key.trim().toUpperCase())
        .filter(Boolean),
    );

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const results = await invoke('searchIssues', { query: token });
        if (cancelled) return;
        setSuggestions(
          (Array.isArray(results) ? results : []).filter(
            (item) => item?.key && !existingKeys.has(String(item.key).toUpperCase()),
          ),
        );
      } catch {
        if (!cancelled) {
          setSuggestions([]);
        }
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [issueKeys]);

  /**
   * Replaces the token being typed with the selected key and leaves a trailing
   * comma so the user can keep adding keys without typing punctuation.
   */
  const applySuggestion = (key) => {
    const parts = String(issueKeys ?? '').split(',');
    const committed = parts
      .slice(0, -1)
      .map((part) => part.trim())
      .filter(Boolean);
    setIssueKeys(`${[...committed, key].join(', ')}, `);
    setSuggestions([]);
  };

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
      const response = await invoke('getTeamworkGraph', { issueKeys: keys, window: absenceWindow });
      setGraph(response);
    } catch (err) {
      setError(err?.message || 'Could not build the teamwork graph.');
    } finally {
      setIsLoading(false);
    }
  };

  // Rebuild when the tab is opened again: a handover in Plan absence may have
  // changed the owners since the graph on screen was built.
  useEffect(() => {
    if (isActive && graph && !isLoading) {
      void buildGraph();
    }
  }, [isActive]);

  const issueEntries = Object.entries(graph?.issues ?? {});
  const peopleEntries = Object.entries(graph?.people ?? {});
  const edgeEntries = Array.isArray(graph?.edges) ? graph.edges : [];
  const bottleneckEntries = Array.isArray(graph?.bottlenecks) ? graph.bottlenecks : [];
  const absenceEntries = Object.entries(graph?.absences ?? {});

  // Derived values that power the "at a glance" summary and the visual bars.
  // `Math.max(1, ...)` avoids division by zero when the graph has no edges yet.
  const absentPeople = peopleEntries.filter(([, person]) => Boolean(person?.absent));
  const maxEdgeWeight = Math.max(1, ...edgeEntries.map((edge) => Number(edge?.weight) || 0));
  const maxBottleneckTotal = Math.max(
    1,
    ...bottleneckEntries.map((entry) => Number(entry?.total) || 0),
  );

  // Issues whose owner is registered as absent: the main handover risk.
  const atRiskIssues = issueEntries.filter(
    ([, issue]) => issue?.assignee && graph?.people?.[issue.assignee]?.absent,
  );

  /** Human-readable absence window for an account, or an empty string. */
  const absenceRange = (accountId) => {
    const absence = graph?.absences?.[accountId];
    if (!absence) {
      return '';
    }
    return ` (${dayMonthYear(absence?.from)} → ${dayMonthYear(absence?.to)})`;
  };

  // How many of the graph issues each person owns vs. how often they are
  // mentioned in comments. The backend merges both into `people[].issues`, so
  // we recompute the split here to explain *why* someone appears in the graph.
  const ownedCount = (accountId) =>
    issueEntries.filter(([, issue]) => issue?.assignee === accountId).length;

  const mentionCount = (accountId) =>
    issueEntries.filter(([, issue]) =>
      Array.isArray(issue?.relatedPeople) ? issue.relatedPeople.includes(accountId) : false,
    ).length;

  /** Display name of a person, looking it up in the graph people map. */
  const personName = (accountId) =>
    (accountId && graph?.people?.[accountId]?.name) || accountId || 'Unknown';

  // Comparison only makes sense once there are issue keys to compare. Keep the
  // buttons disabled until the user has typed something in the issue keys field.
  const hasIssueKeys = String(issueKeys ?? '').trim().length > 0;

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

          {isSearching ? (
            <Inline space="space.100" alignBlock="center">
              <Spinner size="small" label="Loading issue suggestions" />
              <Text size="small" color="color.text.subtle">
                Searching issues…
              </Text>
            </Inline>
          ) : suggestions.length > 0 ? (
            <Stack space="space.050">
              <Text size="small" color="color.text.subtle">
                Suggestions — click one to add it
              </Text>
              <Inline space="space.100" shouldWrap>
                {suggestions.map((suggestion) => (
                  <Button
                    key={suggestion.key}
                    appearance="subtle"
                    onClick={() => applySuggestion(suggestion.key)}
                  >
                    {`${suggestion.key} · ${suggestion.summary}`}
                  </Button>
                ))}
              </Inline>
            </Stack>
          ) : null}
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

      {/* --------------------- Compare with a proposal ---------------------- */}
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Heading size="small">Compare with a proposed handover</Heading>
            <Text size="small" color="color.text.subtle">
              Reassign one or more issues and compare the teamwork graph before and after.
            </Text>
          </Stack>

          {showComparison ? (
            <Stack space="space.150">
              <Textfield
                id="proposed-assignments"
                name="proposed-assignments"
                label="Assignments (KEY=accountId)"
                placeholder="ITO-9632=5b10ac8d82e05b22cc7d4ef5"
                value={proposedAssignmentsInput}
                onChange={(event) => setProposedAssignmentsInput(event?.target?.value ?? '')}
              />
              <Inline space="space.100">
                <Button
                  appearance="primary"
                  onClick={runComparison}
                  isDisabled={isLoading || !hasIssueKeys}
                >
                  {isLoading ? 'Comparing…' : 'Compare'}
                </Button>
                <Button appearance="subtle" onClick={() => setShowComparison(false)}>
                  Cancel
                </Button>
              </Inline>
            </Stack>
          ) : (
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center">
                <Button
                  appearance="primary"
                  onClick={() => setShowComparison(true)}
                  isDisabled={!hasIssueKeys}
                >
                  Compare…
                </Button>
              </Inline>
              {!hasIssueKeys ? (
                <Text size="small" color="color.text.subtle">
                  Add at least one issue key above to enable the comparison.
                </Text>
              ) : null}
            </Stack>
          )}

          {comparisonResult ? (
            <Stack space="space.100">
              <Heading size="small">Before → after the proposed handover</Heading>
              <DynamicTable
                head={{
                  cells: [
                    { content: 'Metric' },
                    { content: 'Before' },
                    { content: 'After' },
                    { content: 'Change' },
                  ],
                }}
                rows={[
                  {
                    key: 'people',
                    cells: [
                      { content: 'People' },
                      { content: comparisonResult.people.before },
                      { content: comparisonResult.people.after },
                      {
                        content: (
                          <Lozenge
                            appearance={
                              comparisonResult.people.after === comparisonResult.people.before
                                ? 'default'
                                : 'moved'
                            }
                          >
                            {comparisonResult.people.after - comparisonResult.people.before}
                          </Lozenge>
                        ),
                      },
                    ],
                  },
                  {
                    key: 'edges',
                    cells: [
                      { content: 'Edges' },
                      { content: comparisonResult.edges.before },
                      { content: comparisonResult.edges.after },
                      {
                        content: (
                          <Lozenge
                            appearance={
                              comparisonResult.edges.after === comparisonResult.edges.before
                                ? 'default'
                                : 'moved'
                            }
                          >
                            {comparisonResult.edges.after - comparisonResult.edges.before}
                          </Lozenge>
                        ),
                      },
                    ],
                  },
                  {
                    key: 'bottlenecks',
                    cells: [
                      { content: 'Bottlenecks' },
                      { content: comparisonResult.bottlenecks.before },
                      { content: comparisonResult.bottlenecks.after },
                      {
                        content: (
                          <Lozenge
                            appearance={
                              comparisonResult.bottlenecks.after ===
                              comparisonResult.bottlenecks.before
                                ? 'default'
                                : 'moved'
                            }
                          >
                            {comparisonResult.bottlenecks.after -
                              comparisonResult.bottlenecks.before}
                          </Lozenge>
                        ),
                      },
                    ],
                  },
                ]}
              />

              {/* Narrative diff: explains *what* changed, not only the counts. */}
              {comparisonResult.details ? (
                <Stack space="space.050">
                  {comparisonResult.details.peopleAdded.length > 0 ? (
                    <Text size="small">
                      {`People added: ${comparisonResult.details.peopleAdded.join(', ')}`}
                    </Text>
                  ) : null}
                  {comparisonResult.details.peopleRemoved.length > 0 ? (
                    <Text size="small">
                      {`People removed: ${comparisonResult.details.peopleRemoved.join(', ')}`}
                    </Text>
                  ) : null}
                  {comparisonResult.details.edgesAdded.length > 0 ? (
                    <Text size="small">
                      {`New collaboration links: ${comparisonResult.details.edgesAdded.join(', ')}`}
                    </Text>
                  ) : null}
                  {comparisonResult.details.edgesChanged.length > 0 ? (
                    <Text size="small">
                      {`Links with a new weight: ${comparisonResult.details.edgesChanged.join(', ')}`}
                    </Text>
                  ) : null}
                  {comparisonResult.details.edgesRemoved.length > 0 ? (
                    <Text size="small">
                      {`Links removed: ${comparisonResult.details.edgesRemoved.join(', ')}`}
                    </Text>
                  ) : null}
                  {comparisonResult.details.peopleAdded.length === 0 &&
                  comparisonResult.details.peopleRemoved.length === 0 &&
                  comparisonResult.details.edgesAdded.length === 0 &&
                  comparisonResult.details.edgesChanged.length === 0 &&
                  comparisonResult.details.edgesRemoved.length === 0 ? (
                    <Text size="small" color="color.text.subtle">
                      This proposal does not change the structure of the graph.
                    </Text>
                  ) : null}
                </Stack>
              ) : null}
            </Stack>
          ) : null}
        </Stack>
      </Box>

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
          {/* --------------------------- At a glance --------------------------- */}
          <Box xcss={cardStyle}>
            <Stack space="space.100">
              <Heading size="small">At a glance</Heading>
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance="default">{issueEntries.length} issues</Lozenge>
                <Lozenge appearance="default">{plural(peopleEntries.length, 'person', 'people')}</Lozenge>
                <Lozenge appearance="moved">{plural(edgeEntries.length, 'collaboration link')}</Lozenge>
                <Lozenge appearance="inprogress">{plural(bottleneckEntries.length, 'bottleneck')}</Lozenge>
                {absentPeople.length > 0 ? (
                  <Lozenge appearance="removed">{absentPeople.length} absent</Lozenge>
                ) : null}
                {atRiskIssues.length > 0 ? (
                  <Lozenge appearance="removed">{atRiskIssues.length} at risk</Lozenge>
                ) : null}
              </Inline>
              <Text size="small" color="color.text.subtle">
                A quick read of the hidden dependencies behind these issues.
              </Text>
            </Stack>
          </Box>

          {/* -------------------------- How to read it -------------------------- */}
          <SectionMessage appearance="information" title="How to read this graph">
            <Stack space="space.050">
              <Inline space="space.050" shouldWrap>
                <Text weight="bold">People</Text>
                <Text>are the owners and collaborators around these issues.</Text>
              </Inline>
              <Inline space="space.050" shouldWrap>
                <Text weight="bold">Collaboration links</Text>
                <Text>show who shares work with whom; a longer bar means more shared issues.</Text>
              </Inline>
              <Inline space="space.050" shouldWrap>
                <Text weight="bold">Bottlenecks</Text>
                <Text>are people with the most dependencies — the biggest risk if they are away.</Text>
              </Inline>
              <Inline space="space.050" shouldWrap>
                <Text weight="bold">Absences</Text>
                <Text>are registered time off during the handover window.</Text>
              </Inline>
              <Inline space="space.050" shouldWrap>
                <Text weight="bold">Where links come from</Text>
                <Text>blocking dependencies plus @mentions in recent comments.</Text>
              </Inline>
            </Stack>
          </SectionMessage>

          {/* --------------------------- Handover risk -------------------------- */}
          {atRiskIssues.length > 0 ? (
            <SectionMessage appearance="warning" title="Handover risk">
              <Stack space="space.050">
                {atRiskIssues.map(([key, issue]) => (
                  <Text key={key}>
                    {`${key} · ${issue.summary} — owner ${personName(
                      issue.assignee,
                    )} is absent${absenceRange(issue.assignee)}.`}
                  </Text>
                ))}
              </Stack>
            </SectionMessage>
          ) : null}

          {/* ------------------------------ Issues ------------------------------ */}
          <Box xcss={cardStyle}>
            <Stack space="space.100">
              <Heading size="small">Issues</Heading>
              <Text size="small" color="color.text.subtle">
                Work items in this graph, with their owner and dependencies.
              </Text>
              {issueEntries.length === 0 ? (
                <Text>No issues found.</Text>
              ) : (
                issueEntries.map(([key, issue]) => (
                  <Stack key={key} space="space.050">
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{key}</Text>
                      <Text>{issue.summary}</Text>
                    </Inline>
                    {Array.isArray(issue.labels) && issue.labels.length > 0 ? (
                      <TagGroup label={`Labels for ${key}`}>
                        {issue.labels.map((label) => (
                          <Tag key={label} text={label} color="blueLight" />
                        ))}
                      </TagGroup>
                    ) : null}
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text size="small" color="color.text.subtle">
                        Owner: {personName(issue.assignee)}
                      </Text>
                      {issue.assignee && graph?.people?.[issue.assignee]?.absent ? (
                        <Lozenge appearance="removed">Owner absent</Lozenge>
                      ) : null}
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
                      {Array.isArray(issue.related) && issue.related.length > 0 ? (
                        <Text size="small" color="color.text.subtle">
                          {`Related: ${issue.related
                            .map((link) => `${link.key} (${link.type})`)
                            .join(', ')}`}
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
              <Text size="small" color="color.text.subtle">
                “Owned” means assigned to them; “mentions” counts @mentions in recent comments.
              </Text>
              {peopleEntries.length === 0 ? (
                <Text>No people found.</Text>
              ) : (
                peopleEntries.map(([accountId, person]) => (
                  <Inline key={accountId} space="space.100" alignBlock="center" shouldWrap>
                    <Text weight="bold">{person.name ?? accountId}</Text>
                    {ownedCount(accountId) > 0 ? (
                      <Lozenge appearance="default">{ownedCount(accountId)} owned</Lozenge>
                    ) : null}
                    {mentionCount(accountId) > 0 ? (
                      <Lozenge appearance="new">{mentionCount(accountId)} mentions</Lozenge>
                    ) : null}
                    {Array.isArray(person.issues) && person.issues.length > 0 ? (
                      <Text size="small" color="color.text.subtle">
                        {person.issues.join(', ')}
                      </Text>
                    ) : null}
                    {person.absent ? <Lozenge appearance="removed">Absent</Lozenge> : null}
                  </Inline>
                ))
              )}
            </Stack>
          </Box>

          {/* ------------------------------ Edges ------------------------------ */}
          {edgeEntries.length > 0 ? (
            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <Stack space="space.050">
                  <Heading size="small">Collaboration links</Heading>
                  <Text size="small" color="color.text.subtle">
                    Who shares work with whom. A longer bar means more shared issues.
                  </Text>
                </Stack>
                <Stack space="space.150">
                  {edgeEntries.map((edge, index) => (
                    <Stack key={index} space="space.050">
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Text weight="bold">{edge.fromName}</Text>
                        <Text>↔</Text>
                        <Text weight="bold">{edge.toName}</Text>
                        <Text size="small" color="color.text.subtle">
                          {edge.weight} shared {edge.weight === 1 ? 'issue' : 'issues'}
                        </Text>
                      </Inline>
                      <ProgressBar
                        value={(Number(edge.weight) || 0) / maxEdgeWeight}
                        ariaLabel={`${edge.fromName} and ${edge.toName} share ${edge.weight} issues`}
                      />
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            </Box>
          ) : null}

          {/* --------------------------- Bottlenecks --------------------------- */}
          {bottleneckEntries.length > 0 ? (
            <Box xcss={cardStyle}>
              <Stack space="space.150">
                <Stack space="space.050">
                  <Heading size="small">Bottlenecks</Heading>
                  <Text size="small" color="color.text.subtle">
                    People with the most dependencies. The longer the bar, the bigger the risk if
                    they are away.
                  </Text>
                </Stack>
                <Stack space="space.150">
                  {bottleneckEntries.map((entry, index) => (
                    <Stack key={index} space="space.050">
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Text weight="bold">{entry.name ?? entry.accountId}</Text>
                        <Lozenge appearance="inprogress">{entry.total ?? 0} dependencies</Lozenge>
                        <Text size="small" color="color.text.subtle">
                          Blocks {entry.blocking ?? 0} · Blocked by {entry.blocked ?? 0}
                        </Text>
                      </Inline>
                      <ProgressBar
                        value={(Number(entry.total) || 0) / maxBottleneckTotal}
                        ariaLabel={`${entry.name ?? entry.accountId} has ${entry.total ?? 0} dependencies`}
                      />
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            </Box>
          ) : null}

          {/* --------------------------- Developer tools ------------------------ */}
          {/* Kept collapsed and at the bottom so the demo view stays clean. */}
          <Box xcss={cardStyle}>
            <Stack space="space.150">
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Button appearance="subtle" onClick={() => setShowApiTest(!showApiTest)}>
                  {showApiTest ? 'Hide developer tools' : 'Show developer tools'}
                </Button>
                <Text size="small" color="color.text.subtle">
                  Raw Teamwork Graph API response (technical check).
                </Text>
              </Inline>

              {showApiTest ? (
                <Stack space="space.150">
                  <Inline space="space.100" alignBlock="center">
                    <Button onClick={runTest} isDisabled={isLoading}>
                      Test Teamwork Graph API
                    </Button>
                    {testResult && (
                      <Lozenge appearance={testResult.error ? 'removed' : 'success'}>
                        {testResult.error ? 'Error' : 'Success'}
                      </Lozenge>
                    )}
                  </Inline>
                  {testResult && (
                    <CodeBlock text={JSON.stringify(testResult, null, 2)} language="json" />
                  )}
                </Stack>
              ) : null}
            </Stack>
          </Box>

          {/* ---------------------------- Absences ---------------------------- */}
          {absenceEntries.length > 0 ? (
            <Box xcss={cardStyle}>
              <Stack space="space.100">
                <Heading size="small">Registered absences</Heading>
                <Text size="small" color="color.text.subtle">
                  Time off that overlaps the handover window.
                </Text>
                <Stack space="space.050">
                  {absenceEntries.map(([accountId, absence]) => (
                    <Inline key={accountId} space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{personName(accountId)}</Text>
                      <Lozenge appearance="removed">Absent</Lozenge>
                      <Text size="small" color="color.text.subtle">
                        {`${dayMonthYear(absence?.from)} → ${dayMonthYear(absence?.to)}`}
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
