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
  /** Referencia del producto: un cambio autorizado solo se permite dentro de la misma. */
  referenciaId?: number;
  /** Nombre del producto, para el aviso del cambio. */
  producto?: string;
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
  referenciaId?: number;
  producto?: string;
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

/** Pares de otra marca de la misma referencia: salen solo si gerencia autoriza el cambio. */
export class SubstitutionNeeded extends EscaneoError {
  constructor(readonly items: { codigo: string; shipped: string; ordered: string; talla?: number }[]) {
    const n = items.length;
    super(
      `${n === 1 ? 'Un par es' : `${n} pares son`} de otra marca de la misma referencia (` +
        items.slice(0, 3).map((i) => `${i.codigo}: ${i.shipped} en lugar de ${i.ordered}`).join('; ') +
        (n > 3 ? '…' : '') +
        '). Para despacharlos, gerencia tiene que autorizar el cambio con un motivo',
    );
  }
}

/** Pares que salen en lugar de lo pedido, por talla del pedido y producto que sale. */
export interface Substitution {
  opLineaTallaId: number;
  orderedProductId: number;
  shippedProductId: number;
  tallaId: number;
  calidad: 'PRIMERA' | 'SEGUNDA';
  quantity: number;
}

export interface PlanEscaneo {
  /** Pares que salen, por talla del pedido. */
  lines: { opLineaTallaId: number; quantity: number }[];
  faltantes: Faltante[];
  /** Cada par con la talla del pedido a la que cuenta. */
  asignacion: { parId: number; opLineaTallaId: number; shippedProductId?: number }[];
  /** Lo que sale en lugar de lo pedido (cambio autorizado). No entra en `lines` ni en `faltantes`. */
  substitutions: Substitution[];
}

/**
 * `sinCodigo`: pares que salen en el mismo despacho pero no se escanean (inventario sin
 * etiqueta); se suman por talla a lo escaneado.
 */
export function planEscaneo(
  pares: ParEscaneado[],
  tallas: TallaDelPedido[],
  sinCodigo: { opLineaTallaId: number; quantity: number }[] = [],
  /** Gerencia autorizó mandar otra marca de la misma referencia, talla y calidad. */
  allowSubstitution = false,
): PlanEscaneo {
  const vistos = new Set<string>();
  for (const p of pares) {
    if (vistos.has(p.codigo)) throw new EscaneoError(`El par ${p.codigo} está repetido en el despacho`);
    vistos.add(p.codigo);
  }

  const porClave = new Map<string, TallaDelPedido>();
  for (const t of tallas) porClave.set(`${t.productoConfiguradoId}|${t.tallaId}|${t.calidad}`, t);

  // `cuenta`: todo lo que sale por talla del pedido (para no pasarse); `exactos`: lo que sale
  // de lo mismo que se pidió (lo que consume reservas de este pedido).
  const cuenta = new Map<number, number>();
  const exactos = new Map<number, number>();
  const asignacion: PlanEscaneo['asignacion'] = [];
  const otros: ParEscaneado[] = [];
  for (const p of pares) {
    if (p.yaDespachado) throw new EscaneoError(`El par ${p.codigo} ya salió en ${p.despachadoEn ?? 'otro despacho'}`);
    if (p.estado !== 'TERMINADO' || p.celulaActual !== 'PT')
      throw new EscaneoError(`El par ${p.codigo} todavía no está terminado en bodega (producto terminado)`);
    const t = porClave.get(`${p.productoConfiguradoId}|${p.tallaId}|${p.calidad}`);
    if (!t) { otros.push(p); continue; }
    cuenta.set(t.opLineaTallaId, (cuenta.get(t.opLineaTallaId) ?? 0) + 1);
    exactos.set(t.opLineaTallaId, (exactos.get(t.opLineaTallaId) ?? 0) + 1);
    asignacion.push({ parId: p.parId, opLineaTallaId: t.opLineaTallaId });
  }
  for (const l of sinCodigo) {
    if (!Number.isInteger(l.quantity) || l.quantity < 0)
      throw new EscaneoError('Las cantidades sin código deben ser números enteros de pares, sin negativos');
    if (l.quantity === 0) continue;
    if (!tallas.some((t) => t.opLineaTallaId === l.opLineaTallaId))
      throw new EscaneoError('Una de las tallas no pertenece a este pedido');
    cuenta.set(l.opLineaTallaId, (cuenta.get(l.opLineaTallaId) ?? 0) + l.quantity);
    exactos.set(l.opLineaTallaId, (exactos.get(l.opLineaTallaId) ?? 0) + l.quantity);
  }

  // Otra marca (u otro color) de la misma referencia, talla y calidad: va a la talla del
  // pedido a la que todavía le falte, después de contar todo lo que sí es lo pedido.
  const subs = new Map<string, Substitution>();
  const pendientes: SubstitutionNeeded['items'] = [];
  for (const p of otros) {
    const candidatas = tallas.filter(
      (t) => p.referenciaId != null && t.referenciaId === p.referenciaId && t.tallaId === p.tallaId && t.calidad === p.calidad,
    );
    if (!candidatas.length)
      throw new EscaneoError(`El par ${p.codigo} no es de lo que pidió este pedido (otro producto, talla o calidad)`);
    const t = candidatas.find((c) => (cuenta.get(c.opLineaTallaId) ?? 0) < needOf(c) - dispatchedOf(c)) ?? candidatas[0];
    pendientes.push({ codigo: p.codigo, shipped: p.producto ?? 'otro producto', ordered: t.producto ?? 'lo pedido', talla: t.talla });
    cuenta.set(t.opLineaTallaId, (cuenta.get(t.opLineaTallaId) ?? 0) + 1);
    asignacion.push({ parId: p.parId, opLineaTallaId: t.opLineaTallaId, shippedProductId: p.productoConfiguradoId });
    const k = `${t.opLineaTallaId}|${p.productoConfiguradoId}`;
    const s = subs.get(k);
    if (s) s.quantity++;
    else
      subs.set(k, {
        opLineaTallaId: t.opLineaTallaId, orderedProductId: t.productoConfiguradoId, shippedProductId: p.productoConfiguradoId,
        tallaId: t.tallaId, calidad: t.calidad, quantity: 1,
      });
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
    const e = exactos.get(t.opLineaTallaId) ?? 0;
    if (e === 0) continue;
    lines.push({ opLineaTallaId: t.opLineaTallaId, quantity: e });
    if (e > t.reservado)
      faltantes.push({
        opLineaTallaId: t.opLineaTallaId,
        productoConfiguradoId: t.productoConfiguradoId,
        tallaId: t.tallaId,
        calidad: t.calidad,
        faltan: e - t.reservado,
      });
  }
  if (pasadas.length) throw new EscaneoError(pasadas.join('. '));
  // Al final: si además se pasó de alguna talla, ese error es el que hay que corregir primero.
  if (pendientes.length && !allowSubstitution) throw new SubstitutionNeeded(pendientes);
  return { lines, faltantes, asignacion, substitutions: [...subs.values()] };
}
