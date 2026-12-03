import { Talla, CrearOCDto } from '../../../core/api/models/pedidos.models';
import { EjeConfig, ProductoConfiguradoFull } from '../../../core/api/models/catalogo.models';
import { DeliveryEstimate, DeliveryEstimateBody } from '../../../core/api/models/proyeccion.models';
import { fechaCorta } from '../proyeccion/proyeccion.util';

export interface LineaWizard {
  producto: ProductoConfiguradoFull;
  precio: number;
  /** Grado pedido. Una segunda se vende más barata, así que va en su propia línea. */
  calidad?: 'PRIMERA' | 'SEGUNDA';
  valores: Record<number, number>;
}

export function tallasDeProducto(producto: ProductoConfiguradoFull, todas: Talla[]): Talla[] {
  const min = producto.referencia.tallaMin.orden;
  const max = producto.referencia.tallaMax.orden;
  return todas.filter((t) => t.orden >= min && t.orden <= max);
}

/**
 * Al editar una OC, qué destino se le manda al backend.
 *
 * El backend da precedencia a la dirección escrita a mano sobre la sede principal, así que
 * reenviar el snapshot como texto soltaría la sede sin que nadie lo pidiera. Y a la inversa:
 * si la OC nunca tuvo sede (entrega puntual), no mandar nada la mudaría a la sede principal.
 */
export function destinoAlEditar(args: {
  sedeEntregaIdActual?: number | null;
  direccionOriginal?: string | null;
  direccionEditada: string;
}): { sedeEntregaId?: number; direccionDespacho?: string } {
  const editada = args.direccionEditada.trim();
  const intacta = editada === (args.direccionOriginal ?? '').trim();
  const conservaSede = intacta && args.sedeEntregaIdActual != null;

  return conservaSede
    ? { sedeEntregaId: args.sedeEntregaIdActual as number, direccionDespacho: undefined }
    : { sedeEntregaId: undefined, direccionDespacho: editada || undefined };
}

export function construirDto(args: {
  clienteId: number;
  ocCliente?: string;
  vendedor?: string;
  observaciones?: string;
  sedeEntregaId?: number | null;
  direccionDespacho?: string;
  lineaId?: number | null;
  /** Orden de mínimos: su OP no toma de la bodega. */
  paraStock?: boolean;
  /** 'YYYY-MM-DD' prometida al cliente. */
  fechaEntrega?: string;
  /** 'YYYY-MM-DD' en que el cliente puso el pedido. */
  fechaPedidoCliente?: string;
  lineas: LineaWizard[];
}): CrearOCDto {
  return {
    clienteId: args.clienteId,
    ocCliente: args.ocCliente ? args.ocCliente : undefined,
    // Sin vendedor no se manda la clave.
    ...(args.vendedor?.trim() ? { vendedor: args.vendedor.trim() } : {}),
    observaciones: args.observaciones ? args.observaciones : undefined,
    // Sin sede no se manda la clave: el backend caerá en la sede principal del cliente.
    ...(args.sedeEntregaId != null ? { sedeEntregaId: args.sedeEntregaId } : {}),
    direccionDespacho: args.direccionDespacho ? args.direccionDespacho : undefined,
    // Línea de producción del pedido; sin elegir no se manda la clave.
    ...(args.lineaId != null ? { lineaId: args.lineaId } : {}),
    // Solo los pedidos de mínimos llevan la clave; los normales no cambian de forma.
    ...(args.paraStock ? { paraStock: true } : {}),
    ...(args.fechaEntrega ? { fechaEntrega: args.fechaEntrega } : {}),
    ...(args.fechaPedidoCliente ? { fechaPedidoCliente: args.fechaPedidoCliente } : {}),
    lineas: args.lineas.map((l) => ({
      productoConfiguradoId: l.producto.id,
      // PRIMERA es el default del backend: solo se manda la clave si se pidió otro
      // grado, así los pedidos normales no cambian de forma.
      ...(l.calidad === 'SEGUNDA' ? { calidad: 'SEGUNDA' as const } : {}),
      precioUnitario: l.precio > 0 ? l.precio : undefined,
      tallas: Object.entries(l.valores)
        .map(([tallaId, cantidad]) => ({ tallaId: Number(tallaId), cantidad }))
        .filter((t) => t.cantidad > 0),
    })),
  };
}

/**
 * Selección inicial de ejes al armar un producto en la OC: si un eje tiene una sola
 * opción no hay nada que decidir, así que se preselecciona; el resto arranca vacío.
 */
export function seleccionInicialEjes(ejes: EjeConfig[]): Map<number, number | null> {
  return new Map(ejes.map((e) => [e.grupo.id, e.opciones.length === 1 ? e.opciones[0].id : null]));
}

/** Hoy 'YYYY-MM-DD' en hora Colombia (UTC-5): tope de la fecha del pedido del cliente. */
export function hoyColombia(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
}

/** Lo que se le manda a la estimación de entrega; null si todavía no hay pares. */
export function cuerpoEstimacion(lineas: LineaWizard[], paraStock: boolean): DeliveryEstimateBody | null {
  const ls = lineas
    .map((l) => ({
      productoConfiguradoId: l.producto.id,
      ...(l.calidad === 'SEGUNDA' ? { calidad: 'SEGUNDA' as const } : {}),
      tallas: Object.entries(l.valores)
        .map(([tallaId, cantidad]) => ({ tallaId: Number(tallaId), cantidad: Number(cantidad) || 0 }))
        .filter((t) => t.cantidad > 0),
    }))
    .filter((l) => l.tallas.length > 0);
  if (!ls.length) return null;
  return { ...(paraStock ? { paraStock: true } : {}), lineas: ls };
}

/** "Sugerida según la carga de planta: vie 12 dic (quedaría de 5.º en la cola)". */
export function textoSugerencia(e: DeliveryEstimate): string {
  if (!e.suggestedDate) return 'La planta no tiene cupo para este pedido en el horizonte proyectado: acuerda la fecha a mano.';
  if (e.toProduce === 0) return `Sugerida: ${fechaCorta(e.suggestedDate)} (sale todo de bodega)`;
  return `Sugerida según la carga de planta: ${fechaCorta(e.suggestedDate)} (quedaría de ${e.queuePosition}.º en la cola)`;
}
