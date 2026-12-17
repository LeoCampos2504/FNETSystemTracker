import { describe, expect, it } from 'vitest';
import { formIsOpen, siteKeys, sitePendingInputSchema } from './site-pendings';

describe('site pendings', () => {
  it('matches sites without leading zeros and splits several sites', () => {
    expect(siteKeys('ST00078')).toEqual(siteKeys('ST078'));
    expect(siteKeys('JU053, JU001')).toEqual(['JU053', 'JU001']);
    expect(siteKeys(null)).toEqual([]);
  });
  it('only warns about forms that are still open', () => {
    expect(formIsOpen('Abierto')).toBe(true);
    expect(formIsOpen('En proceso')).toBe(true);
    expect(formIsOpen('Aprobado')).toBe(false);
    expect(formIsOpen('En revisión')).toBe(false);
    expect(formIsOpen('Cancelado')).toBe(false);
  });
  it('validates what the technician writes', () => {
    expect(sitePendingInputSchema.parse({ siteCode: ' JU053 ', description: 'Pintura gris plomo', formCode: 'fo-26-93807' }).formCode).toBe('FO-26-93807');
    expect(() => sitePendingInputSchema.parse({ siteCode: 'JU053', description: 'x' })).toThrow();
    expect(() => sitePendingInputSchema.parse({ siteCode: '', description: 'Gas R22' })).toThrow();
    expect(() => sitePendingInputSchema.parse({ siteCode: 'JU053', description: 'Gas R22', formCode: 'basura' })).toThrow();
  });
});
