/**
 * Despacho con escaneo (JP, 2026-12-03). Lógica pura, sin BD.
 *
 * El operario escanea los pares que de verdad carga. Cada código se valida (existe,
 * está terminado en PT, no salió antes, es de un producto y talla que el pedido pidió)
 * y se cuenta por talla del pedido. Si de una talla se escanean más pares de los que el
 * pedido tiene reservados, la diferencia (`faltantes`) hay que traerla de la reserva de
 * otro pedido: ese es el traslado automático que antes se hacía a mano.
 */
import { needOf, dispatchedOf } from '../pedidos/op/op-need';

export interface ParEscaneado {
  parId: number;
  codigo: string;
  productoConfiguradoId: number;
  tallaId: number;
  calidad: 'PRIMERA' | 'SEGUNDA';
  estado: string;
  celulaActual: string;
  /** ¿Ya salió en otro despacho? */
  yaDespachado: boolean;
  /** Dónde salió, para decirlo en el aviso: "DSP-8 (pedido OC-44, CLIENTE)". */
  despachadoEn?: string;
}

export interface TallaDelPedido {
  opLineaTallaId: number;
  productoConfiguradoId: number;
  tallaId: number;
  /** La talla como la lee la gente (41). `tallaId` es el id interno: nunca va en un aviso. */
  talla?: number;
  calidad: 'PRIMERA' | 'SEGUNDA';
  cantAmarrada?: number | null;
  cantAProducir?: number | null;
  reassignedOut?: number | null;
  dispatched?: number | null;
  /** Pares que el pedido tiene reservados de esta talla. */
  reservado: number;
}

export interface Faltante {
  opLineaTallaId: number;
  productoConfiguradoId: number;
  tallaId: number;
  calidad: 'PRIMERA' | 'SEGUNDA';
  /** Pares escaneados que el pedido no tiene reservados: hay que traerlos de otro pedido. */
  faltan: number;
}

export class EscaneoError extends Error {}

export interface PlanEscaneo {
  /** Pares que salen, por talla del pedido. */
  lines: { opLineaTallaId: number; quantity: number }[];
  faltantes: Faltante[];
  /** Cada par con la talla del pedido a la que cuenta. */
  asignacion: { parId: number; opLineaTallaId: number }[];
}

/**
 * `sinCodigo`: pares que salen en el mismo despacho pero no se escanean (inventario sin
 * etiqueta); se suman por talla a lo escaneado.
 */
export function planEscaneo(
  pares: ParEscaneado[],
  tallas: TallaDelPedido[],
  sinCodigo: { opLineaTallaId: number; quantity: number }[] = [],
): PlanEscaneo {
  const vistos = new Set<string>();
  for (const p of pares) {
    if (vistos.has(p.codigo)) throw new EscaneoError(`El par ${p.codigo} está repetido en el despacho`);
    vistos.add(p.codigo);
  }

  const porClave = new Map<string, TallaDelPedido>();
  for (const t of tallas) porClave.set(`${t.productoConfiguradoId}|${t.tallaId}|${t.calidad}`, t);

  const cuenta = new Map<number, number>();
  const asignacion: PlanEscaneo['asignacion'] = [];
  for (const p of pares) {
    if (p.yaDespachado) throw new EscaneoError(`El par ${p.codigo} ya salió en ${p.despachadoEn ?? 'otro despacho'}`);
    if (p.estado !== 'TERMINADO' || p.celulaActual !== 'PT')
      throw new EscaneoError(`El par ${p.codigo} todavía no está terminado en bodega (producto terminado)`);
    const t = porClave.get(`${p.productoConfiguradoId}|${p.tallaId}|${p.calidad}`);
    if (!t)
      throw new EscaneoError(
        `El par ${p.codigo} no es de lo que pidió este pedido (otro producto, talla o calidad)`,
      );
    cuenta.set(t.opLineaTallaId, (cuenta.get(t.opLineaTallaId) ?? 0) + 1);
    asignacion.push({ parId: p.parId, opLineaTallaId: t.opLineaTallaId });
  }

  for (const l of sinCodigo) {
    if (!Number.isInteger(l.quantity) || l.quantity < 0)
      throw new EscaneoError('Las cantidades sin código deben ser números enteros de pares, sin negativos');
    if (l.quantity === 0) continue;
    if (!tallas.some((t) => t.opLineaTallaId === l.opLineaTallaId))
      throw new EscaneoError('Una de las tallas no pertenece a este pedido');
    cuenta.set(l.opLineaTallaId, (cuenta.get(l.opLineaTallaId) ?? 0) + l.quantity);
  }

  if (cuenta.size === 0) throw new EscaneoError('Escanea al menos un par, o anota pares sin código, para despachar');

  const lines: PlanEscaneo['lines'] = [];
  const faltantes: Faltante[] = [];
  const pasadas: string[] = [];
  for (const t of tallas) {
    const n = cuenta.get(t.opLineaTallaId) ?? 0;
    if (n === 0) continue;
    const resta = needOf(t) - dispatchedOf(t);
    if (n > resta) {
      const falta = Math.max(resta, 0);
      pasadas.push(
        `De ${t.talla != null ? `la talla ${t.talla}` : 'una talla'} salen ${n} pares y al pedido solo le faltan ${falta} por despachar: sobran ${n - falta}`,
      );
      continue;
    }
    lines.push({ opLineaTallaId: t.opLineaTallaId, quantity: n });
    if (n > t.reservado)
      faltantes.push({
        opLineaTallaId: t.opLineaTallaId,
        productoConfiguradoId: t.productoConfiguradoId,
        tallaId: t.tallaId,
        calidad: t.calidad,
        faltan: n - t.reservado,
      });
  }
  if (pasadas.length) throw new EscaneoError(pasadas.join('. '));
  return { lines, faltantes, asignacion };
}
