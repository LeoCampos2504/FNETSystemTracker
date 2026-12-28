/**
 * Diesel declared as a supply in a Sytex form. Technicians write it freely ("Gasoil", "Se cargó Gasoil al GE Cummins",
 * "Generador 1. Diesel 500", "Combustible", "104 litros de gasoil"), so the word may be anywhere. Parts, oil,
 * extinguishers and lawnmower petrol are not diesel. Returns the litres, or null when the line is not a diesel load.
 */
const FUEL = /\b(?:diesel|gas ?-?oil|infini[at]a)\b|^(?:carga de )?combustible\b/;
const NOT_FUEL = /filtr|filto|aceite|bidon|envase|capacidad|comprad|solicitad|bombin|manguera|bomba|aditivo|pasta|marcador|medicion|instrumento|^tanque|matafuego|desmalez|motoguada|mezcla|nafta|junta/;
const fold = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** True when the text names diesel as fuel, not a part, oil or petrol. */
export function isDieselText(description: string) {
  const text = fold(description);
  return FUEL.test(text) && !NOT_FUEL.test(text);
}

export function supplyFuelLiters(description: string, quantity: string | number | null): number | null {
  if (!isDieselText(description)) return null;
  const text = fold(description);
  let liters = quantity === null ? null : Number(String(quantity).trim().replace(',', '.'));
  // "45 litros de gasoil" with quantity 1: the litres are in the description.
  const written = /(\d+(?:[.,]\d+)?) ?(?:litros|lts|lt|l)\b/.exec(text);
  if (written && (liters === null || liters === 1)) liters = Number(written[1].replace(',', '.'));
  return liters !== null && Number.isFinite(liters) && liters > 0 ? liters : null;
}
