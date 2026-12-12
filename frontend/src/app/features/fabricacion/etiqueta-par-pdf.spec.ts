import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import {
  detalleProducto, motivoFalloEtiqueta, nombrePdfLenguas, pdfEtiquetasLengua, ETIQUETA_LENGUA, toDataURLDe,
  DatosCaja, printPdfBlob, printBoxLabel, printBoxLabels, boxLabelsPdf, iframesImpresionVivos, ESPERA_CARGA_IMPRESION_MS, RESPIRO_VISOR_MS,
  VIDA_IFRAME_MS, MAX_IFRAMES_IMPRESION, datosCajaDePar, esDeLaFabrica, colorDePar,
} from './etiqueta-par-pdf';
import { ParNacido } from '../../core/api/models/fabricacion.models';

const lengua = (codigo: string, talla: string): ParNacido => ({
  id: 1, codigo, talla, producto: 'Bota', productoCodigo: '101-61-CON_PUNTERA', referencia: '101', marca: 'Agro', linea: 'Agro', of: 19,
});

describe('etiqueta de la lengua', () => {
  it('una página de 30×20 mm por par, con la TALLA grande, el código y la referencia', async () => {
    const doc = await pdfEtiquetasLengua([lengua('OF19-0001', '39'), lengua('OF19-0002', '39')]);
    expect(doc.getNumberOfPages()).toBe(2);
    const w = doc.internal.pageSize.getWidth();
    const h = doc.internal.pageSize.getHeight();
    expect([Math.round(w), Math.round(h)]).toEqual([ETIQUETA_LENGUA.ancho, ETIQUETA_LENGUA.alto]);
    const crudo = doc.output();
    expect(crudo).toContain('(39)');
    expect(crudo).toContain('(TALLA)');
    expect(crudo).toContain('(OF19-0002)');
    expect(crudo).toContain('101');
  });

  it('un nombre largo no se pierde: referencia y marca salen completas en dos renglones (Valen, 9-dic)', async () => {
    const doc = await pdfEtiquetasLengua([{ ...lengua('OF17-0001', '40'), referencia: '105', marca: 'MILITAR MULTINAL' }]);
    const crudo = doc.output();
    expect(crudo).toContain('MILITAR');
    expect(crudo).toContain('MULTINAL');
  });

  it('el nombre del PDF lleva la talla cuando la tanda es de una sola', () => {
    expect(nombrePdfLenguas([lengua('OF19-0001', '39'), lengua('OF19-0002', '39')])).toBe('etiquetas-OF19-T39-2.pdf');
    expect(nombrePdfLenguas([lengua('OF19-0001', '39'), lengua('OF19-0040', '40')])).toBe('etiquetas-OF19-2.pdf');
    expect(nombrePdfLenguas([lengua('OF19-0001', '39')])).toBe('etiqueta-OF19-0001.pdf');
  });
});

describe('motivoFalloEtiqueta', () => {
  it('un archivo del generador que ya no existe (deploy con la pestaña abierta) pide recargar', () => {
    const e = new TypeError('Failed to fetch dynamically imported module: https://x/chunk-ABC.js');
    expect(motivoFalloEtiqueta(e)).toMatch(/recarga la página/);
  });

  it('cualquier otro fallo muestra su causa', () => {
    expect(motivoFalloEtiqueta(new Error('sin memoria'))).toBe('No se pudo generar el PDF (sin memoria).');
  });
});

describe('toDataURLDe', () => {
  const fn = () => Promise.resolve('data:');

  it('toma el toDataURL nombrado (dev y tests)', () => {
    expect(toDataURLDe({ toDataURL: fn })).toBe(fn);
  });

  it('toma el de default cuando el chunk de producción solo exporta default', () => {
    expect(toDataURLDe({ default: { toDataURL: fn } })).toBe(fn);
  });

  it('falla con un mensaje claro si no viene en ninguna de las dos', () => {
    expect(() => toDataURLDe({})).toThrowError(/generador de QR/);
  });
});

describe('imprimir el sticker de la caja sin bajarlo', () => {
  const caja = {
    codigo: 'OF7-0001', talla: '40', referencia: '101', producto: 'Bota', marca: 'Agro', color: 'NEGRO',
    cliente: 'Cliente', calidad: 'PRIMERA' as const, fecha: new Date(2026, 11, 1),
  };

  /** Un documento falso: el iframe "carga" en el siguiente tick y su print es un espía. */
  function docFalso(opts: { printFalla?: boolean; nuncaCarga?: boolean } = {}) {
    const marcos: any[] = [];
    const doc = {
      createElement: () => {
        const m: any = {
          style: { cssText: '' }, src: '', tabIndex: 0, onload: null, onerror: null,
          setAttribute: jasmine.createSpy('setAttribute'),
          remove: jasmine.createSpy('remove'),
          contentWindow: {
            print: jasmine.createSpy('print').and.callFake(() => {
              if (opts.printFalla) throw new Error('bloqueado');
            }),
          },
        };
        marcos.push(m);
        return m;
      },
      body: { appendChild: (m: any) => { if (!opts.nuncaCarga) setTimeout(() => m.onload?.()); } },
    };
    return { doc, marcos };
  }

  it('carga el PDF en un iframe oculto, imprime y a la vuelta del minuto lo quita y revoca la URL', fakeAsync(() => {
    const revocar = spyOn(URL, 'revokeObjectURL').and.callThrough();
    const { doc, marcos } = docFalso();
    let listo = false;
    printPdfBlob(new Blob(['%PDF'], { type: 'application/pdf' }), doc as any).then(() => (listo = true));
    flushMicrotasks();
    expect(marcos[0].src).toMatch(/^blob:/);
    // Tamaño real fuera de pantalla: con 0x0 Chrome puede imprimir en blanco.
    expect(marcos[0].style.cssText).toContain('left:-10000px');
    expect(marcos[0].style.cssText).toContain('width:60mm');
    tick(0);
    tick(RESPIRO_VISOR_MS);
    expect(marcos[0].contentWindow.print).toHaveBeenCalledTimes(1);
    expect(listo).toBeTrue();
    expect(marcos[0].remove).not.toHaveBeenCalled();
    tick(VIDA_IFRAME_MS);
    expect(marcos[0].remove).toHaveBeenCalled();
    expect(revocar).toHaveBeenCalledWith(marcos[0].src);
    expect(iframesImpresionVivos()).toBe(0);
  }));

  it('una ráfaga va en fila: cada iframe nace cuando el anterior ya imprimió, y no se acumulan', fakeAsync(() => {
    const { doc, marcos } = docFalso();
    const n = MAX_IFRAMES_IMPRESION + 2;
    let listos = 0;
    for (let i = 0; i < n; i++) void printPdfBlob(new Blob(['%PDF']), doc as any).then(() => listos++);
    flushMicrotasks();
    expect(marcos.length).toBe(1); // el segundo espera a que el primero llame a print()
    for (let i = 0; i < n; i++) {
      tick(0);
      tick(RESPIRO_VISOR_MS);
    }
    expect(listos).toBe(n);
    expect(marcos.every((m) => m.contentWindow.print.calls.count() === 1)).toBeTrue();
    expect(iframesImpresionVivos()).toBe(MAX_IFRAMES_IMPRESION);
    expect(marcos[0].remove).toHaveBeenCalled();
    expect(marcos[1].remove).toHaveBeenCalled();
    expect(marcos[2].remove).not.toHaveBeenCalled();
    tick(VIDA_IFRAME_MS);
    expect(iframesImpresionVivos()).toBe(0);
  }));

  it('un iframe que no carga rechaza (no se queda colgado) y la fila sigue con el siguiente', fakeAsync(() => {
    const colgado = docFalso({ nuncaCarga: true });
    const bien = docFalso();
    let error: unknown;
    let listo = false;
    printPdfBlob(new Blob(['%PDF']), colgado.doc as any).catch((e) => (error = e));
    printPdfBlob(new Blob(['%PDF']), bien.doc as any).then(() => (listo = true));
    flushMicrotasks();
    expect(bien.marcos.length).toBe(0);
    tick(ESPERA_CARGA_IMPRESION_MS);
    expect((error as Error).message).toContain('no arrancó');
    tick(0);
    tick(RESPIRO_VISOR_MS);
    expect(listo).toBeTrue();
    tick(VIDA_IFRAME_MS);
    expect(iframesImpresionVivos()).toBe(0);
  }));

  it('si print revienta, rechaza y limpia', fakeAsync(() => {
    const { doc, marcos } = docFalso({ printFalla: true });
    let error: unknown;
    printPdfBlob(new Blob(['%PDF']), doc as any).catch((e) => (error = e));
    tick(0);
    tick(RESPIRO_VISOR_MS);
    expect((error as Error).message).toBe('bloqueado');
    expect(marcos[0].remove).toHaveBeenCalled();
    expect(iframesImpresionVivos()).toBe(0);
  }));

  it('si el iframe nunca carga, se rinde a los 10 s', fakeAsync(() => {
    const { doc } = docFalso({ nuncaCarga: true });
    let error: unknown;
    printPdfBlob(new Blob(['%PDF']), doc as any).catch((e) => (error = e));
    tick(ESPERA_CARGA_IMPRESION_MS);
    expect((error as Error).message).toContain('no arrancó');
    expect(iframesImpresionVivos()).toBe(0);
  }));

  it('printBoxLabel manda el PDF de 60x30 a la impresora sin bajarlo', async () => {
    const imprimir = jasmine.createSpy('imprimir').and.resolveTo();
    const bajar = jasmine.createSpy('bajar');
    expect(await printBoxLabel(caja, { imprimir, bajar })).toEqual({ via: 'impresora' });
    const blob = imprimir.calls.mostRecent().args[0] as Blob;
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(500);
    expect(bajar).not.toHaveBeenCalled();
  });

  it('printBoxLabel con bajarSiFalla: false no baja nada (para no inundar de descargas)', async () => {
    const imprimir = jasmine.createSpy('imprimir').and.rejectWith(new Error('sin impresora'));
    const bajar = jasmine.createSpy('bajar');
    const r = await printBoxLabel(caja, { imprimir, bajar, bajarSiFalla: false });
    expect(r).toEqual({ via: 'ninguna', motivo: 'No se pudo mandar a la impresora (sin impresora).' });
    expect(bajar).not.toHaveBeenCalled();
  });

  it('printBoxLabel cae a bajar el PDF de siempre y devuelve el motivo', async () => {
    const imprimir = jasmine.createSpy('imprimir').and.rejectWith(new Error('sin impresora'));
    const bajar = jasmine.createSpy('bajar');
    const r = await printBoxLabel(caja, { imprimir, bajar });
    expect(r).toEqual({ via: 'descarga', motivo: 'No se pudo mandar a la impresora (sin impresora).' });
    expect(bajar).toHaveBeenCalledWith(jasmine.anything(), 'caja-OF7-0001.pdf');
  });
});

describe('sticker de la caja sin el nombre de la fábrica', () => {
  const par = (oc: any): any => ({
    codigo: 'OF1-0001', calidad: 'PRIMERA', talla: { valor: 41 },
    productoConfigurado: { nombreComercial: 'ALPACA', referencia: { codigo: '102' }, marca: { nombre: 'AGRO' }, opciones: [] },
    of: { consecutivo: 1, op: { oc } },
  });

  it('ningún sticker lleva cliente, tampoco los de distribuidor (JP, 1-dic)', () => {
    expect(datosCajaDePar(par({ paraStock: false, cliente: { nombre: 'CALZATODO SA', nit: '800123456' } })).cliente).toBe('');
  });

  it('un pedido a nombre de la fábrica sale sin cliente (también con dígito de verificación)', () => {
    expect(datosCajaDePar(par({ paraStock: false, cliente: { nombre: 'BOTAS AGROINDUSTRIAL SAS', nit: '900735112' } })).cliente).toBe('');
    expect(datosCajaDePar(par({ paraStock: false, cliente: { nombre: 'BOTAS AGROINDUSTRIAL SAS', nit: '900.735.112-4' } })).cliente).toBe('');
    expect(esDeLaFabrica(par({ paraStock: false, cliente: { nombre: 'X', nit: '900735112' } }))).toBeTrue();
  });

  it('un pedido para stock sale sin cliente', () => {
    expect(datosCajaDePar(par({ paraStock: true, cliente: { nombre: 'OTRO', nit: '1' } })).cliente).toBe('');
  });
});

describe('color de la bota en el sticker de la caja', () => {
  const par = (nombre: string, opciones: any[] = []): any => ({
    codigo: 'OF1-0001', calidad: 'PRIMERA', talla: { valor: 41 },
    productoConfigurado: { nombreComercial: nombre, referencia: { codigo: '102' }, marca: { nombre: 'AGRO' }, opciones },
    of: { consecutivo: 1, op: { oc: { paraStock: true } } },
  });

  it('usa la opción COLOR si el producto la tiene', () => {
    expect(colorDePar(par('ALPACA', [{ opcion: { nombre: 'Miel', grupoOpcion: { codigo: 'COLOR' } } }]))).toBe('Miel');
  });

  it('si no, lo saca del nombre del producto', () => {
    expect(colorDePar(par('ALPACA CAFÉ · Con puntera'))).toBe('CAFÉ');
    expect(colorDePar(par('MILITAR CAFE · Con puntera · Estándar'))).toBe('CAFÉ');
    expect(colorDePar(par('ALPACA SUELA AZUL · Con puntera'))).toBe('AZUL');
    expect(colorDePar(par('ALPACA GRIS · Con puntera'))).toBe('GRIS');
  });

  it('sin color en el nombre sale NEGRO, que es la mayoría', () => {
    expect(colorDePar(par('ALPACA · Con puntera'))).toBe('NEGRO');
    expect(datosCajaDePar(par('FORTIA')).color).toBe('NEGRO');
  });
});

describe('stickers de caja por tanda (conteo de bodega)', () => {
  const box: DatosCaja = { codigo: 'INV1-0001', talla: '39', referencia: '107', producto: 'FORTIA', marca: 'FORTIA', color: 'NEGRO', cliente: '', calidad: 'PRIMERA', fecha: null };

  it('saca una página por par y, sin fecha, no dice cuándo se empacó', async () => {
    const doc = await boxLabelsPdf([box, { ...box, codigo: 'INV1-0002' }]);
    expect(doc.getNumberOfPages()).toBe(2);
    const raw = doc.output();
    expect(raw).toContain('INV1-0001');
    expect(raw).toContain('INV1-0002');
    expect(raw).not.toContain('empacado');
  });

  it('manda toda la tanda en un solo trabajo y, si falla, la baja en PDF', async () => {
    const imprimir = jasmine.createSpy().and.resolveTo();
    expect(await printBoxLabels([box, box], { imprimir })).toEqual({ via: 'impresora' });
    expect(imprimir).toHaveBeenCalledTimes(1);
    const bajar = jasmine.createSpy();
    const r = await printBoxLabels([box, { ...box, codigo: 'INV1-0002' }], { imprimir: () => Promise.reject(new Error('x')), bajar });
    expect(r.via).toBe('descarga');
    expect(bajar.calls.mostRecent().args[1]).toBe('cajas-INV1-0001-a-INV1-0002.pdf');
  });
});

describe('detalleProducto (sticker de caja, JP 12-dic)', () => {
  it('deja solo lo que no dicen referencia y marca', () => {
    expect(detalleProducto('ALPACA · SUPROKOM · Con puntera', 'SUPROKOM')).toBe('Con puntera');
    expect(detalleProducto('FORTIA · PASTORE', 'PASTORE')).toBe('');
    expect(detalleProducto('FORTIA', 'FORTIA')).toBe('');
    expect(detalleProducto('ALPACA · Con puntera', 'ALPACA')).toBe('Con puntera');
  });
});
