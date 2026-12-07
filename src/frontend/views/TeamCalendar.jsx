import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  Heading,
  Inline,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
  xcss,
} from '@forge/react';
import { daysInMonth, isAwayOn, isoDay, rangesOverlap } from '../utils/overlap';
import { plural } from '../utils/text';

/* --------------------------------- Styles --------------------------------- */

/** Every column (header, cells, footer) has this width so they line up. */
const CELL = '24px';
const NAME_COLUMN = '170px';

const cellBase = {
  width: CELL,
  height: CELL,
  borderRadius: 'radius.small',
};

/** Red square: the person is away that day. */
const awayCell = xcss({ ...cellBase, backgroundColor: 'color.background.danger.bold' });

/** White square with a thin border: the person is at work that day. */
const freeCell = xcss({
  ...cellBase,
  backgroundColor: 'elevation.surface',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderColor: 'color.border',
});

/** Header / footer cells only need the width (text inside). */
const labelCell = xcss({ width: CELL });

/** Footer cell when 2+ people are away the same day: a clash. */
const clashCell = xcss({
  width: CELL,
  borderRadius: 'radius.small',
  backgroundColor: 'color.background.warning.bold',
});

const nameCell = xcss({ width: NAME_COLUMN, minWidth: NAME_COLUMN });

/* --------------------------------- Helpers -------------------------------- */

/** Saturday or Sunday (dimmed in the header). */
const isWeekend = (year, month, day) => [0, 6].includes(new Date(Date.UTC(year, month, day)).getUTCDay());

/** "December 2026" */
const monthLabel = (year, month) =>
  new Date(Date.UTC(year, month, 1)).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/* ---------------------------------- View ---------------------------------- */

/**
 * Team calendar: one row per person with registered absences, one column per
 * day of the month. Red = away, white = at work. The last row counts how many
 * people are away each day and highlights clashes (2 or more).
 */
const TeamCalendar = ({ isActive = true }) => {
  const today = new Date();
  /** Month on screen. `month` is 0-based like JavaScript dates. */
  const [view, setView] = useState({ year: today.getUTCFullYear(), month: today.getUTCMonth() });
  const [absences, setAbsences] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  // Cancelling: the absence in the confirmation modal, and the outcome.
  const [toCancel, setToCancel] = useState(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelResult, setCancelResult] = useState(null);
  const [cancelError, setCancelError] = useState('');

  const loadAbsences = async () => {
    setIsLoading(true);
    setError('');
    try {
      const list = await invoke('listAbsences');
      setAbsences(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err?.message || 'Could not read the registered absences.');
    } finally {
      setIsLoading(false);
    }
  };

  // Reload every time the tab is opened: Plan absence may have registered
  // a new absence since the last visit.
  useEffect(() => {
    if (isActive) {
      loadAbsences();
    }
  }, [isActive]);

  /**
   * Cancels the absence in the modal. The backend gives every open
   * handed-over issue back to that person first, then deletes the record.
   */
  const confirmCancel = async () => {
    const absence = toCancel;
    setToCancel(null);
    setCancelError('');
    setCancelResult(null);
    setIsCancelling(true);
    try {
      const outcome = await invoke('cancelAbsence', { assignee: absence.assignee, from: absence.from });
      setCancelResult({ name: absence.assigneeName || 'This person', ...outcome });
      await loadAbsences();
    } catch (err) {
      setCancelError(err?.message || 'Could not cancel the absence.');
    } finally {
      setIsCancelling(false);
    }
  };

  /** Moves the calendar `delta` months (-1 back, +1 forward), crossing years. */
  const changeMonth = (delta) => {
    // Old cancellation messages refer to another month; clear them.
    setCancelResult(null);
    setCancelError('');
    setView(({ year, month }) => {
      const next = new Date(Date.UTC(year, month + delta, 1));
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() };
    });
  };

  /** Opens the confirmation modal with a clean result/error state. */
  const askToCancel = (absence) => {
    setCancelResult(null);
    setCancelError('');
    setToCancel(absence);
  };

  /* ---------------------------- Derived data ---------------------------- */

  const totalDays = daysInMonth(view.year, view.month);
  const days = Array.from({ length: totalDays }, (_, index) => index + 1);
  const monthFrom = isoDay(view.year, view.month, 1);
  const monthTo = isoDay(view.year, view.month, totalDays);
  const todayIso = today.toISOString().slice(0, 10);

  /** One entry per person who is away at least one day of this month. */
  const people = Object.values(
    absences
      .filter((absence) => rangesOverlap(absence.from, absence.to, monthFrom, monthTo))
      .reduce((byPerson, absence) => {
        const person = byPerson[absence.assignee] ?? {
          id: absence.assignee,
          name: absence.assigneeName || 'Unknown',
          absences: [],
        };
        person.absences.push(absence);
        byPerson[absence.assignee] = person;
        return byPerson;
      }, {})
  ).sort((a, b) => a.name.localeCompare(b.name));

  /** How many people are away on each day of the month. */
  const awayCount = days.map(
    (day) => people.filter((person) => isAwayOn(person.absences, isoDay(view.year, view.month, day))).length
  );
  const clashDays = awayCount.filter((count) => count >= 2).length;

  /* -------------------------------- Render ------------------------------- */

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Heading size="medium">Team calendar</Heading>
          <Text color="color.text.subtle">
            Who is away each day. Red = away, white = at work.
          </Text>
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <Button appearance="subtle" onClick={() => changeMonth(-1)}>◀</Button>
          <Heading size="small">{monthLabel(view.year, view.month)}</Heading>
          <Button appearance="subtle" onClick={() => changeMonth(1)}>▶</Button>
          <Button appearance="default" onClick={loadAbsences} isDisabled={isLoading}>
            Refresh
          </Button>
        </Inline>
      </Inline>

      {error ? (
        <SectionMessage appearance="error" title="Could not load the calendar">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {isLoading ? (
        <Spinner size="large" label="Loading absences" />
      ) : people.length === 0 ? (
        <SectionMessage appearance="information" title="Nobody is away this month">
          <Text>
            Absences registered in Continuity appear here, with or without a handover.
          </Text>
        </SectionMessage>
      ) : (
        <Stack space="space.075">
          {/* Header: day numbers. Weekends dimmed, today highlighted. */}
          <Inline space="space.050" alignBlock="center">
            <Box xcss={nameCell} />
            {days.map((day) => {
              const isToday = isoDay(view.year, view.month, day) === todayIso;
              return (
                <Box key={day} xcss={labelCell}>
                  <Text
                    size="small"
                    align="center"
                    weight={isToday ? 'bold' : 'regular'}
                    color={
                      isToday
                        ? 'color.text.brand'
                        : isWeekend(view.year, view.month, day)
                          ? 'color.text.subtlest'
                          : 'color.text.subtle'
                    }
                  >
                    {String(day)}
                  </Text>
                </Box>
              );
            })}
          </Inline>

          {/* One row per person. */}
          {people.map((person) => (
            <Inline key={person.id} space="space.050" alignBlock="center">
              <Box xcss={nameCell}>
                <Text weight="medium" maxLines={1}>{person.name}</Text>
              </Box>
              {days.map((day) => (
                <Box
                  key={day}
                  xcss={isAwayOn(person.absences, isoDay(view.year, view.month, day)) ? awayCell : freeCell}
                />
              ))}
            </Inline>
          ))}

          {/* Footer: how many are away each day; 2+ is a clash. */}
          <Inline space="space.050" alignBlock="center">
            <Box xcss={nameCell}>
              <Text size="small" weight="bold">Away that day</Text>
            </Box>
            {awayCount.map((count, index) => (
              <Box key={days[index]} xcss={count >= 2 ? clashCell : labelCell}>
                <Text size="small" align="center" weight={count >= 2 ? 'bold' : 'regular'}>
                  {count > 0 ? String(count) : ''}
                </Text>
              </Box>
            ))}
          </Inline>

          {clashDays > 0 ? (
            <SectionMessage appearance="warning" title={`${plural(clashDays, 'day')} with 2 or more people away`}>
              <Text>Check those days before planning another absence or handing work over.</Text>
            </SectionMessage>
          ) : null}

          {/* Absences this month, each one can be cancelled. */}
          <Stack space="space.100">
            <Heading size="small">Absences this month</Heading>
            {absences
              .filter((absence) => rangesOverlap(absence.from, absence.to, monthFrom, monthTo))
              .map((absence) => (
                <Inline
                  key={`${absence.assignee}:${absence.from}`}
                  space="space.150"
                  alignBlock="center"
                  spread="space-between"
                  shouldWrap
                >
                  <Inline space="space.150" alignBlock="center">
                    <User accountId={absence.assignee} />
                    <Text>{`${absence.from.split('-').reverse().join('/')} → ${absence.to
                      .split('-')
                      .reverse()
                      .join('/')}`}</Text>
                    {(absence.handedOver ?? []).length > 0 ? (
                      <Lozenge appearance="inprogress">
                        {`${plural(absence.handedOver.length, 'issue')} handed over`}
                      </Lozenge>
                    ) : (
                      <Lozenge>no handover</Lozenge>
                    )}
                  </Inline>
                  <Button
                    appearance="subtle"
                    onClick={() => askToCancel(absence)}
                    isDisabled={isCancelling}
                  >
                    Cancel absence
                  </Button>
                </Inline>
              ))}
          </Stack>
        </Stack>
      )}

      {isCancelling ? <Spinner size="medium" label="Cancelling the absence" /> : null}

      {cancelResult ? (
        <SectionMessage appearance="success" title={`${cancelResult.name}'s absence was cancelled`}>
          <Text>
            {(cancelResult.returned ?? []).length > 0
              ? `${plural(cancelResult.returned.length, 'issue')} went back to ${cancelResult.name}: ${cancelResult.returned.join(', ')}.`
              : 'No open issues had to be given back.'}
            {(cancelResult.alreadyDone ?? []).length > 0
              ? ` ${plural(cancelResult.alreadyDone.length, 'finished issue')} stayed where ${cancelResult.alreadyDone.length === 1 ? 'it was' : 'they were'}.`
              : ''}
            {(cancelResult.alreadyBack ?? []).length > 0
              ? ` ${plural(cancelResult.alreadyBack.length, 'issue')} ${cancelResult.alreadyBack.length === 1 ? 'was' : 'were'} already back.`
              : ''}
          </Text>
        </SectionMessage>
      ) : null}

      {cancelError ? (
        <SectionMessage appearance="error" title="Could not cancel the absence">
          <Text>{cancelError}</Text>
        </SectionMessage>
      ) : null}

      <ModalTransition>
        {toCancel ? (
          <Modal onClose={() => setToCancel(null)}>
            <ModalHeader>
              <ModalTitle appearance="warning">{`Cancel ${toCancel.assigneeName || 'this person'}'s absence?`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>{`${toCancel.from.split('-').reverse().join('/')} → ${toCancel.to
                  .split('-')
                  .reverse()
                  .join('/')}`}</Text>
                {(toCancel.handedOver ?? []).length > 0 ? (
                  <Text>
                    {`${plural(toCancel.handedOver.length, 'issue')} ${toCancel.handedOver.length === 1 ? 'was' : 'were'} handed over for this absence. Every one that is still open will go back to ${toCancel.assigneeName || 'this person'}; finished ones stay as they are.`}
                  </Text>
                ) : (
                  <Text>Nothing was handed over, so only the absence is removed.</Text>
                )}
                <Text color="color.text.subtle">
                  If the dates changed, plan the new absence again afterwards.
                </Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setToCancel(null)}>
                Keep it
              </Button>
              <Button appearance="warning" onClick={confirmCancel}>
                Cancel absence
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

export default TeamCalendar;