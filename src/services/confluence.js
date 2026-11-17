import api, { route } from '@forge/api';

/**
 * Confluence side of the handover: one page per handover with a checklist of
 * the issues, who owns them now and a short context note.
 *
 * We use the v1 REST API with `body.storage` (Confluence's HTML-like format)
 * because it is stable and much smaller than hand-building ADF. Everything is
 * called with `asUser()`: Confluence applies the user's own permissions, so the
 * app can never write somewhere the user could not write manually.
 */

/**
 * Escapes text before putting it inside Confluence storage HTML.
 *
 * Issue summaries are user input: a `<` or `&` would break the page, and an
 * entered `<script>` must never be rendered. This is the minimum safe escape
 * set for the generated page.
 *
 * @param {string} value Raw text.
 * @returns {string} HTML-safe text.
 */
const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Finds a space where the current user can create pages.
 *
 * For the hackathon demo we do not ask for configuration: we take the first
 * global space visible to the user. A real deployment would store the space key
 * in Forge storage from a settings screen (week 3 frontend task for B).
 *
 * @param {string} [preferredKey] Space key to use when present and visible.
 * @returns {Promise<string>} Space key.
 */
export const findSpaceKey = async (preferredKey) => {
  const response = await api.asUser().requestConfluence(
    route`/wiki/rest/api/space?limit=50&type=global`
  );

  if (!response.ok) {
    console.error(`[confluence] space lookup failed with status ${response.status}`);
    throw new Error(
      'No se pudo leer Confluence. Comprueba que la app está instalada en Confluence y que tienes acceso a algún espacio.'
    );
  }

  const page = await response.json();
  const spaces = page.results ?? [];
  const preferred = spaces.find((space) => space.key === preferredKey);

  if (preferred) {
    return preferred.key;
  }

  if (spaces.length === 0) {
    throw new Error('No hay ningún espacio de Confluence visible para crear el traspaso.');
  }

  return spaces[0].key;
};

/**
 * Builds the storage-format body of the handover page.
 *
 * Kept as a pure function so it is trivial to change the page layout without
 * touching the network code.
 *
 * @param {object} params
 * @param {string} params.assigneeName Display name of the new owner.
 * @param {{ key: string, note: string }[]} params.notes Notes per issue.
 * @param {string} params.siteUrl Base URL used for issue links.
 * @returns {string} Confluence storage HTML.
 */
const buildStorageBody = ({ assigneeName, notes, siteUrl }) => {
  const items = notes
    .map(
      ({ key, note }) =>
        `<li><p><strong><a href="${siteUrl}/browse/${escapeHtml(key)}">${escapeHtml(
          key
        )}</a></strong>: ${escapeHtml(note)}</p></li>`
    )
    .join('');

  return [
    '<h2>Traspaso de trabajo</h2>',
    `<p>Nuevo responsable: <strong>${escapeHtml(assigneeName)}</strong>.</p>`,
    '<p>Issues reasignados y contexto para retomarlos:</p>',
    `<ul>${items}</ul>`,
    '<p><em>Generado por Continuity a partir de la simulación de ausencia.</em></p>',
  ].join('');
};

/**
 * Creates the handover page in Confluence.
 *
 * @param {object} params
 * @param {string} params.title       Page title.
 * @param {string} params.assigneeName Display name of the new owner.
 * @param {{ key: string, note: string }[]} params.notes Notes per issue.
 * @param {string} params.siteUrl     Base URL of the Atlassian site.
 * @param {string} [params.spaceKey]  Preferred space (falls back to discovery).
 * @returns {Promise<{ url: string, spaceKey: string }>} Created page location.
 */
export const createHandoverPage = async ({ title, assigneeName, notes, siteUrl, spaceKey }) => {
  const resolvedSpace = await findSpaceKey(spaceKey);

  const response = await api.asUser().requestConfluence(route`/wiki/rest/api/content`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: 'page',
      title,
      space: { key: resolvedSpace },
      body: {
        storage: {
          value: buildStorageBody({ assigneeName, notes, siteUrl }),
          representation: 'storage',
        },
      },
    }),
  });

  if (!response.ok) {
    // The body can contain user data, so only the status is logged.
    console.error(`[confluence] page creation failed with status ${response.status}`);
    throw new Error(
      `No se pudo crear la página en Confluence (HTTP ${response.status}). Comprueba permisos en el espacio ${resolvedSpace}.`
    );
  }

  const created = await response.json();
  const base = created?._links?.base ?? `${siteUrl}/wiki`;
  const webui = created?._links?.webui ?? '';

  return { url: `${base}${webui}`, spaceKey: resolvedSpace };
};
