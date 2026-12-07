import { PackingList, PackingRow, PackageType } from '../../core/api/models/pedidos.models';
import { Celda, Hoja } from '../xlsx/xlsx-mini';

/**
 * Lista de embarque (JP, 2026-12-04): la tabla que logística armaba a mano en Excel.
 * Un título "CLIENTE - fecha - CIUDAD", una fila por bulto con los pares por talla
 * (T34 a T46) y la fila de totales.
 */

/** Las tallas de la planilla de JP; si el despacho trae otra, la tabla se estira. */
export const TALLAS_BASE = [34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46];

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

/** '04/DICIEMBRE/2026', con el día en hora Colombia (UTC-5). */
export function fechaEmbarque(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 5 * 3_600_000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${MESES[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
}

export function tallasDe(rows: PackingRow[]): number[] {
  const todas = new Set(TALLAS_BASE);
  for (const r of rows) for (const t of Object.keys(r.sizes)) todas.add(Number(t));
  return [...todas].sort((a, b) => a - b);
}

export const tipoBulto = (t: PackageType | null): string => (t === 'BOX' ? 'Caja' : t === 'BAG' ? 'Bolsa' : '');

export function tituloEmbarque(pl: PackingList): string {
  return [pl.cliente.nombre, fechaEmbarque(pl.fecha), pl.destino.ciudad].filter(Boolean).join(' - ').toUpperCase();
}

export function hojaListaEmbarque(pl: PackingList): Hoja {
  const tallas = tallasDe(pl.rows);
  const enc = (v: string): Celda => ({ v, estilo: 'encabezado' });
  const filas: Celda[][] = [
    [{ v: tituloEmbarque(pl), estilo: 'titulo' }],
    [{ v: `Despacho DSP-${pl.consecutivo} · Pedido OC-${pl.ocConsecutivo}${pl.ocCliente ? ' · OC cliente ' + pl.ocCliente : ''}${pl.destino.direccion ? ' · ' + pl.destino.direccion : ''}`, estilo: 'tenue' }],
    [enc('BULTO'), enc('TIPO'), enc('REFERENCIA'), ...tallas.map((t) => enc(`T${t}`)), enc('TOTAL')],
  ];
  for (const r of pl.rows) {
    filas.push([
      r.package, tipoBulto(r.type), r.producto + (r.calidad === 'SEGUNDA' ? ' (segunda)' : ''),
      ...tallas.map((t) => r.sizes[t] ?? null),
      r.total,
    ]);
  }
  const neg = (v: string | number): Celda => ({ v, estilo: 'negrita' });
  filas.push([
    neg('TOTAL'), null, null,
    ...tallas.map((t) => neg(pl.rows.reduce((a, r) => a + (r.sizes[t] ?? 0), 0))),
    neg(pl.rows.reduce((a, r) => a + r.total, 0)),
  ]);
  return { nombre: 'Lista de embarque', filas, anchos: [8, 8, 34, ...tallas.map(() => 6), 9], congelar: { filas: 3 } };
}

export function nombreArchivoEmbarque(pl: PackingList): string {
  const cliente = pl.cliente.nombre.replace(/[\\/:*?"<>|]/g, ' ').trim();
  return `lista de embarque DSP-${pl.consecutivo} ${cliente}.xlsx`;
}

/** Un rótulo por bulto: las filas del mismo bulto (varios productos) van en el mismo rótulo. */
export interface BultoRotulo {
  number: number;
  type: PackageType;
  /** Referencias que lleva, sin repetir: "FORTIA" o "FORTIA / ALPACA". */
  referencia: string;
  sizes: Record<number, number>;
  total: number;
}

export function bultosParaRotulos(pl: PackingList): BultoRotulo[] {
  const porNumero = new Map<number, BultoRotulo>();
  for (const r of pl.rows) {
    if (r.package == null) continue;
    let b = porNumero.get(r.package);
    if (!b) { b = { number: r.package, type: r.type ?? 'BAG', referencia: '', sizes: {}, total: 0 }; porNumero.set(r.package, b); }
    const nombre = r.producto + (r.calidad === 'SEGUNDA' ? ' (segunda)' : '');
    const nombres = b.referencia ? b.referencia.split(' / ') : [];
    if (!nombres.includes(nombre)) b.referencia = [...nombres, nombre].join(' / ');
    for (const [t, c] of Object.entries(r.sizes)) b.sizes[Number(t)] = (b.sizes[Number(t)] ?? 0) + c;
    b.total += r.total;
  }
  return [...porNumero.values()].sort((a, b) => a.number - b.number);
}
