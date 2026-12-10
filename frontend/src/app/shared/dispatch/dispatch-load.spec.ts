import { OrderSize, ScannedPair, summarizeLoad } from './dispatch-load';

const size = (id: number, talla: number, pending: number, over: Partial<OrderSize> = {}): OrderSize =>
  ({ opLineaTallaId: id, productoConfiguradoId: 16, producto: 'ALPACA', calidad: 'PRIMERA', talla, pending, ...over });
const par = (talla: number, over: Partial<ScannedPair> = {}): ScannedPair =>
  ({ productoConfiguradoId: 16, talla, calidad: 'PRIMERA', estado: 'TERMINADO', celulaActual: 'PT', ...over });

describe('summarizeLoad', () => {
  it('el caso de JP: avisa la talla que se pasó, cuántos sobran y en qué bultos está', () => {
    const r = summarizeLoad(
      [{ codes: ['A', 'B'], qty: {} }, { codes: [], qty: { 2: 3 } }, { codes: [], qty: { 1: 27 } }],
      [size(1, 41, 28), size(2, 39, 36)],
      { A: par(41), B: par(41) },
    );
    expect(r.perSize).toEqual({ 1: 29, 2: 3 });
    expect(r.contents).toEqual(['41: 2', '39: 3', '41: 27']);
    expect(r.warnings).toEqual(['De la talla 41 van 29 pares y al pedido le faltan 28: sobran 1. Está en los bultos 1 y 3.']);
  });

  it('señala el par que no existe, ya salió, no está terminado o no es del pedido', () => {
    const r = summarizeLoad([{ codes: ['A', 'B', 'C', 'D', 'E'], qty: {} }], [size(1, 41, 28)], {
      A: null, B: par(41, { dispatchedIn: 'DSP-4' }), C: par(41, { estado: 'EN_PROCESO', celulaActual: 'INYECCION' }), D: par(43),
    });
    expect(r.warnings.length).toBe(4); // E todavía se está leyendo: no se acusa
    expect(r.warnings[0]).toContain('No existe el par A');
    expect(r.warnings[1]).toContain('ya salió en DSP-4');
    expect(r.warnings[2]).toContain('todavía no está terminado');
    expect(r.warnings[3]).toContain('talla 43, no es de lo que pidió');
  });

  it('con varios productos dice de cuál es la talla', () => {
    const r = summarizeLoad([{ codes: [], qty: { 1: 2, 2: 1 } }], [size(1, 41, 5), size(2, 41, 5, { productoConfiguradoId: 20, producto: 'MILITAR' })], {});
    expect(r.contents).toEqual(['41 (ALPACA): 2 · 41 (MILITAR): 1']);
    expect(r.warnings).toEqual([]);
  });
});
