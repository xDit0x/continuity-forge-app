# Continuity

Forge app (Jira UI Kit + Confluence) para gestionar ausencias: simula el impacto
de que alguien se ausente, reparte sus issues entre compañeros y deja una página
de traspaso en Confluence. Incluye una vista de "resumen al volver".

## Estructura

```
manifest.yml               Módulos, función, scopes y variables de entorno
src/resolvers/             Endpoints del backend (simulate, handover, returnSummary)
  index.js                 Registro de resolvers
  simulate.js              Impacto de una ausencia + nivel de riesgo
  handover.js              Reasignación (uno o varios responsables) + página
  returnSummary.js         "Qué pasó mientras no estabas"
  absence.js               Validación compartida del payload de ausencia
src/services/              Clientes de producto
  jira.js                  Búsquedas JQL, lectura de issues, reasignación
  confluence.js            Descubrimiento de espacio y creación de página (API v2)
  llm.js                   Explicaciones y notas con Forge LLM + plantillas de respaldo
src/types/contracts.js     Contrato congelado entre backend y frontend (JSDoc)
src/utils/dates.js         Utilidades de fechas ISO-8601
src/frontend/              UI Kit (propiedad de B; A no lo toca)
scripts/seed-demo.mjs      Datos de demo reproducibles (se ejecuta en local)
```

## Contratos

| Resolver | Payload | Respuesta |
|---|---|---|
| `simulate` | `{ assignee, from, to }` | `{ riskLevel, affectedIssues, blockedIssues, explanation }` |
| `handover` | `{ assignments: [{ key, assignee }] }` o `{ issueKeys, assignee }` | `{ reassigned, confluencePageUrl, notes }` |
| `returnSummary` | `{ assignee, from, to }` | `{ absentDays, openIssues, completedWhileAway, explanation }` |

Reglas relevantes:

- Máximo **20 issues** por traspaso (presupuesto de 25 s del resolver).
- `assignments` es el formato preferido; `issueKeys + assignee` sigue aceptado.
- `explanation` siempre es string: si el LLM falla se usa una plantilla.
- Los errores llegan en español y son accionables; la UI los muestra tal cual.

Los tipos completos están documentados en `src/types/contracts.js`.

## Variables de entorno

| Variable | Por defecto | Uso |
|---|---|---|
| `CONFLUENCE_SPACE_KEY` | vacío | Key del espacio donde se crean las páginas de traspaso. Vacío = primer espacio global visible. |

```bash
forge variables set CONFLUENCE_SPACE_KEY EO -e development
forge deploy -e development --non-interactive   # las variables aplican al desplegar
```

Si la key configurada no existe o el usuario no tiene acceso, el traspaso falla
con un mensaje claro en lugar de escribir en otro espacio.

## Rovo / MCP

La app expone tres tools para agentes de Rovo (y clientes MCP externos):

| Tool | Acción | Reutiliza |
|---|---|---|
| `simulate-absence` | Riesgo e impacto de una ausencia | `simulate` |
| `create-handover` | Reasigna issues y crea la página | `handover` |
| `return-summary` | Qué espera al volver | `returnSummary` |

Los handlers están en `src/actions.js` y sólo adaptan el payload: validación,
límite de 20 issues, olas de 5 y mensajes de error son los mismos que en la UI.
El agente escribe email o nombre, y `resolveUserAccountId()` lo convierte en
`accountId` (falla listando candidatos si hay ambigüedad).

Requisitos:

- Rovo activado en el sitio (si no, las tools no aparecen en Rovo Studio).
- `forge deploy` + `forge install --upgrade` tras cambiar módulos.
- Para clientes externos: activar las tools en **Atlassian Administration → Apps
  → Sites → Connected apps** y usar `https://mcp.atlassian.com/forge/<appId>`.

Probar: **Ask Rovo → Create agent → Tools → Connected apps → Continuity**, añadir
las tres tools y publicar. Los logs del handler empiezan por `[mcp]`.

## Desarrollo

```bash
npm install
npm run lint                  # ESLint (es lo que corre el CI)
forge lint                    # valida manifest y módulos
forge deploy -e development --non-interactive
```

Cambios de scopes o módulos requieren, además, reinstalar:

```bash
forge install --upgrade -s one-atlas-nghv.atlassian.net -p Jira -e development
forge install --upgrade -s one-atlas-nghv.atlassian.net -p Confluence -e development
```

## Datos de demo

`scripts/seed-demo.mjs` crea 3 issues abiertos con due date, un link "Blocks"
real y un issue ya cerrado. Se ejecuta en local con tu propio token; el token no
se guarda ni se comparte.

```bash
ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx npm run seed -- --list
ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx npm run seed -- CONT
ATLASSIAN_EMAIL=tu@email ATLASSIAN_TOKEN=xxxx npm run seed -- CONT --assignee=ada@empresa.com
```
