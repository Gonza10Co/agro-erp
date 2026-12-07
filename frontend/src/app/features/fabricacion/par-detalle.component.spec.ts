import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { ParDetalleComponent } from './par-detalle.component';

describe('ParDetalleComponent', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [ParDetalleComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: {
          snapshot: { paramMap: convertToParamMap({ codigo: 'OF5-0001' }) },
          paramMap: of(convertToParamMap({ codigo: 'OF5-0001' })),
        } },
      ],
    });
    const fixture = TestBed.createComponent(ParDetalleComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    return { fixture, http };
  }

  it('un par que ya salió dice en qué despacho y para qué pedido', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').flush({
      id: 9, codigo: 'OF5-0001', estado: 'TERMINADO', celulaActual: 'PT',
      of: { consecutivo: 5 }, talla: { valor: 38 }, eventos: [], incidencias: [],
      despachoPar: { despacho: { id: 3, consecutivo: 4, fecha: '2026-12-04T16:00:00Z', op: { consecutivo: 78, oc: { consecutivo: 44, cliente: { nombre: 'WAL DOTACIONES' } } } } },
    });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Despachado');
    expect(text).toContain('DSP-4');
    expect(text).toContain('OC-44');
    expect(text).toContain('WAL DOTACIONES');
  });

  it('muestra el QR del par y su recorrido de trazabilidad', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').flush({
      id: 9, codigo: 'OF5-0001', estado: 'EN_PROCESO', celulaActual: 'GUARNICION',
      of: { consecutivo: 5 }, talla: { valor: 38 },
      eventos: [
        { id: 1, celula: 'CORTE', timestamp: '2026-06-07T10:00:00Z', operario: { nombre: 'Pedro' }, maquina: { nombre: 'Cortadora 1' } },
      ],
    });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('OF5-0001');
    expect(text).toContain('Pedro');
    expect(text).toContain('Cortadora 1');
    http.verify();
  });

  it('muestra error si el par no existe', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').error(new ProgressEvent('error'), { status: 404 });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Par no encontrado');
    http.verify();
  });

  it('intercala incidencias con eventos en la timeline por timestamp', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').flush({
      id: 9, codigo: 'OF5-0001', estado: 'EN_PROCESO', celulaActual: 'INYECCION',
      of: { consecutivo: 5 }, talla: { valor: 38 },
      eventos: [
        { id: 1, celula: 'CORTE', timestamp: '2026-06-10T08:00:00Z', operario: { nombre: 'Carlos' }, maquina: { nombre: 'CNC' } },
      ],
      incidencias: [
        { id: 1, timestamp: '2026-06-10T09:00:00Z', celulaDeteccion: 'GUARNICION', descripcion: null,
          tipoDano: { id: 4, codigo: 'STROBEL-RASGADO', nombre: 'Strobel rasgado', celulaCausante: 'GUARNICION', clase: 'REPROCESO' },
          operario: { nombre: 'Gloria' }, autorizadoPor: null, parReposicion: null },
      ],
      reponeA: null, repuestoPor: null,
    });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Strobel rasgado');
    expect(text).toContain('⚠');
    http.verify();
  });

  it('muestra la cadena de reposición y el badge de baja', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').flush({
      id: 9, codigo: 'OF5-0001', estado: 'DADO_DE_BAJA', celulaActual: 'INYECCION',
      of: { consecutivo: 5 }, talla: { valor: 38 },
      eventos: [],
      incidencias: [
        { id: 2, timestamp: '2026-06-10T10:00:00Z', celulaDeteccion: 'INYECCION', descripcion: 'Robot rasgó la capellada',
          tipoDano: { id: 8, codigo: 'DANO-ROBOT', nombre: 'Daño de robot', celulaCausante: 'INYECCION', clase: 'BAJA' },
          operario: { nombre: 'Iván' }, autorizadoPor: { username: 'gerente' }, parReposicion: { codigo: 'OF5-0001-R1' } },
      ],
      reponeA: null, repuestoPor: { codigo: 'OF5-0001-R1' },
    });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('dado de baja');
    expect(text).toContain('OF5-0001-R1');
    expect(text).toContain('gerente');
    http.verify();
  });

  it('muestra el sub-paso en la timeline para eventos de Guarnición', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').flush({
      id: 9, codigo: 'OF5-0001', estado: 'EN_PROCESO', celulaActual: 'GUARNICION',
      subPasoActual: 'ARMADO',
      of: { consecutivo: 5 }, talla: { valor: 38 },
      eventos: [
        { id: 1, celula: 'GUARNICION', subPaso: 'ARMADO', timestamp: '2026-06-10T08:00:00Z',
          operario: { nombre: 'Gloria' }, maquina: { nombre: 'Plana' } },
      ],
      incidencias: [], reponeA: null, repuestoPor: null,
    });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Guarnición');
    expect(text).toContain('Armado');
    expect(text).toContain('Gloria');
    http.verify();
  });

  it('nombra la estación a la que entró el par (el pistolazo es de entrada), no de dónde venía', () => {
    const { fixture, http } = setup();
    http.expectOne('http://localhost:3001/fabricacion/par/OF5-0001').flush({
      id: 9, codigo: 'OF5-0001', estado: 'EN_PROCESO', celulaActual: 'ALMACEN',
      of: { consecutivo: 5 }, talla: { valor: 39 },
      eventos: [
        { id: 1, celula: 'GUARNICION', subPaso: 'PREPARACION', estacionNombre: 'Preparación',
          timestamp: '2026-10-06T15:34:00Z', operario: { nombre: 'Valentina' }, maquina: null },
        { id: 2, celula: 'GUARNICION', subPaso: 'PREPARACION', estacionNombre: 'Bodega de corte',
          timestamp: '2026-10-13T09:27:00Z', operario: { nombre: 'Valentina' }, maquina: null },
      ],
      incidencias: [], reponeA: null, repuestoPor: null,
    });
    fixture.detectChanges();
    const pasos = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.tl-cel'))
      .map((e) => e.textContent?.trim());
    expect(pasos).toEqual(['Preparación', 'Bodega de corte']);
    http.verify();
  });
});
