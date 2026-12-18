"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import type { CrossingRow, CrossingSource, CrossingState } from "@/lib/mendel-intra-crossing";
import { purchaseControlWorkbook } from "@/lib/purchase-control-xlsx";
import { MendelDateRange } from "./mendel-date-range";
import { fold } from "@/lib/filters";
import "./mendel-purchases-page.css";
import x from "./mendel-intra-crossing.module.css";

type Data = { excluded: { budget: string; count: number }[]; rows: CrossingRow[]; from: string; intra: { invoices?: { fileName: string; importedAt: string } | null; listing: { fileName: string; importedAt: string } | null; usage: { fileName: string; importedAt: string } | null } };
type Filter = CrossingState | "ALL";
const labels: Record<CrossingState, string> = { NOT_UPLOADED: "Falta subir a Intra", NO_INVOICE: "Sin n° de factura en Mendel", UPLOADED: "Ya subida", INCLUDED: "No se sube", DOUBTFUL: "Dudosa" };
const mark = (value: boolean | null | undefined) => value === true ? "Sí" : value === false ? "No" : "Sin marcar";
const tone: Record<CrossingState, string> = { NOT_UPLOADED: x.not, NO_INVOICE: x.none, UPLOADED: x.ok, INCLUDED: x.inc, DOUBTFUL: x.dub };
const sourceLabels: Record<CrossingSource, string> = { LISTING: "Figura en el listado de Intra", INVOICE_LIST: "Figura en el listado de facturas de Intra", INVOICE_LIST_APPROX: "Coincidencia aproximada con el listado de facturas (difiere un dígito del punto de venta)", MANUAL_UPLOADED: "Marcada a mano como subida", OBSERVATION: "Tu observación dice «incluido»", MANUAL_NOT_REQUIRED: "Marcada a mano: no se carga en Intra", KEYWORDS: "Detectada por palabras del comentario", SITE_DATE: "Solo coincide el sitio y la fecha (±10 días)", NONE: "Sin marca ni coincidencia" };
const money = (value: number, currency: string) => new Intl.NumberFormat("es-AR", { style: "currency", currency: currency || "ARS" }).format(value);
const day = (value: string) => value.split("-").reverse().join("/");

type InvoicePreview = { count: number; reviewed: number; approved: number; from: string; to: string; previous: string };
const invoiceErrors: Record<string, string> = {
  INTRA_INVOICE_HEADERS: "Elegí el «Listado de facturas» de Intra: necesita las columnas Region, Zona, SubZona, Fecha_Fact, Fecha_Carga, NroFactura, MontoTotal y EstadoAnalista.",
  INTRA_TRANSACTION_ROW: "El Excel está vacío o tiene un renglón sin número de factura.",
  INTRA_FILE_TOO_LARGE: "El archivo supera el límite de 5 MB.", STALE_VERSION: "Se importó otro Excel mientras revisabas este. Volvé a revisarlo.",
  UNAUTHENTICATED: "Tu sesión venció. Volvé a ingresar.", FORBIDDEN: "Solo Administración puede importar este Excel.",
};
function InvoiceListImport({ current, onSaved }: { current: { fileName: string; importedAt: string } | null | undefined; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<InvoicePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  async function upload(action: "preview" | "import") {
    if (!file) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/operations/intra-invoice-list?action=" + action, { method: "POST", body: file, headers: { "x-file-name": encodeURIComponent(file.name), "x-intra-previous": preview?.previous ?? "" } });
      const result = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok) { if (result.code === "STALE_VERSION") setPreview(null); throw new Error(invoiceErrors[String(result.code)] ?? "No se pudo procesar el Excel."); }
      if (action === "preview") setPreview(result as unknown as InvoicePreview);
      else { setPreview(null); setMessage({ error: false, text: result.saved ? "Listado guardado. Actualizando el cruce." : "Este listado ya estaba guardado." }); onSaved(); }
    } catch (cause) { setMessage({ error: true, text: cause instanceof Error ? cause.message : "No se pudo procesar el Excel." }); }
    finally { setBusy(false); }
  }
  return <details className={x.out}>
    <summary><strong>Listado de facturas de Intra</strong>{current ? ` · ${current.fileName} · importado el ${new Date(current.importedAt).toLocaleDateString("es-AR")}` : " · sin importar"}</summary>
    <p>Son las facturas que ya están cargadas en Intra, con el estado del analista. Si el punto de venta difiere en un dígito (286 y 9286), el cruce lo marca como coincidencia aproximada.</p>
    <p><input type="file" accept=".xlsx" disabled={busy} onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null); }} aria-label="Listado de facturas de Intra" /> <button type="button" className="button secondary" disabled={!file || busy} onClick={() => void upload("preview")}>Revisar Excel</button></p>
    {preview && <p>{preview.count} facturas del {day(preview.from)} al {day(preview.to)} · {preview.approved} aprobadas · {preview.reviewed} con revisión del analista. <button type="button" className="button primary" disabled={busy} onClick={() => void upload("import")}>Importar</button></p>}
    {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
  </details>;
}

export function MendelIntraCrossing() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("NOT_UPLOADED");
  const [query, setQuery] = useState("");
  const [budget, setBudget] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    fetch("/api/mendel/intra-crossing", { cache: "no-store" })
      .then(async response => { if (!response.ok) throw new Error(response.status === 401 ? "Tu sesión venció. Volvé a ingresar." : "No pudimos armar el cruce."); return await response.json() as Data; })
      .then(result => { if (active) setData(result); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "No pudimos armar el cruce."); });
    return () => { active = false; };
  }, [reload]);
  const inRange = useMemo(() => (data?.rows ?? []).filter(row => (!budget || row.budget === budget) && (!range.from || row.date >= range.from) && (!range.to || row.date <= range.to)), [data, range, budget]);
  const budgets = useMemo(() => [...new Set((data?.rows ?? []).map(row => row.budget ?? "").filter(Boolean))].sort(), [data]);
  const count = (state: CrossingState) => inRange.filter(row => row.state === state).length;
  const shown = useMemo(() => inRange.filter(row => (filter === "ALL" || row.state === filter) && (!query.trim() || fold([row.user, row.merchant, row.invoice, row.transactionId, row.budget, row.comment, row.observation, row.sites.join(" "), row.forms.join(" ")].join(" ")).includes(fold(query)))), [inRange, filter, query]);
  const pendingAmount = useMemo(() => inRange.filter(row => row.state === "NOT_UPLOADED").reduce((sum, row) => sum + row.amount, 0), [inRange]);
  const bySource = useMemo(() => { const groups = new Map<string, number>(); for (const row of inRange) { const key = labels[row.state] + " · " + sourceLabels[row.source]; groups.set(key, (groups.get(key) ?? 0) + 1); } return [...groups].sort((a, b) => b[1] - a[1]); }, [inRange]);
  const [status, setStatus] = useState("");
  function downloadExcel() {
    try {
      const header = ["Estado en Intra", "Cómo se clasificó", "Factura en Intra", "Estado del analista", "Comentario del analista", "Fecha", "Persona", "Comercio", "Presupuesto", "N° factura", "Sitio", "Formulario", "Importe", "Moneda", "Comentario de Mendel", "Observación de FNET", "Renglones en Intra", "Descargados en Intra", "Cargada (tu marca)", "Descargada (tu marca)", "ID Mendel"];
      const lines = shown.map(row => [labels[row.state], row.reason ?? sourceLabels[row.source], row.intraInvoice?.invoice ?? "", row.intraInvoice?.analystStatus ?? "", row.intraInvoice?.analystComment ?? "", day(row.date), row.user ?? "", row.merchant ?? "", row.budget ?? "", row.invoice ?? "", row.sites.join(" "), row.forms.join(" "), String(row.amount), row.currency, row.comment ?? "", row.observation ?? "", String(row.lines), String(row.downloaded), mark(row.manualUploaded), mark(row.manualDownloaded), row.transactionId]);
      const blob = new Blob([new Uint8Array(purchaseControlWorkbook([header, ...lines]))], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = `Cruce-Mendel-Intra-${(range.from || data?.from || "inicio")}_${(range.to || "hoy")}-${filter}.xlsx`;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`Excel descargado: ${shown.length} compras con el filtro actual.`);
    } catch { setStatus("No se pudo generar el Excel."); }
  }

  return <main className="mendel-page">
    <header className="mendel-header">
      <Link className="mendel-back" href="/compras"><ArrowLeft size={17} /> Volver a compras</Link>
      <div className="mendel-title-row"><div><p className="eyebrow">Compras · Mendel vs Intra</p><h1>Facturas pendientes de subir a Intra</h1>
        <p className="mendel-subtitle">Cada gasto CIVIL y COMBUSTIBLE (solo BIM y grupo electrógeno) de Mendel desde el {data ? day(data.from) : "01/09/2026"}, cruzado por número de factura con lo que ya está en Intra.</p></div></div>
    </header>
    {error && <p className="mendel-message error" role="alert">{error}</p>}
    {data && !data.intra.listing && !data.intra.usage && !data.intra.invoices && <p className="mendel-message error" role="alert">Todavía no se importó el Listado de transacciones de Intra. Sin eso todo figura como no subido.</p>}
    <InvoiceListImport current={data?.intra.invoices} onSaved={() => setReload(value => value + 1)} />
    <section className="mendel-metrics" aria-label="Resumen del cruce">
      <button type="button" className={`mendel-metric-action ${filter === "NOT_UPLOADED" ? "selected" : ""}`} onClick={() => setFilter("NOT_UPLOADED")}><span>Falta subir a Intra</span><strong>{data ? count("NOT_UPLOADED") : "—"}</strong><small>{data ? money(pendingAmount, "ARS") : ""}</small></button>
      <button type="button" className={`mendel-metric-action ${filter === "DOUBTFUL" ? "selected" : ""}`} onClick={() => setFilter("DOUBTFUL")}><span>Dudosas</span><strong>{data ? count("DOUBTFUL") : "—"}</strong><small>Solo coincide sitio y fecha ±10 días</small></button>
      <button type="button" className={`mendel-metric-action ${filter === "NO_INVOICE" ? "selected" : ""}`} onClick={() => setFilter("NO_INVOICE")}><span>Sin n° de factura en Mendel</span><strong>{data ? count("NO_INVOICE") : "—"}</strong><small>No se pueden cruzar todavía</small></button>
      <button type="button" className={`mendel-metric-action ${filter === "INCLUDED" ? "selected" : ""}`} onClick={() => setFilter("INCLUDED")}><span>No se suben</span><strong>{data ? count("INCLUDED") : "—"}</strong><small>Incluidos, herramientas y descuentos</small></button>
      <button type="button" className={`mendel-metric-action ${filter === "UPLOADED" ? "selected" : ""}`} onClick={() => setFilter("UPLOADED")}><span>Ya subidas</span><strong>{data ? count("UPLOADED") : "—"}</strong><small>La factura figura en Intra</small></button>
      <button type="button" className={`mendel-metric-action ${filter === "ALL" ? "selected" : ""}`} onClick={() => setFilter("ALL")}><span>Todas</span><strong>{data?.rows.length ?? "—"}</strong><small>CIVIL y COMBUSTIBLE</small></button>
    </section>
    {data && data.excluded.length > 0 && <p className={x.out}><strong>Fuera del cruce (no se suben a Intra): {data.excluded.reduce((sum, item) => sum + item.count, 0)} gastos.</strong> {data.excluded.map(item => `${item.budget} ${item.count}`).join(" · ")}.</p>}
    <section className="mendel-table-card">
      <div className="mendel-table-heading"><div><h2>{labels[filter as CrossingState] ?? "Todas las compras"}</h2><p>{data ? `${shown.length} compras` : "Cargando…"}{data?.intra.listing ? ` · listado de Intra del ${new Date(data.intra.listing.importedAt).toLocaleDateString("es-AR")}` : ""}</p></div>
        <div className="mendel-controls"><MendelDateRange from={range.from} to={range.to} onChange={setRange} /><select value={budget} onChange={event => setBudget(event.target.value)} aria-label="Presupuesto"><option value="">Todos los presupuestos</option>{budgets.map(name => <option key={name}>{name}</option>)}</select><input type="search" placeholder="Buscar persona, comercio, factura o comentario" value={query} onChange={event => setQuery(event.target.value)} aria-label="Buscar" /><button type="button" className="button primary" onClick={downloadExcel} disabled={!shown.length}><Download size={15} /> Descargar Excel</button></div></div>
      {status && <p className="mendel-message success" role="status">{status}</p>}
      {bySource.length > 0 && <details className={x.out}><summary>Cómo se clasificó cada compra ({inRange.length})</summary><ul>{bySource.map(([name, total]) => <li key={name}><strong>{total}</strong> · {name}</li>)}</ul></details>}
      <div className={x.wrap}><table className={x.table}>
        <colgroup><col style={{ width: 170 }} /><col style={{ width: 82 }} /><col style={{ width: 150 }} /><col style={{ width: 170 }} /><col style={{ width: 100 }} /><col style={{ width: 120 }} /><col style={{ width: 120 }} /><col style={{ width: 110 }} /><col /></colgroup>
        <thead><tr><th>Estado en Intra</th><th>Fecha</th><th>Persona</th><th>Comercio</th><th>Presupuesto</th><th>N° factura</th><th>Sitio / FO</th><th className={x.num}>Importe</th><th>Comentario de Mendel y observación</th></tr></thead><tbody>
        {shown.map(row => <tr key={row.transactionId} className={tone[row.state]}>
          <td><span className={x.badge}>{labels[row.state]}</span>{(row.manualUploaded != null || row.manualDownloaded != null) && <span className={x.detail}>Tu marca · cargada: {mark(row.manualUploaded)} · descargada: {mark(row.manualDownloaded)}</span>}{row.reason && <span className={x.detail}>{row.reason}</span>}{row.intraInvoice && <span className={x.detail}>{row.intraInvoice.invoice} · {row.intraInvoice.region}/{row.intraInvoice.zone}/{row.intraInvoice.subZone} · Analista: {row.intraInvoice.analystStatus || "sin revisar"}{row.intraInvoice.analystComment ? " · " + row.intraInvoice.analystComment : ""}</span>}{row.state === "UPLOADED" && row.lines > 0 && <span className={x.detail}>{row.lines} renglones · {row.downloaded} descargados{row.rejected ? ` · ${row.rejected} rechazados` : ""}</span>}</td>
          <td>{day(row.date)}</td><td>{row.user ?? "—"}</td><td>{row.merchant ?? "—"}</td><td>{row.budget ?? "—"}</td><td>{row.invoice ?? "—"}</td><td className={x.siteForm}>{row.sites.length || row.forms.length ? <>{row.sites.map(site => <span key={site}>{site}</span>)}{row.forms.map(form => <span key={form}>{form}</span>)}</> : "—"}</td><td className={x.num}>{money(row.amount, row.currency)}</td><td className={x.comment}>{row.comment || "Sin comentario"}{row.observation && <span className={x.detail}><strong>Tu observación:</strong> {row.observation}</span>}</td></tr>)}
        {data && !shown.length && <tr><td colSpan={9}>Nada para mostrar con este filtro.</td></tr>}
      </tbody></table></div>
    </section>
    <p className="mendel-footnote">El cruce es automático por número de factura (0004-00011178 y 00004-00011178 son la misma). Una factura cuenta como subida si aparece en el Listado de transacciones, en el export de Insumos o en el Listado de facturas de Intra (con el estado del analista; si el punto de venta difiere en un dígito se marca como aproximada). Si la factura no coincide pero el sitio del comentario tiene un uso en Intra dentro de ±10 días de la compra, queda como dudosa (nunca como subida). Lo que marcaste a mano en el control de compras («Subido a Intra» y tus observaciones que dicen «incluido») manda sobre todo lo demás. Los «insumos incluidos» (bulonería, lijas, siliconas, etc., según el listado de FNET) no se suben a Intra: se detectan por el comentario y la descripción de Mendel, o por la marca manual «Debe cargarse en Intra». Es una detección por palabras, revisá las que figuren como incluidas. Quedan fuera del cruce viáticos, flota, administración, almuerzos y comidas, todo lo que diga Toyota y los gastos rechazados. Si una compra mezcla un insumo incluido con un producto que sí se carga, se sube igual.</p>
  </main>;
}
