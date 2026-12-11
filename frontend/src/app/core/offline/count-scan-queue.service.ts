import { Injectable, NgZone, computed, inject, signal } from '@angular/core';
import { Observable, Subject, catchError, firstValueFrom, map, of, throwError, timeout } from 'rxjs';
import { StockCountApi } from '../api/stock-count.api';
import { CountScanResult } from '../api/models/stock-count.models';
import { esFalloDeRed } from './offline-scan-queue.service';

export interface PendingCountScan { countId: number; code: string }
export interface RejectedCountScan extends PendingCountScan { reason: string }

export type CountScanOutcome =
  | { type: 'sent'; result: CountScanResult }
  | { type: 'queued' }
  | { type: 'already-queued' };

const PENDING_KEY = 'agro.countScans.pending';
const REJECTED_KEY = 'agro.countScans.rejected';
const SEND_TIMEOUT_MS = 6_000;
const RETRY_MS = 10_000;

/**
 * Lecturas del conteo de bodega sin señal. Aparte de la cola de las estaciones: allá leer
 * avanza el par; acá solo lo cuenta. El servidor responde REPEATED a una lectura que ya
 * tenía, así que reenviar es seguro aunque la respuesta se haya perdido.
 */
@Injectable({ providedIn: 'root' })
export class CountScanQueueService {
  private readonly api = inject(StockCountApi);
  private readonly zone = inject(NgZone);
  readonly pending = signal<PendingCountScan[]>(read(PENDING_KEY));
  /** Lecturas guardadas que el servidor no aceptó: quedan a la vista hasta que alguien las quite. */
  readonly rejected = signal<RejectedCountScan[]>(read(REJECTED_KEY));
  readonly pendingCount = computed(() => this.pending().length);
  /** Cada lectura guardada que llegó al servidor. */
  readonly synced$ = new Subject<CountScanResult>();
  readonly rejected$ = new Subject<RejectedCountScan>();
  private syncing = false;
  private started = false;

  start(): void {
    if (!this.started) {
      this.started = true;
      window.addEventListener('online', () => void this.sync());
      // Fuera de la zona: un reloj permanente la dejaría siempre "ocupada".
      this.zone.runOutsideAngular(() => setInterval(() => void this.sync(), RETRY_MS));
    }
    void this.sync();
  }

  scan(countId: number, code: string): Observable<CountScanOutcome> {
    if (this.pending().some((p) => p.countId === countId && p.code === code)) return of({ type: 'already-queued' as const });
    return this.api.scan(countId, code).pipe(
      timeout(SEND_TIMEOUT_MS),
      map((result): CountScanOutcome => ({ type: 'sent', result })),
      catchError((e: unknown) => {
        if (!isTransient(e)) return throwError(() => e);
        if (!this.pending().some((p) => p.countId === countId && p.code === code)) this.savePending([...this.pending(), { countId, code }]);
        return of<CountScanOutcome>({ type: 'queued' });
      }),
    );
  }

  /** Sube lo guardado en orden. Se detiene en el primer fallo de red y sigue en el próximo intento. */
  async sync(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    try {
      while (this.pending().length) {
        const next = this.pending()[0];
        try {
          const result = await firstValueFrom(this.api.scan(next.countId, next.code).pipe(timeout(SEND_TIMEOUT_MS)));
          this.dropFirst(next);
          this.synced$.next(result);
        } catch (e) {
          if (isTransient(e)) return;
          const item = { ...next, reason: errorMessage(e) };
          // Primero se anota el rechazo: si la página se cierra en el medio, no se pierde la lectura.
          this.saveRejected([...this.rejected(), item]);
          this.dropFirst(next);
          this.rejected$.next(item);
        }
      }
    } finally {
      this.syncing = false;
    }
  }

  clearRejected(): void { this.saveRejected([]); }

  private dropFirst(item: PendingCountScan): void {
    this.savePending(this.pending().filter((p) => p.countId !== item.countId || p.code !== item.code));
  }
  private savePending(v: PendingCountScan[]): void { this.pending.set(v); write(PENDING_KEY, v); }
  private saveRejected(v: RejectedCountScan[]): void { this.rejected.set(v); write(REJECTED_KEY, v); }
}

/** Fallos que no son culpa de la lectura (red, sesión vencida, servidor caído): se reintenta. */
function isTransient(e: unknown): boolean {
  const status = (e as { status?: number })?.status ?? 0;
  return esFalloDeRed(e) || status === 401 || status === 408 || status === 429 || status >= 500;
}

export function errorMessage(e: unknown): string {
  const err = e as { status?: number; error?: { message?: string | string[] } };
  if (esFalloDeRed(e)) return 'Sin conexión con el servidor. Revisa el wifi.';
  const m = err?.error?.message;
  return (Array.isArray(m) ? m.join('; ') : m) || 'No se pudo completar la operación';
}

function read<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
function write(key: string, v: unknown[]): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* sin storage: vive en memoria */ }
}
