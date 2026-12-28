import { expect, it } from 'vitest';
import { fuelProduct } from './intra-transactions';
import { supplyFuelLiters } from './supply-fuel';

it('reads diesel wherever the technician wrote it', () => {
  expect(['Se cargó Gasoil al GE Cummins', 'Generador 1.         Diesel 500', 'GE Cummins\nGasoil', 'Carga de combustible', 'Combustible', 'Combustible gas oil', 'Infinita diesel'].map(d => supplyFuelLiters(d, '150.000'))).toEqual(Array(7).fill(150));
});
it('takes the litres from the description when the quantity is 1 or missing', () => {
  expect(supplyFuelLiters('45 litros de gasoil para ge', '1.000')).toBe(45);
  expect(supplyFuelLiters('152L Gasoil', null)).toBe(152);
  expect(supplyFuelLiters('Combustible para ge', null)).toBeNull();
});
it('ignores parts, oil, extinguishers and lawnmower petrol', () => {
  expect(['Filtro de gas oil', 'Filtro de combustible', 'Aceite 15W-40 Diesel.', 'Aceite 2T', 'Nafta', 'Nafta infinia', 'Combustible (nafta)', 'Combustible para desmalezadora', 'Combustible tipo mezcla para desmalezadora', 'Bombín de combustible Gauss', 'Manguera para Gasoil', 'Tanque de combustible', 'MARCADOR DE COMBUSTIBLE', 'Matafuego', 'Testigo luminico'].filter(d => supplyFuelLiters(d, '2') !== null)).toEqual([]);
});
it('matches the same free text against the Intra product', () => {
  expect(fuelProduct('Se cargó Gasoil al GE Cummins')).toEqual({ family: 'diesel', grade: '' });
  expect(fuelProduct('Gasoil Estandar')).toEqual({ family: 'diesel', grade: 'standard' });
  expect(fuelProduct('Filtro de gasoil')).toBeNull();
});
