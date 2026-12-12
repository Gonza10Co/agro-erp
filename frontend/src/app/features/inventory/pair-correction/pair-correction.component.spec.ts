import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PairCorrectionComponent } from './pair-correction.component';

describe('PairCorrectionComponent', () => {
  let http: HttpTestingController;
  const base = 'http://localhost:3001/fabricacion/pair-correction';
  const par = (codigo: string, o: object = {}) => ({
    codigo, talla: 40, estado: 'TERMINADO', celula: 'PT', yaDespachado: false,
    producto: { id: 20, nombre: 'FORTIA' }, referenciaId: 7, opciones: [{ id: 40, nombre: 'FORTIA · PASTORE' }], ...o,
  });
  function crear() {
    TestBed.configureTestingModule({ imports: [PairCorrectionComponent], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(PairCorrectionComponent);
    http = TestBed.inject(HttpTestingController);
    return f.componentInstance;
  }
  const leer = (cmp: PairCorrectionComponent, code: string, resp: object) => {
    const input = { value: code } as HTMLInputElement;
    cmp.leer(input);
    expect(input.value).toBe('');
    http.expectOne(`${base}/${code}`).flush(resp);
  };

  it('lee pares, corrige con motivo y deja en la lista solo los rechazados', () => {
    const cmp = crear();
    leer(cmp, 'OF16-0034', par('OF16-0034'));
    leer(cmp, 'OF16-0180', par('OF16-0180'));
    expect(cmp.puedeAplicar()).toBe(false);
    cmp.destino.set(40);
    cmp.motivo.set('sticker de Fortia en Pastore');
    cmp.aplicar();
    const req = http.expectOne(base);
    expect(req.request.body).toEqual({ codes: ['OF16-0034', 'OF16-0180'], productoConfiguradoId: 40, reason: 'sticker de Fortia en Pastore' });
    req.flush({ product: 'FORTIA · PASTORE', changed: 1, results: [{ code: 'OF16-0034', ok: true, message: 'ok' }, { code: 'OF16-0180', ok: false, message: 'no' }] });
    expect(cmp.pares().map((p) => p.codigo)).toEqual(['OF16-0180']);
  });

  it('no mezcla referencias ni deja pasar repetidos o despachados', () => {
    const cmp = crear();
    leer(cmp, 'OF16-0034', par('OF16-0034'));
    leer(cmp, 'OF16-0034', par('OF16-0034'));
    expect(cmp.aviso()).toContain('ya está');
    leer(cmp, 'OF9-0001', par('OF9-0001', { referenciaId: 3 }));
    expect(cmp.aviso()).toContain('otra referencia');
    leer(cmp, 'OF16-0002', par('OF16-0002', { yaDespachado: true }));
    expect(cmp.aviso()).toContain('despacho');
    expect(cmp.pares().length).toBe(1);
  });
});
