import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { StockCountApi } from '../api/stock-count.api';
import { CountScanOutcome, CountScanQueueService } from './count-scan-queue.service';

describe('CountScanQueueService', () => {
  let api: { scan: jasmine.Spy };
  const clean = () => ['pending', 'rejected'].forEach((k) => localStorage.removeItem(`agro.countScans.${k}`));
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: StockCountApi, useValue: api }] });
    return TestBed.inject(CountScanQueueService);
  };
  const outcome = (q: CountScanQueueService, code: string) => {
    let o: CountScanOutcome | undefined;
    q.scan(1, code).subscribe((r) => (o = r));
    return o?.type;
  };
  beforeEach(() => { clean(); api = { scan: jasmine.createSpy('scan') }; });
  afterEach(clean);

  it('sin señal guarda la lectura, no la repite y sobrevive a un F5; al volver la envía', async () => {
    api.scan.and.returnValue(throwError(() => ({ status: 0 })));
    const q = create();
    expect(outcome(q, 'INV1-0001')).toBe('queued');
    expect(outcome(q, 'INV1-0001')).toBe('already-queued');
    expect(outcome(q, 'INV1-0002')).toBe('queued');

    const again = create();
    expect(again.pendingCount()).toBe(2);
    await again.sync();
    expect(again.pendingCount()).toBe(2); // sigue sin señal: no se pierde nada

    api.scan.and.callFake((_: number, code: string) => of({ result: 'COUNTED', code }));
    await again.sync();
    expect(again.pendingCount()).toBe(0);
    expect(create().pendingCount()).toBe(0);
  });

  it('lo que el servidor rechaza al sincronizar queda a la vista y no frena lo demás', async () => {
    api.scan.and.returnValue(throwError(() => ({ status: 0 })));
    const q = create();
    outcome(q, 'INV1-0001');
    outcome(q, 'INV1-0002');
    api.scan.and.callFake((_: number, code: string) =>
      code === 'INV1-0001' ? throwError(() => ({ status: 409, error: { message: 'Ya salió en DSP-8' } })) : of({ result: 'COUNTED', code }));
    await q.sync();
    expect(q.pendingCount()).toBe(0);
    expect(q.rejected()).toEqual([{ countId: 1, code: 'INV1-0001', reason: 'Ya salió en DSP-8' }]);
  });

  it('un rechazo en línea sale como error y no se guarda; la sesión vencida sí se guarda', () => {
    const q = create();
    api.scan.and.returnValue(throwError(() => ({ status: 404, error: { message: 'no existe' } })));
    let failed = false;
    q.scan(1, 'INV1-0009').subscribe({ error: () => (failed = true) });
    expect(failed).toBeTrue();
    expect(q.pendingCount()).toBe(0);
    api.scan.and.returnValue(throwError(() => ({ status: 401 })));
    expect(outcome(q, 'INV1-0009')).toBe('queued');
  });
});
