"use client";
import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { LogOut, Menu, X } from "lucide-react";
import { BrandLockup } from "./brand";

/* Shell compartido (menú lateral, cajón móvil y barra superior) en Tailwind.
   El aside lleva `group/side` y data-collapsed: los textos se ocultan cuando el menú está contraído. */

const navBase = "relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-[#b5c0d6] transition-colors hover:bg-[#18305f] hover:text-white dark:hover:bg-[#121f42] group-data-[collapsed=true]/side:justify-center group-data-[collapsed=true]/side:px-0";
const navActive = "bg-[#1c3a75] !text-white shadow-[inset_3px_0_var(--orbit)] dark:bg-[#16285a]";
const navCls = (active?: boolean) => `${navBase} ${active ? navActive : ""}`;
const Label = ({ children }: { children: ReactNode }) => <span className="min-w-0 truncate group-data-[collapsed=true]/side:hidden">{children}</span>;

type Icon = ComponentType<{ size?: number; strokeWidth?: number }>;

export function NavButton({ icon: Icon, label, active, onClick, badge, dot, title }: { icon: Icon; label: string; active?: boolean; onClick?: () => void; badge?: string; dot?: boolean; title?: string }) {
  return <button type="button" className={navCls(active)} onClick={onClick} title={title ?? label} aria-current={active ? "page" : undefined}>
    <Icon size={18} strokeWidth={active ? 2.4 : 1.8} /><Label>{label}</Label>
    {badge && <span className="ml-auto min-w-6 rounded-full bg-[#6c7ea2] px-1.5 py-0.5 text-center text-[11px] text-white group-data-[collapsed=true]/side:hidden">{badge}</span>}
    {dot && <span className="ml-auto size-2 rounded-full bg-[#2e9e4f] ring-4 ring-white/10 group-data-[collapsed=true]/side:hidden" />}
  </button>;
}

export function NavAnchor({ icon: Icon, label, href, title }: { icon: Icon; label: string; href: string; title?: string }) {
  return <Link className={navCls()} href={href} title={title ?? label}><Icon size={18} strokeWidth={1.8} /><Label>{label}</Label></Link>;
}

export function Sidebar({ collapsed, setCollapsed, scope, nav, bottom, user, onLogout }: { collapsed: boolean; setCollapsed: (value: boolean) => void; scope: string; nav: ReactNode; bottom: ReactNode; user: { initials: string; name: string; note: string }; onLogout: () => void }) {
  return <aside data-collapsed={collapsed} className={`group/side sticky top-0 flex h-screen shrink-0 flex-col bg-[#0e1c3d] px-3.5 pb-4 pt-6 text-[#d7dce5] transition-[width] duration-200 border-r border-transparent dark:border-[#1f2d4d] dark:bg-[#0a1330] max-[820px]:hidden ${collapsed ? "w-[78px] min-w-[78px]" : "w-[244px] min-w-[244px] max-[1100px]:w-[218px] max-[1100px]:min-w-[218px]"}`}>
    <div className="mb-5 flex items-center justify-between px-2 group-data-[collapsed=true]/side:justify-center">
      <BrandLockup collapsible />
      <button type="button" className="grid size-8 place-items-center rounded-lg text-[#b5c0d6] hover:bg-white/10 hover:text-white group-data-[collapsed=true]/side:hidden" onClick={() => setCollapsed(!collapsed)} aria-label="Contraer menú"><Menu size={18} /></button>
    </div>
    {collapsed && <button type="button" className="mx-auto mb-4 grid size-8 place-items-center rounded-lg text-[#b5c0d6] hover:bg-white/10 hover:text-white" onClick={() => setCollapsed(false)} aria-label="Expandir menú"><Menu size={18} /></button>}
    <div className="mx-1 mb-5 rounded-xl border border-[#22335a] bg-[#14254b] px-4 py-3.5 dark:border-[#1f2d4d] dark:bg-[#101c42] group-data-[collapsed=true]/side:hidden">
      <span className="block text-[11px] font-bold uppercase tracking-wider text-[#8c9bb8]">Operaciones</span>
      <span className="mt-1.5 block truncate text-xs font-bold text-[#f0f2f7]">{scope}</span>
    </div>
    <nav className="-mx-1 grid min-h-0 flex-1 content-start gap-1 overflow-y-auto overflow-x-hidden px-1 [scrollbar-color:#2a3a60_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[#2a3a60] [&::-webkit-scrollbar-track]:bg-transparent">{nav}</nav>
    <div className="mt-3 grid gap-1">
      {bottom}
      <div className="mx-0.5 mt-3 flex items-center gap-2.5 border-t border-[#22335a] pt-3.5 group-data-[collapsed=true]/side:justify-center">
        <span className="avatar avatar-green">{user.initials}</span>
        <span className="grid min-w-0 flex-1 gap-0.5 group-data-[collapsed=true]/side:hidden"><strong className="truncate text-xs text-white">{user.name}</strong><small className="truncate text-[11px] text-[#9aa7c2]">{user.note}</small></span>
        <button type="button" className="grid size-7 place-items-center rounded-lg text-[#8c9bb8] hover:bg-white/10 hover:text-white group-data-[collapsed=true]/side:hidden" onClick={onLogout} aria-label="Cerrar sesión"><LogOut size={16} /></button>
      </div>
    </div>
  </aside>;
}

/** Cajón del menú en celulares. */
export function MobileDrawer({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 bg-black/60 dark:bg-black/70" onClick={onClose}>
    <div className="flex h-full w-[min(300px,85vw)] flex-col gap-1 overflow-y-auto overflow-x-hidden bg-[#0e1c3d] p-4 text-[#d7dce5] dark:bg-[#0a1330]" onClick={event => event.stopPropagation()}>
      <div className="mb-3 flex items-center justify-between px-1"><BrandLockup collapsible /><button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-white/10" onClick={onClose} aria-label="Cerrar menú"><X size={18} /></button></div>
      {children}
    </div>
  </div>;
}
export const drawerItemClass = navCls;

export function Topbar({ onOpenMobileMenu, children }: { onOpenMobileMenu: () => void; children: ReactNode }) {
  return <header className="sticky top-0 z-30 flex h-[68px] items-center justify-between gap-3 border-b border-line bg-surface/90 px-[max(var(--gutter),calc((100%-var(--shell-max))/2+var(--gutter)))] backdrop-blur max-[820px]:h-[62px]">
    <button type="button" className="hidden size-9 place-items-center rounded-lg text-muted hover:bg-soft max-[820px]:grid" onClick={onOpenMobileMenu} aria-label="Abrir menú"><Menu size={20} /></button>
    <div className="mr-auto grid min-w-0 gap-0.5"><span className="text-xs font-semibold text-muted max-[820px]:hidden">Centro de control</span><strong className="truncate text-[13px] text-ink">FNET System Tracker</strong></div>
    <div className="flex items-center gap-4 max-[820px]:gap-2">{children}</div>
  </header>;
}

export function SyncButton({ syncing, label, onClick }: { syncing: boolean; label: string; onClick: () => void }) {
  return <button type="button" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted hover:bg-soft" onClick={onClick}>
    <svg className={`size-4 text-[var(--green)] ${syncing ? "animate-spin" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a9 9 0 0 0-15-6.7L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15 6.7l3-2.7" /><path d="M16 16h5v5" /></svg>
    <span className="max-[820px]:hidden">{label}</span>
  </button>;
}

export function RoleChip({ initials, title, note, onClick, children }: { initials: string; title: string; note: string; onClick?: () => void; children?: ReactNode }) {
  const body = <><span className="avatar avatar-purple">{initials}</span><span className="grid gap-0.5 text-left max-[820px]:hidden"><b className="text-xs text-ink">{title}</b><small className="text-[11px] text-muted">{note}</small></span>{children}</>;
  return onClick ? <button type="button" className="flex items-center gap-2 rounded-lg p-1 hover:bg-soft" onClick={onClick}>{body}</button> : <div className="flex items-center gap-2 p-1">{body}</div>;
}

export function RolePopover({ children }: { children: ReactNode }) {
  return <div className="absolute right-0 top-11 z-40 w-48 rounded-xl border border-line bg-surface p-1.5 shadow-xl">{children}</div>;
}
export function RoleOption({ selected, label, note, onClick }: { selected: boolean; label: string; note: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-tint hover:text-brand ${selected ? "bg-tint text-brand" : "text-ink"}`}>{label}<span className="text-[11px] text-muted">{note}</span></button>;
}

export function BellButton({ count }: { count?: number }) {
  return <button type="button" className="relative grid size-9 place-items-center rounded-lg text-muted hover:bg-soft" aria-label="Notificaciones">
    <svg className="size-[19px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
    {count ? <span className="absolute right-0 top-0 grid size-4 place-items-center rounded-full border-2 border-surface bg-[#ef7c72] text-[10px] text-white">{count}</span> : null}
  </button>;
}
