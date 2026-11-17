import React, { useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  Box,
  Button,
  Checkbox,
  Heading,
  HelperMessage,
  Link,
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
 * A single handover does one Jira write per issue, and a Forge invocation has a
 * time budget. The resolver rejects bigger batches, so the UI enforces the same
 * limit up front instead of letting the user hit an error after selecting 100.
 */
const MAX_SELECTION = 25;

/**
 * @param {object} props
 * @param {import('../../types/contracts').AffectedIssue[]} props.issues
 *   Issues left without an owner, straight from the `simulate` response.
 */
const HandoverPanel = ({ issues }) => {
  // Pre-select the most urgent issues (the resolver already sorts by due date)
  // but never more than the batch limit the backend accepts.
  const [selected, setSelected] = useState(() =>
    issues.slice(0, MAX_SELECTION).map((issue) => issue.key)
  );
  const [assignee, setAssignee] = useState('');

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

  const handleConfirm = async () => {
    if (selected.length === 0) {
      setError('Selecciona al menos un issue para traspasar.');
      return;
    }
    if (!assignee) {
      setError('Elige quién recibe el traspaso.');
      return;
    }

    setError('');
    setResult(null);
    setIsLoading(true);

    try {
      // The payload is exactly HandoverRequest: no extra fields allowed.
      const response = await invoke('handover', { issueKeys: selected, assignee });
      setResult(response);
    } catch (err) {
      // The resolver sends user-facing messages on purpose (partial state,
      // missing permissions...), so we show them as-is.
      setError(err?.message || 'No se pudo completar el traspaso.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Stack space="space.300">
      <Heading size="medium">Traspasar trabajo</Heading>
      <Text>
        Elige los issues que cambian de responsable y quién los recibe. Al
        confirmar, se reasignan en Jira y se crea una página en Confluence con el
        contexto de cada uno.
      </Text>

      <Stack space="space.100">
        {issues.map((issue) => {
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
        onChange={(user) => setAssignee(user?.id ?? '')}
      />

      <Button
        appearance="primary"
        onClick={handleConfirm}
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

      {result ? (
        <Stack space="space.200">
          <SectionMessage appearance="success" title="Traspaso completado">
            <Stack space="space.100">
              <Text>
                {result.reassigned.length} issue(s) reasignado(s) y página creada en
                Confluence.
              </Text>
              <Box>
                <Link href={result.confluencePageUrl}>{result.confluencePageUrl}</Link>
              </Box>
            </Stack>
          </SectionMessage>

          <Stack space="space.100">
            {result.notes.map((item) => (
              <Text key={item.key}>
                {item.key}: {item.note}
              </Text>
            ))}
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  );
};

export default HandoverPanel;
