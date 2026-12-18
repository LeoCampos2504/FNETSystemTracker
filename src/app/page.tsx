"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Activity, AlertTriangle, ArrowUpRight, BarChart3, Bell, BriefcaseBusiness, CalendarDays,
  CheckCircle2, ChevronDown, CircleDot, ClipboardList, Clock3, Filter, Gauge,
  LayoutDashboard, Map, MapPin, Package, Plus, RefreshCw,
  Search, Settings2, ShieldCheck, Truck, Users, X, Zap, Receipt, Fuel,
} from "lucide-react";
import {
  MOCK_TODAY, mockCrews, mockQuotes, mockTasks,
  mockScopeForRole, mockTechnicians, mockUsers, mockVehicles, mockZones, mockZoneMetrics, scopedResourceForZone, toDateString,
} from "@/mocks";
import { TaskCriticality, TaskStatus, TaskType, UserRole } from "@/contracts";
import type { PendingVisit, PostgresQuote, SyncedData, Task, User } from "@/contracts";
import { BrandLockup } from "@/components/brand";
import { Sidebar as SidebarFrame, Topbar as TopbarFrame, NavButton, NavAnchor, MobileDrawer, drawerItemClass, SyncButton, RoleChip, RolePopover, RoleOption, BellButton } from "@/components/app-shell";
import { SiteControlView } from "@/components/site-control";
import { LiveDashboardView as LiveDashboard } from "@/components/live-dashboard";
import { RoleExperienceSummary } from "@/components/role-experience-summary";
import { GuardPlanningView, TechnicianOperationsSummary } from "@/components/guard-planning-view";
import { GlobalZoneFilter, matchesZone, projectZone, SESSION_EXPIRED_EVENT, useZoneSelection } from "@/components/operations-common";
import { useDateRange, useRegisterSubZones } from "@/components/screen-filters";
import { inDateRange, taskDay } from "@/lib/filters";
import type { WorkspaceData } from "@/lib/workspace-data";
import { TaskListView } from "@/components/task-list-view";
import { DailySchedule } from "@/components/daily-schedule";
import { CticGate } from "@/components/coordinator-workspace";
import { CoordinatorAccess } from "@/components/coordinator-access";
import { SuppliesWorkspace } from "@/components/supplies-workspace";
import { GuardDuty } from "@/components/guard-duty";
import { SuppliesControlDemo } from "@/components/supplies-control-demo";
import { filterCrewsForScope, filterTasksForScope, filterVehiclesForScope, filterZonesForScope, roleLabel, scopeLabel as formatScopeLabel } from "@/lib/scope";

type ViewKey = "dashboard" | "schedule" | "tasks" | "supplies" | "sites" | "quotes" | "guards" | "vehicles" | "accounts";
const useMockData = process.env.NEXT_PUBLIC_USE_MOCK_API === "true";
const today = useMockData ? toDateString(MOCK_TODAY) : toDateString(new Date());
const coordinatorUser = mockUsers.find((user) => user.role === UserRole.COORDINATOR)!;
const technicianUser = mockUsers.find((user) => user.role === UserRole.TECHNICIAN)!;
const managerUser = mockUsers.find((user) => user.role === UserRole.MANAGER)!;
const viewMeta: Record<ViewKey, { label: string; eyebrow: string; icon: typeof LayoutDashboard }> = {
  dashboard: { label: "Estado operativo", eyebrow: "Centro de control", icon: LayoutDashboard },
  schedule: { label: "Cronograma diario", eyebrow: "Planificación", icon: CalendarDays },
  tasks: { label: "Tareas", eyebrow: "Sytex · solo lectura", icon: ClipboardList },
  supplies: { label: "Insumos", eyebrow: "Consumo operativo", icon: Package },
  sites: { label: "Control de sitios", eyebrow: "Grupos, aires y combustible", icon: Fuel },
  quotes: { label: "Cotizaciones", eyebrow: "Seguimiento comercial", icon: BarChart3 },
  guards: { label: "Guardias", eyebrow: "Cobertura semanal", icon: ShieldCheck },
  vehicles: { label: "Vehículos", eyebrow: "Flota interna", icon: Truck },
  accounts: { label: "Cuentas", eyebrow: "Acceso del equipo", icon: Users },
};
const navigation: { key: ViewKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "schedule", label: "Cronograma", icon: CalendarDays },
  { key: "tasks", label: "Tareas", icon: ClipboardList },
  { key: "supplies", label: "Insumos", icon: Package },
  { key: "sites", label: "Control de sitios", icon: Fuel },
  { key: "quotes", label: "Cotizaciones", icon: BarChart3 },
  { key: "guards", label: "Guardias", icon: ShieldCheck },
  { key: "vehicles", label: "Vehículos", icon: Truck },
];
const statusLabels: Record<string, string> = {
  OPEN: "Abierta", IN_PROGRESS: "En proceso", IN_REVIEW: "En revisión", SENT: "Enviada",
  REJECTED: "Rechazada", CANCELLED: "Cancelada", APPROVED_WITH_PENDING: "Aprobada con pendientes", APPROVED: "Aprobada",
  WAITING: "En espera", COMPLETED_WITH_PENDING: "Con pendientes", COMPLETED: "Completada",
};
const completedStatusesForDisplay: string[] = [TaskStatus.APPROVED, TaskStatus.APPROVED_WITH_PENDING];
function zoneName(zoneId: string) { return mockZones.find((zone) => zone.id === zoneId)?.name ?? zoneId; }
function roleScopeLabel(role: UserRole) {
  const scope = mockScopeForRole(role);
  return formatScopeLabel(scope, scope.zoneIds.map(zoneName));
}
function technicianName(technicianId: string) { return mockTechnicians.find((technician) => technician.id === technicianId)?.name ?? (technicianId || "Sin asignar"); }
function shortName(name: string) { return name.split(" ").slice(0, 2).join(" "); }
function initials(name: string) { return name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase(); }
function formatDay(date: string) { return new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${date}T12:00:00`)); }
function formatTime(iso: string | null) { if (!iso) return "—"; const date = new Date(iso); return `${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`; }
function statusTone(status: string) {
  if ([TaskStatus.APPROVED, "COMPLETED"].includes(status as never)) return "success";
  if ([TaskStatus.REJECTED, TaskCriticality.URGENT].includes(status as never)) return "danger";
  if ([TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW, "WAITING"].includes(status as never)) return "warning";
  return "neutral";
}
function typeLabel(type: string) { return type === TaskType.CORRECTIVE ? "Correctivo" : "Preventivo"; }

function LoginScreen({ onLogin }: { onLogin: (role: UserRole) => void }) {
  return <main className="login-shell"><section className="login-brand-panel"><BrandLockup large /><div className="login-hero-copy"><p className="eyebrow">Sistema interno de operaciones</p><h1>Todo el trabajo de campo, en un solo lugar.</h1><p className="muted-copy">Planificá, coordiná y seguí cada visita técnica desde una única vista operativa.</p></div><div className="login-signal"><span className="signal-dot" /> Sincronizado con Sytex · última actualización hace 8 min</div></section><section className="login-card-wrap"><div className="login-card"><div className="mobile-brand"><BrandLockup /></div><p className="eyebrow">Acceso de demostración</p><h2>Ingresar al tracker</h2><p className="login-description">Elegí un perfil para recorrer la experiencia de cada rol.</p><div className="demo-role-list"><button className="demo-role" onClick={() => onLogin(UserRole.COORDINATOR)}><span className="role-icon coordinator"><Users size={18} /></span><span><strong>Coordinador Demo</strong><small>Planificación y equipos</small></span><ArrowUpRight size={17} /></button><button className="demo-role" onClick={() => onLogin(UserRole.MANAGER)}><span className="role-icon coordinator"><BriefcaseBusiness size={18} /></span><span><strong>Gerente Demo</strong><small>Consolidado regional</small></span><ArrowUpRight size={17} /></button><button className="demo-role" onClick={() => onLogin(UserRole.TECHNICIAN)}><span className="role-icon technician"><MapPin size={18} /></span><span><strong>Técnico Demo</strong><small>Mi agenda y ruta del día</small></span><ArrowUpRight size={17} /></button><button className="demo-role" onClick={() => onLogin(UserRole.ADMIN)}><span className="role-icon admin"><Settings2 size={18} /></span><span><strong>Administrador Demo</strong><small>Vista global del sistema</small></span><ArrowUpRight size={17} /></button></div><div className="login-footer-note"><ShieldCheck size={15} /> Roles centralizados · datos demo para navegación segura</div></div></section></main>;
}

function RealLoginScreen({ onLogin, notice = "" }: { onLogin: (user: User) => void; notice?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json() as { user?: User; code?: string };
      if (!response.ok || !payload.user) {
        setError(payload.code === "INVALID_CREDENTIALS" ? "Correo o contraseña incorrectos." : payload.code === "ROLE_SCOPE_NOT_READY" ? "El acceso para este rol todavía no está habilitado." : payload.code === "TOO_MANY_ATTEMPTS" ? "Hubo muchos intentos. Esperá unos minutos y volvé a probar." : "No fue posible iniciar sesión.");
        return;
      }
      // Technicians only use the fuel load screen.
      if (payload.user.role === UserRole.TECHNICIAN) { window.location.href = "/cargas"; return; }
      onLogin(payload.user);
    } catch {
      setError("No fue posible conectar con el servidor.");
    } finally {
      setSubmitting(false);
    }
  }

  return <main className="login-shell"><section className="login-brand-panel"><BrandLockup large /><div className="login-hero-copy"><p className="eyebrow">Sistema interno de operaciones</p><h1>Todo el trabajo de campo, en un solo lugar.</h1><p className="muted-copy">Acceso protegido para administradores y coordinadores. Cada cuenta trabaja con sus proyectos habilitados.</p></div><div className="login-signal"><span className="signal-dot" /> Sesión segura · acceso según rol</div></section><section className="login-card-wrap"><form className="login-card login-form" onSubmit={submit}><div className="mobile-brand"><BrandLockup /></div><p className="eyebrow">Acceso interno</p><h2>Ingresar al tracker</h2><p className="login-description">Usá tu cuenta de FNET. El administrador habilita las cuentas y proyectos de coordinación.</p><label><span>Correo</span><input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label><label><span>Contraseña</span><input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>{notice && !error && <div className="login-error">{notice}</div>}{error && <div className="login-error">{error}</div>}<button className="button primary login-submit" type="submit" disabled={submitting}>{submitting ? "Ingresando…" : "Ingresar"}</button><div className="login-footer-note"><ShieldCheck size={15} /> Credenciales protegidas · sesión privada</div></form></section></main>;
}

function Sidebar({ activeView, setActiveView, role, onLogout, collapsed, setCollapsed }: { activeView: ViewKey; setActiveView: (view: ViewKey) => void; role: UserRole; onLogout: () => void; collapsed: boolean; setCollapsed: (value: boolean) => void }) {
  if (!useMockData) return <LiveSidebar activeView={activeView} setActiveView={setActiveView} role={role} onLogout={onLogout} collapsed={collapsed} setCollapsed={setCollapsed} />;
  const roleNavigation = navigation.filter(({ key }) => role !== UserRole.TECHNICIAN || key !== "quotes");
  return <SidebarFrame collapsed={collapsed} setCollapsed={setCollapsed} scope={roleScopeLabel(role)} onLogout={onLogout} user={{ initials: "EG", name: "Euge", note: "Sesión demo" }}
    nav={roleNavigation.map(({ key, label, icon }) => <NavButton key={key} icon={icon} label={label} active={activeView === key} onClick={() => setActiveView(key)} badge={key === "schedule" ? "12" : undefined} />)}
    bottom={<><NavButton icon={Bell} label="Notificaciones" dot /><NavButton icon={Settings2} label="Configuración" /></>} />;
}

function LiveSidebar({ activeView, setActiveView, role, onLogout, collapsed, setCollapsed }: { activeView: ViewKey; setActiveView: (view: ViewKey) => void; role: UserRole; onLogout: () => void; collapsed: boolean; setCollapsed: (value: boolean) => void }) {
  const roleNavigation = navigation.filter(({ key }) => role !== UserRole.TECHNICIAN || key !== "quotes");
  return <SidebarFrame collapsed={collapsed} setCollapsed={setCollapsed} scope="Alcance oficial" onLogout={onLogout} user={{ initials: "—", name: "Usuario actual", note: "Sesión activa" }}
    nav={<>
      {roleNavigation.map(({ key, label, icon }) => <NavButton key={key} icon={icon} label={label} active={activeView === key} onClick={() => setActiveView(key)} />)}
      <NavAnchor icon={ShieldCheck} label="Control de auditorías" href="/auditorias" />
      <NavAnchor icon={Fuel} label="Cargas de combustible" href="/cargas" title="Cargas de combustible de los técnicos" />
      {role === UserRole.ADMIN && <><NavButton icon={Users} label="Cuentas" title="Cuentas de coordinadores" active={activeView === "accounts"} onClick={() => setActiveView("accounts")} /><NavAnchor icon={Receipt} label="Compras Mendel" href="/compras" /></>}
      <NavAnchor icon={Receipt} label="Mendel por zonas" href="/compras/bandeja" />
    </>}
    bottom={<><NavButton icon={Bell} label="Notificaciones" /><NavButton icon={Settings2} label="Configuración" /></>} />;
}

function Topbar(props: { role: UserRole; setRole: (role: UserRole) => void; onOpenMobileMenu: () => void; onRefresh: () => void; syncing: boolean }) {
  return useMockData ? <MockTopbar {...props} /> : <LiveTopbar {...props} />;
}

const roleInitials = (role: UserRole, coordinator: string) => role === UserRole.ADMIN ? "AD" : role === UserRole.MANAGER ? "GE" : role === UserRole.TECHNICIAN ? "TD" : coordinator;

function LiveTopbar({ role, setRole, onOpenMobileMenu, onRefresh, syncing }: { role: UserRole; setRole: (role: UserRole) => void; onOpenMobileMenu: () => void; onRefresh: () => void; syncing: boolean }) {
  void setRole;
  return <TopbarFrame onOpenMobileMenu={onOpenMobileMenu}>
    <SyncButton syncing={syncing} label={syncing ? "Consultando" : "PostgreSQL"} onClick={onRefresh} />
    <RoleChip initials={roleInitials(role, "CO")} title={roleLabel(role)} note="Alcance asignado" />
    <BellButton />
  </TopbarFrame>;
}

function MockTopbar({ role, setRole, onOpenMobileMenu, onRefresh, syncing }: { role: UserRole; setRole: (role: UserRole) => void; onOpenMobileMenu: () => void; onRefresh: () => void; syncing: boolean }) {
  const [roleOpen, setRoleOpen] = useState(false);
  const roleName = (r: UserRole) => r === UserRole.ADMIN ? "Administrador" : r === UserRole.MANAGER ? "Gerente" : r === UserRole.TECHNICIAN ? "Técnico" : "Coordinador";
  return <TopbarFrame onOpenMobileMenu={onOpenMobileMenu}>
    <SyncButton syncing={syncing} label={syncing ? "Sincronizando" : "Sincronizado"} onClick={onRefresh} />
    <div className="relative">
      <RoleChip initials={roleInitials(role, "CD")} title={`${roleLabel(role)} Demo`} note="Perfil activo" onClick={() => setRoleOpen(!roleOpen)}><ChevronDown size={15} /></RoleChip>
      {roleOpen && <RolePopover>{([UserRole.COORDINATOR, UserRole.MANAGER, UserRole.TECHNICIAN, UserRole.ADMIN] as UserRole[]).map(next => <RoleOption key={next} selected={role === next} label={roleName(next)} note={role === next ? "Activo" : "Demo"} onClick={() => { setRole(next); setRoleOpen(false); }} />)}</RolePopover>}
    </div>
    <BellButton count={3} />
  </TopbarFrame>;
}

function KpiCard({ label, value, detail, trend, tone = "blue", icon: Icon }: { label: string; value: string | number; detail: string; trend?: string; tone?: string; icon: typeof Activity }) { return <div className={`kpi-card kpi-${tone}`}><div className="kpi-card-top"><span className="kpi-label">{label}</span><span className="kpi-icon"><Icon size={17} /></span></div><div className="kpi-value">{value}</div><div className="kpi-detail">{trend && <span className="trend">{trend}</span>}{detail}</div></div>; }
function StatusBadge({ status, criticality }: { status: string; criticality?: string }) { const label = criticality === TaskCriticality.URGENT ? "Urgente" : statusLabels[status] ?? status; return <span className={`status-badge ${statusTone(criticality === TaskCriticality.URGENT ? criticality : status)}`}><span className="status-dot" />{label}</span>; }
function MiniMap({ tasks, compact = false }: { tasks: Task[]; compact?: boolean }) { const points = tasks.filter((task) => task.coordinates.latitude !== 0 || task.coordinates.longitude !== 0).slice(0, 7); const firstSite = mockZones.length > 0 ? mockTasks.find((task) => task.id === points[0]?.id) : undefined; const mapsUrl = firstSite ? `https://www.google.com/maps/search/?api=1&query=${firstSite.coordinates.latitude},${firstSite.coordinates.longitude}` : "https://www.google.com/maps"; return <div className={`mini-map ${compact ? "compact" : ""}`}><div className="map-grid" /><div className="map-road road-one" /><div className="map-road road-two" />{points.map((task, index) => <span key={task.id} className={`map-pin ${task.criticality === TaskCriticality.URGENT ? "urgent" : ""}`} style={{ left: `${16 + ((index * 17) % 68)}%`, top: `${22 + ((index * 13) % 55)}%` }} title={task.taskCode}><MapPin size={compact ? 14 : 17} fill="currentColor" /></span>)}<a className="map-label" href={mapsUrl} target="_blank" rel="noreferrer"><Map size={14} /> {points.length > 0 ? `Abrir ruta sugerida · ${points.length} sitios` : "Sin coordenadas oficiales"} <ArrowUpRight size={13} /></a></div>; }
function TaskRow({ task, onSchedule, scheduled, pending = [] }: { task: Task; onSchedule?: (task: Task) => void; scheduled?: boolean; pending?: PendingVisit[] }) { const [pendingOpen, setPendingOpen] = useState(false); const assignees = task.assignments.map((assignment) => shortName(technicianName(assignment.technicianId))).join(" + "); return <div className={`task-row ${pending.length > 0 ? "has-pending" : ""}`} onClick={() => pending.length > 0 && setPendingOpen((open) => !open)}><div className="task-time">{formatTime(task.scheduledAt)}</div><div className={`task-type-mark ${task.type === TaskType.CORRECTIVE ? "corrective" : "preventive"}`}>{task.type === TaskType.CORRECTIVE ? "C" : "P"}</div><div className="task-row-main"><div className="task-row-heading"><strong>{task.taskCode}</strong><StatusBadge status={task.status} criticality={task.criticality} />{pending.length > 0 && <span className="pending-count-badge">⚠ {pending.length} pendiente{pending.length === 1 ? "" : "s"}</span>}</div><span>{task.description}</span><small><MapPin size={12} /> {task.siteCode} · {zoneName(task.zoneId)}</small></div><div className="task-row-assignee"><span className="avatar-stack">{task.assignments.slice(0, 2).map((assignment, index) => <span key={assignment.technicianId} className={`avatar avatar-${index === 0 ? "purple" : "orange"}`}>{initials(technicianName(assignment.technicianId))}</span>)}</span><span className="assignee-name">{assignees || "Sin asignación oficial"}</span></div>{onSchedule && <button className={`row-action ${scheduled ? "scheduled" : ""}`} onClick={(event) => { event.stopPropagation(); onSchedule(task); }}>{scheduled ? <><CheckCircle2 size={15} /> Asignada</> : <><Plus size={15} /> Asignar</>}</button>}{pendingOpen && <div className="task-pending-detail" onClick={(event) => event.stopPropagation()}><strong>PENDIENTES DE VISITAS ANTERIORES</strong>{pending.map((item) => <div key={item.id}><span>{item.comments ?? item.answer ?? item.question ?? "Pendiente sin comentario"}</span><small>Origen: {item.source} · Formulario: {item.formulario} · Fecha: {item.editedAt ? new Date(item.editedAt).toLocaleDateString("es-AR") : "No informada"} · Estado: {item.pendingStatus}</small></div>)}</div>}</div>; }

function LiveDashboardView({ role, visibleTasks, setView, onSchedule, pendingBySite, fuelMetrics, pendingMetrics }: { role: UserRole; visibleTasks: Task[]; setView: (view: ViewKey) => void; onSchedule: (task: Task) => void; pendingBySite: Record<string, PendingVisit[]>; fuelMetrics: SyncedData["fuelMetrics"] | null; pendingMetrics: SyncedData["pendingMetrics"] | null }) { void onSchedule; return <LiveDashboard role={role} today={today} databaseState={fuelMetrics !== null && pendingMetrics !== null ? "ready" : "error"} visibleTasks={visibleTasks} setView={setView} pendingBySite={pendingBySite} fuelMetrics={fuelMetrics} pendingMetrics={pendingMetrics} />; }

type DashboardProps = { role: UserRole; scope: ReturnType<typeof mockScopeForRole>; visibleTasks: Task[]; visibleZones: typeof mockZones; visibleCrews: typeof mockCrews; setView: (view: ViewKey) => void; onSchedule: (task: Task) => void; pendingBySite: Record<string, PendingVisit[]>; fuelMetrics: SyncedData["fuelMetrics"] | null; pendingMetrics: SyncedData["pendingMetrics"] | null };
function DashboardView(props: DashboardProps) {
  return <>{useMockData && <RoleExperienceSummary role={props.role} />}<DashboardContent {...props} /></>;
}
function DashboardContent({ role, scope, visibleTasks, visibleZones, setView, onSchedule, pendingBySite, fuelMetrics, pendingMetrics }: DashboardProps) {
if (!useMockData) return <LiveDashboardView role={role} visibleTasks={visibleTasks} setView={setView} onSchedule={onSchedule} pendingBySite={pendingBySite} fuelMetrics={fuelMetrics} pendingMetrics={pendingMetrics} />;
  const todayVisible = visibleTasks.filter((task) => task.scheduledDate === today); const urgent = todayVisible.filter((task) => task.criticality === TaskCriticality.URGENT); const completedStatuses: string[] = [TaskStatus.APPROVED, TaskStatus.APPROVED_WITH_PENDING]; const completed = todayVisible.filter((task) => completedStatuses.includes(task.status)); const backlog = visibleTasks.filter((task) => task.status === TaskStatus.OPEN).length; const completionRate = todayVisible.length === 0 ? null : Math.round((completed.length / todayVisible.length) * 100); const displayUser = role === UserRole.TECHNICIAN ? technicianUser : role === UserRole.MANAGER ? managerUser : role === UserRole.ADMIN ? mockUsers.find((user) => user.role === UserRole.ADMIN)! : coordinatorUser; const displayName = useMockData ? displayUser.name.split(" ")[0] : "equipo operativo";
  const firstUrgent = urgent[0];
  return <><div className="page-heading"><div><p className="eyebrow">{formatDay(today)}</p><h1>Buen día, {displayName} <span className="wave">✦</span></h1><p className="page-subtitle">Este es el pulso operativo de {role === UserRole.TECHNICIAN ? "tu jornada" : "tus equipos"}.</p></div><div className="heading-actions"><button className="button secondary" onClick={() => setView("schedule")}><CalendarDays size={16} /> Ver cronograma</button><button className="button primary" onClick={() => setView("tasks")}><Plus size={16} /> Nueva planificación</button></div></div>{role === UserRole.TECHNICIAN && <TechnicianOperationsSummary scope={scope} />}{urgent.length > 0 && role !== UserRole.TECHNICIAN && <div className="urgent-banner"><div className="urgent-symbol"><Zap size={20} fill="currentColor" /></div><div><strong>Hay {urgent.length} correctivos urgentes activos</strong><span>La cuadrilla debe interrumpir preventivos en curso y dirigirse al siguiente destino crítico.</span></div><button onClick={() => setView("tasks")}>Revisar urgentes <ArrowUpRight size={15} /></button></div>}<div className="kpi-grid"><KpiCard label="Tareas de hoy" value={`${todayVisible.length}`} detail={useMockData ? `${completed.length} completadas` : `${completed.length} completadas en PostgreSQL`} trend={useMockData ? "+12% " : undefined} tone="blue" icon={ClipboardList} /><KpiCard label="Cumplimiento" value={useMockData ? "78%" : completionRate === null ? "—" : `${completionRate}%`} detail={useMockData ? "vs. 72% semana anterior" : completionRate === null ? "Sin datos para hoy" : "calculado de estados oficiales"} trend={useMockData ? "+6 pts · " : undefined} tone="green" icon={Gauge} /><KpiCard label="Backlog" value={useMockData ? (role === UserRole.TECHNICIAN ? "4" : "11") : backlog.toString()} detail={useMockData ? "pendientes de atención" : "estado abierto en la consulta"} tone="orange" icon={Clock3} /><KpiCard label="Correctivos urgentes" value={useMockData ? `${urgent.length || 3}` : urgent.length.toString()} detail={useMockData ? "requieren atención" : "marcados como urgentes en PostgreSQL"} tone="red" icon={AlertTriangle} /><KpiCard label="Combustible mes" value={fuelMetrics ? `${fuelMetrics.monthLiters.toFixed(1)} L` : "—"} detail={fuelMetrics ? `${fuelMetrics.monthCharges} cargas` : "Sin datos"} tone="purple" icon={Truck} /><KpiCard label="Pendientes abiertos" value={pendingMetrics?.open ?? "—"} detail={pendingMetrics ? "por sitio" : "Sin datos"} tone="orange" icon={AlertTriangle} /></div><div className="dashboard-grid"><section className="panel day-plan-panel"><div className="panel-heading"><div><p className="eyebrow">Agenda en vivo</p><h2>Plan de hoy</h2></div><button className="text-button" onClick={() => setView("schedule")}>Ver todo <ArrowUpRight size={14} /></button></div><div className="plan-progress"><div><span>Progreso operativo</span><strong>{completed.length}/{todayVisible.length} tareas</strong></div><div className="progress-track"><span style={{ width: `${Math.max(0, completionRate ?? 0)}%` }} /></div></div><div className="task-list">{todayVisible.slice(0, 5).map((task) => <TaskRow key={task.id} task={task} pending={pendingBySite[task.siteCode] ?? []} onSchedule={role !== UserRole.TECHNICIAN ? onSchedule : undefined} />)}</div><button className="panel-footer-button" onClick={() => setView("schedule")}>Abrir planificación completa <ArrowUpRight size={15} /></button></section><section className="panel performance-panel"><div className="panel-heading"><div><p className="eyebrow">Rendimiento</p><h2>Estado por zona</h2></div><button className="icon-button"><Filter size={16} /></button></div>{useMockData ? <div className="zone-bars">{visibleZones.map((zone) => { const metrics = mockZoneMetrics[zone.id] ?? { completion: 0, planned: 0 }; return <div className="zone-bar-row" key={zone.id}><div className="zone-bar-meta"><span>{zone.name}</span><b>{metrics.completion}%</b></div><div className="zone-bar-track"><span style={{ width: `${metrics.completion}%` }} /></div><small>{metrics.planned} tareas planificadas</small></div>; })}</div> : <div className="empty-state"><Activity size={24} /><h2>Sin datos de zonas</h2><p>PostgreSQL no informa una zona operativa normalizada para estas tareas.</p></div>}<div className="performance-callout"><div className="callout-icon"><Activity size={17} /></div><div><strong>{useMockData ? "La operación viene mejorando" : "Rendimiento oficial"}</strong><span>{useMockData ? "El cumplimiento subió 6 puntos en la última semana." : "Sin histórico adicional para comparar."}</span></div></div></section></div><div className="dashboard-grid lower"><section className="panel map-panel"><div className="panel-heading"><div><p className="eyebrow">Coordenadas de sitios</p><h2>Mapa del día</h2></div><button className="text-button" onClick={() => setView("schedule")}>Expandir <ArrowUpRight size={14} /></button></div><MiniMap tasks={todayVisible} /></section><section className="panel alerts-panel"><div className="panel-heading"><div><p className="eyebrow">Actividad reciente</p><h2>Lo que necesita atención</h2></div><button className="icon-button"><span className="more-dots">•••</span></button></div>{useMockData ? <div className="alert-list"><div className="alert-item"><span className="alert-icon red"><AlertTriangle size={15} /></span><div><strong>Correctivo urgente en {firstUrgent ? zoneName(firstUrgent.zoneId) : "zona operativa"}</strong><small>Hace 18 min · {firstUrgent?.taskCode ?? "sin código"}</small></div><CircleDot size={15} className="alert-arrow" /></div><div className="alert-item"><span className="alert-icon purple"><CalendarDays size={15} /></span><div><strong>3 tareas reprogramadas</strong><small>Ayer · coordinación operativa</small></div><CircleDot size={15} className="alert-arrow" /></div><div className="alert-item"><span className="alert-icon green"><CheckCircle2 size={15} /></span><div><strong>Guardia de la semana confirmada</strong><small>Hace 2 h · fuente operativa</small></div><CircleDot size={15} className="alert-arrow" /></div></div> : <div className="empty-state"><Bell size={24} /><h2>Sin actividad adicional</h2><p>Las tablas oficiales no incluyen un historial de actividad del dashboard.</p></div>}</section></div></>;
}

function ScheduleView({ visibleTasks, visibleCrews, scheduledIds, onSchedule, role, pendingBySite }: { visibleTasks: Task[]; visibleCrews: typeof mockCrews; scheduledIds: string[]; onSchedule: (task: Task) => void; role: UserRole; pendingBySite: Record<string, PendingVisit[]> }) {
  if (!useMockData) return <DailySchedule />;
  const todayVisible = visibleTasks.filter((task) => task.scheduledDate === today); const scheduledTasks = todayVisible.filter((task) => scheduledIds.includes(task.id) || task.criticality === TaskCriticality.URGENT);
  return <><div className="page-heading"><div><p className="eyebrow">Planificación de campo</p><h1>Cronograma diario</h1><p className="page-subtitle">{role === UserRole.TECHNICIAN ? "Tu agenda y ruta asignada para hoy." : "Asigná el trabajo de hoy y mantené a cada cuadrilla en movimiento."}</p></div><div className="heading-actions"><button className="button secondary"><Map size={16} /> Ver mapa</button>{role !== UserRole.TECHNICIAN && <button className="button primary"><Plus size={16} /> Crear bloque</button>}</div></div><div className="schedule-toolbar panel"><div className="date-control"><CalendarDays size={17} /><strong>{formatDay(today)}</strong><ChevronDown size={15} /></div><div className="toolbar-divider" /><button className="filter-chip active">{role === UserRole.ADMIN ? "Todas las zonas" : roleScopeLabel(role)}</button>{role !== UserRole.TECHNICIAN && <><button className="filter-chip">Correctivos <span>6</span></button><button className="filter-chip">Preventivos <span>6</span></button></>}<span className="toolbar-spacer" /><span className="schedule-sync"><span className="signal-dot" /> Cambios guardados</span></div><div className="schedule-layout"><section className="panel schedule-list-panel"><div className="panel-heading"><div><p className="eyebrow">{todayVisible.length} tareas disponibles</p><h2>Trabajo de la jornada</h2></div><button className="icon-button"><Filter size={16} /></button></div><div className="schedule-legend"><span><i className="legend-dot urgent" /> Urgente</span><span><i className="legend-dot corrective" /> Correctivo</span><span><i className="legend-dot preventive" /> Preventivo</span></div><div className="task-list schedule-task-list">{todayVisible.map((task) => <TaskRow key={task.id} task={task} pending={pendingBySite[task.siteCode] ?? []} onSchedule={role === UserRole.TECHNICIAN ? undefined : onSchedule} scheduled={scheduledIds.includes(task.id)} />)}</div></section><aside className="schedule-side"><div className="panel crew-panel"><div className="panel-heading"><div><p className="eyebrow">Asignación</p><h2>{role === UserRole.TECHNICIAN ? "Mi cuadrilla" : "Cuadrillas activas"}</h2></div><span className="counter-pill">{visibleCrews.length}</span></div>{visibleCrews.map((crew) => <div className="crew-card" key={crew.zoneId}><div className="crew-card-top"><div><strong>{zoneName(crew.zoneId)}</strong><small>Cuadrilla {crew.zoneId.slice(-2).toUpperCase()}</small></div><span className="crew-status"><span className="status-dot" /> Activa</span></div><div className="crew-members"><span className="avatar avatar-purple">{initials(technicianName(crew.primaryId))}</span><span className="avatar avatar-orange">{initials(technicianName(crew.collaboratorId))}</span><span>{shortName(technicianName(crew.primaryId))} + {shortName(technicianName(crew.collaboratorId))}</span></div><div className="crew-progress"><span style={{ width: `${crew.progressPercent}%` }} /></div></div>)}</div><div className="panel route-panel"><div className="panel-heading"><div><p className="eyebrow">Orden sugerido</p><h2>Mapa del día</h2></div><MapPin size={17} className="panel-heading-icon" /></div><MiniMap tasks={scheduledTasks} compact /><div className="route-note"><Zap size={14} /> Nearest-neighbor desde ubicación actual</div></div></aside></div></>;
}

function TasksView({ visibleTasks, setView, role, reloadToken }: { visibleTasks: Task[]; setView: (view: ViewKey) => void; role: UserRole; reloadToken: number }) {
  return useMockData ? <MockTasksView visibleTasks={visibleTasks} setView={setView} role={role} /> : <TaskListView reloadToken={reloadToken} />;
}

function MockTasksView({ visibleTasks, setView, role }: { visibleTasks: Task[]; setView: (view: ViewKey) => void; role: UserRole }) {
  const [taskType, setTaskType] = useState<"all" | "corrective" | "preventive">("all"); const [query, setQuery] = useState(""); const filtered = visibleTasks.filter((task) => (taskType === "all" || (taskType === "corrective" ? task.type === TaskType.CORRECTIVE : task.type === TaskType.PREVENTIVE)) && `${task.taskCode} ${task.description} ${task.siteCode}`.toLowerCase().includes(query.toLowerCase()));
  return <><div className="page-heading"><div><p className="eyebrow">Fuente oficial · Sytex</p><h1>Tareas</h1><p className="page-subtitle">Correctivos y preventivos sincronizados para consulta operativa.</p></div><div className="read-only-note"><ShieldCheck size={15} /> Datos oficiales solo lectura</div></div><div className="task-summary-grid"><div className="summary-card accent-red"><span>Correctivos</span><strong>{visibleTasks.filter((task) => task.type === TaskType.CORRECTIVE).length}</strong><small>{useMockData ? "3 urgentes activos" : `${visibleTasks.filter((task) => task.criticality === TaskCriticality.URGENT).length} urgentes oficiales`}</small></div><div className="summary-card accent-blue"><span>Preventivos</span><strong>{visibleTasks.filter((task) => task.type === TaskType.PREVENTIVE).length}</strong><small>{useMockData ? "6 planificados hoy" : `${visibleTasks.filter((task) => task.type === TaskType.PREVENTIVE && task.scheduledDate === today).length} planificados hoy`}</small></div><div className="summary-card accent-orange"><span>Pendientes</span><strong>{visibleTasks.filter((task) => task.status === TaskStatus.OPEN).length}</strong><small>requieren planificación</small></div><div className="summary-card accent-green"><span>Aprobadas</span><strong>{visibleTasks.filter((task) => completedStatusesForDisplay.includes(task.status)).length}</strong><small>{useMockData ? "esta semana" : "en la consulta oficial"}</small></div></div><section className="panel table-panel"><div className="table-toolbar"><div className="segmented"><button className={taskType === "all" ? "active" : ""} onClick={() => setTaskType("all")}>Todas</button><button className={taskType === "corrective" ? "active" : ""} onClick={() => setTaskType("corrective")}>Correctivos</button><button className={taskType === "preventive" ? "active" : ""} onClick={() => setTaskType("preventive")}>Preventivos</button></div><label className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar código, sitio..." /></label><button className="button secondary small"><Filter size={15} /> Filtros</button></div><div className="data-table"><div className="data-table-head"><span>Tarea</span><span>Tipo</span><span>Sitio / zona</span><span>Prioridad</span><span>Estado Sytex</span><span>Acción</span></div>{filtered.slice(0, 10).map((task) => <div className="data-table-row" key={task.id}><div className="table-task"><span className={`task-type-mark ${task.type === TaskType.CORRECTIVE ? "corrective" : "preventive"}`}>{task.type === TaskType.CORRECTIVE ? "C" : "P"}</span><span><strong>{task.taskCode}</strong><small>{task.formCode ?? "Sin formulario"}</small></span></div><span className="table-muted">{typeLabel(task.type)}</span><span><strong>{task.siteCode}</strong><small>{zoneName(task.zoneId)}</small></span><span className={`priority-text ${task.criticality === TaskCriticality.URGENT ? "urgent" : ""}`}>{task.criticality === TaskCriticality.URGENT ? "Urgente" : task.priority}</span><StatusBadge status={task.status} />{role === UserRole.TECHNICIAN ? <span className="table-muted">Solo lectura</span> : <button className="table-action" onClick={() => setView("schedule")}>Planificar <ArrowUpRight size={13} /></button>}</div>)}</div></section></>;
}

type QuoteRow = PostgresQuote | (typeof mockQuotes)[number];
function QuotesView({ quotes, source }: { quotes: QuoteRow[]; source: "mock" | "postgresql" }) {
  const [query, setQuery] = useState("");
  const filtered = quotes.filter((quote) => `${quote.code} ${quote.projectId ?? ""} ${"taskCode" in quote ? quote.taskCode ?? "" : ""}`.toLowerCase().includes(query.toLowerCase()));
  const count = (status: string) => quotes.filter((quote) => quote.status === status).length;
  return <><div className="page-heading"><div><p className="eyebrow">Seguimiento comercial</p><h1>Cotizaciones</h1><p className="page-subtitle">QO sincronizadas y relacionadas a correctivos únicamente cuando el código coincide.</p>{source === "postgresql" && <p className="page-subtitle">Los estados son de la última sincronización de n8n, no una consulta en vivo. Las aprobaciones posteriores en Sytex requieren actualizar esa sincronización.</p>}</div><div className="data-source-tag"><span className="signal-dot" /> {source === "postgresql" ? "PostgreSQL · Railway · solo lectura" : "Modo demo explícito"}</div></div><div className="task-summary-grid"><div className="summary-card accent-blue"><span>Abiertas</span><strong>{count("OPEN")}</strong><small>requieren seguimiento</small></div><div className="summary-card accent-orange"><span>En proceso</span><strong>{count("IN_PROGRESS")}</strong><small>con proveedor asignado</small></div><div className="summary-card accent-purple"><span>En espera</span><strong>{count("WAITING")}</strong><small>pendientes de respuesta</small></div><div className="summary-card accent-green"><span>Completadas</span><strong>{count("COMPLETED")}</strong><small>en la fuente actual</small></div></div><section className="panel table-panel"><div className="table-toolbar"><div><p className="eyebrow">Todas las QO</p><h2>Últimas cotizaciones</h2></div><span className="toolbar-spacer" /><label className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar código o tarea..." /></label></div><div className="data-table quotes-table"><div className="data-table-head"><span>Código</span><span>Estado</span><span>Correctivo relacionado</span><span>Proyecto</span><span>{source === "postgresql" ? "Sincronizada" : "Actualizada"}</span><span>Enlace</span></div>{filtered.slice(0, 100).map((quote) => { const related = "relatedCorrectiveCode" in quote ? quote.relatedCorrectiveCode : null; return <div className="data-table-row" key={quote.id}><span><strong>{quote.code}</strong><small>{"taskCode" in quote ? quote.taskCode ?? "Sin código de tarea" : quote.externalId}</small></span><span><StatusBadge status={quote.status} />{"sourceStatus" in quote && <small>Sytex: {quote.sourceStatus ?? "Sin estado"}</small>}</span><span className="table-muted">{related ?? "Sin coincidencia exacta"}</span><span className="table-muted">{quote.projectId ?? "Sin proyecto"}</span><span className="table-muted">{new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short" }).format(new Date("syncedAt" in quote ? quote.syncedAt ?? quote.updatedAt : quote.updatedAt))}</span>{"link" in quote && quote.link ? <a className="table-action" href={quote.link} target="_blank" rel="noreferrer">Abrir <ArrowUpRight size={13} /></a> : <span className="table-muted">Sin enlace</span>}</div>; })}</div></section></>;
}

function LiveUnavailableView({ title }: { title: string }) { return <div className="empty-state live-unavailable"><ShieldCheck size={28} /><h2>{title}: sin datos oficiales</h2><p>Este módulo no tiene una fuente PostgreSQL integrada todavía. No se muestran registros demo en modo real.</p></div>; }

function VehiclesView({ vehicles }: { vehicles: typeof mockVehicles }) { if (!useMockData) return <LiveUnavailableView title="Vehículos" />; return <><div className="page-heading"><div><p className="eyebrow">Flota operativa · estructura demo</p><h1>Vehículos</h1><p className="page-subtitle">Preparado para integrar MaxTracker cuando esté disponible.</p></div><button className="button secondary"><Filter size={16} /> Filtrar estado</button></div><section className="panel table-panel"><div className="table-toolbar"><div><p className="eyebrow">{vehicles.length} unidades</p><h2>Flota asignada</h2></div><span className="toolbar-spacer" /><button className="button primary small"><Plus size={15} /> Agregar vehículo</button></div><div className="data-table vehicles-table"><div className="data-table-head"><span>Vehículo</span><span>Patente</span><span>Kilometraje</span><span>Estado</span><span>Cuadrilla</span><span>Fuente</span></div>{vehicles.map((vehicle) => { const tech = vehicle.assignedTechnicianId ? mockTechnicians.find((item) => item.id === vehicle.assignedTechnicianId) : null; return <div className="data-table-row" key={vehicle.id}><div className="vehicle-cell"><span className="vehicle-icon"><Truck size={17} /></span><span><strong>{vehicle.brand} {vehicle.model}</strong><small>{vehicle.id.toUpperCase()}</small></span></div><strong>{vehicle.plate}</strong><span className="table-muted">{vehicle.mileageKm.toLocaleString("es-AR")} km</span><span className={`fleet-status ${vehicle.status === "ACTIVE" ? "active" : vehicle.status === "MAINTENANCE" ? "maintenance" : "out"}`}><span className="status-dot" />{vehicle.status === "ACTIVE" ? "Activo" : vehicle.status === "MAINTENANCE" ? "Mantenimiento" : "Fuera de servicio"}</span><span className="table-muted">{tech ? shortName(tech.name) : "Sin asignar"}</span><span className="source-tag">MaxTracker <span>demo</span></span></div>; })}</div></section></>; }

export default function Home() {
  const [loggedIn, setLoggedIn] = useState(useMockData); const [authLoading, setAuthLoading] = useState(!useMockData); const [role, setRole] = useState<UserRole>(UserRole.COORDINATOR); const [activeView, setActiveView] = useState<ViewKey>("dashboard"); const [sidebarCollapsed, setSidebarCollapsed] = useState(false); const [mobileMenu, setMobileMenu] = useState(false); const [scheduledIds, setScheduledIds] = useState<string[]>(["task-C0001", "task-P0001", "task-P0002"]); const [toast, setToast] = useState(""); const [syncing, setSyncing] = useState(false); const [liveData, setLiveData] = useState<WorkspaceData | null>(null); const [liveState, setLiveState] = useState<"idle" | "loading" | "ready" | "error">(useMockData ? "idle" : "loading"); const [reloadToken, setReloadToken] = useState(0);
  useEffect(() => { if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined); }, []);
  useEffect(() => { if (!toast) return; const timer = window.setTimeout(() => setToast(""), 2800); return () => window.clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (useMockData) return;
    void fetch("/api/auth/me", { cache: "no-store" }).then(async (response) => {
      if (response.status === 403 && (await response.clone().json().catch(() => ({}))).code === "TECHNICIAN_SESSION") { window.location.replace("/cargas"); return new Promise<never>(() => undefined); }
      if (!response.ok) throw new Error("unauthenticated");
      return response.json() as Promise<{ user: User }>;
    }).then(({ user }) => { setRole(user.role); setLoggedIn(true); }).catch(() => setLoggedIn(false)).finally(() => setAuthLoading(false));
  }, []);
  // The session lasts 3 hours: when it ends, say so and go back to the login instead of leaving every screen stuck.
  const [sessionExpired, setSessionExpired] = useState(false);
  useEffect(() => {
    if (useMockData || !loggedIn) return;
    const expire = () => { setSessionExpired(true); setLoggedIn(false); };
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    const timer = window.setInterval(() => { void fetch("/api/auth/me", { cache: "no-store" }).then((response) => { if (response.status === 401) expire(); }).catch(() => undefined); }, 60_000);
    return () => { window.removeEventListener(SESSION_EXPIRED_EVENT, expire); window.clearInterval(timer); };
  }, [loggedIn]);
  useEffect(() => {
    if (useMockData || authLoading || loggedIn) return;
    void fetch("/api/auth/logout", { method: "POST" });
  }, [authLoading, loggedIn]);
  useEffect(() => {
    if (useMockData || !loggedIn || (role !== UserRole.ADMIN && role !== UserRole.COORDINATOR)) return;
    let cancelled = false;
    void fetch(reloadToken > 0 ? "/api/synced-data/workspace?fresh=1" : "/api/synced-data/workspace", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("database_unavailable");
      return response.json() as Promise<WorkspaceData>;
    }).then((data) => { if (!cancelled) { setLiveData(data); setLiveState("ready"); } }).catch(() => { if (!cancelled) { setLiveData(null); setLiveState("error"); } }).finally(() => { if (!cancelled) setSyncing(false); });
    return () => { cancelled = true; };
  }, [reloadToken, loggedIn, role]);
  const activeScope = useMemo(() => mockScopeForRole(role), [role]);
  const zoneSelection = useZoneSelection();
  // In real mode a task's zoneId and a quotation's projectId hold the full Sytex project name.
  const dateRange = useDateRange();
  // Sub-zones (Jujuy, Metán, Orán…) come from Sytex with each task; the zone list offers the ones seen.
  const subZonePairs = useMemo(() => (liveData?.tasks ?? []).map((task) => ({ zone: projectZone(task.zoneId).zone, subZone: task.subZone ?? null })), [liveData]);
  useRegisterSubZones(subZonePairs);
  const zoneTasks = useMemo(() => filterTasksForScope(useMockData ? mockTasks : liveData?.tasks ?? [], activeScope).filter((task) => useMockData || matchesZone(task.zoneId, zoneSelection, task.subZone ?? null)), [activeScope, liveData, zoneSelection]);
  // The calendar counts a done task on the day it was done in Sytex, and an open one on its plan date.
  const visibleTasks = useMemo(() => zoneTasks.filter((task) => useMockData || inDateRange(taskDay(task), dateRange)), [zoneTasks, dateRange]);
  const visibleQuotes = useMemo(() => (liveData?.quotes ?? []).filter((quote) => matchesZone(quote.projectId, zoneSelection) && inDateRange(quote.createdAt, dateRange)), [liveData, zoneSelection, dateRange]);
  const syncedProjects = useMemo(() => [...new Set([...(liveData?.tasks ?? []).map((task) => task.zoneId), ...(liveData?.quotes ?? []).flatMap((quote) => quote.projectId ? [quote.projectId] : [])])], [liveData]);
  const visibleZones = useMemo(() => useMockData ? filterZonesForScope(mockZones, activeScope) : [], [activeScope]);
  const visibleCrews = useMemo(() => useMockData ? filterCrewsForScope(mockCrews, activeScope) : [], [activeScope]);
  const visibleVehicles = useMemo(() => useMockData ? filterVehiclesForScope(mockVehicles, mockTechnicians, activeScope, scopedResourceForZone) : [], [activeScope]);
  const assignTask = (task: Task) => { setScheduledIds((current) => current.includes(task.id) ? current.filter((id) => id !== task.id) : [...current, task.id]); setToast(scheduledIds.includes(task.id) ? `${task.taskCode} quitada del cronograma` : `${task.taskCode} asignada a la cuadrilla de ${zoneName(task.zoneId)}`); };
  const refresh = () => { if (useMockData) { setSyncing(true); window.setTimeout(() => { setSyncing(false); setToast("Datos demo actualizados"); }, 850); } else { setSyncing(true); setReloadToken((token) => token + 1); } };
  if (authLoading) return <main className="auth-loading"><span className="signal-dot" /> Verificando sesión segura…</main>;
  if (!loggedIn) return useMockData ? <LoginScreen onLogin={(nextRole) => { setRole(nextRole); setLoggedIn(true); setToast("Sesión demo iniciada"); }} /> : <RealLoginScreen notice={sessionExpired ? "Tu sesión venció. Ingresá de nuevo para seguir." : ""} onLogin={(user) => { setRole(user.role); setLoggedIn(true); setSessionExpired(false); setToast(`Bienvenida, ${user.name}`); }} />;
  const currentMeta = viewMeta[activeView];
  const roleNavigation = navigation.filter(({ key }) => role !== UserRole.TECHNICIAN || key !== "quotes");
  const dataSource = useMockData ? "mock" : "postgresql";
  const sourceLabel = useMockData ? "Modo demo explícito" : liveState === "ready" ? "PostgreSQL · datos reales" : liveState === "error" ? "PostgreSQL no disponible" : "Conectando con PostgreSQL";
  const shell = <div className="app-shell"><Sidebar activeView={activeView} setActiveView={(view) => { setActiveView(view); setMobileMenu(false); }} role={role} onLogout={() => setLoggedIn(false)} collapsed={sidebarCollapsed} setCollapsed={setSidebarCollapsed} /><div className="main-shell"><Topbar role={role} setRole={(nextRole) => { setRole(nextRole); if (nextRole === UserRole.TECHNICIAN && activeView === "quotes") setActiveView("dashboard"); setToast(`Vista cambiada a ${roleLabel(nextRole)}`); }} onOpenMobileMenu={() => setMobileMenu(true)} onRefresh={refresh} syncing={syncing} /><main className="content"><div className="content-breadcrumb"><span>Workspace</span><span>/</span><strong>{currentMeta.label}</strong><span className="data-source-tag"><span className="signal-dot" /> {sourceLabel}</span></div>{liveState === "error" && !useMockData && <div className="urgent-banner"><div className="urgent-symbol"><AlertTriangle size={20} /></div><div><strong>PostgreSQL no está disponible</strong><span>La vista permanece sin mocks porque el modo real está activo. Revisá la configuración de conexión y la conectividad desde tu PC.</span></div><button onClick={refresh}>Reintentar <RefreshCw size={15} /></button></div>}{activeView !== "dashboard" && <div className="view-kicker"><span className="view-kicker-icon"><currentMeta.icon size={15} /></span>{currentMeta.eyebrow}<span className="view-kicker-line" /></div>}{!useMockData && (role === UserRole.ADMIN || role === UserRole.COORDINATOR) && ["dashboard", "tasks", "quotes"].includes(activeView) && <GlobalZoneFilter extraProjects={syncedProjects} dates={activeView === "tasks" ? undefined : activeView === "quotes" ? { label: "Fecha de creación" } : { label: "Fecha realizada", hint: "Las tareas terminadas cuentan el día en que se realizaron en Sytex; las abiertas, su fecha de plan." }} />}{activeView === "dashboard" && <DashboardView role={role} scope={activeScope} visibleTasks={visibleTasks} visibleZones={visibleZones} visibleCrews={visibleCrews} setView={setActiveView} onSchedule={assignTask} pendingBySite={useMockData ? {} : liveData?.pendingBySite ?? {}} fuelMetrics={useMockData ? null : liveData?.fuelMetrics ?? null} pendingMetrics={useMockData ? null : liveData?.pendingMetrics ?? null} />}{activeView === "schedule" && <ScheduleView visibleTasks={zoneTasks} visibleCrews={visibleCrews} scheduledIds={scheduledIds} onSchedule={assignTask} role={role} pendingBySite={useMockData ? {} : liveData?.pendingBySite ?? {}} />}{activeView === "tasks" && <TasksView visibleTasks={visibleTasks} setView={setActiveView} role={role} reloadToken={reloadToken} />}{activeView === "supplies" && (useMockData ? <SuppliesControlDemo role={role} rows={[]} source={dataSource} /> : <SuppliesWorkspace />)}{activeView === "sites" && (useMockData ? <LiveUnavailableView title="Control de sitios" /> : <SiteControlView />)}{activeView === "quotes" && <QuotesView quotes={useMockData ? mockQuotes : visibleQuotes} source={dataSource} />}{activeView === "guards" && (useMockData ? <GuardPlanningView role={role} scope={activeScope} /> : <GuardDuty />)}{activeView === "vehicles" && <VehiclesView vehicles={visibleVehicles} />}{activeView === "accounts" && role === UserRole.ADMIN && <CoordinatorAccess embedded />}</main><footer className="app-footer"><span>FNET System Tracker · gestión operativa</span><span><span className="signal-dot" /> Fuentes Sytex protegidas · solo lectura</span></footer></div>{mobileMenu && <MobileDrawer onClose={() => setMobileMenu(false)}>
    {roleNavigation.map(({ key, label, icon: Icon }) => <button key={key} type="button" className={drawerItemClass(activeView === key)} onClick={() => { setActiveView(key); setMobileMenu(false); }}><Icon size={18} /><span>{label}</span></button>)}
    {role === UserRole.ADMIN && <><button type="button" className={drawerItemClass(activeView === "accounts")} onClick={() => { setActiveView("accounts"); setMobileMenu(false); }}><Users size={18} /><span>Cuentas</span></button><a className={drawerItemClass()} href="/compras"><Receipt size={18} /><span>Compras Mendel</span></a></>}
    {!useMockData && (role === UserRole.ADMIN || role === UserRole.COORDINATOR) && <a className={drawerItemClass()} href="/compras/bandeja"><Receipt size={18} /><span>Mendel por zonas</span></a>}
    {!useMockData && <><a className={drawerItemClass()} href="/cargas"><Fuel size={18} /><span>Cargas de combustible</span></a><a className={drawerItemClass()} href="/auditorias"><ShieldCheck size={18} /><span>Control de auditorías</span></a></>}
  </MobileDrawer>}{toast && <div className="toast"><CheckCircle2 size={17} /><span>{toast}</span><button onClick={() => setToast("")}><X size={14} /></button></div>}</div>;
  // A CTIC account keeps its own read-only screen; every other coordination account gets the same app as the admin.
  return !useMockData && role === UserRole.COORDINATOR ? <CticGate onLogout={() => setLoggedIn(false)}>{shell}</CticGate> : shell;
}
