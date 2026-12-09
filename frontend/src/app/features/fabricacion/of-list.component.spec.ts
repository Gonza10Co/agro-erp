import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { OfListComponent } from './of-list.component';

describe('OfListComponent', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [OfListComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(OfListComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('http://localhost:3001/fabricacion/of').flush([
      { id: 1, consecutivo: 5, estado: 'TERMINADA', fecha: '2026-06-07', op: { consecutivo: 9005 }, _count: { pares: 12 }, programados: 1206 },
    ]);
    fixture.detectChanges();
    return { fixture, http };
  }

  it('lista las OF con su OP, conteo de pares y badge de estado', () => {
    const { fixture, http } = setup();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('OF-5');
    expect(el.textContent).toContain('OP-9005');
    expect(el.textContent).toContain('12');
    expect(el.querySelector('.badge-accent')).toBeTruthy(); // TERMINADA resalta
    http.verify();
  });

  it('muestra los pares nacidos sobre los programados, no solo los nacidos', () => {
    const { fixture, http } = setup();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('1206');
    http.verify();
  });

  it('la reimpresión busca UN par por código, nunca la OF entera', () => {
    const { fixture, http } = setup();
    const c = fixture.componentInstance;
    c.codigoBuscado = 'of1-0007'; // el operario teclea como puede; el código va en mayúsculas
    c.buscarPar();
    http.expectOne('http://localhost:3001/fabricacion/par/OF1-0007').flush({
      id: 7, codigo: 'OF1-0007', celulaActual: 'GUARNICION', estado: 'EN_PROCESO',
      of: { consecutivo: 1 }, talla: { valor: '38' },
      productoConfigurado: { id: 3, nombreComercial: 'Bota Poderosa 101' },
      eventos: [], incidencias: [], reponeA: null, repuestoPor: null,
    });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('OF1-0007');
    expect(el.textContent).toContain('Guarnición');
    expect(c.ubicacion(c.par()!)).toBe('Guarnición');
    http.verify();
  });

  it('avisa cuando el par buscado está fuera de flujo', () => {
    const { fixture, http } = setup();
    const c = fixture.componentInstance;
    c.codigoBuscado = 'OF1-0009';
    c.buscarPar();
    http.expectOne('http://localhost:3001/fabricacion/par/OF1-0009').flush({
      id: 9, codigo: 'OF1-0009', celulaActual: 'INYECCION', estado: 'DADO_DE_BAJA',
      of: { consecutivo: 1 }, talla: { valor: '40' },
      productoConfigurado: { id: 3, nombreComercial: 'Bota Poderosa 101' },
      eventos: [], incidencias: [], reponeA: null, repuestoPor: null,
    });
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('dado de baja');
    http.verify();
  });

  it('al tocar una talla salen sus códigos con dónde va cada uno, para reimprimir el que falte (Valen, 9-dic)', () => {
    const { fixture, http } = setup();
    const c = fixture.componentInstance;
    c.verDetalle({ id: 1 } as any);
    const par = (id: number, codigo: string, tallaId: number, estado = 'EN_PROCESO', celulaActual = 'GUARNICION') =>
      ({ id, codigo, tallaId, productoConfiguradoId: 7, estado, celulaActual, talla: { valor: '40' }, productoConfigurado: null, linea: null });
    http.expectOne('http://localhost:3001/fabricacion/of/1').flush({
      id: 1, consecutivo: 17, estado: 'ABIERTA', fecha: '2026-12-09', op: { consecutivo: 30 },
      programa: [
        { productoConfiguradoId: 7, producto: 'MILITAR MULTINAL', productoCodigo: '105-108', tallaId: 40, talla: '40', programado: 3, nacidos: 2, terminados: 1 },
        { productoConfiguradoId: 7, producto: 'MILITAR MULTINAL', productoCodigo: '105-108', tallaId: 41, talla: '41', programado: 1, nacidos: 1, terminados: 0 },
      ],
      pares: [par(1, 'OF17-0001', 40, 'TERMINADO'), par(2, 'OF17-0002', 40), par(3, 'OF17-0003', 41)],
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('OF17-0002');
    (el.querySelectorAll('.det-fila')[0] as HTMLElement).click();
    fixture.detectChanges();
    const filas = [...el.querySelectorAll('.cod-fila')].map((f) => f.textContent!.replace(/\s+/g, ' ').trim());
    expect(filas.length).toBe(2); // solo la talla 40
    expect(filas[0]).toContain('OF17-0001');
    expect(filas[0]).toContain('Terminado');
    expect(filas[0]).toContain('Caja'); // terminado: también el sticker de la caja
    expect(filas[1]).toContain('Guarnición');
    expect(filas[1]).not.toContain('Caja');

    c.imprimirLengua('OF17-0002');
    http.expectOne('http://localhost:3001/fabricacion/par/OF17-0002');
    http.verify();
  });

  it('el sticker perdido sale primero como impresa sin escanear y se reimprime (Valen, 9-dic)', () => {
    const { fixture, http } = setup();
    const c = fixture.componentInstance;
    c.verDetalle({ id: 1 } as any);
    http.expectOne('http://localhost:3001/fabricacion/of/1').flush({
      id: 1, consecutivo: 17, estado: 'ABIERTA', fecha: '2026-12-09', op: { consecutivo: 30 },
      programa: [{ productoConfiguradoId: 7, producto: 'MILITAR MULTINAL', productoCodigo: '105-108', tallaId: 40, talla: '40', programado: 3, nacidos: 1, reservados: 2, terminados: 0 }],
      pares: [{ id: 1, codigo: 'OF17-0001', tallaId: 40, productoConfiguradoId: 7, estado: 'EN_PROCESO', celulaActual: 'GUARNICION' }],
      etiquetasReservadas: [
        { codigo: 'OF17-0002', productoConfiguradoId: 7, tallaId: 40 },
        { codigo: 'OF17-0003', productoConfiguradoId: 7, tallaId: 41 },
      ],
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelectorAll('.det-fila')[0] as HTMLElement).click();
    fixture.detectChanges();
    const filas = [...el.querySelectorAll('.cod-fila')].map((f) => f.textContent!.replace(/\s+/g, ' ').trim());
    expect(filas.length).toBe(2); // la pendiente de la talla 40 y el par escaneado
    expect(filas[0]).toContain('OF17-0002');
    expect(filas[0]).toContain('Impresa, sin escanear');
    expect(filas[1]).toContain('OF17-0001');

    c.imprimirReservada('OF17-0002');
    http.expectOne('http://localhost:3001/fabricacion/of/1/etiquetas-reservadas').flush({ etiquetas: [] });
    expect(c.errorImpresion()).toContain('ya se escaneó');
    http.verify();
  });

  it('dice que no existe cuando el código no aparece', () => {
    const { fixture, http } = setup();
    const c = fixture.componentInstance;
    c.codigoBuscado = 'NO-EXISTE';
    c.buscarPar();
    http.expectOne('http://localhost:3001/fabricacion/par/NO-EXISTE').flush('x', { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(c.noEncontrado()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No existe un par con ese código');
    http.verify();
  });
});
