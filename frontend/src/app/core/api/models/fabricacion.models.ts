import { ClaseDano, IncidenciaPar } from './calidad.models';
import { CalidadPT } from './inventario.models';

export type Celula = 'CORTE' | 'GUARNICION' | 'ALMACEN' | 'INYECCION' | 'PT';
export type EstadoPar = 'EN_PROCESO' | 'TERMINADO' | 'CANCELADO' | 'DADO_DE_BAJA';
export type SubPasoGuarnicion = 'PREPARACION' | 'AREA' | 'ARMADO' | 'VISTAS' | 'CIERRE' | 'PREFORMADO' | 'PERFORADO' | 'REVISION' | 'STROBEL' | 'AMARRE';
export type SubPasoInyeccion = 'MONTAJE' | 'INYECCION' | 'FINIZAJE' | 'IMPACTO';
export type EstadoOF = 'ABIERTA' | 'EN_PROCESO' | 'TERMINADA' | 'ANULADA';

export interface OFGenerada {
  id: number;
  consecutivo: number;
  opId: number;
  totalPares: number;
  /** Pares programados en la OP: contra eso nacen los pares en Preparación. */
  programados?: number;
}

export interface OFListItem {
  id: number;
  consecutivo: number;
  estado: EstadoOF;
  fecha: string;
  op: { consecutivo: number };
  _count: { pares: number };
  /** Pares programados en la OP: la OF nace vacía y los pares van naciendo en Preparación. */
  programados: number;
}

export interface OFDetallePar {
  id: number;
  codigo: string;
  celulaActual: Celula;
  estado: EstadoPar;
  talla: { valor: string };
  productoConfigurado: { codigo: string; nombreComercial: string } | null;
  linea: { codigo: string; nombre: string } | null;
  productoConfiguradoId?: number;
  tallaId?: number;
}

/** Lo programado por producto × talla contra lo que va naciendo y terminando. */
export interface ProgramaOfLinea {
  productoConfiguradoId: number;
  producto: string;
  productoCodigo: string;
  tallaId: number;
  talla: string;
  programado: number;
  nacidos: number;
  /** Etiquetas impresas por adelantado que todavía no nacen (ocupan cupo, no son pares). */
  reservados?: number;
  terminados: number;
  /** Avance acumulado por estación (código → cantidad); solo lo trae el tablero por órdenes. */
  porEstacion?: Record<string, number | undefined>;
}

export interface OFDetalle {
  id: number;
  consecutivo: number;
  estado: EstadoOF;
  fecha: string;
  op: { consecutivo: number };
  pares: OFDetallePar[];
  programa?: ProgramaOfLinea[];
  /** Etiquetas impresas por adelantado que todavía no se escanean (el par no ha nacido). */
  etiquetasReservadas?: { codigo: string; productoConfiguradoId: number; tallaId: number }[];
}

/**
 * El tablero en números: la planta mueve ~1.206 pares al día, no caben en una lista.
 * Las columnas son ESTACIONES (lo que la planta reconoce), no células.
 */
export interface TableroResumen {
  estaciones: {
    codigo: string;
    nombre: string;
    total: number;
    tallas: { talla: number; cantidad: number }[];
  }[];
  terminados: number;
  fueraDeFlujo: number;
  total: number;
  /** Pares programados en la OP: contra eso se mide lo que falta por nacer. */
  programado: number;
}

export interface ParTablero {
  id: number;
  codigo: string;
  celulaActual: Celula;
  subPasoActual: SubPasoGuarnicion | null;
  subPasoInyeccion: SubPasoInyeccion | null;
  estado: EstadoPar;
  talla: { valor: string };
  of: { consecutivo: number };
}

export interface EventoTrazabilidad {
  id: number;
  celula: Celula;
  subPaso: SubPasoGuarnicion | null;
  subPasoInyeccion: SubPasoInyeccion | null;
  /** Estación a la que ENTRÓ el par (piloto); null en los escaneos de antes. */
  estacionNombre?: string | null;
  timestamp: string;
  /** null en un evento inferido: nadie hizo ese pistolazo. */
  operario: { nombre: string } | null;
  maquina: { nombre: string } | null;
  inferido?: boolean;
  /** Por qué, cuando lo movió o cerró una persona desde el tablero. */
  motivo?: string | null;
  registradoPor?: { username: string } | null;
}

export interface ParDetalle {
  id: number;
  codigo: string;
  celulaActual: Celula;
  subPasoActual: SubPasoGuarnicion | null;
  subPasoInyeccion: SubPasoInyeccion | null;
  estado: EstadoPar;
  /** Grado con el que entra (o entró) a bodega; una segunda no lleva cliente en el sticker. */
  calidad: CalidadPT;
  /** El cliente viaja por la OC: va en el sticker de la caja. */
  /** NULL: par de bodega marcado en un conteo (código INV), no salió de una OF. */
  of: { consecutivo: number; op?: { oc?: { paraStock?: boolean; cliente?: { nombre: string; nit?: string | null } | null } | null } | null } | null;
  talla: { valor: string };
  productoConfigurado?: {
    id: number;
    codigo?: string;
    nombreComercial?: string;
    referencia?: { codigo: string; nombreInterno: string } | null;
    marca?: { nombre: string } | null;
    /** Opciones del configurador; de ahí sale el COLOR del sticker. */
    opciones?: { opcion: { nombre: string; grupoOpcion: { codigo: string } } }[];
  } | null;
  linea?: { codigo: string; nombre: string } | null;
  eventos: EventoTrazabilidad[];
  incidencias: IncidenciaPar[];
  reponeA: { codigo: string } | null;
  repuestoPor: { codigo: string } | null;
  /** Si el par ya salió de bodega (despacho con escaneo): en qué despacho y para qué pedido. */
  despachoPar?: {
    despacho: {
      id: number; consecutivo: number; fecha: string;
      op?: { consecutivo: number; oc?: { consecutivo: number; cliente?: { nombre: string } | null } | null } | null;
    };
  } | null;
}

/** GET /fabricacion/box-labels: stickers de caja de los pares que vienen hacia PT. */
export interface BoxLabels {
  products: NonNullable<ParDetalle['productoConfigurado']>[];
  pairs: { code: string; size: string; productId: number; quality: CalidadPT }[];
}

export interface Operario {
  id: number;
  nombre: string;
  celula: Celula;
}

export interface Maquina {
  id: number;
  codigo: string;
  nombre: string;
  celula: Celula;
}

export const ORDEN_CELULAS: Celula[] = ['CORTE', 'GUARNICION', 'ALMACEN', 'INYECCION', 'PT'];

/** PREPARACION va primero: ahí queda lista la lengua, se pega el QR y nace el par. */
export const ORDEN_SUBPASOS: SubPasoGuarnicion[] =
  ['PREPARACION', 'AREA', 'ARMADO', 'VISTAS', 'CIERRE', 'PREFORMADO', 'PERFORADO', 'REVISION', 'STROBEL', 'AMARRE'];

export const LABEL_SUBPASO: Record<SubPasoGuarnicion, string> = {
  PREPARACION: 'Preparación',
  AREA: 'Área',
  ARMADO: 'Armado',
  VISTAS: 'Vistas',
  CIERRE: 'Cierre',
  PREFORMADO: 'Preformado',
  PERFORADO: 'Perforado y goleteado',
  REVISION: 'Revisión',
  STROBEL: 'Strobel',
  AMARRE: 'Amarre',
};

/**
 * Inyección tampoco es una sola estación (JP, 2026-07-30). FINIZAJE es el acabado
 * —crayola, gama, gardenia, lija— y el IMPACTO es la salida de la célula.
 */
export const ORDEN_SUBPASOS_INYECCION: SubPasoInyeccion[] =
  ['MONTAJE', 'INYECCION', 'FINIZAJE', 'IMPACTO'];

export const LABEL_SUBPASO_INYECCION: Record<SubPasoInyeccion, string> = {
  MONTAJE: 'Montaje',
  INYECCION: 'Inyección',
  FINIZAJE: 'Finizaje',
  IMPACTO: 'Impacto',
};

export const LABEL_CELULA: Record<Celula, string> = {
  CORTE: 'Corte',
  GUARNICION: 'Guarnición',
  ALMACEN: 'Almacén',
  INYECCION: 'Inyección',
  PT: 'P. Terminado',
};

export function siguienteCelulaLabel(c: Celula): string | null {
  const i = ORDEN_CELULAS.indexOf(c);
  if (i < 0 || i >= ORDEN_CELULAS.length - 1) return null;
  return LABEL_CELULA[ORDEN_CELULAS[i + 1]];
}

/**
 * Etiqueta del próximo paso real: sub-paso si está dentro de una célula que los
 * tiene (Guarnición o Inyección), célula si no. null = no hay próximo (PT).
 */
export function siguientePasoLabel(
  celula: Celula,
  subPaso: SubPasoGuarnicion | null,
  subPasoInyeccion: SubPasoInyeccion | null = null,
): string | null {
  if (celula === 'GUARNICION' && subPaso) {
    const i = ORDEN_SUBPASOS.indexOf(subPaso);
    if (i < ORDEN_SUBPASOS.length - 1) return LABEL_SUBPASO[ORDEN_SUBPASOS[i + 1]];
    return LABEL_CELULA['ALMACEN']; // desde AMARRE
  }
  if (celula === 'INYECCION' && subPasoInyeccion) {
    const i = ORDEN_SUBPASOS_INYECCION.indexOf(subPasoInyeccion);
    if (i < ORDEN_SUBPASOS_INYECCION.length - 1)
      return LABEL_SUBPASO_INYECCION[ORDEN_SUBPASOS_INYECCION[i + 1]];
    return LABEL_CELULA['PT']; // desde IMPACTO
  }
  return siguienteCelulaLabel(celula);
}

/** Dónde está el par ahora mismo, con el detalle del sub-paso si lo tiene. */
export function pasoActualLabel(
  celula: Celula,
  subPaso: SubPasoGuarnicion | null,
  subPasoInyeccion: SubPasoInyeccion | null = null,
): string {
  if (celula === 'GUARNICION' && subPaso) return `${LABEL_CELULA[celula]} · ${LABEL_SUBPASO[subPaso]}`;
  if (celula === 'INYECCION' && subPasoInyeccion)
    return `${LABEL_CELULA[celula]} · ${LABEL_SUBPASO_INYECCION[subPasoInyeccion]}`;
  return LABEL_CELULA[celula];
}

export const LABEL_ESTADO_PAR: Record<EstadoPar, string> = {
  EN_PROCESO: 'en proceso',
  TERMINADO: 'terminado',
  CANCELADO: 'cancelado',
  DADO_DE_BAJA: 'dado de baja',
};

/**
 * Consumo real de materiales de una OF: lo que el BOM decía (teórico) contra lo
 * que el almacenista entregó de verdad. La diferencia positiva es lo que se
 * gastó de más.
 */
export interface ConsumoOfLinea {
  materialId: number;
  teorico: number;
  entregado: number;
  diferencia: number;
  materialCodigo: string | null;
  materialNombre: string | null;
  unidad: string | null;
}

export interface ConsumoOf {
  ofId: number;
  consecutivo: number;
  lineas: ConsumoOfLinea[];
}

// ───────────────────────── Estaciones del piloto (2026-09-09) ─────────────────────────

/** Punto de control donde se hace un pistolazo. Un dispositivo se amarra a una. */
export interface Estacion {
  codigo: string;
  nombre: string;
  orden: number;
  celula: Celula;
  subPaso: SubPasoGuarnicion | null;
  subPasoInyeccion: SubPasoInyeccion | null;
  activa: boolean;
}

/** Lo que devuelve un pistolazo: el par actualizado + a dónde entró y cuántos van hoy. */
export interface AvanceResultado {
  id: number;
  codigo: string;
  celulaActual: Celula;
  estado: EstadoPar;
  avance: {
    estacion: string;
    nombre: string;
    terminado: boolean;
    hoy: number;
    /** Grado con el que entró (SEGUNDA si este mismo escaneo la marcó). */
    calidad: CalidadPT;
    /** Solo cuando el escaneo trajo un daño ("algo pasó con este par"). */
    incidencia: { tipoDano: { codigo: string; nombre: string; clase: ClaseDano } } | null;
    /** Solo en una BAJA: el par que nace en Preparación para reponerlo. */
    parReposicion: { codigo: string; celulaActual: Celula } | null;
    /** El código era una etiqueta impresa por adelantado: el par nació con este pistolazo. */
    nacio?: boolean;
    /** Estaciones por las que pasó sin pistolazo: quedaron como inferidas. */
    saltadas?: { codigo: string; nombre: string }[];
    /** Ya estaba registrado con ese id de pistolazo (reintento de la cola sin internet). */
    repetido?: boolean;
  };
}

/** El daño que viaja con el pistolazo. */
export interface DanoEscaneo {
  tipoDanoId: number;
  descripcion?: string;
  /** Usuario y clave de quien firma (calidad para una segunda, gerente para una baja). */
  autorizacion?: { username: string; password: string };
}

/** Roles que firman una segunda (calidad) y una baja (gerente). Espejo del backend. */
export const ROLES_SEGUNDA = ['CALIDAD', 'GERENTE', 'ADMIN'];
export const ROLES_BAJA = ['GERENTE', 'ADMIN'];

/** Lo que va impreso en la etiqueta de la lengua. */
export interface ParNacido {
  id: number;
  codigo: string;
  talla: string;
  producto: string;
  productoCodigo: string;
  referencia: string;
  marca: string;
  linea: string;
  of: number;
}

/** Etiquetas de la lengua impresas por adelantado: el código existe, el par todavía no. */
export interface EtiquetasReservadas {
  etiquetas: ParNacido[];
}

export interface NacerResultado {
  estacion: Estacion;
  hoy: number;
  pares: ParNacido[];
}

/** TV de planta: entradas de hoy por estación contra la meta del día. */
export interface HoyEstacion {
  codigo: string;
  nombre: string;
  celula: Celula;
  hoy: number;
  ultimaHora: number;
  /** De los de hoy, cuántos pasaron sin pistolazo: la estación que se está saltando. */
  inferidos?: number;
  meta: number;
}

/** Resultado de mover o cerrar pares en lote: cada par se resuelve por su cuenta. */
export interface LoteResultado {
  movidos?: string[];
  cerrados?: string[];
  rechazados: { codigo: string; motivo: string }[];
}

export interface HoyPlanta {
  fecha: string;
  actualizado: string;
  estaciones: HoyEstacion[];
}

/** Producción de un día por estación: pares distintos que entraron. */
export interface ProductionDaySize {
  sizeId: number;
  size: number;
  pairs: number;
  inferred: number;
}
export interface ProductionDayOrder {
  ofId: number;
  ofNumber: number;
  productId: number;
  product: string;
  pairs: number;
  inferred: number;
  sizes: ProductionDaySize[];
}
export interface ProductionDayStation {
  code: string;
  name: string;
  active: boolean;
  /** Incluye los inferidos. */
  pairs: number;
  /** De esos, los que entraron sin pistolazo. */
  inferred: number;
  firstAt: string | null;
  lastAt: string | null;
  orders: ProductionDayOrder[];
}
export interface ProductionByDay {
  date: string;
  /** Hoy en Bogotá según el servidor. */
  today: string;
  updatedAt: string;
  stations: ProductionDayStation[];
}

/** Tablero por órdenes: una fila por OF viva, una columna por estación activa. */
export interface OrdenTablero {
  id: number;
  consecutivo: number;
  estado: EstadoOF;
  fecha: string;
  op: number | null;
  oc: number | null;
  cliente: string | null;
  linea: string | null;
  productos: string[];
  programado: number;
  nacidos: number;
  terminados: number;
  /** Pares que ya pasaron por cada estación activa (código → cantidad). */
  porEstacion: Record<string, number | undefined>;
  programa: ProgramaOfLinea[];
}
export interface TableroOrdenes {
  estaciones: Estacion[];
  ordenes: OrdenTablero[];
}
