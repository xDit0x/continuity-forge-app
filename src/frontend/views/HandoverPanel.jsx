import React, { useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  Checkbox,
  Heading,
  HelperMessage,
  Link,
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
  UserPicker,
} from '@forge/react';

/**
 * Confirmation panel for the handover (week 3, side A).
 *
 * It owns one screen and one resolver call. The parent (`SimulateForm`, owned
 * by B) only has to render it with the issues from the simulation result:
 *
 *   <HandoverPanel issues={result.affectedIssues} />
 *
 * The parent should give it a `key` that changes per simulation (for example
 * `key={result.explanation}`) so the pre-selection resets when the user runs a
 * new simulation; otherwise it would keep keys that may no longer be affected.
 *
 * UI Kit only: no `div`, no third-party components. Every interactive element
 * below is exported by `@forge/react`.
 */

/**
 * Must match MAX_ISSUES_PER_HANDOVER in `src/resolvers/handover.js`.
 *
 * A single handover does one Jira write per issue and a UI resolver cannot ask
 * for more than 25s of runtime, so bigger batches would time out halfway. The
 * UI enforces the same limit before the user clicks "Confirmar".
 */
const MAX_SELECTION = 20;

/**
 * How many issues the checkbox list shows at once.
 *
 * A person can have 100 open issues; listing all of them (most disabled) makes
 * the panel unusable. The list grows in steps of PAGE_SIZE on demand.
 */
const PAGE_SIZE = 10;

/**
 * @param {object} props
 * @param {import('../../types/contracts').AffectedIssue[]} props.issues
 *   Issues left without an owner, straight from the `simulate` response.
 * @param {() => void} [props.onComplete] Called once the handover succeeded.
 */
const HandoverPanel = ({ issues, onComplete }) => {
  // Nothing is pre-selected on purpose: reassigning is a real write in Jira,
  // so every issue that moves must be an explicit choice of the user.
  const [selected, setSelected] = useState([]);
  const [assignee, setAssignee] = useState('');
  // Display name of the new owner, only used in the confirmation modal.
  const [assigneeName, setAssigneeName] = useState('');
  // Number of issues currently listed (grows with "Mostrar más").
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  // Whether the "¿Seguro?" confirmation modal is open.
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  /** @type {[import('../../types/contracts').HandoverResponse | null, Function]} */
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const atLimit = selected.length >= MAX_SELECTION;

  const toggle = (key) => {
    setSelected((current) => {
      if (current.includes(key)) {
        return current.filter((item) => item !== key);
      }
      // Silently ignoring would look broken; the checkbox is also disabled in
      // this state, and the helper message below explains why.
      if (current.length >= MAX_SELECTION) {
        return current;
      }
      return [...current, key];
    });
  };

  /**
   * First click: validate and ask for confirmation. Nothing is written yet.
   */
  const openConfirm = () => {
    if (selected.length === 0) {
      setError('Selecciona al menos un issue para traspasar.');
      return;
    }
    if (!assignee) {
      setError('Elige quién recibe el traspaso.');
      return;
    }
    setError('');
    setIsConfirmOpen(true);
  };

  /**
   * Second click (inside the modal): this is the only place that reassigns.
   */
  const handleConfirm = async () => {
    setIsConfirmOpen(false);
    setError('');
    setResult(null);
    setIsLoading(true);

    try {
      // The payload is exactly HandoverRequest: no extra fields allowed.
      const response = await invoke('handover', { issueKeys: selected, assignee });
      setResult(response);
      // Lets the parent move its progress tracker to the "Traspaso" step.
      onComplete?.();
    } catch (err) {
      // The resolver sends user-facing messages on purpose (partial state,
      // missing permissions...), so we show them as-is.
      setError(err?.message || 'No se pudo completar el traspaso.');
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Returns the panel to its initial state.
   *
   * Used by the "Hacer otro traspaso" button after a successful handover.
   */
  const reset = () => {
    setResult(null);
    setError('');
    setSelected([]);
    setAssignee('');
    setAssigneeName('');
    setVisibleCount(PAGE_SIZE);
    setIsConfirmOpen(false);
  };

  // After a successful handover the form is finished. Keeping it visible would
  // only invite a double submission that reassigns the same issues again.
  if (result) {
    return (
      <Stack space="space.300">
        <Heading size="medium">Traspaso completado</Heading>

        <SectionMessage
          appearance="success"
          title={`${result.reassigned.length} issue(s) reasignado(s)`}
        >
          <Stack space="space.100">
            <Text>
              Se ha creado la página de traspaso en Confluence con el contexto de
              cada issue.
            </Text>
            <Box>
              <Link href={result.confluencePageUrl}>{result.confluencePageUrl}</Link>
            </Box>
          </Stack>
        </SectionMessage>

        <Stack space="space.100">
          <Heading size="small">Contexto para retomar</Heading>
          {result.notes.map((item) => (
            <Text key={item.key}>
              {item.key}: {item.note}
            </Text>
          ))}
        </Stack>

        <Button appearance="default" onClick={reset}>
          Hacer otro traspaso
        </Button>
      </Stack>
    );
  }

  return (
    <Stack space="space.300">
      <Heading size="medium">Traspasar trabajo</Heading>
      <Text>
        Elige los issues que cambian de responsable y quién los recibe. Al
        confirmar, se reasignan en Jira y se crea una página en Confluence con el
        contexto de cada uno.
      </Text>

      <Stack space="space.100">
        {issues.slice(0, visibleCount).map((issue) => {
          const isSelected = selected.includes(issue.key);
          return (
            <Checkbox
              key={issue.key}
              label={`${issue.key} — ${issue.summary}`}
              isChecked={isSelected}
              // When the batch is full, unselected boxes are disabled so the
              // limit is visible before the user clicks "Confirmar".
              isDisabled={!isSelected && atLimit}
              onChange={() => toggle(issue.key)}
            />
          );
        })}
      </Stack>

      {issues.length > visibleCount ? (
        <Button
          appearance="subtle"
          onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
        >
          {`Mostrar ${Math.min(PAGE_SIZE, issues.length - visibleCount)} más (${
            issues.length - visibleCount
          } restantes)`}
        </Button>
      ) : null}

      <HelperMessage>
        {`Seleccionados ${selected.length} de ${MAX_SELECTION} (máximo por traspaso).`}
        {atLimit && issues.length > MAX_SELECTION
          ? ' Desmarca uno para poder elegir otro.'
          : ''}
      </HelperMessage>

      <UserPicker
        name="handoverAssignee"
        label="Nuevo responsable"
        placeholder="Busca por nombre o email"
        isRequired
        onChange={(user) => {
          setAssignee(user?.id ?? '');
          setAssigneeName(user?.name ?? '');
        }}
      />

      <Button
        appearance="primary"
        onClick={openConfirm}
        isDisabled={isLoading}
      >
        {isLoading ? 'Traspasando…' : 'Confirmar traspaso'}
      </Button>

      {isLoading ? <Spinner size="medium" /> : null}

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
              <ModalTitle appearance="warning">¿Confirmar el traspaso?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>
                  {`Vas a reasignar ${selected.length} issue(s) a ${
                    assigneeName || 'la persona elegida'
                  } y a crear una página de traspaso en Confluence.`}
                </Text>
                <Text>{selected.join(', ')}</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setIsConfirmOpen(false)}>
                Cancelar
              </Button>
              <Button appearance="primary" onClick={handleConfirm}>
                Sí, traspasar
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

export default HandoverPanel;
