import React, { useState } from 'react';
import { invoke } from '@forge/bridge';
import { availabilityOf } from '../utils/overlap';
import {
  Box,
  Button,
  Checkbox,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  User,
  UserPicker,
  xcss,
} from '@forge/react';
import { plural } from '../utils/text';

/**
 * Handover panel: distribute the absent person's issues among one or more
 * colleagues.
 *
 * Uses the `assignments` shape of `HandoverRequest` (one owner per issue), so
 * the whole distribution is ONE resolver call and ONE Confluence page that
 * lists the work grouped by receiver.
 *
 * The parent gives it a `key` that changes per simulation so the panel starts
 * empty for every new simulation.
 *
 * UI Kit only: every element below is exported by `@forge/react`.
 */

/**
 * Must match MAX_ISSUES_PER_HANDOVER in `src/resolvers/handover.js`: one
 * resolver call cannot reassign more than this (25s runtime budget). It is a
 * limit on the TOTAL of the distribution, whatever the number of receivers.
 */
const MAX_ISSUES = 20;

/** How many issues the list shows at once ("Show more" adds this many). */
const PAGE_SIZE = 10;

const summaryCardStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.large',
  padding: 'space.200',
  flexGrow: 1,
  minWidth: '240px',
});

const issueRowStyle = xcss({
  borderBottomStyle: 'solid',
  borderBottomWidth: 'border.width',
  borderBottomColor: 'color.border',
  paddingBlock: 'space.100',
});

const selectBoxStyle = xcss({ width: '240px' });

/**
 * @param {object} props
 * @param {import('../../types/contracts').AffectedIssue[]} props.issues
 *   Issues left without an owner, straight from the `simulate` response.
 * @param {string} [props.absentAssignee]
 *   accountId of the person going away. Excluded from AI suggestions: an
 *   absence handover must not send work back to the person who is away.
 * @param {(response: import('../../types/contracts').HandoverResponse) => void} [props.onComplete]
 *   Called once the handover succeeded, with the resolver response.
 * @param {boolean} [props.preview] When true, nothing is written: the
 *   distribution is shown as a preview only (used by the read-only simulator).
 */
const HandoverPanel = ({
  issues,
  absentAssignee = '',
  absences = [],
  absenceRange = null,
  onComplete,
  preview = false,
}) => {
  /**
   * People who receive work. `slot` is a stable id for each picker row (React
   * key); `id`/`name` stay empty until a person is chosen in that row.
   */
  const [receivers, setReceivers] = useState([{ slot: 1, id: '', name: '' }]);
  const [nextSlot, setNextSlot] = useState(2);

  /** issueKey -> accountId of the receiver. Nothing is assigned by default. */
  const [assignments, setAssignments] = useState({});
  /**
   * issueKey -> true when the user unchecked "AI note" for that issue.
   * Those issues are still reassigned, but no comment is posted on them.
   */
  const [noteOptOut, setNoteOptOut] = useState({});
  /**
   * issueKey -> comment written by the user. When present, that text replaces
   * the AI note for the issue and is signed with the author's name.
   */
  const [customComments, setCustomComments] = useState({});
  /** issueKey -> true while its comment box is expanded. */
  const [openComments, setOpenComments] = useState({});
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const [suggestMessage, setSuggestMessage] = useState('');
  const [lastSuggestions, setLastSuggestions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  // Per-row warnings in step 1, keyed by receiver slot: { 2: 'Ryan is away…' }.
  const [receiverWarnings, setReceiverWarnings] = useState({});
  /** @type {[import('../../types/contracts').HandoverResponse | null, Function]} */
  const [result, setResult] = useState(null);
  /** Snapshot of the distribution that was sent, for the success screen. */
  const [sentGroups, setSentGroups] = useState([]);

  /* ---------------------------- Derived data ---------------------------- */

  /**
   * One handover call cannot reassign more than MAX_ISSUES (the resolver has
   * the same cap for the 25s runtime budget). A large absence can return 100
   * issues, so the panel works on the first batch and invites the user to do
   * another handover for the rest.
   */
  const handoverIssues = issues.slice(0, MAX_ISSUES);

  const chosen = receivers.filter((receiver) => receiver.id);
  const nameOf = (id) => chosen.find((receiver) => receiver.id === id)?.name || 'Person';

  /** "2026-12-20" -> "20/12". */
  const dayMonth = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

  /** Is this person away during the absence being planned? free | partial | away */
  const availability = (accountId) =>
    absenceRange
      ? availabilityOf(accountId, absences, absenceRange.from, absenceRange.to)
      : { level: 'free', clashes: [] };

  /** "20/12 – 30/12" for the absences that clash. */
  const clashText = (clashes) =>
    clashes.map((absence) => `${dayMonth(absence.from)} – ${dayMonth(absence.to)}`).join(', ');

  /** Options of every "Asignar a…" dropdown. */
  const receiverOptions = chosen.map((receiver) => ({
    label: receiver.name || 'Person',
    value: receiver.id,
  }));

  /** [{ id, name, keys }] for every receiver with at least one issue. */
  const groups = chosen
    .map((receiver) => ({
      id: receiver.id,
      name: receiver.name || 'Person',
      keys: handoverIssues
        .map((issue) => issue.key)
        .filter((key) => assignments[key] === receiver.id),
    }))
    .filter((group) => group.keys.length > 0);

  const assignedCount = groups.reduce((total, group) => total + group.keys.length, 0);

  /* ------------------------------ Receivers ----------------------------- */

  const addReceiver = () => {
    setReceivers((current) => [...current, { slot: nextSlot, id: '', name: '' }]);
    setNextSlot((slot) => slot + 1);
  };

  /** Removes a receiver row and un-assigns its issues. */
  const removeReceiver = (slot) => {
    const removed = receivers.find((receiver) => receiver.slot === slot);
    setReceivers((current) => current.filter((receiver) => receiver.slot !== slot));
    // Its warning (if any) goes away with the row.
    setReceiverWarnings((current) => {
      const next = { ...current };
      delete next[slot];
      return next;
    });
    if (removed?.id) {
      setAssignments((current) =>
        Object.fromEntries(Object.entries(current).filter(([, id]) => id !== removed.id))
      );
    }
  };

  /**
   * A picker changed. If the row already had a person, their issues move to the
   * new person (or become unassigned when the picker is cleared).
   */
  const changeReceiver = (slot, user) => {
    const newId = user?.id ?? '';
    const oldId = receivers.find((receiver) => receiver.slot === slot)?.id ?? '';

    if (newId && receivers.some((receiver) => receiver.slot !== slot && receiver.id === newId)) {
      setError('That person is already in the list.');
      return;
    }
    if (newId && availability(newId).level === 'away') {
      // Shown right under this row, not at the bottom of the panel.
      setReceiverWarnings((current) => ({
        ...current,
        [slot]: `${user?.name ?? 'This person'} is away the whole time (${clashText(
          availability(newId).clashes
        )}). Pick someone else.`,
      }));
      return;
    }
    // A valid choice clears this row's warning.
    setReceiverWarnings((current) => {
      const next = { ...current };
      delete next[slot];
      return next;
    });
    setError('');

    setReceivers((current) =>
      current.map((receiver) =>
        receiver.slot === slot ? { ...receiver, id: newId, name: user?.name ?? '' } : receiver
      )
    );

    if (oldId) {
      setAssignments((current) => {
        const next = {};
        for (const [key, id] of Object.entries(current)) {
          if (id !== oldId) {
            next[key] = id;
          } else if (newId) {
            next[key] = newId;
          }
        }
        return next;
      });
    }
  };

  /* ----------------------------- Assignments ---------------------------- */

  const assignIssue = (key, option) => {
    setAssignments((current) => {
      const next = { ...current };
      if (option?.value) {
        next[key] = option.value;
      } else {
        delete next[key];
      }
      return next;
    });
  };

  /** Opt an issue out of (or back into) the AI comment. */
  const toggleNote = (key, isChecked) => {
    setNoteOptOut((current) => {
      const next = { ...current };
      if (isChecked) {
        delete next[key];
      } else {
        next[key] = true;
      }
      return next;
    });
  };

  /** Expands or collapses the "write your own comment" box of an issue. */
  const toggleCommentBox = (key) => {
    setOpenComments((current) => ({ ...current, [key]: !current[key] }));
  };

  /** Stores a user comment; empty values are dropped so they are not sent. */
  const setCustomComment = (key, value) => {
    setCustomComments((current) => {
      const next = { ...current };
      if (value.trim()) {
        next[key] = value;
      } else {
        delete next[key];
      }
      return next;
    });
  };

  /** Quick action: every visible, still unassigned issue goes to one person. */
  const assignRestTo = (id) => {
    setAssignments((current) => {
      const next = { ...current };
      for (const issue of handoverIssues.slice(0, visibleCount)) {
        if (!next[issue.key]) {
          next[issue.key] = id;
        }
      }
      return next;
    });
  };

  /** Asks the AI to propose an owner for each issue. */
  const handleSuggest = async () => {
    setIsSuggesting(true);
    setSuggestError('');
    setSuggestMessage('');
    setLastSuggestions([]);

    try {
      const { suggestions: rawSuggestions } = await invoke('suggestAssignees', {
        issues: handoverIssues.map((issue) => ({
          key: issue.key,
          summary: issue.summary,
          team: String(issue.key).split('-')[0],
        })),
        // Never suggest the person who is going away as the new owner.
        excludeAccountId: absentAssignee,
      });

      if (!Array.isArray(rawSuggestions) || rawSuggestions.length === 0) {
        setSuggestError('No suggestions were returned.');
        return;
      }

      // Never suggest someone who is away during the whole absence.
      const suggestions = rawSuggestions.filter(
        (suggestion) =>
          !suggestion.assigneeAccountId || availability(suggestion.assigneeAccountId).level !== 'away'
      );
      if (suggestions.length === 0) {
        setSuggestError('Everyone the AI suggested is away during this absence.');
        return;
      }

      setLastSuggestions(suggestions);
      // The receiver rows are rebuilt below, so old per-row warnings (e.g.
      // "X is away the whole time") no longer belong to any row.
      setReceiverWarnings({});

      // Add suggested receivers that are not already in the list. Empty
      // placeholder rows are dropped first, so applying the AI does not leave
      // an unused "Person 1" row above the suggested people.
      setReceivers((current) => {
        const filled = current.filter((receiver) => receiver.id);
        const existingIds = new Set(filled.map((receiver) => receiver.id));
        const newReceivers = [...filled];
        let slot = current.length
          ? Math.max(...current.map((receiver) => receiver.slot)) + 1
          : 1;
        for (const suggestion of suggestions) {
          if (suggestion.assigneeAccountId && !existingIds.has(suggestion.assigneeAccountId)) {
            existingIds.add(suggestion.assigneeAccountId);
            newReceivers.push({
              slot: slot++,
              id: suggestion.assigneeAccountId,
              name: suggestion.assigneeName,
            });
          }
        }
        // Safety net: never render a receiver section with zero rows.
        if (newReceivers.length === 0) {
          newReceivers.push({ slot: slot++, id: '', name: '' });
        }
        setNextSlot(slot);
        return newReceivers;
      });

      // Assign each issue to its suggested owner.
      setAssignments((current) => {
        const next = { ...current };
        for (const suggestion of suggestions) {
          if (suggestion.assigneeAccountId) {
            next[suggestion.key] = suggestion.assigneeAccountId;
          }
        }
        return next;
      });

      setSuggestMessage(
        `Suggested owners for ${plural(suggestions.length, 'issue')}. Review and adjust before confirming.`
      );
    } catch (err) {
      setSuggestError(err?.message || 'Could not get suggestions.');
    } finally {
      setIsSuggesting(false);
    }
  };

  /* ------------------------------- Submit ------------------------------- */

  /** First click: validate and show the distribution. Nothing is written. */
  const openConfirm = () => {
    if (groups.length === 0) {
      setError('Assign at least one issue to someone.');
      return;
    }
    if (assignedCount > MAX_ISSUES) {
      setError(
        `You assigned ${assignedCount} issues: the maximum per handover is ${MAX_ISSUES}. Remove some and do another handover later.`
      );
      return;
    }
    setError('');
    setIsConfirmOpen(true);
  };

  /**
   * Second click (inside the modal): the only place that writes. One call with
   * every { key, assignee } pair; the backend reassigns and creates the page.
   */
  const handleConfirm = async () => {
    setIsConfirmOpen(false);
    setError('');
    setIsLoading(true);

    const assignmentList = groups.flatMap((group) =>
      group.keys.map((key) => ({ key, assignee: group.id }))
    );

    // Issues the user opted out of: reassigned, but without an AI comment.
    // A custom comment wins over the opt-out, so those keys are not skipped.
    const skipCommentKeys = handoverIssues
      .map((issue) => issue.key)
      .filter((key) => noteOptOut[key] && assignments[key] && !customComments[key]);

    // Comments written by the user: they replace the AI note for those issues.
    const customCommentList = Object.entries(customComments)
      .map(([key, comment]) => ({ key, comment: String(comment).trim() }))
      .filter((item) => item.comment && assignments[item.key]);

    if (preview) {
      // Preview only: show the distribution as if it had happened, but never
      // touch Jira or Confluence.
      setSentGroups(groups);
      const previewResponse = { reassigned: assignmentList, confluencePageUrl: '', notes: [] };
      setResult(previewResponse);
      onComplete?.(previewResponse);
      setIsLoading(false);
      return;
    }

    try {
      // HandoverRequest, `assignments` shape plus the per-issue comment opt-out.
      const response = await invoke('handover', {
        assignments: assignmentList,
        skipCommentKeys,
        customComments: customCommentList,
      });
      setSentGroups(groups);
      setResult(response);
      onComplete?.(response);
    } catch (err) {
      // The resolver says which issues were already reassigned, if any.
      setError(err?.message || 'Could not complete the handover.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Back to an empty panel ("Do another handover"). */
  const reset = () => {
    setReceivers([{ slot: nextSlot, id: '', name: '' }]);
    setNextSlot((slot) => slot + 1);
    setAssignments({});
    setNoteOptOut({});
    setCustomComments({});
    setOpenComments({});
    setVisibleCount(PAGE_SIZE);
    setResult(null);
    setSentGroups([]);
    setError('');
    setIsConfirmOpen(false);
  };

  /* ------------------------------ Success ------------------------------- */

  if (result) {
    return (
      <Stack space="space.300">
        <Heading size="medium">
          {preview ? 'Handover preview' : 'Handover completed'}
        </Heading>
        <SectionMessage
          appearance={preview ? 'information' : 'success'}
          title={
            preview
              ? 'Preview of the distribution (no changes were made)'
              : `${plural(result.reassigned.length, 'issue')} handed over to ${plural(sentGroups.length, 'person', 'people')}`
          }
        >
          <Stack space="space.100">
            <Text>
              {preview
                ? 'This is a preview: no issues were reassigned and no Confluence page was created. In a real handover the same distribution would be applied.'
                : 'The handover page has been created with the distribution and context for each issue.'}
            </Text>
            {!preview && result.confluencePageUrl ? (
              <Box>
                <Link href={result.confluencePageUrl} openNewTab>
                  Open the page in Confluence
                </Link>
              </Box>
            ) : null}
          </Stack>
        </SectionMessage>

        <Inline space="space.200" shouldWrap>
          {sentGroups.map((group) => (
            <Box key={group.id} xcss={summaryCardStyle}>
              <Stack space="space.100">
                <Inline spread="space-between" alignBlock="center">
                  <User accountId={group.id} />
                  <Lozenge appearance="success">{plural(group.keys.length, 'issue')}</Lozenge>
                </Inline>
                {group.keys.map((key) => {
                  const note = result.notes.find((item) => item.key === key);
                  return (
                    <Text key={key} size="small">
                      {note ? `${key}: ${note.note}` : key}
                    </Text>
                  );
                })}
              </Stack>
            </Box>
          ))}
        </Inline>

        <Inline>
          <Button appearance="default" onClick={reset}>
            {preview ? 'Preview another distribution' : 'Do another handover'}
          </Button>
        </Inline>
      </Stack>
    );
  }

  /* -------------------------------- Form -------------------------------- */

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="medium">
          {preview ? 'Distribute the work (preview)' : 'Distribute the work'}
        </Heading>
        <Text>
          {preview
            ? 'Choose who would receive the work and assign each issue to one of them. This is a preview: nothing is written to Jira or Confluence.'
            : 'Choose who receives the work and assign each issue to one of them. A handover page will be created in Confluence with the distribution.'}
        </Text>
      </Stack>

      {/* A large absence can return 100 issues, but one handover writes at
          most 20. Be explicit so nobody thinks the rest was lost. */}
      {issues.length > MAX_ISSUES ? (
        <SectionMessage appearance="information" title="Large absence">
          <Text>
            {`This handover handles up to ${MAX_ISSUES} issues at a time. Showing the first ${MAX_ISSUES} of ${issues.length}; confirm this batch and repeat the handover for the rest.`}
          </Text>
        </SectionMessage>
      ) : null}

      {/* AI suggestion: ask the model to propose an owner per issue. */}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button
          appearance="primary"
          iconBefore="lightbulb"
          onClick={handleSuggest}
          isDisabled={isSuggesting || handoverIssues.length === 0}
        >
          {isSuggesting ? 'Asking AI…' : 'Suggest assignees with AI'}
        </Button>
        {isSuggesting ? <Spinner size="small" label="Thinking" /> : null}
      </Inline>

      {suggestError ? (
        <SectionMessage appearance="error" title="Could not suggest">
          <Text>{suggestError}</Text>
        </SectionMessage>
      ) : null}

      {suggestMessage ? (
        <SectionMessage appearance="success" title="Suggestions applied">
          <Stack space="space.050">
            <Text>{suggestMessage}</Text>
            {lastSuggestions.length > 0 ? (
              <Stack space="space.025">
                {lastSuggestions.map((suggestion) => (
                  <Text key={suggestion.key} size="small">
                    {`${suggestion.key} → ${suggestion.assigneeName}: ${suggestion.reason}`}
                  </Text>
                ))}
              </Stack>
            ) : null}
          </Stack>
        </SectionMessage>
      ) : null}

      {/* Step 1: receivers. */}
      <Stack space="space.150">
        <Heading size="small">1. Who receives the work?</Heading>
        {receivers.map((receiver, index) => (
          <Stack key={receiver.slot} space="space.050">
          <Inline space="space.100" alignBlock="end" grow="fill">
            <Box xcss={xcss({ flexGrow: 1 })}>
              {/*
                UserPicker is uncontrolled: it keeps whatever was typed and the
                code cannot change it later (e.g. when the AI replaces people).
                So it is only used to PICK someone; once a row has a person,
                the row shows that person from our state, never stale text.
              */}
              {receiver.id ? (
                <Stack space="space.050">
                  <Text size="small" weight="bold">{`Person ${index + 1}`}</Text>
                  <User accountId={receiver.id} />
                </Stack>
              ) : (
                <UserPicker
                  name={`receiver-${receiver.slot}`}
                  label={`Person ${index + 1}`}
                  placeholder="Search by name or email"
                  onChange={(user) => changeReceiver(receiver.slot, user)}
                />
              )}
            </Box>
            {receiver.id ? (
              // Empties the row (its issues become unassigned) so a new
              // person can be picked.
              <Button appearance="subtle" onClick={() => changeReceiver(receiver.slot, null)}>
                Change
              </Button>
            ) : null}
            {receiver.id && availability(receiver.id).level === 'partial' ? (
              <Box xcss={xcss({ paddingBlock: 'space.100' })}>
                <Lozenge appearance="moved">
                  {`Away ${clashText(availability(receiver.id).clashes)}`}
                </Lozenge>
              </Box>
            ) : null}
            {receivers.length > 1 ? (
              <Button appearance="subtle" onClick={() => removeReceiver(receiver.slot)}>
                Remove
              </Button>
            ) : null}
          </Inline>
          {receiverWarnings[receiver.slot] ? (
            <SectionMessage appearance="warning">
              <Text>{receiverWarnings[receiver.slot]}</Text>
            </SectionMessage>
          ) : null}
          </Stack>
        ))}
        <Inline>
          <Button appearance="default" onClick={addReceiver}>
            + Add another person
          </Button>
        </Inline>
      </Stack>

      {/* Step 2: one dropdown per issue. */}
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading size="small">2. Assign each issue</Heading>
          {chosen.length > 0 ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtle">
                Assign unassigned visible ones to:
              </Text>
              {chosen.map((receiver) => (
                <Button key={receiver.id} appearance="subtle" onClick={() => assignRestTo(receiver.id)}>
                  {receiver.name || 'Person'}
                </Button>
              ))}
            </Inline>
          ) : null}
        </Inline>

        {chosen.length === 0 ? (
          <HelperMessage>First pick at least one person in step 1.</HelperMessage>
        ) : (
          <HelperMessage>
            Each issue gets an AI note as a Jira comment. Write your own comment to replace it, or
            uncheck “AI note” to skip it.
          </HelperMessage>
        )}

        {handoverIssues.slice(0, visibleCount).map((issue) => {
          const assignedId = assignments[issue.key];
          const value = assignedId ? { label: nameOf(assignedId), value: assignedId } : null;
          return (
            <Box key={issue.key} xcss={issueRowStyle}>
              <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
                <Inline space="space.100" alignBlock="center">
                  <Text weight="bold">{issue.key}</Text>
                  <Text>{issue.summary}</Text>
                </Inline>
                <Inline space="space.100" alignBlock="center">
                  <Button appearance="subtle" onClick={() => toggleCommentBox(issue.key)}>
                    {openComments[issue.key]
                      ? 'Hide comment'
                      : customComments[issue.key]
                        ? 'Edit comment'
                        : 'Comment'}
                  </Button>
                  {customComments[issue.key] ? (
                    <Lozenge appearance="success">Your comment</Lozenge>
                  ) : (
                    <Checkbox
                      label="AI note"
                      value={issue.key}
                      defaultChecked={!noteOptOut[issue.key]}
                      onChange={({ isChecked }) => toggleNote(issue.key, isChecked)}
                    />
                  )}
                  <Box xcss={selectBoxStyle}>
                    <Select
                      inputId={`assign-${issue.key}`}
                      placeholder="Assign to…"
                      options={receiverOptions}
                      value={value}
                      isClearable
                      isDisabled={chosen.length === 0}
                      onChange={(option) => assignIssue(issue.key, option)}
                    />
                  </Box>
                </Inline>
              </Inline>
              {openComments[issue.key] ? (
                <Box xcss={xcss({ paddingTop: 'space.100' })}>
                  <Stack space="space.050">
                    <Label labelFor={`comment-${issue.key}`}>Your comment</Label>
                    <TextArea
                      id={`comment-${issue.key}`}
                      name={`comment-${issue.key}`}
                      placeholder="This replaces the AI note and is posted with your name."
                      value={customComments[issue.key] ?? ''}
                      onChange={(event) => setCustomComment(issue.key, event?.target?.value ?? '')}
                      minimumRows={2}
                      resize="smart"
                    />
                  </Stack>
                </Box>
              ) : null}
            </Box>
          );
        })}

        {handoverIssues.length > visibleCount ? (
          <Inline>
            <Button
              appearance="subtle"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            >
              {`Show ${Math.min(PAGE_SIZE, handoverIssues.length - visibleCount)} more (${
                handoverIssues.length - visibleCount
              } remaining)`}
            </Button>
          </Inline>
        ) : null}
      </Stack>

      {/* Step 3: live summary per receiver. */}
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
          <Heading size="small">3. Summary</Heading>
          <Lozenge appearance={assignedCount > MAX_ISSUES ? 'removed' : 'default'}>
            {`${assignedCount} / ${MAX_ISSUES} assigned`}
          </Lozenge>
        </Inline>
        {groups.length === 0 ? (
          <Text color="color.text.subtle">You have not assigned any issue yet.</Text>
        ) : (
          <Inline space="space.200" shouldWrap>
            {groups.map((group) => (
              <Box key={group.id} xcss={summaryCardStyle}>
                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center">
                    <User accountId={group.id} />
                    <Lozenge appearance="inprogress">
                      {plural(group.keys.length, 'issue')}
                    </Lozenge>
                  </Inline>
                  <Text size="small">{group.keys.join(', ')}</Text>
                </Stack>
              </Box>
            ))}
          </Inline>
        )}
      </Stack>

      <Inline>
        <Button appearance="primary" onClick={openConfirm} isDisabled={isLoading}>
          {isLoading
            ? preview
              ? 'Previewing…'
              : 'Handing over…'
            : preview
              ? 'Preview handover'
              : 'Confirm handover'}
        </Button>
      </Inline>

      {isLoading ? (
        <Spinner size="medium" label={preview ? 'Previewing' : 'Handing over'} />
      ) : null}

      {error ? (
        <SectionMessage appearance="error" title="Could not hand over">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {/* Last safety net before writing to Jira and Confluence. */}
      <ModalTransition>
        {isConfirmOpen ? (
          <Modal onClose={() => setIsConfirmOpen(false)}>
            <ModalHeader>
              <ModalTitle appearance="warning">
                {preview ? 'Preview the handover?' : 'Confirm the handover?'}
              </ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  {preview
                    ? `You are about to preview how ${plural(assignedCount, 'issue')} would be shared among ${plural(groups.length, 'person', 'people')}. No changes will be made to Jira or Confluence.`
                    : `You are about to reassign ${plural(assignedCount, 'issue')} to ${plural(groups.length, 'person', 'people')} and create a handover page in Confluence.`}
                </Text>
                {groups.map((group) => (
                  <Stack key={group.id} space="space.025">
                    <Text weight="bold">{`${group.name} (${group.keys.length})`}</Text>
                    <Text size="small">{group.keys.join(', ')}</Text>
                  </Stack>
                ))}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setIsConfirmOpen(false)}>
                Cancel
              </Button>
              <Button appearance="primary" onClick={handleConfirm}>
                {preview ? 'Preview' : 'Yes, hand over'}
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

export default HandoverPanel;
