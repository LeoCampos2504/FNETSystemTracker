import type { SyncedData } from "@/contracts";

/**
 * What /api/synced-data/workspace returns to the main screen: the same fields as SyncedData without the insumos, the
 * fuel loads and the pending rows (the screen only shows their metrics; Insumos and Control de sitios load their own).
 */
export type WorkspaceData = Omit<SyncedData, "insumos" | "fuel" | "pendientes">;
