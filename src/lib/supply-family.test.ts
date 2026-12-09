import { describe, expect, it } from 'vitest';
import { hasCatalogFamily, materialFamilies, materialFamily, sameMaterial } from './supply-family';

// Real names: Intra catalog on the left, what technicians wrote in Sytex on the right.
const pairs: [string, string][] = [
  ['Agua Destilada (Por Litro)', 'Agua desmineralizada x5 Lt C/1'],
  ['Agua Destilada (Por Litro)', 'Aguas Desminelarizada x5 ltrs'],
  ['Liquido Refrigerante (Por Litro)', 'Refrigerante concentrado ARMETAL tipo A'],
  ['Liquido Refrigerante (Por Litro)', 'Anticongelante 2litros'],
  ['Aceite 15 W40 (Por Litro)', 'Aceite Castrol SAE15W-40'],
  ['Filtro Aceite', 'Filtró de aceite'],
  ['Filtro Aceite', 'Filtro de aceite MAHLE OC 333'],
  ['Filtro Combustible', 'Filtro de combustible MAHLE KC24'],
  ['Filtro Aire (GE)', 'Filtro de aire HASTING J3548R'],
  ['Filtro AA 50x50x5', 'Filtros de AA westric 50×50×5'],
  ['Filtro AA', 'Filtro de A/A'],
  ['Bateria 12v 110 Amp', 'Batería 110 moura'],
  ['Bateria 12v 125 Amp', 'Bateria fw 125 tipo Edna'],
  ['Pinturas en Aerosol', 'Pintura en aerosol 3 en 1'],
  ['Pinturas (Por Litro)', 'Látex mate hogar Alba'],
  ['Reflectores y Proyectores Led', 'Proyector led de 400W'],
  ['Lamparas Led', 'Lámpara led E40'],
  ['Tubos Led', 'Tubos led'],
  ['Fotocontrol', 'Foto célula (SICA)'],
  ['Zocalo Fotocelulas', 'Zócalo para foto control'],
  ['Capacitores', 'Capacitor de 8 microfaradios'],
  ['Termomagnetica', 'Térmica unipolar 63 A curva D'],
  ['Conector RJ45', 'Fichas RJ45'],
  ['Cable UTP (Por Metro)', 'Cable UTP CAT.5 por 60mt'],
  ['Cable Tipo Taller 2 x 2,5', 'Cable tipo taller'],
  ['Ca�o corrugado', 'Caño corrugado por 8mt'],
  ['Gas HFC-134a (Por Kilo)', 'Gas refrigerante 134a'],
  ['Membrana', 'Membrana líquida recuplast por 1kg'],
  ['Sensor Presion de Aceite', 'Sensor precion de aceite'],
  ['Recarga Matafuegos', 'Mata fuego de 10kg'],
];

describe('material families', () => {
  it.each(pairs)('%s ↔ %s', (intra, sytex) => {
    expect(materialFamily(sytex)).toBe(materialFamily(intra));
  });
  it('keeps generator and air conditioner filters apart', () => {
    expect(materialFamily('Filtro Aire (GE)')).not.toBe(materialFamily('Filtro AA 50x50x5'));
    expect(materialFamily('Filtro de aire')).toBe('filtro_aire');
    expect(sameMaterial('Filtro Aire (GE)', 'filtro_aire', false)).toBe(false);
    expect(sameMaterial('Filtro Aire (GE)', 'filtro_aire', true)).toBe(true);
  });
  it('resolves a plain air filter from the other materials of the form', () => {
    const families = materialFamilies([
      { key: 'a', formulario: 'FO-1', description: 'Filtro de aire' }, { key: 'b', formulario: 'FO-1', description: 'Aceite 15w40' },
      { key: 'c', formulario: 'FO-2', description: 'Filtro de aire' }, { key: 'd', formulario: 'FO-2', description: 'Guata filtro' },
      { key: 'e', formulario: 'FO-3', description: 'Filtro de aire' },
    ]);
    expect([families.get('a'), families.get('c'), families.get('e')]).toEqual(['filtro_aire_ge', 'filtro_aa', 'filtro_aire']);
  });
  it('recognizes outsourced services and leaves unknown names as they are', () => {
    expect(materialFamily('Tercerizados')).toBe('tercerizado');
    expect(materialFamily('Terciarizado')).toBe('tercerizado');
    expect(materialFamily('alquiler de baño quimico')).toBe('tercerizado');
    expect(materialFamily('Baño químico')).toBe('bano quimico');
    expect(hasCatalogFamily('Baño químico')).toBe(false);
    expect(hasCatalogFamily('Batería Moura')).toBe(true);
    expect(materialFamily('Gas oil')).toBe('combustible');
  });
});
