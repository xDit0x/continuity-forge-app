#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';

/**
 * Seed de datos para la demo de Continuity.
 *
 * Crea un juego pequeño y reconocible de issues en UN proyecto concreto:
 *   - 3 issues abiertos asignados a ti (con due date),
 *   - 1 issue que bloquea a otro (link "Blocks" real),
 *   - 1 issue ya cerrado (para el "resumen al volver").
 *
 * Se ejecuta en TU máquina con TU token: el token no se guarda, no se envía a
 * ningún sitio y no pasa por la app. Usa la API REST de Jira con Basic auth.
 *
 * Uso:
 *   ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx node scripts/seed-demo.mjs --list
 *   ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx node scripts/seed-demo.mjs CONT
 *   ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx node scripts/seed-demo.mjs CONT --assignee=maria@empresa.com
 *   ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx node scripts/seed-demo.mjs CONT --clean
 *   ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx node scripts/seed-demo.mjs CONT --clean-only
 *
 * `--clean` borra los issues que empiezan por "[DEMO]" en ese proyecto y luego
 * siembra de nuevo. `--clean-only` solo borra. En ambos casos pide confirmación
 * y lista lo que va a borrar; `--yes` evita la pregunta (CI, scripts).
 *
 * Sin `--assignee`, los issues se asignan a ti (el dueño del token).
 * Crea un token en https://id.atlassian.com/manage-profile/security/api-tokens
 */

const SITE = process.env.ATLASSIAN_SITE ?? 'one-atlas-nghv.atlassian.net';
const EMAIL = process.env.ATLASSIAN_EMAIL;
const TOKEN = process.env.ATLASSIAN_TOKEN;

const PREFIX = '[DEMO]';
const BASE_URL = `https://${SITE}/rest/api/3`;

/**
 * Credenciales en Basic auth. Se calculan una vez y nunca se imprimen.
 */
const AUTH_HEADER = `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`;

/**
 * Llamada a la API de Jira.
 *
 * Cualquier error se propaga con el código HTTP y un trozo del cuerpo, porque
 * el fallo típico (falta de permiso, proyecto inexistente) solo se entiende
 * mirando ese mensaje.
 *
 * @param {string} path Ruta relativa a https://<site>/rest/api/3.
 * @param {object} [init] Opciones de fetch.
 * @returns {Promise<any>} Cuerpo parseado (o null en 204).
 */
const jira = async (path, init = {}) => {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: AUTH_HEADER,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(
      `${init.method ?? 'GET'} ${path} → HTTP ${response.status}\n${body.slice(0, 600)}`
    );
  }

  return body ? JSON.parse(body) : null;
};

/**
 * Fecha ISO a N días de hoy (para las due dates del demo).
 *
 * @param {number} days Offset en días.
 * @returns {string} YYYY-MM-DD.
 */
const inDays = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * Resuelve el destinatario de los issues del demo.
 *
 * Acepta un email (búsqueda de usuarios de Jira) o un accountId directo. Los
 * emails son mucho más fáciles de recordar para el demo que el accountId.
 *
 * @param {string} value Email o accountId.
 * @returns {Promise<{ accountId: string, displayName: string }>} Usuario.
 */
const resolveAssignee = async (value) => {
  if (!value.includes('@')) {
    return { accountId: value, displayName: value };
  }

  const users = await jira(`/user/search?query=${encodeURIComponent(value)}&maxResults=1`);
  const user = (users ?? [])[0];

  if (!user) {
    throw new Error(
      `No he encontrado a "${value}". Comprueba el email o pásame su accountId.`
    );
  }

  return { accountId: user.accountId, displayName: user.displayName };
};

/**
 * Lista los proyectos visibles con su key, para que el usuario elija uno.
 */
const listProjects = async () => {
  const page = await jira('/project/search?maxResults=50&orderBy=name');

  console.log('\nProyectos visibles:\n');
  for (const project of page.values ?? []) {
    console.log(`  ${project.key.padEnd(10)} ${project.name}`);
  }
  console.log('\nVuelve a ejecutar el script con la key elegida, por ejemplo:');
  console.log(`  node scripts/seed-demo.mjs ${page.values?.[0]?.key ?? 'CONT'}\n`);
};

/**
 * Devuelve el primer tipo de issue no-subtarea del proyecto.
 *
 * "Task" es el más seguro: los proyectos con plantilla Scrum pueden exigir
 * sprint o story points en las historias.
 *
 * @param {string} projectKey Key del proyecto.
 * @returns {Promise<{ id: string, name: string }>} Tipo de issue.
 */
const pickIssueType = async (projectKey) => {
  const page = await jira(`/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  const candidates = (page.issueTypes ?? []).filter((type) => !type.subtask);
  const task = candidates.find((type) => /^task$/i.test(type.name)) ?? candidates[0];

  if (!task) {
    throw new Error(`El proyecto ${projectKey} no tiene tipos de issue donde crear.`);
  }

  return task;
};

/**
 * Crea un issue y devuelve su key.
 *
 * @param {object} params
 * @param {string} params.projectKey
 * @param {string} params.issueTypeId
 * @param {string} params.summary
 * @param {string} [params.accountId] Asignado (opcional).
 * @param {string} [params.dueDate] Due date YYYY-MM-DD (opcional).
 * @returns {Promise<string>} Key del issue creado.
 */
const createIssue = async ({ projectKey, issueTypeId, summary, accountId, dueDate }) => {
  const fields = {
    project: { key: projectKey },
    issuetype: { id: issueTypeId },
    summary,
    description: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Issue de demo creado por scripts/seed-demo.mjs.' }],
        },
      ],
    },
  };

  if (accountId) {
    fields.assignee = { accountId };
  }
  if (dueDate) {
    fields.duedate = dueDate;
  }

  const created = await jira('/issue', {
    method: 'POST',
    body: JSON.stringify({ fields }),
  });

  return created.key;
};

/**
 * Enlaza "blocker blocks blocked".
 *
 * En Jira, el issue que bloquea va en `outwardIssue` (etiqueta "blocks") y el
 * bloqueado en `inwardIssue` ("is blocked by"). La app busca justo ese
 * `outwardIssue`, así que el orden importa.
 *
 * @param {string} blockerKey Issue que bloquea.
 * @param {string} blockedKey Issue bloqueado.
 */
const linkBlocks = async (blockerKey, blockedKey) => {
  await jira('/issueLink', {
    method: 'POST',
    body: JSON.stringify({
      type: { name: 'Blocks' },
      inwardIssue: { key: blockedKey },
      outwardIssue: { key: blockerKey },
    }),
  });
};

/**
 * Mueve un issue a la primera transición que lo deje en la categoría Done.
 *
 * @param {string} issueKey Issue a cerrar.
 * @returns {Promise<boolean>} true si se cerró, false si el workflow no permite.
 */
const closeIssue = async (issueKey) => {
  const { transitions = [] } = await jira(`/issue/${issueKey}/transitions`);

  const done = transitions.find(
    (transition) => transition.to?.statusCategory?.key === 'done'
  );

  if (!done) {
    return false;
  }

  await jira(`/issue/${issueKey}/transitions`, {
    method: 'POST',
    body: JSON.stringify({ transition: { id: done.id } }),
  });

  return true;
};

/**
 * Busca los issues que ha creado este script en un proyecto.
 *
 * JQL no permite "empieza por", y `summary ~ "DEMO"` es una búsqueda de texto
 * que puede devolver de más. Por eso pedimos candidatos con JQL y filtramos en
 * código por el prefijo exacto: borrar es irreversible, aquí no vale aproximar.
 *
 * @param {string} projectKey Key del proyecto.
 * @returns {Promise<{ key: string, summary: string }[]>} Issues de demo.
 */
const searchDemoIssues = async (projectKey) => {
  const found = [];
  let nextPageToken;

  do {
    const page = await jira('/search/jql', {
      method: 'POST',
      body: JSON.stringify({
        jql: `project = "${projectKey}" AND summary ~ "DEMO" ORDER BY created ASC`,
        fields: ['summary'],
        maxResults: 100,
        ...(nextPageToken ? { nextPageToken } : {}),
      }),
    });

    for (const issue of page.issues ?? []) {
      const summary = String(issue.fields?.summary ?? '');
      if (summary.startsWith(PREFIX)) {
        found.push({ key: issue.key, summary });
      }
    }

    nextPageToken = page.nextPageToken;
  } while (nextPageToken);

  return found;
};

/**
 * Pregunta por consola. Devuelve false por defecto: sin "y" explícita no se
 * borra nada.
 *
 * @param {string} question Texto de la pregunta.
 * @param {boolean} [assumeYes] Si es true, no pregunta y devuelve true.
 * @returns {Promise<boolean>} true solo si la respuesta empieza por "y".
 */
const confirmDestructive = async (question, assumeYes = false) => {
  if (assumeYes) {
    return true;
  }

  // Sin terminal interactiva (CI, pipe) no hay forma de confirmar: se aborta.
  if (!process.stdin.isTTY) {
    console.error(
      '\nNo hay terminal interactiva para confirmar el borrado. Repite con --yes si es lo que quieres.\n'
    );
    return false;
  }

  const readline = createInterface({ input: process.stdin, output: process.stdout });

  try {
    const answer = await readline.question(question);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    readline.close();
  }
};

/**
 * Borra los issues de demo del proyecto, uno a uno.
 *
 * `deleteSubtasks=true` porque los issues de demo no tienen subtareas, pero si
 * alguien añadió alguna a mano el borrado no debe quedarse a medias.
 *
 * @param {string} projectKey Key del proyecto.
 * @param {boolean} [assumeYes] No pedir confirmación.
 * @returns {Promise<{ deleted: string[], failed: { key: string, error: string }[] } | null>}
 *   null cuando el usuario cancela.
 */
const cleanDemoIssues = async (projectKey, assumeYes = false) => {
  const demoIssues = await searchDemoIssues(projectKey);

  if (demoIssues.length === 0) {
    console.log(`\nNo hay issues "${PREFIX}" en ${projectKey}. Nada que borrar.\n`);
    return { deleted: [], failed: [] };
  }

  console.log(`\nSe van a borrar ${demoIssues.length} issue(s) de ${projectKey}:`);
  for (const issue of demoIssues.slice(0, 10)) {
    console.log(`  ${issue.key}  ${issue.summary}`);
  }
  if (demoIssues.length > 10) {
    console.log(`  … y ${demoIssues.length - 10} más`);
  }

  const confirmed = await confirmDestructive(
    `\nEsto no se puede deshacer. ¿Borrar ${demoIssues.length} issue(s)? [y/N] `,
    assumeYes
  );

  if (!confirmed) {
    console.log('Cancelado. No se ha borrado nada.');
    return null;
  }

  const deleted = [];
  const failed = [];

  for (const issue of demoIssues) {
    try {
      await jira(`/issue/${issue.key}?deleteSubtasks=true`, { method: 'DELETE' });
      deleted.push(issue.key);
      console.log(`  borrado ${issue.key}`);
    } catch (error) {
      // Un issue puede fallar por permisos o porque alguien lo borró entre la
      // búsqueda y el DELETE. Seguimos con el resto y lo reportamos al final.
      failed.push({ key: issue.key, error: error.message.split('\n')[0] });
      console.error(`  no se pudo borrar ${issue.key}: ${error.message.split('\n')[0]}`);
    }
  }

  console.log(`\nBorrados ${deleted.length} de ${demoIssues.length}.`);

  if (failed.length > 0) {
    console.error(
      'Fallaron algunos borrados. Si el error es 403, tu usuario necesita el permiso ' +
        '"Delete issues" en el proyecto.'
    );
  }

  return { deleted, failed };
};

/**
 * Punto de entrada.
 */
const main = async () => {
  if (!EMAIL || !TOKEN) {
    console.error(
      '\nFaltan credenciales. Ejecuta así:\n\n' +
        '  ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx node scripts/seed-demo.mjs --list\n\n' +
        'El token se crea en https://id.atlassian.com/manage-profile/security/api-tokens\n'
    );
    process.exitCode = 1;
    return;
  }

  const args = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  const wantsList = process.argv.includes('--list');

  const me = await jira('/myself');
  console.log(`\nConectado como ${me.displayName} <${me.emailAddress}> en ${SITE}`);

  if (wantsList || args.length === 0) {
    await listProjects();
    return;
  }

  const projectKey = args[0].toUpperCase();
  const assigneeArg = process.argv
    .find((arg) => arg.startsWith('--assignee='))
    ?.split('=')[1];

  const target = assigneeArg
    ? await resolveAssignee(assigneeArg)
    : { accountId: me.accountId, displayName: me.displayName };

  const issueType = await pickIssueType(projectKey);
  console.log(`Proyecto ${projectKey}, tipo de issue: ${issueType.name}`);
  console.log(`Los issues se asignarán a ${target.displayName}.\n`);

  const wantsCleanOnly = process.argv.includes('--clean-only');
  const wantsClean = process.argv.includes('--clean') || wantsCleanOnly;
  const assumeYes = process.argv.includes('--yes');

  if (wantsClean) {
    // Se valida todo (proyecto, tipo de issue, persona) antes de borrar: así un
    // email mal escrito no deja el proyecto limpio y sin datos nuevos.
    const result = await cleanDemoIssues(projectKey, assumeYes);

    if (result === null) {
      return;
    }

    if (result.failed.length > 0) {
      // Con restos de demo no se siembra: saldrían issues duplicados y el
      // "23 issues" del vídeo dejaría de cuadrar.
      console.error('\nSe aborta el seed para no duplicar datos.\n');
      process.exitCode = 1;
      return;
    }

    if (wantsCleanOnly) {
      return;
    }
  }

  console.log('Creando issues abiertos…');
  const first = await createIssue({
    projectKey,
    issueTypeId: issueType.id,
    summary: `${PREFIX} Preparar el traspaso de la release 2.0`,
    accountId: target.accountId,
    dueDate: inDays(3),
  });
  const second = await createIssue({
    projectKey,
    issueTypeId: issueType.id,
    summary: `${PREFIX} Revisar la propuesta de compliance`,
    accountId: target.accountId,
    dueDate: inDays(7),
  });
  const third = await createIssue({
    projectKey,
    issueTypeId: issueType.id,
    summary: `${PREFIX} Cerrar incidencias del sprint anterior`,
    accountId: target.accountId,
    dueDate: inDays(10),
  });

  console.log('Creando la dependencia cross-team…');
  const blocked = await createIssue({
    projectKey,
    issueTypeId: issueType.id,
    summary: `${PREFIX} Aprobar los cambios de API (bloqueado por la release)`,
    dueDate: inDays(5),
  });
  await linkBlocks(first, blocked);

  console.log('Creando un issue ya cerrado (para el resumen al volver)…');
  const closed = await createIssue({
    projectKey,
    issueTypeId: issueType.id,
    summary: `${PREFIX} Documentar el proceso de release`,
    accountId: target.accountId,
  });
  const wasClosed = await closeIssue(closed);

  console.log('\nListo. Issues creados:');
  console.log(`  ${first}   abierto  → el issue principal (bloquea a ${blocked})`);
  console.log(`  ${second}  abierto`);
  console.log(`  ${third}   abierto`);
  console.log(`  ${blocked}  abierto, bloqueado por ${first}`);
  console.log(
    `  ${closed}  ${wasClosed ? 'cerrado (cuenta para "resumen al volver")' : 'abierto: el workflow no permitía cerrarlo'}`
  );

  console.log('\nPara la demo con esta app:');
  console.log(
    `  1. Simula la ausencia de ${target.displayName} con un rango que incluya HOY (${inDays(0)}).`
  );
  console.log('  2. Deberías ver 3 issues sin responsable y 1 dependencia bloqueada.');
  console.log('  3. Traspasa los issues y revisa la página creada en Confluence.');
  console.log('  4. Abre el "resumen al volver" con el mismo rango.\n');
};

main().catch((error) => {
  console.error(`\nError: ${error.message}\n`);
  process.exitCode = 1;
});
