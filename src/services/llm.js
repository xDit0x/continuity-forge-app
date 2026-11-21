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
  const absence = `Ausencia de ${days} día(s), del ${from} al ${to}.`;

  if (affectedIssues.length === 0) {
    return `${absence} No hay issues abiertos asignados: riesgo ${riskLevel}.`;
  }

  const blocked =
    blockedIssues.length === 0
      ? 'sin dependencias cross-team bloqueadas'
      : `con ${blockedIssues.length} issue(s) bloqueado(s) en otros equipos`;

  return (
    `${absence} Quedan ${affectedIssues.length} issue(s) abiertos sin responsable, ` +
    `${blocked}. Riesgo estimado: ${riskLevel}.`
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
    `Días de ausencia: ${days} (del ${from} al ${to}).`,
    `Issues abiertos sin responsable: ${affectedIssues.length}.`,
    affectedKeys.length ? `Claves afectadas: ${affectedKeys.join(', ')}.` : '',
    `Issues bloqueados en otros equipos: ${blockedIssues.length}.`,
    blockedKeys.length ? `Claves bloqueadas: ${blockedKeys.join(', ')}.` : '',
    teams.length ? `Equipos afectados: ${teams.join(', ')}.` : '',
    `Nivel de riesgo calculado: ${riskLevel}.`,
  ].filter(Boolean);

  return [
    {
      role: 'system',
      content: [
        {
          type: 'text',
          text:
            'Eres un jefe de proyecto muy conciso. Respondes en español con ' +
            'exactamente 2 frases y máximo 45 palabras: la primera resume el impacto, ' +
            'la segunda dice la acción más urgente. Sin markdown, sin listas, sin ' +
            'introducciones, sin inventar fechas límite y sin inventar datos que no ' +
            'aparezcan en el mensaje.',
        },
      ],
    },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Datos de la simulación:\n${facts.join('\n')}`,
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
  const due = issue.dueDate ? `, vence el ${issue.dueDate}` : ', sin fecha límite';
  return `${issue.summary} (estado: ${issue.status}${due}).`;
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
          `${issue.key} | ${issue.summary} | estado: ${issue.status} | vence: ${
            issue.dueDate || 'sin fecha'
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
                'Eres un jefe de proyecto que prepara un traspaso. Para cada issue ' +
                'escribes UNA frase en español, máximo 15 palabras, con el contexto ' +
                'que necesita quien lo recoja y el siguiente paso. ' +
                'Responde SOLO con un array JSON válido, sin markdown, con la forma ' +
                '[{"key":"ABC-1","note":"..."}]. No inventes datos.',
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Issues a traspasar:\n${facts}`,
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
const buildReturnTemplate = ({ absentDays, openIssues, completedWhileAway }) => {
  if (openIssues.length === 0 && completedWhileAway.length === 0) {
    return `Volviste tras ${absentDays} día(s): no tienes issues abiertos ni se cerró nada asignado a ti.`;
  }

  const open =
    openIssues.length === 0
      ? 'ningún issue abierto'
      : `${openIssues.length} issue(s) abierto(s)`;
  const done =
    completedWhileAway.length === 0
      ? 'nada se completó'
      : `${completedWhileAway.length} issue(s) se completaron`;

  return `Volviste tras ${absentDays} día(s): te esperan ${open} y ${done} mientras estabas fuera.`;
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
    const { absentDays, from, to, openIssues, completedWhileAway } = params;
    const facts = [
      `Días fuera: ${absentDays} (del ${from} al ${to}).`,
      `Issues abiertos esperando a la persona: ${openIssues.length}.`,
      openIssues.length
        ? `Claves: ${openIssues.slice(0, 5).map((issue) => issue.key).join(', ')}.`
        : '',
      `Issues completados durante la ausencia: ${completedWhileAway.length}.`,
      completedWhileAway.length
        ? `Claves cerradas: ${completedWhileAway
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
                'Eres un jefe de proyecto dando la bienvenida a alguien que vuelve ' +
                'de una ausencia. Respondes en español con exactamente 2 frases y ' +
                'máximo 45 palabras: la primera resume qué encontró, la segunda dice ' +
                'por dónde empezar. Sin markdown, sin listas, sin inventar fechas ni ' +
                'datos que no aparezcan en el mensaje.',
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
