"use client";

import { useEffect, useState } from "react";
import type { BasFuelExportStatus } from "@/server/services/bas-fuel-export";
import type { SytexBackfillStatus } from "@/server/services/sytex-backfill";
import { Feedback, opCall } from "./operations-common";
import s from "./operations.module.css";

const endpoint = "/api/operations/bas-fuel-export";
const messages: Record<string, string> = {
  EXPORT_BUSY: "Otra persona está exportando BAS. Volvé a intentar en unos minutos.",
  SYTEX_SYNC_RUNNING: "La sincronización de Sytex está en curso. Volvé a intentar cuando termine.",
  SYTEX_NOT_CONFIGURED: "El servidor no tiene configurada la conexión con Sytex.",
  SYTEX_CREDENTIAL_REJECTED: "Sytex rechazó la conexión del servidor.",
  SYTEX_BAS_PROJECTS_MISSING: "No se pudieron identificar los proyectos BAS.",
};

export function BasFuelExport() {
  const [status, setStatus] = useState<BasFuelExportStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const running = status?.running;
  useEffect(() => {
    let active = true;
    const update = () => {
      void opCall<BasFuelExportStatus>(endpoint).then(next => {
        if (active) { setStatus(next); setError(""); }
      }).catch(err => { if (active) setError(err.message); });
    };
    if (running === undefined) update();
    const poll = running ? window.setInterval(update, 5000) : undefined;
    return () => { active = false; window.clearInterval(poll); };
  }, [running]);

  async function start() {
    setStarting(true);
    setError("");
    try { setStatus(await opCall<BasFuelExportStatus>(endpoint, {})); }
    catch (err) { setError(err instanceof Error ? err.message : "No se pudo iniciar la exportación."); }
    finally { setStarting(false); }
  }

  const issues = (status?.discovery?.unresolved.length ?? 0) > 0 || status?.projects.some(project => project.error || project.conflicts || project.unidentified);
  return <div className={s.note}>
    <HistoryBackfill />
    <button type="button" disabled={starting || running} onClick={() => void start()}>
      {starting || running ? "Consultando Sytex…" : "Exportar histórico de BAS desde Sytex"}
    </button>
    <Feedback error={error || (status?.error ? messages[status.error] ?? `No se completó la consulta (${status.error}).` : "")} />
    {running && <p role="status">{status.totalProjects ? `${status.projects.length} de ${status.totalProjects} proyectos consultados` : status.discovery ? `${status.discovery.checked} de ${status.discovery.total} IDs de proyecto verificados en Sytex…` : "Identificando proyectos BAS…"}</p>}
    {status?.finishedAt && status.projects.length > 0 && <div aria-live="polite">
      <p>{status.loads} registros de combustible. {issues ? "Quedan datos por revisar." : "Consulta finalizada."}
        {status.scope === "FNET" && " El token permite consultar formularios. La búsqueda se hizo con los proyectos conocidos por FNET."}
      </p>
      {status.projects.length > 0 && <ul>{status.projects.map(project => <li key={project.project.id}>
        {project.project.name} (ID {project.project.id}) · {project.forms} formularios · {project.loads} registros · {project.undated} sin fecha
        {project.unidentified > 0 && ` · ${project.unidentified} filas de formularios sin validar`}
        {project.conflicts > 0 && ` · ${project.conflicts} formularios con inconsistencias`}{project.error && ` · Pendiente: ${project.error}`}
      </li>)}</ul>}
      {(status.discovery?.unresolved.length ?? 0) > 0 && <p>Sin cobertura verificable para los IDs {status.discovery!.unresolved.join(", ")}.</p>}
      {status.downloadable && <a href={endpoint + "?csv=1"} download>Descargar CSV de BAS</a>}
    </div>}
  </div>;
}

const backfillEndpoint = "/api/sytex/backfill";
const backfillMessages: Record<string, string> = {
  SYTEX_SYNC_RUNNING: "La sincronización de Sytex está en curso. Volvé a intentar cuando termine.",
  SYTEX_NOT_CONFIGURED: "El servidor no tiene configurada la conexión con Sytex.",
  SYTEX_CREDENTIAL_REJECTED: "Sytex rechazó la conexión del servidor.",
  SYTEX_ZONE_PROJECTS_MISSING: "No se pudieron identificar los proyectos BAS en Sytex.",
};

/** Brings the months the regular synchronization no longer asks for, so this screen shows every BAS load of the year. */
function HistoryBackfill() {
  const [status, setStatus] = useState<SytexBackfillStatus | null>(null);
  const [error, setError] = useState("");
  const running = status?.running;
  useEffect(() => {
    let active = true;
    const update = () => {
      void opCall<SytexBackfillStatus>(backfillEndpoint).then(next => { if (active) { setStatus(next); setError(""); } })
        .catch(err => { if (active) setError(err.message); });
    };
    if (running === undefined) update();
    const poll = running ? window.setInterval(update, 5000) : undefined;
    return () => { active = false; window.clearInterval(poll); };
  }, [running]);
  async function start() {
    setError("");
    try { setStatus(await opCall<SytexBackfillStatus>(backfillEndpoint, { zone: "BAS" })); }
    catch (err) { setError(err instanceof Error ? err.message : "No se pudo iniciar la carga del histórico."); }
  }
  return <>
    <button type="button" disabled={running} onClick={() => void start()}>
      {running ? "Trayendo histórico de BAS…" : "Traer histórico de BAS a Control de sitios"}
    </button>
    <Feedback error={error || (status?.error ? backfillMessages[status.error] ?? `No se completó la carga (${status.error}).` : "")} />
    {running && <p role="status">{status.total ? `${status.done} de ${status.total} meses consultados` : "Identificando proyectos BAS…"}</p>}
    {!running && status?.finishedAt && !status.error && <p aria-live="polite">
      Histórico de {status.zone} guardado desde {status.from}: {status.forms} formularios en {status.projects.length} proyectos.
      {status.failed.length > 0 && ` Quedaron pendientes: ${status.failed.join(", ")}.`} Actualizá la pantalla para ver las cargas.
    </p>}
  </>;
}
