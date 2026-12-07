import { PackingList } from '../../core/api/models/pedidos.models';
import { bultosParaRotulos, fechaEmbarque, hojaListaEmbarque, nombreArchivoEmbarque, tallasDe, tituloEmbarque } from './packing-list';

const fila = (over: any) => ({ package: 1, type: 'BAG', producto: 'FORTIA', referencia: 'FORTIA', marca: 'FORTIA', calidad: 'PRIMERA', sizes: {}, total: 0, ...over });
const pl: PackingList = {
  id: 9, consecutivo: 12, fecha: '2026-12-04T16:00:00.000Z', deliveryNumber: 1, opConsecutivo: 70, ocConsecutivo: 72, ocCliente: '6827',
  cliente: { nombre: 'Calzado Elga', nit: '900' }, destino: { sede: 'Principal', ciudad: 'Bogotá', direccion: 'Cra 5 # 9-08', telefono: '300' },
  hasPackages: true,
  rows: [
    fila({ package: 1, sizes: { 38: 10, 41: 10 }, total: 20 }),
    fila({ package: 2, type: 'BOX', sizes: { 42: 16 }, total: 16 }),
    fila({ package: 2, type: 'BOX', producto: 'ALPACA', sizes: { 42: 2, 47: 1 }, total: 3 }),
  ],
};
const valores = (f: any[]) => f.map((c) => (c !== null && typeof c === 'object' ? c.v : c));

describe('packing-list', () => {
  it('la fecha sale en hora Colombia y con el mes en letras', () => {
    expect(fechaEmbarque('2026-12-04T16:00:00.000Z')).toBe('04/DICIEMBRE/2026');
    // 02:00 UTC del 5 todavía es 4 en Colombia.
    expect(fechaEmbarque('2026-12-05T02:00:00.000Z')).toBe('04/DICIEMBRE/2026');
  });

  it('el título es CLIENTE - fecha - CIUDAD, como la planilla de JP', () => {
    expect(tituloEmbarque(pl)).toBe('CALZADO ELGA - 04/DICIEMBRE/2026 - BOGOTÁ');
  });

  it('las tallas van de 34 a 46 y se estiran si el despacho trae otra', () => {
    expect(tallasDe([])).toEqual([34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46]);
    expect(tallasDe(pl.rows).at(-1)).toBe(47);
  });

  it('la hoja: título, encabezados, una fila por bulto × producto y los totales', () => {
    const h = hojaListaEmbarque(pl);
    expect(valores(h.filas[2]).slice(0, 4)).toEqual(['BULTO', 'TIPO', 'REFERENCIA', 'T34']);
    expect(valores(h.filas[2]).at(-1)).toBe('TOTAL');
    const col = (t: number) => 3 + tallasDe(pl.rows).indexOf(t);
    expect(valores(h.filas[3]).slice(0, 3)).toEqual([1, 'Bolsa', 'FORTIA']);
    expect(valores(h.filas[3])[col(38)]).toBe(10);
    expect(valores(h.filas[3])[col(39)]).toBeNull();
    expect(valores(h.filas[4]).slice(0, 3)).toEqual([2, 'Caja', 'FORTIA']);
    const total = valores(h.filas.at(-1)!);
    expect(total[0]).toBe('TOTAL');
    expect(total[col(42)]).toBe(18);
    expect(total.at(-1)).toBe(39);
    h.filas.slice(2).forEach((f) => expect(f.length).toBe(h.filas[2].length));
  });

  it('nombre del archivo sin caracteres prohibidos', () => {
    expect(nombreArchivoEmbarque({ ...pl, cliente: { nombre: 'A/B: C', nit: null } })).toBe('lista de embarque DSP-12 A B  C.xlsx');
  });

  it('un rótulo por bulto: junta los productos del mismo bulto', () => {
    const b = bultosParaRotulos(pl);
    expect(b.map((x) => [x.number, x.type, x.referencia, x.total])).toEqual([[1, 'BAG', 'FORTIA', 20], [2, 'BOX', 'FORTIA / ALPACA', 19]]);
    expect(b[1].sizes).toEqual({ 42: 18, 47: 1 });
    // Sin bultos no hay rótulos.
    expect(bultosParaRotulos({ ...pl, rows: [fila({ package: null, type: null })] })).toEqual([]);
  });
});
