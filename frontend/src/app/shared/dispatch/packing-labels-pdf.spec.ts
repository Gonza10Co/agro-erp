import { PackingList } from '../../core/api/models/pedidos.models';
import { avisoRotuloIncompleto, faltantesRotulo, nombrePdfRotulos, pdfRotulos } from './packing-labels-pdf';

const fila = (over: any) => ({ package: 1, type: 'BAG', producto: 'FORTIA', referencia: 'FORTIA', marca: 'FORTIA', calidad: 'PRIMERA', sizes: { 41: 20 }, total: 20, ...over });
const pl = (rows: any[]): PackingList => ({
  id: 9, consecutivo: 12, fecha: '2026-12-04T16:00:00.000Z', deliveryNumber: 1, opConsecutivo: 70, ocConsecutivo: 72, ocCliente: null,
  cliente: { nombre: 'Full Servy del Valle S.A.S', nit: '900922195-9' },
  destino: { sede: 'Principal', ciudad: 'Valledupar', direccion: 'Cra 5 # 9D - 08', telefono: '3008372612' },
  hasPackages: true, rows,
});

describe('rótulos de los bultos', () => {
  it('bolsas: dos por hoja carta apaisada, con cliente, ciudad, referencia, número y pares por talla', async () => {
    const doc = await pdfRotulos(pl([fila({ package: 1 }), fila({ package: 2 }), fila({ package: 3, sizes: { 38: 7 }, total: 7 })]));
    expect(doc.getNumberOfPages()).toBe(2);
    expect(Math.round(doc.internal.pageSize.getWidth())).toBe(279);
    const crudo = doc.output();
    expect(crudo).toContain('(REMITENTE)');
    expect(crudo).toContain('(FULL SERVY DEL VALLE S.A.S)');
    expect(crudo).toContain('(VALLEDUPAR)');
    expect(crudo).toContain('(FORTIA)');
    expect(crudo).toContain('(3 de 3)');
    expect(crudo).toContain('(BOLSA #)');
  });

  it('cajas: una por hoja, con el membrete y los datos del destinatario', async () => {
    const doc = await pdfRotulos(pl([fila({ package: 1 }), fila({ package: 2, type: 'BOX', sizes: { 40: 16 }, total: 16 }), fila({ package: 3, type: 'BOX' })]));
    // 1 hoja con la bolsa + 2 hojas de caja.
    expect(doc.getNumberOfPages()).toBe(3);
    const crudo = doc.output();
    expect(crudo).toContain('(PARA: FULL SERVY DEL VALLE S.A.S)');
    expect(crudo).toContain('(NIT: 900922195-9)');
    expect(crudo).toContain('(DIRECCION: CRA 5 # 9D - 08)');
    expect(crudo).toContain('(CONTIENE: CALZADO)');
  });

  it('bolsa y caja llevan el logo, y la dirección que solo repite la ciudad sale como faltante', async () => {
    const p = pl([fila({ package: 1 }), fila({ package: 2, type: 'BOX' })]);
    p.destino = { ...p.destino, ciudad: 'IBAGUE', direccion: 'Ibagué ' };
    const crudo = (await pdfRotulos(p)).output();
    expect(crudo.split('(AGROINDUSTRIAL S.A.S)').length - 1).toBe(2);
    expect(crudo).toContain('(CIUDAD: IBAGUE)');
    expect(crudo).toContain('(DIRECCION: ____________________)');
    expect(crudo).not.toMatch(/\(Ibagu/);
    expect(faltantesRotulo(p)).toEqual(['dirección']);
  });

  it('sin ciudad ni dirección: los dos campos salen con raya para llenar y hay aviso', async () => {
    const p = pl([fila({ package: 1 }), fila({ package: 2, type: 'BOX' })]);
    p.destino = { ...p.destino, ciudad: null, direccion: null };
    const crudo = (await pdfRotulos(p)).output();
    // Bolsa y caja marcan los dos faltantes.
    expect(crudo.split('(CIUDAD: ____________________)').length - 1).toBe(2);
    expect(crudo.split('(DIRECCION: ____________________)').length - 1).toBe(2);
    expect(faltantesRotulo(p)).toEqual(['ciudad', 'dirección']);
    const aviso = avisoRotuloIncompleto(p) as string;
    expect(aviso).toContain('DSP-12 sin ciudad ni dirección');
    expect(aviso).toContain('OC-72');
  });

  it('con ciudad y dirección no hay aviso', () => {
    expect(faltantesRotulo(pl([]))).toEqual([]);
    expect(avisoRotuloIncompleto(pl([]))).toBeNull();
  });

  it('sin bultos no hay rótulos que imprimir', async () => {
    await expectAsync(pdfRotulos(pl([fila({ package: null, type: null })]))).toBeRejectedWithError(/no se armó por bultos/);
  });

  it('nombre del PDF', () => {
    expect(nombrePdfRotulos(pl([]))).toBe('rotulos DSP-12 Full Servy del Valle S.A.S.pdf');
  });
});
