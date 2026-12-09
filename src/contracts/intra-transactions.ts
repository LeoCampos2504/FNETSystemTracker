export type IntraTransaction = {
  row: number;
  date: string;
  invoice: string;
  product: string;
  scope: string;
  operation: string;
  site: string;
  cell: string;
  link: string | null;
  billed: number;
  used: number;
  adjustment: number;
  status: string;
  downloaded: boolean;
  duplicate: boolean;
  fuel: boolean;
};

export type IntraTransactionReport = {
  fingerprint: string;
  fileName: string;
  importedAt: string;
  rows: IntraTransaction[];
};

export type IntraTransactionResult = {
  report: IntraTransactionReport | null;
  links: Record<number, { id: string; formCode: string }>;
  ambiguous: number[];
  reviewSources?: string[];
  formEvidence?: Record<number, string[]>;
  stock?: Record<string, number>;
  /** Purchase date of each invoice (key: transactionInvoiceKey), from the Intra stock file or Mendel. */
  purchaseDates?: Record<string, { date: string; source: 'INTRA' | 'MENDEL' }>;
};
