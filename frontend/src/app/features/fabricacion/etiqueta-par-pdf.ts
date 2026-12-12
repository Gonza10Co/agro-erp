import type { jsPDF as JsPdf } from 'jspdf';
import { ParNacido, ParDetalle } from '../../core/api/models/fabricacion.models';

/**
 * Etiquetas del piloto (2026-09-09), pensadas para impresora de etiquetas con
 * guillotina: una etiqueta por página, no la hoja carta troquelada de of-etiquetas.
 *
 *  - Etiqueta de la LENGUA (30×20 mm; era de 50×30, Valen la pidió más pequeña
 *    el 2026-10-07 y quedó en 40×25; el 2026-11-17 bajó a 30×20 porque el rollo
 *    de la TSC TTP-247 mide 3 cm de ancho, continuo, y la de 4 cm salía girada y
 *    reducida): nace con el par en Preparación. Solo QR
 *    (Mauricio: "de aquí en adelante solo QR, por facilidad"), talla grande para
 *    que se lea a un metro, código y referencia/marca.
 *  - Sticker de la CAJA (60×30 mm; era 60×40 y el proveedor de rollos no lo maneja,
 *    Valen, 2026-11-25): sale al terminar el par en PT. Reemplaza los
 *    sellos de talla/referencia/color y lleva la fecha de empaque (trazabilidad).
 *
 * jsPDF y qrcode se importan dinámicamente: solo se descargan al primer uso.
 */

const TINTA: [number, number, number] = [20, 20, 20];

export const ETIQUETA_LENGUA = { ancho: 30, alto: 20 } as const;
export const STICKER_CAJA = { ancho: 60, alto: 30 } as const;

async function libs() {
  const [{ jsPDF }, qr] = await Promise.all([import('jspdf'), import('qrcode')]);
  return { jsPDF, toDataURL: toDataURLDe(qr) };
}

type ModuloQr = { toDataURL?: unknown; default?: { toDataURL?: unknown } };

/**
 * qrcode es CommonJS: en el build de producción su chunk solo exporta `default`
 * y el `toDataURL` nombrado llega undefined ("r is not a function", 2026-10-05).
 * En dev y en los tests sí llega nombrado, por eso se aceptan las dos formas.
 */
export function toDataURLDe(mod: unknown): (texto: string, opciones?: object) => Promise<string> {
  const m = mod as ModuloQr;
  const fn = typeof m.toDataURL === 'function' ? m.toDataURL : m.default?.toDataURL;
  if (typeof fn !== 'function') throw new Error('no se pudo cargar el generador de QR');
  return fn as (texto: string, opciones?: object) => Promise<string>;
}

/**
 * Baja el generador de PDF apenas abre la pantalla, no al imprimir: esos archivos
 * llevan hash y un deploy los reemplaza, así que una pestaña abierta desde antes
 * pedía uno que ya no existía y la etiqueta no salía (pasó el 2026-09-28).
 */
export function precargarGeneradorEtiquetas(): void {
  libs().catch(() => { /* si falla aquí, la impresión lo reporta con su mensaje */ });
}

/** Mensaje para la persona cuando una etiqueta no se pudo generar. */
export function motivoFalloEtiqueta(e: unknown, que = 'generar el PDF'): string {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /dynamically imported module|Loading chunk|Failed to fetch|import/i.test(msg)
    ? 'El sistema se actualizó mientras la pantalla estaba abierta: recarga la página (F5) y vuelve a imprimir.'
    : `No se pudo ${que} (${msg || 'error desconocido'}).`;
}

/** Una etiqueta de lengua por par, en un solo PDF (una página por etiqueta). */
export async function descargarEtiquetasLengua(pares: ParNacido[]): Promise<void> {
  if (pares.length === 0) return;
  const doc = await pdfEtiquetasLengua(pares);
  doc.save(nombrePdfLenguas(pares));
}

/** `etiquetas-OF19-T39-32.pdf`: la talla va en el nombre cuando la tanda es de una sola. */
export function nombrePdfLenguas(pares: ParNacido[]): string {
  if (pares.length === 1) return `etiqueta-${pares[0].codigo}.pdf`;
  const tallas = new Set(pares.map((p) => p.talla));
  const talla = tallas.size === 1 ? `-T${pares[0].talla}` : '';
  return `etiquetas-OF${pares[0].of}${talla}-${pares.length}.pdf`;
}

/** Arma el PDF de las lenguas (30×20 mm, una por página) sin bajarlo. */
export async function pdfEtiquetasLengua(pares: ParNacido[]) {
  const { jsPDF, toDataURL } = await libs();
  const { ancho, alto } = ETIQUETA_LENGUA;
  const doc = new jsPDF({ unit: 'mm', format: [ancho, alto], orientation: 'landscape' });
  const qrs = await Promise.all(
    pares.map((p) => toDataURL(p.codigo, { margin: 0, width: 300, errorCorrectionLevel: 'M' })),
  );

  pares.forEach((p, i) => {
    if (i > 0) doc.addPage([ancho, alto], 'landscape');
    // QR a la izquierda, casi toda la altura: lo lee la cámara del celular torcido y arrugado.
    doc.addImage(qrs[i], 'PNG', 1.5, 1.5, 17, 17);

    doc.setTextColor(...TINTA);
    const centro = 24.5; // columna de datos, a la derecha del QR (de 19,5 a 29,5 mm)
    const anchoColumna = 10;
    // La talla es lo que el operario busca a un metro: gigante.
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.text(p.talla, centro, 8.5, { align: 'center' });
    doc.setFontSize(4.5);
    doc.setFont('helvetica', 'normal');
    doc.text('TALLA', centro, 11, { align: 'center' });

    // El código crece con la OF (OF2-0001, OF120-0001): se achica hasta caber.
    doc.setFont('courier', 'bold');
    ajustarFuente(doc, p.codigo, anchoColumna, 6, 3.5);
    doc.text(p.codigo, centro, 14.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    lineasDetalle(doc, [p.referencia, p.marca].filter(Boolean).join(' · '), anchoColumna)
      .forEach((linea, n, todas) => doc.text(linea, centro, todas.length > 1 ? 17.1 + n * 1.7 : 18, { align: 'center' }));
  });

  return doc;
}

/**
 * Referencia y marca al pie de la lengua. Un nombre largo ("105 · MILITAR MULTINAL") no
 * cabe en un renglón de 10 mm: antes se cortaba en "105 ·" y el nombre no salía (Valen,
 * 9-dic). Ahora va en hasta dos renglones y, si ni así, se achica la letra.
 */
export function lineasDetalle(
  doc: { setFontSize(n: number): unknown; splitTextToSize(t: string, w: number): string[] },
  detalle: string, ancho: number,
): string[] {
  if (!detalle) return [];
  let tam = 4.5;
  doc.setFontSize(tam);
  let lineas = doc.splitTextToSize(detalle, ancho);
  while (lineas.length > 2 && tam > 3) {
    tam -= 0.25;
    doc.setFontSize(tam);
    lineas = doc.splitTextToSize(detalle, ancho);
  }
  return lineas.slice(0, 2);
}

/** Baja la fuente desde `max` hasta que el texto quepa en `ancho` mm (sin pasar de `min`). */
function ajustarFuente(
  doc: { setFontSize(n: number): unknown; getTextWidth(t: string): number },
  texto: string, ancho: number, max: number, min: number,
): void {
  let tam = max;
  doc.setFontSize(tam);
  while (tam > min && doc.getTextWidth(texto) > ancho) {
    tam -= 0.25;
    doc.setFontSize(tam);
  }
}

/**
 * Un par ya existente con la forma que espera la etiqueta de la lengua: es la
 * REIMPRESIÓN (la etiqueta se despegó o se dañó), no un nacimiento — por eso
 * sale de un par que se busca por código, de a uno.
 */
export function datosLenguaDePar(p: ParDetalle): ParNacido {
  return {
    id: p.id,
    codigo: p.codigo,
    talla: String(p.talla?.valor ?? ''),
    producto: p.productoConfigurado?.nombreComercial ?? '',
    productoCodigo: p.productoConfigurado?.codigo ?? '',
    referencia: p.productoConfigurado?.referencia?.codigo ?? '',
    marca: p.productoConfigurado?.marca?.nombre ?? '',
    linea: p.linea?.nombre ?? '',
    of: p.of?.consecutivo ?? 0,
  };
}

/**
 * Lo que el nombre del producto agrega a referencia y marca ("Con puntera"): sin el
 * nombre de la referencia (primer tramo) ni la marca, que ya van en el renglón de arriba.
 */
export function detalleProducto(producto: string, marca: string): string {
  const tramos = producto.split('·').map((t) => t.trim()).filter(Boolean);
  const m = marca.trim().toUpperCase();
  return tramos.slice(tramos.length > 1 ? 1 : 0).filter((t) => t.toUpperCase() !== m).join(' · ');
}

/** Lo que va en el sticker de la caja. */
export interface DatosCaja {
  codigo: string;
  talla: string;
  referencia: string;
  producto: string;
  marca: string;
  color: string;
  cliente: string;
  /** Una SEGUNDA se imprime marcada y sin cliente: ya no va al pedido, va a saldos. */
  calidad: 'PRIMERA' | 'SEGUNDA';
  /** Día de empaque. NULL en la bodega que ya existía: no se sabe y no se inventa. */
  fecha: Date | null;
}

/**
 * NIT de la propia fábrica. Gabriel (vía JP, 1-dic): muchas cajas las venden otras
 * empresas y no deben mostrar quién las fabricó. Un pedido para stock (o a nombre de la
 * fábrica) sale sin cliente en el sticker; los de un distribuidor conservan su nombre.
 */
export const NITS_FABRICA: readonly string[] = ['900735112'];

export function esDeLaFabrica(p: ParDetalle): boolean {
  const oc = p.of?.op?.oc;
  if (!oc) return false;
  const nit = (oc.cliente?.nit ?? '').replace(/\D/g, '');
  return !!oc.paraStock || (!!nit && NITS_FABRICA.some((f) => nit.startsWith(f)));
}

/**
 * Color de la bota para el sticker (David vía Valen, 1-dic): la opción COLOR del
 * configurador si existe; si no, el que trae el nombre del producto ("ALPACA CAFÉ",
 * "SUELA AZUL"); y si el nombre no dice color, NEGRO, que es la mayoría.
 */
// \b de JS no entiende tildes ("CAFÉ" + espacio no es frontera): se delimita a mano.
const palabra = (raiz: string) => new RegExp(`(^|[^A-ZÁÉÍÓÚÑ])${raiz}($|[^A-ZÁÉÍÓÚÑ])`);
const COLORES_EN_NOMBRE: readonly [RegExp, string][] = [
  [palabra('CAF[EÉ]'), 'CAFÉ'],
  [palabra('AZUL'), 'AZUL'],
  [palabra('GRIS'), 'GRIS'],
  [palabra('MIEL'), 'MIEL'],
  [palabra('BLANC[OA]'), 'BLANCO'],
  [palabra('NEGR[OA]'), 'NEGRO'],
];

/** Lo único del par que necesita el sticker de la caja. */
export type BoxLabelSource = Pick<ParDetalle, 'codigo' | 'talla' | 'calidad' | 'productoConfigurado'>;

export function colorDePar(p: Pick<ParDetalle, 'productoConfigurado'>): string {
  const opcion = p.productoConfigurado?.opciones?.find((o) => o.opcion.grupoOpcion.codigo === 'COLOR')?.opcion.nombre;
  if (opcion) return opcion;
  const nombre = (p.productoConfigurado?.nombreComercial ?? '').toUpperCase();
  return COLORES_EN_NOMBRE.find(([re]) => re.test(nombre))?.[1] ?? 'NEGRO';
}

export function datosCajaDePar(p: BoxLabelSource, fecha: Date | null = new Date()): DatosCaja {
  return {
    codigo: p.codigo,
    talla: String(p.talla?.valor ?? ''),
    referencia: p.productoConfigurado?.referencia?.codigo ?? '',
    producto: p.productoConfigurado?.nombreComercial ?? '',
    marca: p.productoConfigurado?.marca?.nombre ?? '',
    // El color es una opción del configurador, no un campo del producto.
    color: colorDePar(p),
    // ⚠️ Asunción hasta que JP/Mauricio respondan (plan 2026-09-11, pregunta 2):
    // una segunda no lleva marquilla ni va al cliente del pedido, así que el
    // sticker sale sin cliente y con la marca SEGUNDA bien visible.
    // Sin cliente en ningún sticker (JP, 1-dic): las cajas las revenden distribuidores y
    // no deben delatar al fabricante ni a quién se despachó. Queda en el sistema por el QR.
    cliente: '',
    calidad: p.calidad === 'SEGUNDA' ? 'SEGUNDA' : 'PRIMERA',
    fecha,
  };
}

/**
 * Sticker de la caja: reemplaza los sellos a mano de talla / referencia / color.
 * El orden lo pidió Mauricio (2026-09-11): lo que el almacenista busca primero es
 * la TALLA y el COLOR, y el nombre del cliente es lo que le dice a quién despachar.
 */
export async function descargarStickerCaja(d: DatosCaja): Promise<void> {
  (await boxLabelPdf(d)).save(nombreStickerCaja(d));
}

const nombreStickerCaja = (d: DatosCaja) => `caja-${d.codigo}.pdf`;

/**
 * Cómo salió el sticker: a la impresora; bajado en PDF porque la impresión falló;
 * o ninguna de las dos (falló y se pidió no bajar, para no inundar de descargas).
 */
export type ResultadoImpresion =
  | { via: 'impresora' }
  | { via: 'descarga'; motivo: string }
  | { via: 'ninguna'; motivo: string };

/**
 * Sticker de la caja directo a la impresora, sin bajar el PDF (Valen, 2026-12-01:
 * bajarlo, abrirlo e imprimirlo les quitaba tiempo en PT). Con Chrome abierto con
 * `--kiosk-printing` sale sin diálogo en la impresora predeterminada; sin el flag
 * abre el diálogo de impresión. Si la impresión falla, baja el PDF como antes
 * (salvo `bajarSiFalla: false`) y devuelve el motivo; solo lanza si ni el PDF se
 * pudo armar.
 */
export async function printBoxLabel(
  d: DatosCaja,
  deps: {
    imprimir?: (pdf: Blob) => Promise<void>;
    bajar?: (doc: { save(n: string): unknown }, nombre: string) => void;
    bajarSiFalla?: boolean;
  } = {},
): Promise<ResultadoImpresion> {
  const { imprimir = printPdfBlob, bajar = (doc, nombre) => doc.save(nombre), bajarSiFalla = true } = deps;
  const doc = await boxLabelPdf(d);
  try {
    await imprimir(doc.output('blob'));
    return { via: 'impresora' };
  } catch (e) {
    const motivo = motivoFalloEtiqueta(e, 'mandar a la impresora');
    if (!bajarSiFalla) return { via: 'ninguna', motivo };
    bajar(doc, nombreStickerCaja(d));
    return { via: 'descarga', motivo };
  }
}

/** Si el PDF no llega a print() en este tiempo, se da por fallida la impresión. */
export const ESPERA_CARGA_IMPRESION_MS = 10_000;
/** Respiro tras el load: el visor de PDF de Chrome termina de montarse después del evento. */
export const RESPIRO_VISOR_MS = 250;
/** Tiempo que el iframe sigue vivo tras mandar a imprimir: el trabajo ya está en la cola de Windows. */
export const VIDA_IFRAME_MS = 60_000;
/** Tope de iframes YA IMPRESOS vivos a la vez: en una jornada de 1.200 pares no se acumulan. */
export const MAX_IFRAMES_IMPRESION = 3;

/** Limpieza de cada iframe que ya llamó a print(), del más viejo al más nuevo. */
const impresos: Array<() => void> = [];
/** Iframes vivos (impresos + el que está cargando), para los tests y la consola. */
let vivos = 0;
export const iframesImpresionVivos = () => vivos;

/**
 * Las impresiones van en fila: el siguiente iframe se crea cuando el anterior ya
 * llamó a print() (o falló). Así el tope nunca desaloja uno que no ha impreso.
 */
let turno: Promise<unknown> = Promise.resolve();

type MarcoImpresion = Pick<HTMLIFrameElement, 'setAttribute' | 'remove'> & {
  style: { cssText: string };
  src: string;
  tabIndex: number;
  onload: ((ev?: unknown) => unknown) | null;
  onerror: ((ev?: unknown) => unknown) | null;
  readonly contentWindow: { print(): void } | null;
};
type DocImpresion = { createElement(tag: 'iframe'): MarcoImpresion; body: { appendChild(n: MarcoImpresion): unknown } };

/**
 * Manda un PDF a imprimir desde un iframe fuera de pantalla con su blob URL. El
 * iframe se quita y la URL se revoca al minuto (o antes, si hay más de
 * MAX_IFRAMES_IMPRESION impresos vivos: se va el más viejo). La promesa siempre
 * termina: resuelve al llamar a print() y rechaza si no se llegó a llamar.
 */
export function printPdfBlob(pdf: Blob, doc: DocImpresion = document as unknown as DocImpresion): Promise<void> {
  const mio = turno.then(() => imprimirUno(pdf, doc));
  turno = mio.catch(() => undefined);
  return mio;
}

function imprimirUno(pdf: Blob, doc: DocImpresion): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(pdf);
    const marco = doc.createElement('iframe');
    marco.setAttribute('aria-hidden', 'true');
    marco.tabIndex = -1;
    // Tamaño real del sticker, fuera de pantalla: con 0x0 u opacity 0 Chrome puede imprimir en blanco.
    marco.style.cssText = 'position:fixed;left:-10000px;top:0;width:60mm;height:30mm;border:0;pointer-events:none';
    vivos++;

    let reloj: ReturnType<typeof setTimeout> | undefined;
    let impreso = false;
    let limpio = false;
    const limpiar = (motivo?: Error) => {
      if (limpio) return;
      limpio = true;
      vivos--;
      clearTimeout(reloj);
      marco.onload = marco.onerror = null;
      marco.remove();
      URL.revokeObjectURL(url);
      const i = impresos.indexOf(limpiarImpreso);
      if (i >= 0) impresos.splice(i, 1);
      // Nunca se queda colgada: si no alcanzó a imprimir, la promesa falla con su motivo.
      if (!impreso) reject(motivo ?? new Error('la impresión se canceló'));
    };
    const limpiarImpreso = () => limpiar();

    reloj = setTimeout(() => limpiar(new Error('la impresión no arrancó')), ESPERA_CARGA_IMPRESION_MS);
    marco.onerror = () => limpiar(new Error('no se pudo cargar el PDF para imprimir'));
    marco.onload = () => {
      clearTimeout(reloj);
      reloj = setTimeout(() => {
        try {
          const w = marco.contentWindow;
          if (!w) throw new Error('el navegador no dejó imprimir');
          // Sin focus(): el foco tiene que quedarse en el campo de la pistola.
          w.print();
        } catch (e) {
          limpiar(e instanceof Error ? e : new Error(String(e)));
          return;
        }
        impreso = true;
        reloj = setTimeout(limpiarImpreso, VIDA_IFRAME_MS);
        impresos.push(limpiarImpreso);
        while (impresos.length > MAX_IFRAMES_IMPRESION) impresos[0]();
        resolve();
      }, RESPIRO_VISOR_MS);
    };
    marco.src = url;
    doc.body.appendChild(marco);
  });
}

/**
 * Una tanda de stickers de caja en un solo trabajo de impresión, uno por página (conteo de
 * bodega). Si la impresora falla baja el PDF: los códigos ya existen y no se deben perder.
 */
export async function printBoxLabels(
  ds: DatosCaja[],
  deps: { imprimir?: (pdf: Blob) => Promise<void>; bajar?: (doc: { save(n: string): unknown }, nombre: string) => void } = {},
): Promise<ResultadoImpresion> {
  const { imprimir = printPdfBlob, bajar = (doc, nombre) => doc.save(nombre) } = deps;
  const doc = await boxLabelsPdf(ds);
  try {
    await imprimir(doc.output('blob'));
    return { via: 'impresora' };
  } catch (e) {
    bajar(doc, `cajas-${ds[0].codigo}-a-${ds[ds.length - 1].codigo}.pdf`);
    return { via: 'descarga', motivo: motivoFalloEtiqueta(e, 'mandar a la impresora') };
  }
}

/** El PDF del sticker de la caja, sin bajarlo. */
export const boxLabelPdf = (d: DatosCaja) => boxLabelsPdf([d]);

/** Varios stickers de caja en un PDF, uno por página. */
export async function boxLabelsPdf(ds: DatosCaja[]) {
  const { jsPDF, toDataURL } = await libs();
  const { ancho, alto } = STICKER_CAJA;
  const doc = new jsPDF({ unit: 'mm', format: [ancho, alto], orientation: 'landscape' });
  for (const [i, d] of ds.entries()) {
    if (i > 0) doc.addPage([ancho, alto], 'landscape');
    drawBoxLabel(doc, d, await toDataURL(d.codigo, { margin: 0, width: 300, errorCorrectionLevel: 'M' }));
  }
  return doc;
}

function drawBoxLabel(doc: JsPdf, d: DatosCaja, qr: string): void {
  const { ancho } = STICKER_CAJA;

  /** Texto centrado en una línea: se achica hasta caber y, si ni así, se corta. */
  const line = (text: string, x: number, y: number, maxWidth: number, size: number, min: number): void => {
    let s = size;
    doc.setFontSize(s);
    while (s > min && doc.getTextWidth(text) > maxWidth) doc.setFontSize((s -= 0.5));
    let out = text;
    while (out.length > 1 && doc.getTextWidth(out) > maxWidth) out = out.slice(0, -1).trimEnd();
    doc.text(out, x, y, { align: 'center' });
  };

  doc.addImage(qr, 'PNG', 2.5, 2.5, 17, 17);
  doc.setTextColor(...TINTA);

  // A la derecha del QR (x 22 a 58): talla y color, lo que se lee a un metro.
  const sizeX = d.color ? 30.5 : 40;
  doc.setFont('helvetica', 'bold');
  line(d.talla, sizeX, 10.2, 16, 26, 14);
  doc.setFont('helvetica', 'normal');
  line('TALLA', sizeX, 12.8, 16, 5.5, 5.5);
  if (d.color) {
    doc.setFont('helvetica', 'bold');
    line(d.color.toUpperCase(), 48.5, 8.6, 18.5, 11, 6);
  }
  doc.setFont('helvetica', 'bold');
  // Igual que la lengua: referencia · marca. El nombre del producto repetía la referencia
  // ("ALPACA · SUPROKOM") y en empaque parecía otra marca (JP, 12-dic).
  line([d.referencia, d.marca || d.producto].filter(Boolean).join(' · '), 40, 16.6, 35.5, 8, 5.5);
  doc.setFont('helvetica', 'normal');
  const detalle = detalleProducto(d.producto, d.marca);
  if (detalle) line(detalle, 40, 19.4, 35.5, 6.5, 5);

  // Una SEGUNDA lleva la marca donde iría el cliente: es lo que el almacenista
  // tiene que ver antes de ponerla en la estantería de primeras.
  if (d.calidad === 'SEGUNDA') {
    doc.setFillColor(...TINTA);
    doc.rect(4, 21, ancho - 8, 4.2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    line('SEGUNDA', ancho / 2, 24.1, ancho - 10, 8.5, 8.5);
    doc.setTextColor(...TINTA);
  }

  // El cliente, separado por una línea: es el dato del despacho, no del producto.
  if (d.cliente) {
    doc.setDrawColor(170, 170, 170);
    doc.setLineWidth(0.2);
    doc.line(4, 21, ancho - 4, 21);
    doc.setFont('helvetica', 'bold');
    line(d.cliente, ancho / 2, 24.3, 54, 8, 5.5);
  }

  const f = d.fecha;
  const fecha = f && `${String(f.getDate()).padStart(2, '0')}/${String(f.getMonth() + 1).padStart(2, '0')}/${f.getFullYear()}`;
  // Todo en Arial (Helvetica) y en negrilla: en la térmica, la letra delgada de 6 pt
  // salía borrosa (Valen, 28-nov y 1-dic). La fecha se queda visible (Mauricio, 30-nov).
  doc.setFont('helvetica', 'bold');
  line(fecha ? `${d.codigo}  ·  empacado ${fecha}` : d.codigo, ancho / 2, 27.9, 55, 7, 5.5);
}
