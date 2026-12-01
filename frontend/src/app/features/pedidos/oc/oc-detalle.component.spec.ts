import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of, throwError } from 'rxjs';
import { OcDetalleComponent } from './oc-detalle.component';
import { PedidosApi } from '../../../core/api/pedidos.api';
import { AuthService } from '../../../core/auth/auth.service';

const OC_BORRADOR = {
  id: 7, consecutivo: 12, clienteId: 1, fecha: '2026-06-01T00:00:00.000Z', estado: 'BORRADOR',
  cliente: { id: 1, nit: '900', nombre: 'ACME', tipoCredito: 'CONTADO', estadoCartera: 'AL_DIA', activo: true },
  ordenProduccion: null,
  lineas: [
    { id: 1, productoConfiguradoId: 3, productoConfigurado: { id: 3, codigo: 'BR-001', nombreComercial: 'Bota Río', referenciaId: 1, marcaId: 1 },
      tallas: [ { id: 1, tallaId: 1, cantidad: 5, talla: { id: 1, valor: 38, orden: 1 } } ] },
  ],
};

describe('OcDetalleComponent', () => {
  let apiMock: { obtenerOC: jasmine.Spy; obtenerCosteoOC: jasmine.Spy; confirmarOC: jasmine.Spy; generarOP: jasmine.Spy; cambiarFechaEntregaOC: jasmine.Spy; cambiarFechaPedidoClienteOC: jasmine.Spy; unconfirmOC: jasmine.Spy; setFollowUpNoteOC: jasmine.Spy };
  function setup(ocId = 7, rol: string | null = 'ADMIN') {
    apiMock = {
      setFollowUpNoteOC: jasmine.createSpy('setFollowUpNoteOC').and.returnValue(of({
        id: 7, followUpNote: 'Esperando suela', followUpNoteAt: '2026-12-01T15:30:00.000Z', followUpNoteBy: { id: 2, username: 'david' },
      })),
      unconfirmOC: jasmine.createSpy('unconfirmOC').and.returnValue(of({ id: 7, estado: 'BORRADOR' })),
      obtenerOC: jasmine.createSpy('obtenerOC').and.returnValue(of(OC_BORRADOR)),
      obtenerCosteoOC: jasmine.createSpy('obtenerCosteoOC').and.returnValue(of(null)),
      confirmarOC: jasmine.createSpy('confirmarOC').and.returnValue(of({ id: 7, estado: 'CONFIRMADA' })),
      generarOP: jasmine.createSpy('generarOP').and.returnValue(of({ id: 50, consecutivo: 1 })),
      cambiarFechaEntregaOC: jasmine.createSpy('cambiarFechaEntregaOC').and.returnValue(of({ id: 7 })),
      cambiarFechaPedidoClienteOC: jasmine.createSpy('cambiarFechaPedidoClienteOC').and.returnValue(of({ id: 7 })),
    };
    TestBed.configureTestingModule({
      imports: [OcDetalleComponent],
      providers: [{ provide: PedidosApi, useValue: apiMock }, { provide: AuthService, useValue: { rol: () => rol } }, provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(OcDetalleComponent);
    fixture.componentRef.setInput('ocId', ocId);
    return fixture;
  }

  it('muestra la observación también con la OC ya confirmada (no solo al editar)', () => {
    const fixture = setup();
    apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado: 'CONFIRMADA', observaciones: 'Entregar con marquilla del cliente' }));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Entregar con marquilla del cliente');
  });

  it('muestra la fecha de entrega y la guarda al cambiarla, aun con el pedido en producción', () => {
    const fixture = setup();
    apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado: 'EN_PRODUCCION', fechaEntrega: '2026-11-30T00:00:00.000Z' }));
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector('input.fecha-entrega') as HTMLInputElement;
    expect(input).toBeTruthy();
    fixture.componentInstance.guardarFechaEntrega('2026-12-05');
    expect(apiMock.cambiarFechaEntregaOC).toHaveBeenCalledWith(7, '2026-12-05');
    fixture.componentInstance.guardarFechaEntrega('');
    expect(apiMock.cambiarFechaEntregaOC).toHaveBeenCalledWith(7, null);
  });

  it('muestra la fecha del pedido del cliente (con tope hoy) junto a la de subida al ERP y la guarda al cambiarla', () => {
    const fixture = setup();
    apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado: 'EN_PRODUCCION', fechaPedidoCliente: '2026-11-02T00:00:00.000Z' }));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector('input.fecha-pedido-cliente') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.max).toBe(fixture.componentInstance.hoy);
    expect(el.querySelector('.subido-erp')?.textContent).toContain('Subido al ERP');
    fixture.componentInstance.guardarFechaPedidoCliente('2026-11-01');
    expect(apiMock.cambiarFechaPedidoClienteOC).toHaveBeenCalledWith(7, '2026-11-01');
    fixture.componentInstance.guardarFechaPedidoCliente('');
    expect(apiMock.cambiarFechaPedidoClienteOC).toHaveBeenCalledWith(7, null);
  });

  describe('Novedad del pedido', () => {
    const host = (f: any) => f.nativeElement as HTMLElement;

    it('muestra la novedad con quién y cuándo', () => {
      const fixture = setup();
      apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado: 'CONFIRMADA',
        followUpNote: 'Falta material: cuero negro', followUpNoteAt: '2026-12-01T15:30:00.000Z', followUpNoteBy: { id: 2, username: 'david' } }));
      fixture.detectChanges();
      const box = host(fixture).querySelector('.novedad')!;
      expect(box.textContent).toContain('Novedad del pedido');
      expect(box.textContent).toContain('Falta material: cuero negro');
      expect(box.textContent).toContain('david');
      expect(box.querySelector('.btn-editar-nota')!.textContent).toContain('Editar');
    });

    for (const estado of ['BORRADOR', 'CONFIRMADA', 'EN_PRODUCCION', 'CERRADA']) {
      it(`se edita y guarda con el pedido en ${estado}`, () => {
        const fixture = setup();
        apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado }));
        const changed = jasmine.createSpy('changed');
        fixture.componentInstance.changed.subscribe(changed);
        fixture.detectChanges();
        (host(fixture).querySelector('.btn-editar-nota') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(host(fixture).querySelector('textarea.nota-input')).toBeTruthy();
        fixture.componentInstance.notaTexto = '  Esperando suela  ';
        (host(fixture).querySelector('.btn-guardar-nota') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(apiMock.setFollowUpNoteOC).toHaveBeenCalledWith(7, 'Esperando suela');
        expect(fixture.componentInstance.editandoNota()).toBe(false);
        expect(fixture.componentInstance.oc()!.followUpNote).toBe('Esperando suela');
        expect(host(fixture).querySelector('.novedad')!.textContent).toContain('david');
        expect(changed).toHaveBeenCalled();
      });
    }

    it('guardar vacía la borra (manda null)', () => {
      const fixture = setup();
      apiMock.setFollowUpNoteOC.and.returnValue(of({ id: 7, followUpNote: null, followUpNoteAt: null, followUpNoteBy: null }));
      apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, followUpNote: 'vieja' }));
      fixture.detectChanges();
      fixture.componentInstance.editarNota();
      fixture.componentInstance.notaTexto = '   ';
      fixture.componentInstance.guardarNota();
      expect(apiMock.setFollowUpNoteOC).toHaveBeenCalledWith(7, null);
      expect(fixture.componentInstance.oc()!.followUpNote).toBeNull();
    });

    it('el rol de solo consulta ve la novedad pero no el botón', () => {
      const fixture = setup(7, 'CONSULTA');
      apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado: 'EN_PRODUCCION', followUpNote: 'Esperando suela' }));
      fixture.detectChanges();
      expect(host(fixture).querySelector('.novedad')!.textContent).toContain('Esperando suela');
      expect(host(fixture).querySelector('.btn-editar-nota')).toBeNull();
    });
  });

  it('carga el detalle de la OC al iniciar', () => {
    const fixture = setup();
    fixture.detectChanges();
    expect(apiMock.obtenerOC).toHaveBeenCalledWith(7);
    expect(fixture.componentInstance.oc()?.consecutivo).toBe(12);
    expect(fixture.componentInstance.cargando()).toBe(false);
  });

  it('confirmar() llama a confirmarOC, recarga el detalle y emite changed', () => {
    const fixture = setup();
    fixture.detectChanges();
    let cambio = false;
    fixture.componentInstance.changed.subscribe(() => (cambio = true));
    fixture.componentInstance.confirmar();
    expect(apiMock.confirmarOC).toHaveBeenCalledWith(7);
    expect(apiMock.obtenerOC).toHaveBeenCalledTimes(2); // init + recarga
    expect(cambio).toBe(true);
  });

  it('generarOP() llama a generarOP, recarga el detalle y emite changed', () => {
    const fixture = setup();
    fixture.detectChanges();
    let cambio = false;
    fixture.componentInstance.changed.subscribe(() => (cambio = true));
    fixture.componentInstance.generarOP();
    expect(apiMock.generarOP).toHaveBeenCalledWith(7);
    expect(apiMock.obtenerOC).toHaveBeenCalledTimes(2);
    expect(cambio).toBe(true);
  });

  it('muestra el mensaje de error (array) cuando la acción falla', () => {
    const fixture = setup();
    fixture.detectChanges();
    apiMock.confirmarOC.and.returnValue(throwError(() => ({ error: { message: ['Cliente inactivo', 'Talla fuera de rango'] } })));
    fixture.componentInstance.confirmar();
    expect(fixture.componentInstance.error()).toBe('Cliente inactivo Talla fuera de rango');
    expect(fixture.componentInstance.accion()).toBe(false);
  });

  it('si obtenerOC falla al cargar, cargando vuelve a false (no queda colgado)', () => {
    const fixture = setup();
    apiMock.obtenerOC.and.returnValue(throwError(() => ({ status: 500 })));
    fixture.detectChanges();
    expect(fixture.componentInstance.cargando()).toBe(false);
    expect(fixture.componentInstance.oc()).toBeNull();
  });

  it('cuando la OC tiene ordenProduccion, el enlace apunta a /pedidos/op/:id', () => {
    const fixture = setup();
    apiMock.obtenerOC.and.returnValue(of({
      ...OC_BORRADOR,
      estado: 'CONFIRMADA',
      ordenProduccion: { id: 7, consecutivo: 1187, estado: 'AMARRADA' },
    }));
    fixture.detectChanges();
    const anchor: HTMLAnchorElement = fixture.nativeElement.querySelector('a[href]');
    expect(anchor).withContext('debe existir un enlace <a> a la OP').toBeTruthy();
    expect(anchor.getAttribute('href')).toContain('/pedidos/op/7');
  });

  describe('Devolver a borrador', () => {
    const OC_PROD = { ...OC_BORRADOR, estado: 'EN_PRODUCCION', ordenProduccion: { id: 50, consecutivo: 18, estado: 'AMARRADA' } };
    const btn = (f: any, sel: string) => (f.nativeElement as HTMLElement).querySelector(sel) as HTMLButtonElement | null;

    it('sale en un pedido confirmado o en producción, no en borrador', () => {
      let f = setup();
      apiMock.obtenerOC.and.returnValue(of(OC_PROD));
      f.detectChanges();
      expect(btn(f, '.btn-devolver-borrador')).toBeTruthy();
      TestBed.resetTestingModule();
      f = setup();
      apiMock.obtenerOC.and.returnValue(of({ ...OC_BORRADOR, estado: 'CONFIRMADA' }));
      f.detectChanges();
      expect(btn(f, '.btn-devolver-borrador')).toBeTruthy();
      TestBed.resetTestingModule();
      f = setup();
      f.detectChanges();
      expect(btn(f, '.btn-devolver-borrador')).toBeNull();
    });

    it('sale para quien confirma pedidos (CLIENTE) y no para un rol acotado de planta', () => {
      let f = setup(7, 'CLIENTE');
      apiMock.obtenerOC.and.returnValue(of(OC_PROD));
      f.detectChanges();
      expect(btn(f, '.btn-devolver-borrador')).toBeTruthy();
      TestBed.resetTestingModule();
      f = setup(7, 'JEFE_CORTE');
      apiMock.obtenerOC.and.returnValue(of(OC_PROD));
      f.detectChanges();
      expect(btn(f, '.btn-devolver-borrador')).toBeNull();
    });

    it('pide confirmación en la app (sin window.confirm), explica qué se libera y llama al back', () => {
      spyOn(window, 'confirm');
      const f = setup();
      apiMock.obtenerOC.and.returnValue(of(OC_PROD));
      f.detectChanges();
      btn(f, '.btn-devolver-borrador')!.click();
      f.detectChanges();
      const texto = (f.nativeElement as HTMLElement).querySelector('.confirm-devolver')!.textContent!;
      expect(texto).toContain('OP #18');
      expect(texto).toContain('se libera lo que estaba apartado');
      expect(apiMock.unconfirmOC).not.toHaveBeenCalled();
      btn(f, '.btn-si-devolver')!.click();
      expect(window.confirm).not.toHaveBeenCalled();
      expect(apiMock.unconfirmOC).toHaveBeenCalledWith(7);
      // Recarga el pedido (ya en borrador) y avisa a la lista.
      expect(apiMock.obtenerOC).toHaveBeenCalledTimes(2);
    });

    it('cancelar cierra el diálogo sin llamar al back', () => {
      const f = setup();
      apiMock.obtenerOC.and.returnValue(of(OC_PROD));
      f.detectChanges();
      btn(f, '.btn-devolver-borrador')!.click();
      f.detectChanges();
      (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.confirm-devolver .btn-ghost')!.click();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).querySelector('.confirm-devolver')).toBeNull();
      expect(apiMock.unconfirmOC).not.toHaveBeenCalled();
    });

    it('muestra el motivo del bloqueo que manda el back', () => {
      const f = setup();
      apiMock.obtenerOC.and.returnValue(of(OC_PROD));
      apiMock.unconfirmOC.and.returnValue(throwError(() => ({ error: { message: 'No se puede devolver a borrador: Ya hay 40 pares nacidos en la OF-23.' } })));
      f.detectChanges();
      f.componentInstance.pedirDevolverBorrador();
      f.componentInstance.devolverBorrador();
      f.detectChanges();
      expect((f.nativeElement as HTMLElement).textContent).toContain('Ya hay 40 pares nacidos en la OF-23');
      expect(f.componentInstance.confirmandoDevolver()).toBeFalse();
    });
  });
});
