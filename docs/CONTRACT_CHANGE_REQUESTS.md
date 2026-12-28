# Contract Change Requests

`src/contracts/**` y la interfaz pública `Api` (`src/lib/api/`) están
congelados: ningún cambio se hace ahí sin pasar por este documento primero.

Si necesitás modificar un contrato compartido (agregar un campo, cambiar un
enum, agregar/cambiar un método de `Api`, etc.):

1. Agregá una entrada acá abajo con el formato de la plantilla.
2. Avisá a quienes consumen ese contrato (frontend si es un tipo de dominio o
   `Api`; Leo/Gino si afecta repos o KPIs).
3. Una vez acordado, aplicá el cambio en **un solo commit/PR** que actualice:
   - el contrato en `src/contracts/**`,
   - `src/mocks/**` si corresponde,
   - `mock-api.ts` **y** `http-api.ts` si el cambio toca `Api`,
   - `docs/API_CONTRACTS.md` si agregaste/cambiaste un endpoint.
4. Movés la entrada a "Resueltos" con la fecha y el commit.

No hay "cambios chicos que no ameritan pasar por acá": si toca
`src/contracts/**`, pasa por acá.

## Plantilla

```md
### [Resuelto 2026-12-28] Fecha estimada de cargas de combustible (aditivo)
- Quién lo pide: Eugenia (coordinación).
- Contrato afectado: `src/contracts/operations.ts` — `SiteFuelLoad.dateBasis` suma el valor `ANSWER`.
- Por qué: las cargas declaradas como insumo (ECP) no traen fecha en el formulario; se usa el día en que se escribió el dato en Sytex.
- Impacto: la pantalla la marca como estimada; no entra en el hash de control, así que no invalida los OK ya dados. Sin cambios en `Api`, mocks ni Prisma.

### [Pendiente] Título corto del cambio
- Quién lo pide:
- Contrato afectado:
- Por qué:
- Impacto (qué otros archivos hay que tocar):
```

## Pendientes

### [Pendiente de revisión técnica 2026-10-18] Guardias por cuadrilla y relevo

- Quién lo pide: Eugenia, en esta conversación.
- Cambio aditivo: `GuardOverview` incorpora cuadrillas, disponibilidad de almacenamiento y zonas habilitadas; `GuardPeriod` admite instantes efectivos para el resumen por integrante. Se conservan los campos existentes y no cambia `Api`.
- Motivo: cargar dos técnicos juntos por zona, contar [inicio 08:00, relevo 08:00), conservar reemplazos efectivos y corregir el conteo histórico sin reescribir sus filas.
- Impacto: pantalla Guardias/CTIC, endpoint existente de guardias, resumen/Excel, pruebas y migración interna nueva preparada localmente. Sin Prisma schema, Sytex ni integraciones. Publicación/migración NO autorizadas todavía.

## Resueltos

### [Resuelto 2026-12-09] Excel "Insumos" de Intra (aditivo)
- Quién lo pide: Eugenia (coordinación).
- Contrato afectado: `src/contracts/intra-transactions.ts` — tipos nuevos `IntraUsage` e `IntraUsageReport`, y campo opcional `usage` en `IntraTransactionResult`.
- Por qué: el export "Insumos" de Intra trae la fecha de compra (F. Factura) y los usos desde enero; el listado de transacciones arranca en julio y no trae la fecha de compra.
- Impacto: endpoint nuevo `POST /api/operations/intra-usage?action=preview|import` (hasta 10 MB: Intra lo exporta sin comprimir); se guarda en `ops_events` (`intra:usage-report:v1`). `GET /api/operations/intra-transactions` lo usa para `purchaseDates` y devuelve en `usage` los usos que el listado no muestra. Sin cambios en `Api`, mocks ni Prisma.

### [Resuelto 2026-12-08] Fecha de compra de las facturas de Intra (aditivo)
- Quién lo pide: Eugenia (coordinación).
- Contrato afectado: `src/contracts/intra-transactions.ts` — se agrega `purchaseDates?: Record<string, { date: string; source: 'INTRA' | 'MENDEL' }>` a `IntraTransactionResult`. Es opcional.
- Por qué: en Insumos, el buscador de stock solo debe proponer formularios posteriores a la compra. El listado de transacciones no trae la fecha de compra: sale de la fecha de factura del Excel de stock de Intra o, si no está, de la compra en Mendel con ese número de factura.
- Impacto: `GET /api/operations/intra-transactions` lee `mendel_purchase_details` y `mendel_transactions` (solo lectura); sin cambios en `Api`, mocks ni Prisma.

### [Resuelto 2026-10-08] Control de sitios (aditivo)

- **Cambio:** tipos nuevos `SiteControl`, `SiteControlRow`, `SiteFuelLoad`, `SiteServiceReport` y `SiteAnswer` en `src/contracts/operations.ts`; `GET /api/operations?kind=sites`.
- **Motivo:** panel de Control de sitios (service de grupos, filtros de aire, combustible, aceite, agua destilada y refrigerante).
- **Impacto:** tabla propia nueva `sytex_site_answers` (migración `20261008_add_site_answers`, `npm run db:prepare-app`). Sin cambios en tipos existentes.

### [Resuelto 2026-10-08] Subzona en `SourceMaterial` (aditivo)

- **Cambio:** `SourceMaterial.subZone?: string | null`, la subzona de Sytex («Sub project») de la tarea del formulario.
- **Motivo:** filtrar insumos por subzona (lista de casillas zona/subzona) igual que las tareas.
- **Impacto:** opcional; no entra en el hash de control, así que no marca insumos como "cambiados". Mocks e implementaciones sin cambios obligatorios.

### [Resuelto 2026-10-08] Fecha de realización y subzona en `Task` (aditivo)
- Quién lo pide: Eugenia (coordinación).
- Contrato afectado: `src/contracts/task.ts` — se agregan `completedDate?: string | null` (día en que la tarea se realizó en Sytex, no la fecha de plan) y `subZone?: string | null` (subzona de la operación: Jujuy, Metán, Orán…). `requestDate` pasa a venir también de los formularios sincronizados.
- Por qué: filtrar por día y mes reales de realización y por zona/subzona con varias casillas.
- Impacto: tabla nueva `sytex_task_dates` (migración `20261008_add_task_dates`, se aplica con `npm run db:prepare-app`); sin cambios en `Api` ni mocks (campos opcionales).

### [Resuelto 2026-10-05] Enlace a Sytex en `Task` (aditivo)
- Quién lo pide: Eugenia (coordinación).
- Contrato afectado: `src/contracts/task.ts` — se agrega `externalUrl?: string | null` a `Task`. Es opcional: mocks y `http-api` siguen siendo válidos.
- Por qué: poder abrir la tarea en Sytex desde la lista de Tareas. El servidor ya devolvía el campo; solo faltaba declararlo.
- Impacto: ninguno en `Api`, mocks ni Prisma.

### [Resuelto 2026-10-05] Tipos de guardia pasiva y fuera de horario (aditivo)
- Quién lo pide: Eugenia (coordinación).
- Contrato afectado: `src/contracts/operations.ts` — se agregan `GuardPeriod` (guardia pasiva desde–hasta, cualquier día de inicio), `Holiday`, `OffHoursVisit`, `GuardOverview`. No se modifica ningún tipo existente ni `UserRole`.
- Por qué: cargar la guardia pasiva por técnico con fecha de inicio y fin, sacar el Excel de fin de mes y dar una vista de solo lectura a CTIC.
- Decisión: CTIC **no** es un valor nuevo de `UserRole` (eso exigiría tocar `app_users` y a Leo/Gino). Es una marca en la tabla propia `ops_ctic_users` sobre una cuenta de coordinación; el servidor le niega todas las rutas de operaciones salvo la lectura de `/api/operations/guard`.
- Impacto: tablas nuevas `ops_guard_weeks` (primera versión, solo lectura: sus filas se siguen mostrando como períodos lunes–domingo y pasan a `ops_guard_periods` al editarlas), `ops_guard_periods`, `ops_holidays`, `ops_visit_hours`, `ops_ctic_users`; sin cambios en `Api`, mocks ni Prisma.
