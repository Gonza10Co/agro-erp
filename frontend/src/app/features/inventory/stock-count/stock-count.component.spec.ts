import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { StockCountApi } from '../../../core/api/stock-count.api';
import { CatalogoApi } from '../../../core/api/catalogo.api';
import { StockCountComponent } from './stock-count.component';

describe('StockCountComponent', () => {
  const product = {
    id: 7, codigo: '107-112', nombreComercial: 'FORTIA', marca: { nombre: 'FORTIA' }, opciones: [],
    referencia: { codigo: '107', nombreInterno: 'X', tallaMin: { valor: 38 }, tallaMax: { valor: 40 } },
  };
  const row = { productId: 7, sizeId: 2, quality: 'PRIMERA', system: 10, reserved: 0, printed: 3, scanned: 8, arrived: 0, counted: 8, difference: -2, error: null as string | null };
  const open = { id: 1, number: 1, status: 'OPEN', openedAt: '2026-12-21T13:00:00Z', closedAt: null, adjustmentRef: null, openedBy: { username: 'jp' }, closedBy: null };
  let api: Record<string, jasmine.Spy>;

  const clean = () => Object.keys(localStorage).filter((k) => k.startsWith('agro.') || k === 'accessToken').forEach((k) => localStorage.removeItem(k));
  beforeEach(() => {
    clean();
    const detail = { ...open, products: [product], summary: { rows: [row], totals: { system: 10, counted: 8, difference: -2, errors: 0 }, unreadLabels: ['INV1-0003'], missingPairs: ['OF2-0001'] } };
    api = {
      list: jasmine.createSpy().and.returnValue(of([open])),
      detail: jasmine.createSpy().and.returnValue(of(detail)),
      open: jasmine.createSpy().and.returnValue(of({ id: 1 })),
      printLabels: jasmine.createSpy().and.returnValue(of({ product, size: 39, quality: 'PRIMERA', codes: ['INV1-0004', 'INV1-0005'] })),
      voidLabel: jasmine.createSpy().and.returnValue(of({})),
      scan: jasmine.createSpy().and.returnValue(of({ result: 'COUNTED', code: 'INV1-0003', productId: 7, sizeId: 2, product: 'FORTIA', size: 39, quality: 'PRIMERA', scanned: 9 })),
      apply: jasmine.createSpy().and.returnValue(of({ reference: 'AJ-4', totals: { system: 10, counted: 8, difference: -2, errors: 0 }, missing: 1 })),
    };
  });
  afterEach(clean);

  function create(rol = 'GERENTE') {
    localStorage.setItem('accessToken', `x.${btoa(JSON.stringify({ sub: 1, role: rol }))}.y`);
    TestBed.configureTestingModule({
      imports: [StockCountComponent],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: StockCountApi, useValue: api },
        { provide: CatalogoApi, useValue: { listarProductos: () => of([product]), listarTallas: () => of([37, 38, 39, 40, 41].map((valor, i) => ({ id: i, valor, orden: valor }))) } },
      ],
    });
    const f = TestBed.createComponent(StockCountComponent);
    f.componentInstance.printer = jasmine.createSpy().and.resolveTo({ via: 'impresora' });
    f.detectChanges();
    return f;
  }
  const text = (f: ReturnType<typeof create>) => { f.detectChanges(); return (f.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' '); };

  it('sin conteo abierto deja escoger productos y abrirlo', () => {
    api['list'].and.returnValue(of([]));
    const f = create();
    expect(text(f)).toContain('Abrir un conteo');
    f.componentInstance.choose(product as never);
    f.componentInstance.openCount();
    expect(api['open']).toHaveBeenCalledWith([7]);
  });

  it('ofrece solo las tallas de la referencia e imprime sin inventar la fecha de empaque', async () => {
    const f = create();
    const c = f.componentInstance;
    expect(c.productSizes().map((s) => s.valor)).toEqual([38, 39, 40]);
    c.sizeId.set(2);
    c.quantity.set(201);
    expect(c.canPrint()).toBeFalse();
    c.quantity.set(2);
    c.printLabels();
    expect(api['printLabels']).toHaveBeenCalledWith(1, { productId: 7, sizeId: 2, quality: 'PRIMERA', quantity: 2 });
    const labels = (c.printer as jasmine.Spy).calls.mostRecent().args[0];
    expect(labels.length).toBe(2);
    expect(labels[0]).toEqual(jasmine.objectContaining({ codigo: 'INV1-0004', talla: '39', fecha: null, cliente: '' }));
    await f.whenStable();
    expect(text(f)).toContain('enviados a la impresora');
  });

  it('anular un sticker lo saca de la tanda que se puede volver a imprimir', () => {
    const c = create().componentInstance;
    c.sizeId.set(2); c.quantity.set(2); c.printLabels();
    c.voidCode.set('inv1-4');
    c.voidLabel();
    expect(api['voidLabel']).toHaveBeenCalledWith(1, 'INV1-0004');
    expect(c.lastBatch()!.codes).toEqual(['INV1-0005']);
  });

  it('cuenta la lectura, avisa la repetida y muestra por qué no se contó', () => {
    const f = create();
    const c = f.componentInstance;
    c.selectTab('scan');
    f.detectChanges();
    const input = (f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input.scan')!;
    // Sin refrescar la pantalla entre una lectura y otra, como dispara la pistola.
    for (const code of ["INV1'0003", 'INV1-0002']) { // guion del teclado latino
      input.value += code;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    }
    expect(api['scan'].calls.allArgs()).toEqual([[1, 'INV1-0003'], [1, 'INV1-0002']]);
    expect(input.value).toBe('');
    expect(text(f)).toContain('Van 9 de esta talla');
    api['scan'].and.returnValue(throwError(() => ({ status: 409, error: { message: 'Este par ya salió en DSP-8' } })));
    c.scan('OF2-0001');
    expect(text(f)).toContain('Este par ya salió en DSP-8');
    expect(c.sessionScans()).toBe(2);
    c.scan('https://x');
    expect(c.lastScan()!.title).toBe('No es un código de par');
  });

  it('aplica exactamente lo revisado, con confirmación', () => {
    const f = create();
    const c = f.componentInstance;
    c.selectTab('close');
    expect(text(f)).toContain('Aplicar al inventario');
    c.confirming.set('apply');
    expect(text(f)).toContain('de 10 a 8 pares');
    api['list'].and.returnValue(of([]));
    c.apply();
    expect(api['apply']).toHaveBeenCalledWith(1, { counted: 8, system: 10 });
    expect(text(f)).toContain('Conteo aplicado (AJ-4)');
  });

  it('si no alcanza para lo reservado, no deja cerrar y dice en qué pedidos está', () => {
    const summary = { rows: [{ ...row, reserved: 10, error: 'libera 2 antes de aplicar' }], totals: { system: 10, counted: 8, difference: -2, errors: 1 }, unreadLabels: [], missingPairs: [] };
    const reservedBy = [{ productId: 7, sizeId: 2, quality: 'PRIMERA', opId: 75, order: 81, forStock: true, quantity: 10 }];
    api['detail'].and.returnValue(of({ ...open, products: [product], summary, reservedBy }));
    const f = create();
    f.componentInstance.selectTab('close');
    const t = text(f);
    expect(t).toContain('OC 81 (stock): 10');
    expect(t).not.toContain('Aplicar al inventario');
    expect((f.nativeElement as HTMLElement).querySelector('a[href="/pedidos/op/75"]')).toBeTruthy();
  });

  it('quien no es gerencia ve la revisión pero no puede cerrar', () => {
    const f = create('ALMACENISTA');
    f.componentInstance.selectTab('close');
    const t = text(f);
    expect(t).toContain('Solo gerencia o administración');
    expect(t).not.toContain('Aplicar al inventario');
  });
});
