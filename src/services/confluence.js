import api, { route } from '@forge/api';

/**
 * Confluence side of the handover: one page per handover with a checklist of
 * the issues, who owns them now and a short context note.
 *
 * We use the **v2** REST API on purpose. The v1 endpoints (`/wiki/rest/api/space`)
 * now answer `410 Gone` on Confluence Cloud, which is exactly how the first
 * handover failed after the Jira writes had already succeeded.
 *
 * Everything is called with `asUser()`: Confluence applies the user's own
 * permissions, so the app can never write somewhere the user could not write
 * manually.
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
 * Space configured by the deployment, if any.
 *
 * Read from a manifest environment variable so ops can pin the handover space
 * without a code change. Empty means "discover one at runtime".
 *
 * @returns {string | null} Space key in upper case, or null when unset.
 */
const configuredSpaceKey = () => {
  const value = (process.env.CONFLUENCE_SPACE_KEY ?? '').trim().toUpperCase();
  return value || null;
};

/**
 * Finds the space where the page will be created.
 *
 * If a space is configured (argument or `CONFLUENCE_SPACE_KEY`), it is used
 * strictly: an unknown key throws instead of silently writing to another space.
 * Otherwise we fall back to the first global space visible to the user, which is
 * good enough for a demo. A real deployment would store this in Forge storage
 * from a settings screen (week 3 frontend task for B).
 *
 * @param {string} [preferredKey] Space key passed by the caller.
 * @returns {Promise<{ id: string, key: string }>} Space chosen for the page.
 */
export const findSpace = async (preferredKey) => {
  const explicitKey = (preferredKey || configuredSpaceKey())?.trim() ?? '';

  if (explicitKey) {
    // Look the space up by key: no need to page through every space in the site.
    const response = await api.asUser().requestConfluence(
      route`/wiki/api/v2/spaces?keys=${explicitKey}&limit=10`
    );

    if (!response.ok) {
      console.error(`[confluence] space lookup failed with status ${response.status}`);
      throw new Error(
        `No se pudo leer Confluence (HTTP ${response.status}). Comprueba que la app está instalada en Confluence y que tienes acceso a algún espacio.`
      );
    }

    const page = await response.json();
    const match = (page.results ?? []).find(
      (space) => String(space.key).toUpperCase() === explicitKey.toUpperCase()
    );

    if (!match) {
      throw new Error(
        `El espacio de Confluence "${explicitKey}" no existe o no tienes acceso a él.`
      );
    }

    return { id: String(match.id), key: match.key };
  }

  const response = await api.asUser().requestConfluence(
    route`/wiki/api/v2/spaces?limit=50&type=global`
  );

  if (!response.ok) {
    console.error(`[confluence] space lookup failed with status ${response.status}`);
    throw new Error(
      `No se pudo leer Confluence (HTTP ${response.status}). Comprueba que la app está instalada en Confluence y que tienes acceso a algún espacio.`
    );
  }

  const page = await response.json();
  const spaces = page.results ?? [];
  // No configured key: the first global space is the demo default.
  const chosen = spaces[0];

  if (!chosen) {
    throw new Error('No hay ningún espacio de Confluence visible para crear el traspaso.');
  }

  return { id: String(chosen.id), key: chosen.key };
};

/**
 * Returns the page URL from a v2 response.
 *
 * v2 usually includes `_links.base` (for example "https://site.atlassian.net/wiki")
 * plus a `webui` path. When `base` is missing we rebuild it from the site URL,
 * which the resolver receives in its context.
 *
 * @param {object} created Response body of the create-page call.
 * @param {string} siteUrl Base site URL, may be empty.
 * @returns {string} Absolute page URL, or an empty string when unknown.
 */
const pageUrlOf = (created, siteUrl) => {
  const webui = created?._links?.webui ?? '';
  const base = created?._links?.base ?? (siteUrl ? `${siteUrl}/wiki` : '');
  return `${base}${webui}`;
};

/**
 * Builds the storage-format body of the handover page.
 *
 * Grouped by new owner: with a per-issue handover, "who owns what" is the first
 * thing the person receiving the work needs to see.
 *
 * @param {object} params
 * @param {{ name: string, keys: string[] }[]} params.groups Issues grouped by owner.
 * @param {{ key: string, note: string }[]} params.notes Notes per issue.
 * @param {string} params.siteUrl Base URL used for issue links.
 * @returns {string} Confluence storage HTML.
 */
const buildStorageBody = ({ groups, notes, siteUrl }) => {
  const noteByKey = new Map(notes.map((item) => [item.key, item.note]));

  const sections = groups
    .map(({ name, keys }) => {
      const items = keys
        .map((key) => {
          // With no site URL we still render the key, just without a link.
          const label = escapeHtml(key);
          const issue = siteUrl
            ? `<a href="${siteUrl}/browse/${label}">${label}</a>`
            : `<strong>${label}</strong>`;

          return `<li><p>${issue}: ${escapeHtml(noteByKey.get(key) ?? '')}</p></li>`;
        })
        .join('');

      return `<h3>${escapeHtml(name)}</h3><ul>${items}</ul>`;
    })
    .join('');

  return [
    '<h2>Traspaso de trabajo</h2>',
    '<p>Issues reasignados y contexto para retomarlos:</p>',
    sections,
    '<p><em>Generado por Continuity a partir de la simulación de ausencia.</em></p>',
  ].join('');
};

/**
 * Creates the handover page in Confluence.
 *
 * @param {object} params
 * @param {string} params.title        Page title.
 * @param {{ name: string, keys: string[] }[]} params.groups Issues grouped by owner.
 * @param {{ key: string, note: string }[]} params.notes Notes per issue.
 * @param {string} params.siteUrl      Base URL of the Atlassian site.
 * @param {string} [params.spaceKey]   Preferred space (falls back to discovery).
 * @returns {Promise<{ url: string, spaceKey: string }>} Created page location.
 */
export const createHandoverPage = async ({ title, groups, notes, siteUrl, spaceKey }) => {
  const space = await findSpace(spaceKey);

  const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      spaceId: space.id,
      status: 'current',
      title,
      body: {
        representation: 'storage',
        value: buildStorageBody({ groups, notes, siteUrl }),
      },
    }),
  });

  if (!response.ok) {
    // The body can contain user data, so only the status is logged.
    console.error(`[confluence] page creation failed with status ${response.status}`);
    throw new Error(
      `No se pudo crear la página en Confluence (HTTP ${response.status}). Comprueba permisos en el espacio ${space.key}.`
    );
  }

  const created = await response.json();

  return { url: pageUrlOf(created, siteUrl), spaceKey: space.key };
};
