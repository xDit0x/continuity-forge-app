import { chat, list } from '@forge/llm';

/**
 * Text generation for the simulation.
 *
 * The simulator already knows *what* happens (counts, keys, teams); the LLM
 * only turns that into a short, human sentence. That split is deliberate:
 * the numbers stay deterministic, and if the LLM is slow or unavailable the
 * deterministic template is used instead. A demo must never depend on a model.
 */

/**
 * Used when the model discovery call fails.
 *
 * Forge LLM only serves Claude models, so this name is a safe last resort.
 * `list()` is the source of truth because Atlassian retires model versions
 * over time and a hard-coded name eventually stops working.
 */
const FALLBACK_MODEL = 'claude-sonnet-4-20250514';

/**
 * Cached model name.
 *
 * A Forge function instance can serve several invocations, so we avoid calling
 * `list()` on every simulation. The cache dies with the instance, which is fine:
 * a stale name only lasts as long as a warm container.
 *
 * @type {string | null}
 */
let cachedModelName = null;

/**
 * Picks a usable Claude model.
 *
 * Prefers a "sonnet" variant (good quality/price for a two-sentence summary)
 * and falls back to any active model, then to the hard-coded name.
 *
 * @returns {Promise<string>} Model identifier accepted by `chat()`.
 */
const pickModelName = async () => {
  if (cachedModelName) {
    return cachedModelName;
  }

  try {
    const { models = [] } = await list();
    const usable = models.filter(
      (item) => item?.status === 'active' && typeof item.model === 'string'
    );
    const preferred = usable.find((item) => item.model.includes('sonnet'));
    cachedModelName = (preferred ?? usable[0])?.model ?? FALLBACK_MODEL;
  } catch (err) {
    console.error('[llm] could not list models, using fallback:', err?.message);
    cachedModelName = FALLBACK_MODEL;
  }

  return cachedModelName;
};

/**
 * Builds the deterministic explanation.
 *
 * This is both the week 1 behaviour and the safety net for week 2: whenever the
 * LLM fails, times out or returns empty text, the UI still gets a useful string.
 *
 * @param {object} params
 * @param {number} params.days
 * @param {string} params.from
 * @param {string} params.to
 * @param {import('../types/contracts').AffectedIssue[]} params.affectedIssues
 * @param {import('../types/contracts').BlockedIssue[]} params.blockedIssues
 * @param {import('../types/contracts').RiskLevel} params.riskLevel
 * @returns {string} Explanation text.
 */
export const buildTemplateExplanation = ({
  days,
  from,
  to,
  affectedIssues,
  blockedIssues,
  riskLevel,
}) => {
  const absence = `Absence of ${days} day(s), from ${from} to ${to}.`;

  if (affectedIssues.length === 0) {
    return `${absence} No open issues assigned: risk ${riskLevel}.`;
  }

  const blocked =
    blockedIssues.length === 0
      ? 'no cross-team dependencies blocked'
      : `with ${blockedIssues.length} issue(s) blocked in other teams`

  return (
    `${absence} ${affectedIssues.length} issue(s) left without an owner, ` +
    `${blocked}. Estimated risk: ${riskLevel}.`
  );
};

/**
 * Builds the message list sent to the model.
 *
 * Only aggregate data and issue keys are sent: no summaries, no user names.
 * Less sensitive data in the prompt means less to worry about, and the model
 * does not need the full text to write two sentences.
 *
 * @param {object} params Same shape as `buildTemplateExplanation`.
 * @returns {{ role: string, content: { type: string, text: string }[] }[]} Messages.
 */
const buildMessages = ({ days, from, to, affectedIssues, blockedIssues, riskLevel }) => {
  const affectedKeys = affectedIssues.slice(0, 5).map((issue) => issue.key);
  const blockedKeys = blockedIssues.slice(0, 5).map((issue) => issue.key);
  const teams = [...new Set(blockedIssues.map((issue) => issue.team))].slice(0, 5);

  const facts = [
    `Days of absence: ${days} (from ${from} to ${to}).`,
    `Open issues without owner: ${affectedIssues.length}.`,
    affectedKeys.length ? `Affected keys: ${affectedKeys.join(', ')}.` : '',
    `Issues blocked in other teams: ${blockedIssues.length}.`,
    blockedKeys.length ? `Blocked keys: ${blockedKeys.join(', ')}.` : '',
    teams.length ? `Affected teams: ${teams.join(', ')}.` : '',
    `Calculated risk level: ${riskLevel}.`,
  ].filter(Boolean);

  return [
    {
      role: 'system',
      content: [
        {
          type: 'text',
          text:
            'You are a very concise project manager. You respond in English with ' +
            'exactly 2 sentences and at most 45 words: the first summarizes the impact, ' +
            'the second states the most urgent action. No markdown, no lists, no ' +
            'introductions, no inventing deadlines and no inventing data not present ' +
            'in the message.',
        },
      ],
    },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Absence data:\n${facts.join('\n')}`,
        },
      ],
    },
  ];
};

/**
 * Extracts plain text from a Forge LLM chat response.
 *
 * The response content is an array of parts (text, tool calls, ...). Joining the
 * text parts keeps the contract type (`explanation: string`) intact.
 *
 * @param {object} response Raw `chat()` response.
 * @returns {string} Trimmed text, or an empty string when there is no text part.
 */
const textFromResponse = (response) =>
  (response?.choices?.[0]?.message?.content ?? [])
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join(' ')
    .trim();

/**
 * Generates the explanation shown under the risk lozenge.
 *
 * Never throws: any failure is logged and replaced by the deterministic
 * template, because a simulation without an explanation is still valid data.
 *
 * @param {object} params Same shape as `buildTemplateExplanation`.
 * @returns {Promise<string>} Explanation text, always non-empty.
 */
export const generateExplanation = async (params) => {
  const template = buildTemplateExplanation(params);

  try {
    const model = await pickModelName();
    const response = await chat({
      model,
      // Low temperature: we want a stable, factual summary, not creativity.
      temperature: 0.2,
      // 45 words is roughly 90 tokens: the cap physically prevents an essay.
      max_completion_tokens: 160,
      messages: buildMessages(params),
    });

    const text = textFromResponse(response);

    if (!text) {
      throw new Error('empty model response');
    }

    console.log(`[llm] explanation generated with ${model}`);
    // Hard cap as a last line of defence: the UI has limited space.
    return text.slice(0, 320);
  } catch (err) {
    console.error('[llm] explanation failed, using template:', err?.message);
    return template;
  }
};

/**
 * Deterministic note for one issue, used when the LLM is unavailable.
 *
 * @param {{ summary: string, status: string, dueDate: string }} issue
 * @returns {string} One-line context note.
 */
const templateNote = (issue) => {
  const due = issue.dueDate ? `, due ${issue.dueDate}` : ', no due date';
  return `${issue.summary} (status: ${issue.status}${due}).`;
};

/**
 * Parses the JSON array the model is asked to return.
 *
 * Models often wrap JSON in markdown fences even when told not to, so the
 * fences are stripped before parsing. A parse failure is not fatal: the caller
 * keeps the template notes.
 *
 * @param {string} text Raw model output.
 * @returns {{ key: string, note: string }[]} Parsed notes, possibly empty.
 */
const parseNotes = (text) => {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();

  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('[llm] notes JSON parse failed:', err?.message);
    return [];
  }
};

/**
 * Writes a short "what is this and what to read" note for every issue.
 *
 * One model call for the whole batch: same information, a fraction of the
 * latency and cost of one call per issue. Any failure falls back to template
 * notes so the handover page is never empty.
 *
 * @param {{ key: string, summary: string, status: string, dueDate: string }[]} issues
 * @returns {Promise<{ key: string, note: string }[]>} One note per input issue.
 */
export const generateHandoverNotes = async (issues) => {
  const fallback = issues.map((issue) => ({
    key: issue.key,
    note: templateNote(issue),
  }));

  if (issues.length === 0) {
    return [];
  }

  try {
    const model = await pickModelName();
    const facts = issues
      .slice(0, 20)
      .map(
        (issue) =>
          `${issue.key} | ${issue.summary} | status: ${issue.status} | due: ${
            issue.dueDate || 'no date'
          }`
      )
      .join('\n');

    const response = await chat({
      model,
      temperature: 0.2,
      // ~30 tokens per note keeps the batch inside the resolver time budget.
      max_completion_tokens: Math.min(900, issues.length * 35 + 60),
      messages: [
        {
          role: 'system',
          content: [
            {
              type: 'text',
              text:
                'You are a project manager preparing a handover. For each issue you ' +
                'write ONE sentence in English, at most 15 words, with the context ' +
                'the receiver needs and the next step. ' +
                'Respond ONLY with a valid JSON array, no markdown, in the form ' +
                '[{"key":"ABC-1","note":"..."}]. Do not invent data.',
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Issues to hand over:\n${facts}`,
            },
          ],
        },
      ],
    });

    const parsed = parseNotes(textFromResponse(response));
    const byKey = new Map(parsed.map((item) => [item?.key, item?.note]));

    console.log(`[llm] handover notes generated with ${model}`);

    // Keep the input order and always return exactly one note per issue.
    return fallback.map((item) => ({
      key: item.key,
      note:
        typeof byKey.get(item.key) === 'string' && byKey.get(item.key).trim()
          ? byKey.get(item.key).trim().slice(0, 300)
          : item.note,
    }));
  } catch (err) {
    console.error('[llm] handover notes failed, using template:', err?.message);
    return fallback;
  }
};

/**
 * Deterministic version of the "welcome back" summary.
 *
 * @param {object} params Same shape as `generateReturnSummary`.
 * @returns {string} Summary text.
 */
const buildReturnTemplate = ({ phase = 'past', absentDays, to, openIssues, completedWhileAway }) => {
  const openText = `${openIssues.length} open issue${openIssues.length === 1 ? '' : 's'}`;
  const doneText = `${completedWhileAway.length} issue${completedWhileAway.length === 1 ? '' : 's'}`;

  if (phase === 'upcoming') {
    return `This absence has not started yet: ${openText} will need an owner during the ${absentDays} days away.`;
  }
  if (phase === 'ongoing') {
    return `Still away until ${to}: ${openText} waiting so far and ${doneText} completed by the team meanwhile.`;
  }

  if (openIssues.length === 0 && completedWhileAway.length === 0) {
    return `You are back after ${absentDays} day(s): no open issues and nothing assigned to you was closed.`;
  }

  const open =
    openIssues.length === 0
      ? 'no open issues'
      : `${openIssues.length} open issue(s)`;
  const done =
    completedWhileAway.length === 0
      ? 'nothing completed'
      : `${completedWhileAway.length} issue(s) completed`;

  return `You are back after ${absentDays} day(s): ${open} waiting for you and ${done} while you were away.`;
};

/**
 * Writes the "what happened while you were away" summary.
 *
 * Same resilience rule as the other generators: the model improves the wording,
 * but the deterministic template guarantees the UI always has a string.
 *
 * @param {object} params
 * @param {number} params.absentDays
 * @param {string} params.from
 * @param {string} params.to
 * @param {import('../types/contracts').AffectedIssue[]} params.openIssues
 * @param {import('../types/contracts').AffectedIssue[]} params.completedWhileAway
 * @returns {Promise<string>} Summary text, always non-empty.
 */
export const generateReturnSummary = async (params) => {
  const template = buildReturnTemplate(params);

  try {
    const model = await pickModelName();
    const { phase = 'past', absentDays, from, to, openIssues, completedWhileAway } = params;

    // The opening of the summary depends on where the absence stands today.
    const situation = {
      upcoming:
        'The absence has NOT started yet. Do not say "welcome back". Summarise what will be left ' +
        'without an owner, then say what to hand over first.',
      ongoing:
        'The person is STILL AWAY right now. Do not say "welcome back" or "you missed". ' +
        'Summarise what is waiting so far, then say what the team should cover first.',
      past:
        'The person is back. Welcome them back, summarise what they found, then say where to start.',
    }[phase];

    const facts = [
      `Situation: ${phase}.`,
      `Days away: ${absentDays} (from ${from} to ${to}).`,
      `Open issues waiting for the person: ${openIssues.length}.`,
      openIssues.length
        ? `Keys: ${openIssues.slice(0, 5).map((issue) => issue.key).join(', ')}.`
        : '',
      `Issues completed during the absence: ${completedWhileAway.length}.`,
      completedWhileAway.length
        ? `Closed keys: ${completedWhileAway
            .slice(0, 5)
            .map((issue) => issue.key)
            .join(', ')}.`
        : '',
    ].filter(Boolean);

    const response = await chat({
      model,
      temperature: 0.2,
      max_completion_tokens: 160,
      messages: [
        {
          role: 'system',
          content: [
            {
              type: 'text',
              text:
                'You are a project manager writing a short status about an absence. ' +
                `${situation} ` +
                'You respond in English with exactly 2 sentences and at most 45 ' +
                'words. "Open issues" are simply still open, they did not necessarily ' +
                'pile up during the absence. No markdown, no lists, no inventing dates ' +
                'or data not present in the message.',
            },
          ],
        },
        {
          role: 'user',
          content: [{ type: 'text', text: facts.join('\n') }],
        },
      ],
    });

    const text = textFromResponse(response);

    if (!text) {
      throw new Error('empty model response');
    }

    console.log(`[llm] return summary generated with ${model}`);
    return text.slice(0, 320);
  } catch (err) {
    console.error('[llm] return summary failed, using template:', err?.message);
    return template;
  }
};

/**
 * Asks the model to propose a distribution of issues among candidate owners.
 *
 * The model only chooses from the candidates we give it (no inventing
 * people), and returns one suggestion per issue with a short reason. Any
 * failure falls back to an empty list so the UI can keep the manual flow.
 *
 * @param {{ issues: { key: string, summary: string, team: string }[],
 *           candidates: { accountId: string, displayName: string, emailAddress: string }[] }} params
 * @returns {Promise<{ key: string, assigneeAccountId: string, assigneeName: string, reason: string }[]>}
 */
export const generateAssigneeSuggestions = async ({ issues, candidates }) => {
  if (!issues?.length || !candidates?.length) {
    return [];
  }

  const fallback = issues.map((issue, index) => {
    const candidate = candidates[index % candidates.length];
    return {
      key: issue.key,
      assigneeAccountId: candidate.accountId,
      assigneeName: candidate.displayName,
      reason: 'Suggested automatically (AI unavailable).',
    };
  });

  try {
    const model = await pickModelName();
    const issueFacts = issues
      .map((issue) => `${issue.key} | ${issue.summary} | team: ${issue.team || 'none'}`)
      .join('\n');
    const candidateFacts = candidates
      .map((c) => `${c.accountId} | ${c.displayName}${c.emailAddress ? ` <${c.emailAddress}>` : ''}`)
      .join('\n');

    const response = await chat({
      model,
      temperature: 0.2,
      // 20 issues × ~90 tokens leaves room for the full JSON array plus the
      // one-sentence reasons. The old 1200 cap truncated 100-issue batches and
      // forced the deterministic fallback every time.
      max_completion_tokens: Math.min(4000, issues.length * 90 + 250),
      messages: [
        {
          role: 'system',
          content: [
            {
              type: 'text',
              text:
                'You are a project manager distributing work during an absence. ' +
                'For every issue, pick ONE candidate owner from the provided list ' +
                'and give a one-sentence reason (max 15 words). Balance the load ' +
                'across candidates when possible. Respond ONLY with a valid JSON ' +
                'array, no markdown, in the form ' +
                '[{"key":"ABC-1","assigneeAccountId":"...","reason":"..."}]. ' +
                'Do not invent people: assigneeAccountId must be one of the candidates.',
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Issues to assign:\n${issueFacts}\n\nCandidates:\n${candidateFacts}`,
            },
          ],
        },
      ],
    });

    const raw = textFromResponse(response)
      .replace(/```json/gi, '')
      .replace(/```/g, '')
      .trim();

    // The model sometimes wraps the array in a short sentence; keep only the
    // array so a valid response is not rejected by a stray prefix/suffix.
    const start = raw.indexOf('[');
    const end = raw.lastIndexOf(']');
    const cleaned = start >= 0 && end > start ? raw.slice(start, end + 1) : raw;

    let parsed = [];
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      console.error('[llm] suggestions JSON parse failed:', err?.message);
      return fallback;
    }

    if (!Array.isArray(parsed)) {
      return fallback;
    }

    const byKey = new Map(parsed.map((item) => [item?.key, item]));
    const nameByAccount = new Map(candidates.map((c) => [c.accountId, c.displayName]));

    console.log(`[llm] assignee suggestions generated with ${model}`);

    return issues.map((issue) => {
      const item = byKey.get(issue.key);
      const accountId = item?.assigneeAccountId;
      if (typeof accountId === 'string' && nameByAccount.has(accountId)) {
        return {
          key: issue.key,
          assigneeAccountId: accountId,
          assigneeName: nameByAccount.get(accountId),
          reason:
            typeof item.reason === 'string' && item.reason.trim()
              ? item.reason.trim().slice(0, 200)
              : 'Suggested by AI.',
        };
      }
      // Fall back to the deterministic pick for this issue.
      const candidate = candidates[issues.indexOf(issue) % candidates.length];
      return {
        key: issue.key,
        assigneeAccountId: candidate.accountId,
        assigneeName: candidate.displayName,
        reason: 'Suggested automatically (AI response unusable).',
      };
    });
  } catch (err) {
    console.error('[llm] suggestions failed, using fallback:', err?.message);
    return fallback;
  }
};
