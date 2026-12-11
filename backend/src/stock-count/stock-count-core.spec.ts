import { labelCode, scanRejection, summarizeCount } from './stock-count-core';

const k = { productId: 20, sizeId: 5, quality: 'PRIMERA' as const };
const pair = (code: string, over: object = {}) => ({ ...k, code, scanned: true, arrivedAfterOpening: false, ...over });

describe('summarizeCount', () => {
  it('el saldo queda en lo leído, no se suma a lo que había', () => {
    const r = summarizeCount({
      balances: [{ ...k, available: 5, reserved: 1 }],
      labels: [{ ...k, code: 'INV1-0001', read: true }, { ...k, code: 'INV1-0002', read: true }],
      pairs: [pair('INV1-0001'), pair('INV1-0002'), pair('OF6-0001')],
    });
    expect(r.rows).toEqual([expect.objectContaining({ system: 5, printed: 2, scanned: 3, counted: 3, difference: -2, error: null })]);
    expect(r.totals).toEqual({ system: 5, counted: 3, difference: -2, errors: 0 });
  });

  it('imprimir sin leer no cuenta y sale en la lista', () => {
    const r = summarizeCount({ balances: [], pairs: [], labels: [{ ...k, code: 'INV1-0001', read: false }] });
    expect(r.rows[0]).toMatchObject({ printed: 1, counted: 0, difference: 0 });
    expect(r.unreadLabels).toEqual(['INV1-0001']);
  });

  it('lo que llega de producción después de abrir cuenta una sola vez, se lea o no', () => {
    const r = summarizeCount({
      balances: [{ ...k, available: 2, reserved: 0 }], labels: [],
      pairs: [pair('OF6-0001', { scanned: false, arrivedAfterOpening: true }), pair('OF6-0002', { arrivedAfterOpening: true })],
    });
    expect(r.rows[0]).toMatchObject({ scanned: 1, arrived: 1, counted: 2, difference: 0 });
    expect(r.missingPairs).toEqual([]);
  });

  it('un par con código que no apareció no cuenta y queda en la lista', () => {
    const r = summarizeCount({ balances: [{ ...k, available: 1, reserved: 0 }], labels: [], pairs: [pair('OF6-0009', { scanned: false })] });
    expect(r.missingPairs).toEqual(['OF6-0009']);
    expect(r.rows[0]).toMatchObject({ counted: 0, difference: -1 });
  });

  it('no deja bajar de lo reservado y dice cuántos liberar', () => {
    const r = summarizeCount({ balances: [{ ...k, available: 9, reserved: 4 }], labels: [], pairs: [pair('OF6-0001')] });
    expect(r.rows[0].error).toContain('libera 3');
    expect(r.totals.errors).toBe(1);
  });

  it('primera y segunda son saldos distintos', () => {
    const r = summarizeCount({ balances: [], labels: [], pairs: [pair('A'), pair('B', { quality: 'SEGUNDA' })] });
    expect(r.rows).toHaveLength(2);
  });
});

describe('scanRejection', () => {
  const ok = { productId: 20, status: 'TERMINADO', cell: 'PT', dispatchedIn: null };
  it('acepta un par terminado del conteo', () => expect(scanRejection(ok, [20])).toBeNull());
  it.each([
    [{ ...ok, dispatchedIn: 'DSP-8' }, 'DSP-8'],
    [{ ...ok, status: 'EN_PROCESO', cell: 'INYECCION' }, 'sigue en producción'],
    [{ ...ok, status: 'DADO_DE_BAJA' }, 'no está en bodega'],
    [{ ...ok, productId: 16 }, 'no está en el conteo'],
  ])('rechaza con el motivo', (p, texto) => expect(scanRejection(p, [20])).toContain(texto));
});

it('labelCode arma INV{conteo}-{4 cifras}', () => expect(labelCode(3, 12)).toBe('INV3-0012'));
