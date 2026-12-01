import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PedidosApi } from './pedidos.api';

describe('PedidosApi', () => {
  let api: PedidosApi;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [PedidosApi, provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(PedidosApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('listarOC hace GET /pedidos/oc', () => {
    api.listarOC().subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc');
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('exportarOC hace GET /pedidos/oc/export', () => {
    api.exportarOC().subscribe((r) => expect(r.pedidos.length).toBe(0));
    const req = http.expectOne('http://localhost:3001/pedidos/oc/export');
    expect(req.request.method).toBe('GET');
    req.flush({ pedidos: [], tallas: [] });
  });

  it('confirmarOC hace POST /pedidos/oc/:id/confirmar', () => {
    api.confirmarOC(5).subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc/5/confirmar');
    expect(req.request.method).toBe('POST');
    req.flush({ id: 5, estado: 'CONFIRMADA' });
  });

  it('cambiarFechaEntregaOC hace PATCH /pedidos/oc/:id/fecha-entrega', () => {
    api.cambiarFechaEntregaOC(5, '2026-11-30').subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc/5/fecha-entrega');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ fechaEntrega: '2026-11-30' });
    req.flush({ id: 5 });
  });

  it('setFollowUpNoteOC hace PATCH /pedidos/oc/:id/follow-up-note con {note}', () => {
    api.setFollowUpNoteOC(5, 'Esperando suela').subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc/5/follow-up-note');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ note: 'Esperando suela' });
    req.flush({ id: 5, followUpNote: 'Esperando suela' });
  });

  it('cambiarFechaPedidoClienteOC hace PATCH /pedidos/oc/:id/fecha-pedido-cliente', () => {
    api.cambiarFechaPedidoClienteOC(5, '2026-11-10').subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc/5/fecha-pedido-cliente');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ fechaPedidoCliente: '2026-11-10' });
    req.flush({ id: 5 });
  });

  it('actualizarOC hace PATCH /pedidos/oc/:id con el dto', () => {
    const dto = { clienteId: 7, lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 3 }] }] };
    api.actualizarOC(5, dto).subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc/5');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual(dto);
    req.flush({ id: 5 });
  });

  it('eliminarOC hace DELETE /pedidos/oc/:id', () => {
    api.eliminarOC(5).subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/oc/5');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
  });

  it('generarOP hace POST /pedidos/op/desde-oc/:ocId', () => {
    api.generarOP(5).subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/op/desde-oc/5');
    expect(req.request.method).toBe('POST');
    req.flush({ id: 50 });
  });

  it('obtenerOP hace GET /pedidos/op/:id', () => {
    api.obtenerOP(50).subscribe();
    const req = http.expectOne('http://localhost:3001/pedidos/op/50');
    expect(req.request.method).toBe('GET');
    req.flush({ id: 50 });
  });
  describe('reasignación de pares reservados', () => {
    const body = { productoConfiguradoId: 7, tallaId: 3, calidad: 'PRIMERA' as const, quantity: 5, reason: 'Vozincol paga de contado' };

    it('reassignmentOptions hace GET /pedidos/op/:id/reassignment-options', () => {
      api.reassignmentOptions(4).subscribe();
      const req = http.expectOne('http://localhost:3001/pedidos/op/4/reassignment-options');
      expect(req.request.method).toBe('GET');
      req.flush([]);
    });

    it('reassignments hace GET /pedidos/op/:id/reassignments', () => {
      api.reassignments(4).subscribe();
      const req = http.expectOne('http://localhost:3001/pedidos/op/4/reassignments');
      expect(req.request.method).toBe('GET');
      req.flush([]);
    });

    it('reassignPairs hace POST /pedidos/op/:id/reassign con el destino', () => {
      api.reassignPairs(4, { ...body, toOpId: 9 }).subscribe();
      const req = http.expectOne('http://localhost:3001/pedidos/op/4/reassign');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ ...body, toOpId: 9 });
      req.flush({ id: 1 });
    });

    it('releasePairs hace POST /pedidos/op/:id/release', () => {
      api.releasePairs(4, body).subscribe();
      const req = http.expectOne('http://localhost:3001/pedidos/op/4/release');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(body);
      req.flush({ id: 2 });
    });
  });
});
