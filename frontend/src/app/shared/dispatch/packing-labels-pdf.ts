import { PackingList } from '../../core/api/models/pedidos.models';
import { BultoRotulo, bultosParaRotulos, tallasDe } from './packing-list';
import { drawLogo, logoHeight } from './company-logo';

/**
 * Rótulos de los bultos del despacho (JP, 2026-12-04), con el formato que logística
 * hacía por combinación de correspondencia en Word:
 *  - BOLSA: media hoja carta (dos por página apaisada). Remitente, destinatario,
 *    referencia, número de bolsa y los pares por talla, con el logo de marca de agua.
 *  - CAJA: una hoja carta apaisada. Membrete y los datos del destinatario.
 * El rótulo de Calzatodo (con el QR de ellos) va aparte: necesita los códigos EAN.
 *
 * jsPDF se importa dinámicamente: solo se descarga al primer uso.
 */

export const REMITENTE = {
  nombre: 'BOTAS AGROINDUSTRIAL S.A.S',
  nit: '9007351126',
  direccion: 'CRA 48 SUR # 92-15 VIA PICALEÑA',
  ciudad: 'IBAGUE - TOLIMA',
  telefonos: '316 482 4615 - 310 256 4619 - 608 516 2784',
  correo: 'botasagroindustrial@hotmail.com',
} as const;

const CARTA = { ancho: 279.4, alto: 215.9 } as const;
const TINTA: [number, number, number] = [20, 20, 20];
/** Gris de la marca de agua: se ve el logo y las tallas se leen encima. */
const WATERMARK: [number, number, number] = [218, 218, 218];

/** La dirección, salvo que solo repita la ciudad (OC con "ibague" como dirección). */
function addressOf(pl: PackingList): string | null {
  const plain = (t?: string | null) => (t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  const address = pl.destino.direccion;
  return address && plain(address) !== plain(pl.destino.ciudad) ? address : null;
}

/** Raya para llenar a mano lo que falta en el rótulo. */
const PARA_LLENAR = '____________________';

/**
 * Lo que le falta al destinatario para que el rótulo sirva (JP, 11-dic: rótulo incompleto).
 * Vacío = completo. La dirección que solo repite la ciudad cuenta como faltante.
 */
export function faltantesRotulo(pl: PackingList): ('ciudad' | 'dirección')[] {
  const faltan: ('ciudad' | 'dirección')[] = [];
  if (!(pl.destino.ciudad ?? '').trim()) faltan.push('ciudad');
  if (!addressOf(pl)) faltan.push('dirección');
  return faltan;
}

/** Aviso para la pantalla: qué falta y dónde se corrige. null si está completo. */
export function avisoRotuloIncompleto(pl: PackingList): string | null {
  const faltan = faltantesRotulo(pl);
  if (!faltan.length) return null;
  return `Rótulos del DSP-${pl.consecutivo} sin ${faltan.join(' ni ')}: salen con una raya para llenar a mano. ` +
    `Para corregirlo, edita "Entrega en" en el pedido OC-${pl.ocConsecutivo} y vuelve a bajarlos.`;
}

export function nombrePdfRotulos(pl: PackingList): string {
  return `rotulos DSP-${pl.consecutivo} ${pl.cliente.nombre.replace(/[\\/:*?"<>|]/g, ' ').trim()}.pdf`;
}

export async function descargarRotulos(pl: PackingList): Promise<void> {
  (await pdfRotulos(pl)).save(nombrePdfRotulos(pl));
}

export async function pdfRotulos(pl: PackingList) {
  const { jsPDF } = await import('jspdf');
  const bultos = bultosParaRotulos(pl);
  if (!bultos.length) throw new Error('este despacho no se armó por bultos');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
  doc.setTextColor(...TINTA);
  doc.setDrawColor(...TINTA);
  const tallas = tallasDe(pl.rows);
  const bolsas = bultos.filter((b) => b.type === 'BAG');
  const cajas = bultos.filter((b) => b.type === 'BOX');
  // El número es el del bulto dentro del despacho (bolsas y cajas comparten la cuenta): "2 de 5".
  let primera = true;
  const nuevaPagina = () => { if (!primera) doc.addPage('letter', 'landscape'); primera = false; };

  bolsas.forEach((b, i) => {
    if (i % 2 === 0) nuevaPagina();
    rotuloBolsa(doc, pl, b, bultos.length, tallas, (i % 2) * (CARTA.ancho / 2));
  });
  for (const c of cajas) {
    nuevaPagina();
    rotuloCaja(doc, pl, c, bultos.length);
  }
  return doc;
}

type Doc = InstanceType<typeof import('jspdf').jsPDF>;

function rotuloBolsa(doc: Doc, pl: PackingList, b: BultoRotulo, total: number, tallas: number[], x0: number): void {
  const ancho = CARTA.ancho / 2;
  const m = 10;
  const cx = x0 + ancho / 2;
  const wm = ancho - 2 * m;
  drawLogo(doc, x0 + m, 190 - logoHeight(wm), wm, WATERMARK);
  let y = 16;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
  doc.text('REMITENTE', x0 + m, y);
  doc.line(x0 + m, y + 0.8, x0 + m + doc.getTextWidth('REMITENTE'), y + 0.8);
  y += 6; doc.text(REMITENTE.nombre, x0 + m, y);
  doc.setFont('helvetica', 'normal');
  y += 6; doc.text(`DIR: ${REMITENTE.direccion}`, x0 + m, y);
  y += 6; doc.text(`TEL: ${REMITENTE.telefonos}`, x0 + m, y, { maxWidth: ancho - 2 * m });
  y += 6; doc.text(REMITENTE.ciudad, x0 + m, y);

  y += 14; doc.setFont('helvetica', 'bolditalic'); doc.setFontSize(13);
  doc.text('DELICADO', cx, y, { align: 'center' });

  y += 22; doc.setFontSize(18);
  const cliente = doc.splitTextToSize(pl.cliente.nombre.toUpperCase(), ancho - 2 * m) as string[];
  doc.text(cliente, cx, y, { align: 'center' });
  y += 8 * cliente.length + 8;
  const ciudad = (pl.destino.ciudad ?? '').trim().toUpperCase();
  if (ciudad) {
    doc.text(ciudad, cx, y, { align: 'center' });
    const w = doc.getTextWidth(ciudad);
    doc.line(cx - w / 2, y + 1, cx + w / 2, y + 1);
  } else {
    // Sin ciudad: queda marcada la raya para llenarla a mano.
    doc.setFontSize(12);
    doc.text(`CIUDAD: ${PARA_LLENAR}`, cx, y, { align: 'center' });
  }
  const address = addressOf(pl);
  y += 8; doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(address ?? `DIRECCION: ${PARA_LLENAR}`, cx, y, { align: 'center', maxWidth: ancho - 2 * m });

  // Referencia y número de bolsa.
  const tx = x0 + m, tw = ancho - 2 * m, c1 = 42, fila = 24;
  let ty = 118;
  doc.setLineWidth(0.3);
  doc.rect(tx, ty, tw, fila * 2); doc.line(tx, ty + fila, tx + tw, ty + fila); doc.line(tx + c1, ty, tx + c1, ty + fila * 2);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text('REFERENCIA', tx + c1 / 2, ty + fila / 2 + 1.5, { align: 'center' });
  doc.text('BOLSA #', tx + c1 / 2, ty + fila * 1.5 + 1.5, { align: 'center' });
  const ref = doc.splitTextToSize(b.referencia.toUpperCase(), tw - c1 - 6) as string[];
  doc.setFontSize(ref.length > 1 || b.referencia.length > 16 ? 14 : 22);
  doc.text(ref.slice(0, 3), tx + c1 + (tw - c1) / 2, ty + fila / 2 + 2 - (Math.min(ref.length, 3) - 1) * 3, { align: 'center' });
  doc.setFontSize(22);
  doc.text(`${b.number} de ${total}`, tx + c1 + (tw - c1) / 2, ty + fila * 1.5 + 3, { align: 'center' });

  // Pares por talla.
  ty += fila * 2 + 6;
  const cw = tw / tallas.length, ch = 11;
  doc.rect(tx, ty, tw, ch * 2); doc.line(tx, ty + ch, tx + tw, ty + ch);
  tallas.forEach((t, i) => {
    if (i > 0) doc.line(tx + cw * i, ty, tx + cw * i, ty + ch * 2);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(String(t), tx + cw * i + cw / 2, ty + ch / 2 + 1.5, { align: 'center' });
    const n = b.sizes[t];
    if (n) { doc.setFontSize(13); doc.text(String(n), tx + cw * i + cw / 2, ty + ch * 1.5 + 1.8, { align: 'center' }); }
  });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text(`${b.total} pares · DSP-${pl.consecutivo}`, tx + tw, ty + ch * 2 + 6, { align: 'right' });
}

function rotuloCaja(doc: Doc, pl: PackingList, c: BultoRotulo, total: number): void {
  const m = 18;
  const logo = 42;
  const tx = m + logo + 8;
  drawLogo(doc, m, 14, logo, TINTA);
  let y = 23;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  doc.text(REMITENTE.nombre, tx, y);
  y += 8; doc.text(`NIT: ${REMITENTE.nit}`, tx, y);
  y += 8; doc.text(`${REMITENTE.direccion} ${REMITENTE.ciudad}`, tx, y);
  doc.setFontSize(13);
  y += 8; doc.text(REMITENTE.telefonos, tx, y);
  y += 7; doc.text(REMITENTE.correo, tx, y);

  doc.setFontSize(24);
  // obligatorio: si falta, sale la raya para llenarlo a mano en vez de desaparecer.
  const campo = (etiqueta: string, valor: string | null | undefined, obligatorio = false) => {
    const texto = (valor ?? '').trim() || (obligatorio ? PARA_LLENAR : '');
    if (!texto) return;
    const lineas = doc.splitTextToSize(`${etiqueta}: ${texto}`.toUpperCase(), CARTA.ancho - 2 * m) as string[];
    y += 15; doc.text(lineas, m, y);
    y += 11 * (lineas.length - 1);
  };
  y += 6;
  campo('PARA', pl.cliente.nombre);
  campo('NIT', pl.cliente.nit);
  campo('CIUDAD', pl.destino.ciudad, true);
  campo('TELEFONO', pl.destino.telefono);
  campo('DIRECCION', addressOf(pl), true);

  doc.setFont('helvetica', 'bolditalic'); doc.setFontSize(28);
  const yc = Math.max(y + 24, CARTA.alto - 34);
  doc.text('CONTIENE: CALZADO', m, yc);
  doc.line(m, yc + 1.5, m + doc.getTextWidth('CONTIENE: CALZADO'), yc + 1.5);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  doc.text(`CAJA ${c.number} de ${total} · ${c.total} pares · DSP-${pl.consecutivo}`, CARTA.ancho - m, yc, { align: 'right' });
}
