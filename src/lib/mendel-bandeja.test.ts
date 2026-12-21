import { describe, expect, it } from "vitest";
import { assignTrayPersonZone, decorateTrayRows, EMPTY_TRAY_FILTERS, filterTray, hasTraySignature, parseTrayMatrix, parseTrayCsv, parseZoneSheet, resolveTrayZone, zoneFromKnownPerson, trayDateKey, trayMessage, trayMoney, validateTrayZone, type TrayRow, type ZoneEntry } from "./mendel-bandeja";

const csv = 'Fecha;Zona;Usuario;Comercio;Total;Moneda;Presupuesto;Notas;Hay ticket\n13/10/2026;BAM;Persona A;Tienda;"25.000,50";ARS;VIATICOS;"Compra; detalle\nOK - revisión manual";NO\n12/10/2026;CA;Persona A;Otra tienda;2000;ARS;OTRO;Sin firma;Sí\n11/10/2026;LS;Persona B;Tienda;1000;ARS;VIATICOS;Otra nota;';
const data = () => parseTrayCsv(csv).rows;
const directory: ZoneEntry[] = [{ person: "Persona Completa Apellido", zone: "REGION", locality: "Localidad", coordinator: "Coordinación A", sourceRow: 2 }];

describe("Mendel zone workbench domain", () => {
  it("preserves CSV row order for the same date beyond the tenth row", () => { const rows = Array.from({length:61},(_,i)=>({...data()[0],key:`csv-${i}`})); expect(filterTray(rows,EMPTY_TRAY_FILTERS).map(r=>r.key)).toEqual(rows.map(r=>r.key)); });
  it("preserves quoted notes, newlines, amounts and three receipt states", () => { const result = parseTrayCsv(csv); expect(result.notesAvailable).toBe(true); expect(result.rows[0]).toMatchObject({ notes: "Compra; detalle\nOK - revisión manual", amount: "25.000,50", receipt: "NO" }); expect(result.rows.map(r => r.receipt)).toEqual(["NO", "SI", "SIN_DATO"]); });
  it("recognizes actual export aliases and Windows-style BOM", () => { expect(parseTrayCsv('\uFEFFFecha transaccion,Usuario,Comercio,Importe Total,Notas\n2026-10-13,Persona,Tienda,1000,"texto, intacto"').rows[0].notes).toBe("texto, intacto"); });
  it("supports explicit separators and tabs", () => { expect(parseTrayCsv('sep=\t\nFecha\tUsuario\tComercio\tTotal\n13/10/2026\tPersona\tTienda\t1').rows).toHaveLength(1); });
  it("rejects unclosed quotes", () => { expect(() => parseTrayCsv('Fecha;Usuario;Comercio;Total\n13/10/2026;"Persona;Tienda;1')).toThrow(/comillas/); });
  it("rejects wrong record shapes and text after a quote", () => { expect(() => parseTrayCsv('Fecha;Usuario;Comercio;Total\n13/10/2026;Persona;1')).toThrow(/columnas/); expect(() => parseTrayCsv('Fecha;Usuario;Comercio;Total\n13/10/2026;"Persona"x;Tienda;1')).toThrow(/comillas/); });
  it("rejects missing or repeated columns", () => { expect(() => parseTrayCsv('Fecha;Usuario\n13/10/2026;Persona')).toThrow(/Falta/); expect(() => parseTrayCsv('Fecha;Usuario;Usuario;Comercio;Total\n13/10/2026;A;B;Tienda;1')).toThrow(/repetida/); });
  it("keeps full notes longer than 4000 for read-only local review", () => { const note = 'detalle '.repeat(1000); expect(parseTrayCsv('Fecha;Usuario;Comercio;Total;Notas\n13/10/2026;A;Tienda;1;'+note).rows[0].notes).toBe(note); });
  it("does not derive approval, zone or receipt from notes, budget or payment", () => { const r = parseTrayCsv('Fecha;Usuario;Comercio;Total;Presupuesto;Estado transaccion;Notas\n13/10/2026;A;Tienda;1;CIVIL - BAM;Confirmada;OK').rows[0]; expect(r).toMatchObject({ zone: "", receipt: "SIN_DATO", officialApproval: "" }); });
  it("does not collapse duplicate transactions", () => { expect(parseTrayCsv('Fecha;Usuario;Comercio;Total\n13/10/2026;A;Tienda;1\n13/10/2026;A;Tienda;1').rows).toHaveLength(2); });
  it("keeps HTML as literal text", () => { expect(parseTrayCsv('Fecha;Usuario;Comercio;Total;Notas\n13/10/2026;A;Tienda;1;<script>unsafe</script>').rows[0].notes).toBe('<script>unsafe</script>'); });
  it("keeps civil dates and zoned instants distinct", () => { expect(trayDateKey('2026-08-18')).toBe('2026-08-18'); expect(trayDateKey('2026-08-18T01:30:00Z')).toBe('2026-08-17'); expect(trayDateKey('31/02/2026')).toBe(''); });
  it("uses es-AR money presentation without inventing currency or guessing ambiguous amounts", () => { expect(trayMoney('25.000,50','ARS')).toContain('25.000,50'); expect(trayMoney('25000.50','ARS')).toContain('25.000,50'); expect(trayMoney('25.000','ARS')).toBe('25.000'); expect(trayMoney('10','')).toContain('sin moneda'); });
  it("matches only unique complete names, tolerating order and accents", () => { expect(resolveTrayZone('Apellido Pérsona Completa',directory)?.zone).toBe('REGION'); expect(resolveTrayZone('Persona Apellido',directory)).toBeNull(); expect(resolveTrayZone('Persona Completa Apellido',[...directory,...directory])).toBeNull(); });
  it("reads operation separately from locality and ignores vehicle-only rows", () => { const entries = parseZoneSheet([['Nombre','Apellido','Operación','Zona','Coordinador'],['Persona','Apellido','NON','Ciudad','Coord'],[null,null,'Taller',null,null]]); expect(entries).toEqual([{person:'Persona Apellido',zone:'NON',locality:'Ciudad',coordinator:'Coord',sourceRow:2}]); });
  it("rejects missing or duplicated mapping headers", () => { expect(() => parseZoneSheet([['Nombre','Apellido','Zona']])).toThrow(/operacion/); expect(() => parseZoneSheet([['Nombre','Apellido','Operación','Operación']])).toThrow(/operacion/); });
  it("does not overwrite a supplied CSV zone with the mapping", () => { const rows = data(); expect(decorateTrayRows(rows,[{...directory[0],person:'Persona A',zone:'OTRA'}],{})[0].zone).toBe('BAM'); });
  it("sin persona en la planilla, la zona sale del presupuesto CIVIL - zona", () => { const [r] = data(); const mk = (budget: string) => decorateTrayRows([{ ...r, zone: '', budget }],[],{})[0]; expect(mk('CIVIL - PCS').zone).toBe('PCS'); expect(mk('CIVIL - NOA').zone).toBe('NON'); expect(mk('VIATICOS').zone).toBe(''); expect(mk('COMBUSTIBLE').zone).toBe(''); });
  it("manual assignment overrides all of a person's consumptions without mutating originals", () => { const rows = data(), original = JSON.stringify(rows); const overrides = assignTrayPersonZone(rows,{},'Persona A','NON'); const result = decorateTrayRows(rows,[],overrides); expect(result.map(r=>r.zone)).toEqual(['NON','NON','LS']); expect(JSON.stringify(rows)).toBe(original); });
  it("assignment applies past page boundaries and uses exact source identity", () => { const rows = Array.from({length:60},(_,i)=>({...data()[0],key:String(i)})); rows.push({...data()[0],key:'other',person:'Persona A B'}); expect(decorateTrayRows(rows,[],assignTrayPersonZone(rows,{},'Persona A','NON')).filter(r=>r.zone==='NON')).toHaveLength(60); });
  it("rejects missing people and unsafe zones", () => { expect(()=>assignTrayPersonZone(data(),{},'','BAM')).toThrow(); expect(()=>assignTrayPersonZone(data(),{},'Desconocido','BAM')).toThrow(); for(const zone of ['', 'A\nB', '__UNASSIGNED__','A'.repeat(81)]) expect(()=>validateTrayZone(zone)).toThrow(); });
  it("excludes either signature order in either comment field", () => { expect(hasTraySignature({...data()[0],notes:'OK - EUGÉNIA SALTO'})).toBe(true); expect(hasTraySignature({...data()[0],notes:'SALTO\n EUGENIA'})).toBe(true); expect(hasTraySignature({...data()[0],notes:'Texto',approvalNotes:'Salto Eugenia'})).toBe(true); });
  it("does not look at coordinator, longer surnames or combine separate notes", () => { const row: TrayRow={...data()[0],notes:'Eugenia Saltovia',coordinator:'Salto Eugenia'}; expect(hasTraySignature(row)).toBe(false); expect(hasTraySignature({...data()[0],notes:'Eugenia',approvalNotes:'Salto'})).toBe(false); });
  it("filters the whole dataset before pagination and exports the same rows", () => { const rows = [...data(),{...data()[0],key:'signed',notes:'Salto Eugenia'}]; const result = filterTray(rows,{...EMPTY_TRAY_FILTERS,zone:'BAM'}); expect(result).toHaveLength(1); const message=trayMessage(result,'BAM'); expect(message).toContain('Tienda'); expect(message).not.toContain('Salto Eugenia'); expect(message).not.toContain('Compra; detalle'); });
  it("can reveal signature rows without changing their official state", () => { const rows = [{...data()[0],notes:'Eugenia Salto',officialApproval:'Pendiente'}]; expect(filterTray(rows,EMPTY_TRAY_FILTERS)).toHaveLength(0); expect(filterTray(rows,{...EMPTY_TRAY_FILTERS,hideSigned:false})[0].officialApproval).toBe('Pendiente'); });
  it("unknown receipt is not missing; date, person and budget filters are exact", () => { expect(filterTray(data(),{...EMPTY_TRAY_FILTERS,receipt:'SIN_DATO'})).toHaveLength(1); expect(filterTray(data(),{...EMPTY_TRAY_FILTERS,person:'Persona A',budget:'OTRO',from:'2026-10-12',to:'2026-10-12'})).toHaveLength(1); });
});

describe("lectura tolerante y no rendidos", () => {
  const head = "Fecha transaccion,Usuario,Comercio,Importe Total,Notas,Hay ticket,Estado transaccion,Estado comprobacion";
  it("lee comillas sin escapar dentro de una nota y comas de más", () => {
    const { rows } = parseTrayCsv(head + "\n2026/12/11,Ana,YPF,10,\"caño de 2\" para ST001\",SI,CONFIRMADA,FINALIZADA,,");
    expect(rows[0].notes).toBe("caño de 2\" para ST001");
  });
  it("acepta filas de Excel con fechas y números", () => {
    const { rows } = parseTrayMatrix([["Fecha transaccion", "Usuario", "Comercio", "Importe Total"], [new Date("2026-12-11T13:59:00Z"), "Ana", "YPF", 43600]]);
    expect([rows[0].date, rows[0].amount]).toEqual(["2026-12-11 13:59", "43600"]);
  });
  it("no marca como no rendida una compra rechazada ni una que no requiere", () => {
    const { rows } = parseTrayCsv(head + "\n2026/12/11,Ana,A,1,,NO,RECHAZADA,SIN COMPROBANTES\n2026/12/11,Ana,B,1,,NO,CONFIRMADA,NO REQUIERE\n2026/12/11,Ana,C,1,,NO,CONFIRMADA,SIN COMPROBANTES");
    expect(filterTray(rows, { ...EMPTY_TRAY_FILTERS, receipt: "NO" }).map(r => r.merchant)).toEqual(["C"]);
  });
  it("gives a new expense the zone of a person already saved in one single zone", () => {
    const known = [{ person: "Ana  Pérez", zone: "BAS", locality: "L", coordinator: "C" }, { person: "ana perez", zone: "BAS", locality: "L", coordinator: "C" }, { person: "Luis", zone: "CA", locality: "", coordinator: "" }, { person: "luis", zone: "LS", locality: "", coordinator: "" }];
    expect(zoneFromKnownPerson("ANA PEREZ", known)?.zone).toBe("BAS");
    expect(zoneFromKnownPerson("Luis", known)).toBeNull();
    expect(zoneFromKnownPerson("Nadie", known)).toBeNull();
    expect(zoneFromKnownPerson("", known)).toBeNull();
  });
});
