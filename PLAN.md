# Plan de tareas — Continuity (Forge App)

**Equipo:** 2 personas (A = Backend, B = Frontend)  
**Duración:** 5 semanas  
**Contrato congelado:** `src/types/contracts.ts` (no modificar sin reunión)

---

## Semana 0 — Setup compartido (1–2 días)

- [ ] **A:** Crear repo GitHub privado + `.gitignore` + branch protection en `main`.
- [ ] **A:** `forge create` + estructura de carpetas + `manifest.yml` inicial.
- [ ] **Ambos:** Reunión de 30 min para escribir y congelar `src/types/contracts.ts`.
- [ ] **A:** Configurar GitHub Actions (deploy a staging) con secreto `FORGE_TOKEN`.
- [ ] **B:** Crear proyecto React vacío en `static/` con mock de `SimulateResponse`.
- [ ] **Ambos:** Crear Issues de las 5 semanas en GitHub y asignarlos.

**Criterio de salida:** `forge deploy` funciona, CI verde, B tiene pantalla con datos mockeados.

---

## Semana 1 — Simulador (núcleo determinista)

- [ ] **A:** Implementar `src/services/jira.ts` — leer issues de un usuario + `issuelinks`.
- [ ] **A:** Implementar `src/resolvers/simulate.ts` — recibe `SimulateRequest`, devuelve `SimulateResponse` (sin LLM, `explanation` = plantilla).
- [ ] **A:** Probar con datos reales en sitio de pruebas.
- [ ] **B:** Construir formulario de simulación (fechas, usuario) en `static/`.
- [ ] **B:** Conectar formulario al resolver vía `@forge/bridge`.
- [ ] **B:** Mostrar `riskLevel` con semáforo (rojo/amarillo/verde).
- [ ] **Sync mitad de semana:** A confirma que el resolver devuelve el contrato exacto.

**Entregable:** “Metes fechas → ves lista de issues afectados y nivel de riesgo” (sin IA todavía).

---

## Semana 2 — IA generativa + dependencias ricas

- [ ] **A:** Implementar `src/services/llm.ts` — llamar a Forge LLM para generar `explanation` natural.
- [ ] **A:** Implementar `src/services/twg.ts` — consultar Teamwork Graph (opcional, fallback a issuelinks).
- [ ] **A:** Actualizar `simulate.ts` para usar LLM y TWG.
- [ ] **B:** Mostrar `explanation` del LLM en panel bonito (Markdown renderizado).
- [ ] **B:** Añadir vista de dependencias cross-team (lista de `blockedIssues` agrupadas por equipo).
- [ ] **B:** Botón “Simular otra ausencia” + estado de carga.
- [ ] **Sync fin de semana:** A entrega `explanation` real; B la pinta correctamente.

**Entregable:** “Simulación con explicación en lenguaje natural y dependencias cross-team visibles”.

---

## Semana 3 — Traspaso (reasignación + Confluence)

- [ ] **A:** Implementar `src/services/confluence.ts` — crear página de traspaso (REST o MCP).
- [ ] **A:** Implementar `src/resolvers/handover.ts` — recibe confirmación, reasigna en Jira (`PUT assignee`) y crea página en Confluence.
- [ ] **A:** Generar nota de contexto por issue con LLM (qué es, cómo va, qué leer).
- [ ] **B:** Pantalla de traspaso: lista de issues con `suggestedAssignee` editable.
- [ ] **B:** Botón “Confirmar traspaso” → llama a `handover` → muestra resultado.
- [ ] **B:** Vista de “traspaso creado” con link a página de Confluence.
- [ ] **Sync fin de semana:** A confirma que página de Confluence se crea con notas; B verifica link y contenido.

**Entregable:** “Simular → ver riesgo → confirmar traspaso → issues reasignados + página en Confluence creada”.

---

## Semana 4 — MCP + Rovo + extras

- [ ] **A:** Implementar `src/mcp/tools.ts` — exponer `simulate-absence` y `create-handover` como herramientas MCP.
- [ ] **A:** Registrar módulo `rovo:mcp` en `manifest.yml`.
- [ ] **A:** Probar que un Rovo Agent puede invocar herramientas desde el chat.
- [ ] **B:** Panel de “decisiones con caducidad” (si da tiempo): lista de decisiones de Confluence con fecha de revisión.
- [ ] **B:** UI de “resumen al volver”: lo que pasó mientras no estabas.
- [ ] **B:** Pulir estilos, estados vacíos, errores.
- [ ] **Sync fin de semana:** A demuestra agente Rovo invocando simulación; B integra resultado si aplica.

**Entregable:** “Agente Rovo puede simular una ausencia desde el chat” + UI pulida.

---

## Semana 5 — Demo y submission

- [ ] **A:** Sembrar datos de demo en el sitio (proyecto, issues, enlaces, usuarios).
- [ ] **A:** Verificar que `main` está desplegado y estable.
- [ ] **A:** Preparar fallback determinista si LLM falla en directo.
- [ ] **B:** Grabar vídeo de 3 min siguiendo guion acordado.
- [ ] **B:** Escribir descripción del proyecto en Devpost.
- [ ] **B:** Revisar que demo funciona en incógnito (sin caché).
- [ ] **Ambos:** Ensayo de la demo 2 veces.

**Entregable:** Submission completa en Devpost con vídeo, repo (privado compartido con jueces) y descripción.

---

## Reglas de colaboración con IA

1. **Un archivo, un dueño, una IA.** No dejar que ambas IAs generen código en el mismo archivo.
2. **Prompts con contexto de contrato.** Pegar `contracts.ts` relevante al pedir código a la IA.
3. **Commits pequeños y frecuentes.** Cada tarea = 1 commit + push a rama `feature/*`.
4. **PRs con revisión cruzada.** A revisa PRs de B y viceversa.
5. **Nunca commitear `node_modules/`, `.forge/` ni secretos.**
6. **Si la IA genera un archivo que no es tuyo, bórralo.** No commitear “por si acaso”.

---

## Puntos de sincronización obligatorios (reuniones 15 min)

| Cuándo          | Qué se sincroniza                                     |
| --------------- | ----------------------------------------------------- |
| Fin Semana 0    | Contratos congelados, repo funcionando, CI verde      |
| Mitad Semana 1  | A confirma que `simulate.ts` devuelve contrato exacto |
| Fin Semana 2    | `explanation` del LLM se renderiza bien en UI         |
| Fin Semana 3    | Página de Confluence se crea y link funciona          |
| Inicio Semana 5 | Datos de demo sembrados y guion del vídeo acordado    |
