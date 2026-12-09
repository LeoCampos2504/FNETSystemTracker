import { fold } from './filters';

/**
 * Material families shared by the Intra catalog ("Bateria 12v 110 Amp", "Agua Destilada (Por Litro)")
 * and the free text technicians write in Sytex ("Batería 110 moura", "Agua desmineralizada x5 Lt").
 * Order matters: the first rule that matches wins, so specific rules go before general ones.
 * The Intra export sometimes loses the "ñ" ("Ca�er�a pvc"), hence the � alternatives.
 */
const rules: [family: string, pattern: RegExp][] = [
  ['tercerizado', /\bterc[ei]a?ri[sz]ad|\balquiler\b|^service\b/],
  ['combustible', /^(\d+ litros? de )?(gasoil|gas oil|diesel|nafta|combustible)\b/],
  ['filtro_aceite', /filtr\S* .*aceite/],
  ['filtro_combustible', /filtr\S* .*(combustible|gasoil)/],
  ['filtro_aa', /filtr\S* .*(\ba\/?a\b|\baa\b|acondicionado|westric|\d+ ?x ?\d+)|^guata filtro/],
  ['filtro_aire_ge', /filtr\S* .*(\(ge\)|\bge\b|hasting|\bj ?\d{4})/],
  ['filtro_aire', /filtr\S* .*\bair[ea]s?\b/],
  ['guata', /\bguata\b/],
  ['agua_destilada', /\baguas? (destilada|de ?mineralizada|desmin|desmil)/],
  ['gas_refrigerante', /\bgas\b|\br ?-?(134|22|404|407|410)a?\b|nitrogeno/],
  ['refrigerante', /refrigerante|anticongelante|^concentrado$/],
  ['sensor', /\b[cs]ensor\b|\bbulbo\b|fin de carrera|micro ?(switch|interruptor)/],
  ['manguera', /\bmanguera/],
  ['aceite', /\bacei?te\b/],
  ['bateria', /\bbateria|\bfw ?125\b/],
  ['membrana', /\bmembrana|impermeabiliz|recuplast/],
  ['pintura_aerosol', /aerosol/],
  ['pintura', /\bpintura|\blatex\b|\besmalte\b/],
  ['zocalo', /\bzocalo/],
  ['fotocontrol', /\bfoto ?(control|celula)/],
  ['tubo_led', /\btubos? (de )?led\b|liston .*(tubo|led)/],
  ['reflector', /\breflector|\bproyector/],
  ['lampara_led', /\b(lampara|lamparas|foco|focos|piloto)\b.*\bled\b|\bdicroic/],
  ['driver_led', /\bdriver\b/],
  ['luz_emergencia', /luz de emergencia/],
  ['capacitor', /\bcapacitor/],
  ['contactor', /\bcontactor/],
  ['termica', /\btermic[ao]s?\b|termomagnetica/],
  ['rele', /\brel(e|et|ay)\b/],
  ['fusible', /\bfusible/],
  ['conector_rj45', /\brj ?45/],
  ['cable_utp', /\b[uo]tp\b/],
  ['cable_ret', /\bcable rets?\b|\bret\b/],
  ['cable_acero', /\b(cable|alambre) (de )?acero/],
  ['cable', /\bcable\b/],
  ['accesorio_cano', /\b(curva|curvas|codo|cupla|cumpla|reduccion|racord)\b/],
  ['cano', /\bca(n|�)o\b|\bca(n|�)er(i|�)a|\bcorrugado|\btubo (de )?pvc|\btubo metalico/],
  ['cemento', /\bcemento\b/],
  ['arena', /\barena\b/],
  ['piedra', /\bpiedras?\b/],
  ['espuma', /\besp[eu]+ma\b/],
  ['matafuego', /\bmata ?fuegos?\b/],
  ['correa', /\bcorrea\b/],
  ['cerradura', /\bcerradura/],
  ['terminal', /\bterminal(es)?\b|\bpuntera/],
  ['termostato', /\btermostato/],
  ['planchuela', /\bplanchuela/],
  ['agente_limpieza', /\bagente (de )?limpi/],
  ['cadena', /\bcadena\b/],
  ['venda', /\bvenda\b/],
  ['llave', /\bllaves?\b|\bllaveros?\b/],
  ['picaporte', /^(juego )?picaporte/],
  ['tapa_radiador', /\btapa\b.*radiador/],
];

/** Family of a material name, or the folded name itself when no rule applies (exact match as before). */
export function materialFamily(name: string) {
  const text = fold(name);
  return rules.find(([, pattern]) => pattern.test(text))?.[0] ?? text;
}

export const isOutsourced = (name: string) => materialFamily(name) === 'tercerizado';
/** Whether the name fell into a family of the Intra catalog (so it would be downloaded under that product). */
export const hasCatalogFamily = (name: string) => rules.some(([, pattern]) => pattern.test(fold(name)));

const geSiblings = new Set(['aceite', 'filtro_aceite', 'filtro_combustible', 'refrigerante', 'agua_destilada']);
const aaSiblings = new Set(['filtro_aa', 'guata', 'gas_refrigerante']);

/**
 * A plain "Filtro de aire" in Sytex can be for the generator or the air conditioner. The other
 * materials of the same form tell which (oil and coolant → generator; guata or gas → AA). If they
 * do not, it stays generic and only matches a download of that very form.
 */
export function materialFamilies(items: { key: string; formulario: string; description: string }[]) {
  const families = new Map(items.map(item => [item.key, materialFamily(item.description)]));
  const byForm = new Map<string, string[]>();
  for (const item of items) byForm.set(item.formulario, [...byForm.get(item.formulario) ?? [], families.get(item.key)!]);
  for (const item of items) {
    if (families.get(item.key) !== 'filtro_aire') continue;
    const siblings = byForm.get(item.formulario) ?? [];
    const ge = siblings.some(f => geSiblings.has(f)), aa = siblings.some(f => aaSiblings.has(f));
    if (ge !== aa) families.set(item.key, ge ? 'filtro_aire_ge' : 'filtro_aa');
  }
  return families;
}

/** Whether an Intra product and a Sytex material are the same thing. sameForm: the download names that form. */
export function sameMaterial(intraProduct: string, sytexFamily: string, sameForm: boolean) {
  const intra = materialFamily(intraProduct);
  if (intra === sytexFamily) return true;
  return sameForm && sytexFamily === 'filtro_aire' && (intra === 'filtro_aire_ge' || intra === 'filtro_aa');
}
