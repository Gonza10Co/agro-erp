import { fakeAsync, tick } from '@angular/core/testing';
import {
  motivoFalloEtiqueta, nombrePdfLenguas, pdfEtiquetasLengua, ETIQUETA_LENGUA, toDataURLDe,
  printPdfBlob, printBoxLabel, iframesImpresionVivos, ESPERA_CARGA_IMPRESION_MS, RESPIRO_VISOR_MS,
  VIDA_IFRAME_MS, MAX_IFRAMES_IMPRESION,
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
    expect(marcos[0].src).toMatch(/^blob:/);
    expect(marcos[0].style.cssText).toContain('width:0');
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

  it('una ráfaga de pistolazos no acumula iframes: el más viejo se va', fakeAsync(() => {
    const { doc, marcos } = docFalso();
    for (let i = 0; i < MAX_IFRAMES_IMPRESION + 2; i++) void printPdfBlob(new Blob(['%PDF']), doc as any);
    tick(0);
    tick(RESPIRO_VISOR_MS);
    expect(iframesImpresionVivos()).toBe(MAX_IFRAMES_IMPRESION);
    expect(marcos[0].remove).toHaveBeenCalled();
    expect(marcos[1].remove).toHaveBeenCalled();
    expect(marcos[2].remove).not.toHaveBeenCalled();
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

  it('printBoxLabel cae a bajar el PDF de siempre y devuelve el motivo', async () => {
    const imprimir = jasmine.createSpy('imprimir').and.rejectWith(new Error('sin impresora'));
    const bajar = jasmine.createSpy('bajar');
    const r = await printBoxLabel(caja, { imprimir, bajar });
    expect(r).toEqual({ via: 'descarga', motivo: 'No se pudo mandar a la impresora (sin impresora).' });
    expect(bajar).toHaveBeenCalledWith(jasmine.anything(), 'caja-OF7-0001.pdf');
  });
});
