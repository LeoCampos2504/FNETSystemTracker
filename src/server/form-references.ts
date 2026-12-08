/** Sytex numbers forms with 5 digits until FO-26-99999 and with 6 from there on (FO-26-100000), so both are valid. */
const FORM_CODE = /^FO-\d{2}-\d{5,6}$/;

export function extractFormReferences(value: string | undefined | null): string[] {
  return [...new Set((value ?? "").toUpperCase().match(/FO-\d{2}-\d{5,6}(?!\d)/g) ?? [])];
}

export function exactFormReference(value: string | undefined | null): string | null {
  const normalized = value?.trim().toUpperCase() ?? "";
  return FORM_CODE.test(normalized) ? normalized : null;
}
