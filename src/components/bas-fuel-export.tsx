"use client";

import { useEffect, useState } from "react";
import type { BasFuelExportStatus } from "@/server/services/bas-fuel-export";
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

  const issues = status?.projects.some(project => project.error || project.conflicts);
  return <div className={s.note}>
    <button type="button" disabled={starting || running} onClick={() => void start()}>
      {starting || running ? "Consultando Sytex…" : "Exportar histórico de BAS desde Sytex"}
    </button>
    <Feedback error={error || (status?.error ? messages[status.error] ?? `No se completó la consulta (${status.error}).` : "")} />
    {running && <p role="status">{status.totalProjects ? `${status.projects.length} de ${status.totalProjects} proyectos consultados` : "Identificando proyectos BAS…"}</p>}
    {status?.finishedAt && <div aria-live="polite">
      <p>{status.loads} registros de combustible. {issues ? "Quedan datos por revisar." : "Consulta finalizada."}
        {status.scope === "FNET" && " El token permite consultar formularios. El catálogo se obtuvo de los proyectos BAS registrados en FNET."}
      </p>
      {status.projects.length > 0 && <ul>{status.projects.map(project => <li key={project.project.id}>
        {project.project.name} (ID {project.project.id}) · {project.forms} formularios · {project.loads} registros · {project.undated} sin fecha
        {project.conflicts > 0 && ` · ${project.conflicts} formularios con inconsistencias`}{project.error && ` · Pendiente: ${project.error}`}
      </li>)}</ul>}
      {status.downloadable && <a href={endpoint + "?csv=1"} download>Descargar CSV de BAS</a>}
    </div>}
  </div>;
}
