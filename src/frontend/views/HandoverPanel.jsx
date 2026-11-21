import React, { useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  Heading,
  HelperMessage,
  Inline,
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
  User,
  UserPicker,
  xcss,
} from '@forge/react';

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

/** How many issues the list shows at once ("Mostrar más" adds this many). */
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
 * @param {() => void} [props.onComplete] Called once every handover succeeded.
 */
const HandoverPanel = ({ issues, onComplete }) => {
  /**
   * People who receive work. `slot` is a stable id for each picker row (React
   * key); `id`/`name` stay empty until a person is chosen in that row.
   */
  const [receivers, setReceivers] = useState([{ slot: 1, id: '', name: '' }]);
  const [nextSlot, setNextSlot] = useState(2);

  /** issueKey -> accountId of the receiver. Nothing is assigned by default. */
  const [assignments, setAssignments] = useState({});
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  /** @type {[import('../../types/contracts').HandoverResponse | null, Function]} */
  const [result, setResult] = useState(null);
  /** Snapshot of the distribution that was sent, for the success screen. */
  const [sentGroups, setSentGroups] = useState([]);

  /* ---------------------------- Derived data ---------------------------- */

  const chosen = receivers.filter((receiver) => receiver.id);
  const nameOf = (id) => chosen.find((receiver) => receiver.id === id)?.name || 'Persona';

  /** Options of every "Asignar a…" dropdown. */
  const receiverOptions = chosen.map((receiver) => ({
    label: receiver.name || 'Persona',
    value: receiver.id,
  }));

  /** [{ id, name, keys }] for every receiver with at least one issue. */
  const groups = chosen
    .map((receiver) => ({
      id: receiver.id,
      name: receiver.name || 'Persona',
      keys: issues.map((issue) => issue.key).filter((key) => assignments[key] === receiver.id),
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
      setError('Esa persona ya está en la lista.');
      return;
    }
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

  /** Quick action: every visible, still unassigned issue goes to one person. */
  const assignRestTo = (id) => {
    setAssignments((current) => {
      const next = { ...current };
      for (const issue of issues.slice(0, visibleCount)) {
        if (!next[issue.key]) {
          next[issue.key] = id;
        }
      }
      return next;
    });
  };

  /* ------------------------------- Submit ------------------------------- */

  /** First click: validate and show the distribution. Nothing is written. */
  const openConfirm = () => {
    if (groups.length === 0) {
      setError('Asigna al menos una issue a alguien.');
      return;
    }
    if (assignedCount > MAX_ISSUES) {
      setError(
        `Has asignado ${assignedCount} issues: el máximo por traspaso es ${MAX_ISSUES}. Quita algunas y haz otro traspaso después.`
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

    try {
      // HandoverRequest, `assignments` shape: no other fields.
      const response = await invoke('handover', { assignments: assignmentList });
      setSentGroups(groups);
      setResult(response);
      onComplete?.();
    } catch (err) {
      // The resolver says which issues were already reassigned, if any.
      setError(err?.message || 'No se pudo completar el traspaso.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Back to an empty panel ("Hacer otro traspaso"). */
  const reset = () => {
    setReceivers([{ slot: nextSlot, id: '', name: '' }]);
    setNextSlot((slot) => slot + 1);
    setAssignments({});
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
        <Heading size="medium">Traspaso completado</Heading>
        <SectionMessage
          appearance="success"
          title={`${result.reassigned.length} issue(s) repartidas entre ${sentGroups.length} persona(s)`}
        >
          <Stack space="space.100">
            <Text>Se ha creado la página de traspaso con el reparto y el contexto de cada issue.</Text>
            <Box>
              <Link href={result.confluencePageUrl} openNewTab>
                Abrir la página en Confluence
              </Link>
            </Box>
          </Stack>
        </SectionMessage>

        <Inline space="space.200" shouldWrap>
          {sentGroups.map((group) => (
            <Box key={group.id} xcss={summaryCardStyle}>
              <Stack space="space.100">
                <Inline spread="space-between" alignBlock="center">
                  <User accountId={group.id} />
                  <Lozenge appearance="success">{`${group.keys.length} tarea(s)`}</Lozenge>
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
            Hacer otro traspaso
          </Button>
        </Inline>
      </Stack>
    );
  }

  /* -------------------------------- Form -------------------------------- */

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="medium">Repartir el trabajo</Heading>
        <Text>
          Elige quién recibe el trabajo y asigna cada issue a una de esas personas.
          Se creará una página de traspaso en Confluence con el reparto.
        </Text>
      </Stack>

      {/* Step 1: receivers. */}
      <Stack space="space.150">
        <Heading size="small">1. ¿Quién recibe el trabajo?</Heading>
        {receivers.map((receiver, index) => (
          <Inline key={receiver.slot} space="space.100" alignBlock="end" grow="fill">
            <Box xcss={xcss({ flexGrow: 1 })}>
              <UserPicker
                name={`receiver-${receiver.slot}`}
                label={`Persona ${index + 1}`}
                placeholder="Busca por nombre o email"
                onChange={(user) => changeReceiver(receiver.slot, user)}
              />
            </Box>
            {receivers.length > 1 ? (
              <Button appearance="subtle" onClick={() => removeReceiver(receiver.slot)}>
                Quitar
              </Button>
            ) : null}
          </Inline>
        ))}
        <Inline>
          <Button appearance="default" onClick={addReceiver}>
            + Añadir otra persona
          </Button>
        </Inline>
      </Stack>

      {/* Step 2: one dropdown per issue. */}
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Heading size="small">2. Asigna cada issue</Heading>
          {chosen.length > 0 ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text size="small" color="color.text.subtle">
                Asignar las visibles sin asignar a:
              </Text>
              {chosen.map((receiver) => (
                <Button key={receiver.id} appearance="subtle" onClick={() => assignRestTo(receiver.id)}>
                  {receiver.name || 'Persona'}
                </Button>
              ))}
            </Inline>
          ) : null}
        </Inline>

        {chosen.length === 0 ? (
          <HelperMessage>Primero elige al menos una persona en el paso 1.</HelperMessage>
        ) : null}

        {issues.slice(0, visibleCount).map((issue) => {
          const assignedId = assignments[issue.key];
          const value = assignedId ? { label: nameOf(assignedId), value: assignedId } : null;
          return (
            <Box key={issue.key} xcss={issueRowStyle}>
              <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
                <Inline space="space.100" alignBlock="center">
                  <Text weight="bold">{issue.key}</Text>
                  <Text>{issue.summary}</Text>
                </Inline>
                <Box xcss={selectBoxStyle}>
                  <Select
                    inputId={`assign-${issue.key}`}
                    placeholder="Asignar a…"
                    options={receiverOptions}
                    value={value}
                    isClearable
                    isDisabled={chosen.length === 0}
                    onChange={(option) => assignIssue(issue.key, option)}
                  />
                </Box>
              </Inline>
            </Box>
          );
        })}

        {issues.length > visibleCount ? (
          <Inline>
            <Button
              appearance="subtle"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            >
              {`Mostrar ${Math.min(PAGE_SIZE, issues.length - visibleCount)} más (${
                issues.length - visibleCount
              } restantes)`}
            </Button>
          </Inline>
        ) : null}
      </Stack>

      {/* Step 3: live summary per receiver. */}
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
          <Heading size="small">3. Resumen</Heading>
          <Lozenge appearance={assignedCount > MAX_ISSUES ? 'removed' : 'default'}>
            {`${assignedCount} / ${MAX_ISSUES} asignadas`}
          </Lozenge>
        </Inline>
        {groups.length === 0 ? (
          <Text color="color.text.subtle">Todavía no has asignado ninguna issue.</Text>
        ) : (
          <Inline space="space.200" shouldWrap>
            {groups.map((group) => (
              <Box key={group.id} xcss={summaryCardStyle}>
                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center">
                    <User accountId={group.id} />
                    <Lozenge appearance="inprogress">
                      {`${group.keys.length} tarea(s)`}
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
          {isLoading ? 'Traspasando…' : 'Confirmar reparto'}
        </Button>
      </Inline>

      {isLoading ? <Spinner size="medium" label="Traspasando" /> : null}

      {error ? (
        <SectionMessage appearance="error" title="No se pudo traspasar">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {/* Last safety net before writing to Jira and Confluence. */}
      <ModalTransition>
        {isConfirmOpen ? (
          <Modal onClose={() => setIsConfirmOpen(false)}>
            <ModalHeader>
              <ModalTitle appearance="warning">¿Confirmar el reparto?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  {`Vas a reasignar ${assignedCount} issue(s) entre ${groups.length} persona(s) y a crear una página de traspaso en Confluence.`}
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
                Cancelar
              </Button>
              <Button appearance="primary" onClick={handleConfirm}>
                Sí, repartir
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

export default HandoverPanel;
