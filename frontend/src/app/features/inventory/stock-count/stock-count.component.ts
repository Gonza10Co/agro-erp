import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { CatalogoApi } from '../../../core/api/catalogo.api';
import { StockCountApi } from '../../../core/api/stock-count.api';
import { ProductoConfiguradoFull } from '../../../core/api/models/catalogo.models';
import { Talla } from '../../../core/api/models/pedidos.models';
import { ROLES_AJUSTE_PT } from '../../../core/api/models/inventario.models';
import {
  AppliedCount, CountScanResult, PrintedLabels, Quality, StockCountDetail, StockCountListItem, StockCountRow,
} from '../../../core/api/models/stock-count.models';
import { CountScanQueueService, errorMessage } from '../../../core/offline/count-scan-queue.service';
import { conRespaldoLocal } from '../../../core/offline/respaldo-local';
import { DetectorPistola } from '../../../core/pistola/detector-pistola';
import { sonar } from '../../../core/pistola/sonido-pistola';
import { BuscadorSelectComponent } from '../../../shared/ui/buscador-select/buscador-select.component';
import { ConfirmarAccionComponent } from '../../../shared/ui/confirmar-accion/confirmar-accion.component';
import { normalizarCodigoPar } from '../../fabricacion/codigo-par';
import { datosCajaDePar, printBoxLabels } from '../../fabricacion/etiqueta-par-pdf';

type Tab = 'label' | 'scan' | 'close';
interface LastScan { kind: 'ok' | 'warn' | 'error'; code: string; title: string; detail: string }

export const MAX_LABELS = 200;
const LAST_BATCH_KEY = 'agro.countLabels.last';
const VALID_CODE = /^(OF|INV)\d+-\d{4,}$/;

/**
 * Conteo de la bodega de producto terminado (JP, 2026-12-11): abrir, pegar un sticker con
 * código a cada par, leerlos todos y aplicar. Imprimir y leer no mueven el inventario.
 */
@Component({
  selector: 'app-stock-count',
  standalone: true,
  imports: [FormsModule, DatePipe, DecimalPipe, RouterLink, BuscadorSelectComponent, ConfirmarAccionComponent],
  templateUrl: './stock-count.component.html',
  styleUrl: './stock-count.component.css',
  host: { '(document:keydown)': 'onKey($event)' },
})
export class StockCountComponent implements OnInit {
  private readonly api = inject(StockCountApi);
  private readonly catalog = inject(CatalogoApi);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  readonly queue = inject(CountScanQueueService);
  private readonly detector = new DetectorPistola();
  private readonly scanInput = viewChild<ElementRef<HTMLInputElement>>('scanInput');
  private readonly refresh$ = new Subject<void>();
  /** Reemplazable en las pruebas. */
  printer = printBoxLabels;

  readonly canClose = ROLES_AJUSTE_PT.includes(this.auth.rol() ?? '');
  readonly maxLabels = MAX_LABELS;

  readonly loading = signal(true);
  readonly counts = signal<StockCountListItem[]>([]);
  readonly count = signal<StockCountDetail | null>(null);
  readonly products = signal<ProductoConfiguradoFull[]>([]);
  readonly sizes = signal<Talla[]>([]);
  readonly error = signal('');
  readonly notice = signal('');
  readonly busy = signal(false);
  readonly tab = signal<Tab>('label');

  // Abrir
  readonly chosen = signal<ProductoConfiguradoFull[]>([]);
  readonly pickerReset = signal(0);

  // Marcar
  readonly productId = signal<number | null>(null);
  readonly sizeId = signal<number | null>(null);
  readonly quality = signal<Quality>('PRIMERA');
  readonly quantity = signal<number | null>(null);
  readonly lastBatch = signal<(PrintedLabels & { countId: number }) | null>(readBatch());
  readonly voidCode = signal('');

  // Leer
  readonly lastScan = signal<LastScan | null>(null);
  readonly sessionScans = signal(0);

  // Cerrar
  readonly onlyDifferences = signal(true);
  readonly confirming = signal<'apply' | 'cancel' | null>(null);
  readonly applied = signal<AppliedCount | null>(null);

  readonly product = computed(() => this.count()?.products.find((p) => p.id === this.productId()) ?? null);
  readonly productSizes = computed(() => {
    const p = this.product();
    return p ? this.sizes().filter((s) => s.valor >= p.referencia.tallaMin.valor && s.valor <= p.referencia.tallaMax.valor) : [];
  });
  readonly canPrint = computed(() => {
    const q = this.quantity();
    return !!this.productId() && !!this.sizeId() && Number.isInteger(q) && q! >= 1 && q! <= MAX_LABELS && !this.busy();
  });
  readonly myBatch = computed(() => { const b = this.lastBatch(); return b && b.countId === this.count()?.id ? b : null; });
  readonly addable = computed(() => {
    const ids = new Set(this.count()?.products.map((p) => p.id) ?? this.chosen().map((p) => p.id));
    return this.products().filter((p) => !ids.has(p.id));
  });
  readonly rows = computed(() => {
    const c = this.count();
    if (!c?.summary) return [];
    const names = new Map(c.products.map((p) => [p.id, p.nombreComercial]));
    const sizes = new Map(this.sizes().map((s) => [s.id, s.valor]));
    return c.summary.rows
      .map((r) => ({ ...r, key: `${r.productId}|${r.sizeId}|${r.quality}`, product: names.get(r.productId) ?? '', size: sizes.get(r.sizeId) ?? 0,
        reservedBy: (c.reservedBy ?? []).filter((x) => x.productId === r.productId && x.sizeId === r.sizeId && x.quality === r.quality) }))
      .sort((a, b) => a.product.localeCompare(b.product) || a.size - b.size || a.quality.localeCompare(b.quality));
  });
  readonly reviewRows = computed(() => (this.onlyDifferences() ? this.rows().filter((r) => r.difference !== 0 || r.error) : this.rows()));
  readonly labelRows = computed(() => this.rows().filter((r) => r.productId === this.productId()));
  readonly totals = computed(() => {
    const rows = this.rows();
    const add = (f: (r: StockCountRow) => number) => rows.reduce((n, r) => n + f(r), 0);
    return { printed: add((r) => r.printed), scanned: add((r) => r.scanned), system: add((r) => r.system) };
  });
  readonly history = computed(() => this.counts().filter((c) => c.status !== 'OPEN'));

  readonly productLabel = (p: ProductoConfiguradoFull) => p.nombreComercial;
  readonly productSub = (p: ProductoConfiguradoFull) => p.codigo;

  ngOnInit(): void {
    this.catalog.listarProductos().pipe(conRespaldoLocal('count.products'), takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (p) => this.products.set(p), error: () => undefined });
    this.catalog.listarTallas().pipe(conRespaldoLocal('count.sizes'), takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (t) => this.sizes.set(t), error: () => undefined });
    this.queue.synced$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.refresh$.next());
    this.queue.rejected$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => sonar('error'));
    // Leyendo rápido no se pide el resumen por cada par: se espera a una pausa.
    this.refresh$.pipe(debounceTime(1500), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.reload());
    this.queue.start();
    this.load();
  }

  load(): void {
    this.api.list().pipe(conRespaldoLocal('count.list'), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (counts) => {
        this.counts.set(counts);
        const open = counts.find((c) => c.status === 'OPEN');
        if (open) this.reload(open.id);
        else { this.count.set(null); this.loading.set(false); }
      },
      error: (e) => { this.error.set(errorMessage(e)); this.loading.set(false); },
    });
  }

  reload(id = this.count()?.id): void {
    if (!id) return;
    this.api.detail(id).pipe(conRespaldoLocal('count.detail'), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (c) => {
        this.loading.set(false);
        // Otra persona lo cerró mientras tanto.
        if (c.status !== 'OPEN') { this.load(); return; }
        this.count.set(c);
        if (c.products.length === 1) this.productId.set(c.products[0].id);
      },
      error: (e) => { this.error.set(errorMessage(e)); this.loading.set(false); },
    });
  }

  selectTab(t: Tab): void {
    this.tab.set(t);
    this.error.set('');
    this.notice.set('');
    this.confirming.set(null);
    if (t !== 'label') this.reload();
    if (t === 'scan') this.focusScan();
  }

  // ── Abrir ──
  choose(p: ProductoConfiguradoFull): void {
    if (!this.chosen().some((x) => x.id === p.id)) this.chosen.update((c) => [...c, p]);
    this.pickerReset.update((n) => n + 1);
  }
  unchoose(id: number): void { this.chosen.update((c) => c.filter((p) => p.id !== id)); }
  openCount(): void {
    if (!this.chosen().length) return;
    this.run(this.api.open(this.chosen().map((p) => p.id)), () => {
      this.chosen.set([]);
      this.applied.set(null);
      this.tab.set('label');
      this.load();
    });
  }
  addToCount(p: ProductoConfiguradoFull): void {
    this.pickerReset.update((n) => n + 1);
    this.run(this.api.addProduct(this.count()!.id, p.id), () => {
      this.notice.set(`${p.nombreComercial} quedó en el conteo.`);
      this.pickProduct(p.id);
      this.reload();
    });
  }

  // ── Marcar ──
  pickProduct(id: number | null): void { this.productId.set(id); this.sizeId.set(null); this.quantity.set(null); }
  printLabels(): void {
    if (!this.canPrint()) return;
    const countId = this.count()!.id;
    this.run(
      this.api.printLabels(countId, { productId: this.productId()!, sizeId: this.sizeId()!, quality: this.quality(), quantity: this.quantity()! }),
      (r) => {
        const batch = { ...r, countId };
        this.lastBatch.set(batch);
        saveBatch(batch);
        this.quantity.set(null);
        void this.sendToPrinter(batch);
        this.reload();
      },
    );
  }
  async sendToPrinter(b: PrintedLabels): Promise<void> {
    const n = `${b.codes.length} ${b.codes.length === 1 ? 'sticker' : 'stickers'} de ${b.product.nombreComercial}, talla ${b.size}`;
    try {
      const r = await this.printer(
        b.codes.map((codigo) => datosCajaDePar({ codigo, talla: { valor: String(b.size) }, calidad: b.quality, productoConfigurado: b.product }, null)),
      );
      this.notice.set(r.via === 'impresora' ? `${n}: enviados a la impresora.` : `${n}: se bajó el PDF para imprimirlo a mano.`);
    } catch (e) {
      this.error.set(`No salieron ${n}. Dale a "Volver a imprimir". ${e instanceof Error ? e.message : ''}`);
    }
  }
  voidLabel(): void {
    const code = normalizarCodigoPar(this.voidCode());
    if (!code) return;
    this.run(this.api.voidLabel(this.count()!.id, code), () => {
      this.voidCode.set('');
      this.notice.set(`${code} quedó anulado. Imprime otro para ese par.`);
      // Que "volver a imprimir" no saque otra vez el que se acaba de anular.
      const b = this.lastBatch();
      if (b?.codes.includes(code)) {
        const codes = b.codes.filter((c) => c !== code);
        const next = codes.length ? { ...b, codes } : null;
        this.lastBatch.set(next);
        saveBatch(next);
      }
      this.reload();
    });
  }

  // ── Leer ──
  /** La pistola también funciona si el foco no está en el campo. */
  onKey(ev: KeyboardEvent): void {
    if (!this.count() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const el = document.activeElement as HTMLElement | null;
    if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
    const code = this.detector.tecla(ev.key, ev.timeStamp);
    if (!code) return;
    ev.preventDefault();
    this.scan(code);
  }
  submitScan(): void {
    // Se lee y se vacía el campo mismo: con ngModel la pistola va más rápido que el refresco
    // y el código siguiente quedaba pegado al anterior.
    const el = this.scanInput()?.nativeElement;
    const code = normalizarCodigoPar(el?.value ?? '');
    if (el) el.value = '';
    if (code) this.scan(code);
  }
  scan(code: string): void {
    const c = this.count();
    if (!c) return;
    if (this.tab() !== 'scan') this.selectTab('scan');
    if (!VALID_CODE.test(code)) {
      this.show('error', code, 'No es un código de par', 'Lee el sticker de la caja o el de la lengua.');
      return;
    }
    this.queue.scan(c.id, code).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (o) => {
        if (o.type === 'sent') this.onCounted(o.result);
        else if (o.type === 'queued') {
          this.sessionScans.update((n) => n + 1);
          this.show('ok', code, 'Guardado sin señal', 'Se envía solo cuando vuelva. Sigue leyendo.');
        } else this.show('warn', code, 'Ya lo habías leído', 'Está guardado y se envía cuando vuelva la señal.');
      },
      error: (e) => this.show('error', code, 'No se contó', errorMessage(e)),
    });
  }
  private onCounted(r: CountScanResult): void {
    const detail = `Talla ${r.size}${r.quality === 'SEGUNDA' ? ', SEGUNDA' : ''}. Van ${r.scanned} de esta talla.`;
    if (r.result === 'REPEATED') this.show('warn', r.code, `${r.product}: ya estaba contado`, detail);
    else {
      this.sessionScans.update((n) => n + 1);
      this.show('ok', r.code, r.product, detail);
    }
    this.refresh$.next();
  }
  private show(kind: LastScan['kind'], code: string, title: string, detail: string): void {
    sonar(kind === 'ok' ? 'ok' : kind === 'warn' ? 'alerta' : 'error');
    this.lastScan.set({ kind, code, title, detail });
    this.focusScan();
  }
  private focusScan(): void { setTimeout(() => this.scanInput()?.nativeElement.focus()); }

  // ── Cerrar ──
  apply(): void {
    const c = this.count();
    const t = c?.summary?.totals;
    if (!c || !t) return;
    this.confirming.set(null);
    this.run(
      this.api.apply(c.id, { counted: t.counted, system: t.system }),
      (r) => { this.applied.set(r); this.load(); },
      // Si cambió mientras revisaba, la tabla tiene que mostrar lo nuevo.
      () => this.reload(),
    );
  }
  cancelCount(): void {
    this.confirming.set(null);
    this.run(this.api.cancel(this.count()!.id), () => this.load());
  }

  private run<T>(req: import('rxjs').Observable<T>, ok: (r: T) => void, fail?: () => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    req.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => { this.busy.set(false); ok(r); },
      error: (e) => { this.busy.set(false); this.error.set(errorMessage(e)); fail?.(); },
    });
  }
}

/** La última tanda sobrevive a un F5: si la impresora falló, los códigos ya existen. */
function readBatch(): (PrintedLabels & { countId: number }) | null {
  try { return JSON.parse(localStorage.getItem(LAST_BATCH_KEY) ?? 'null'); } catch { return null; }
}
function saveBatch(b: (PrintedLabels & { countId: number }) | null): void {
  try {
    if (b) localStorage.setItem(LAST_BATCH_KEY, JSON.stringify(b));
    else localStorage.removeItem(LAST_BATCH_KEY);
  } catch { /* sin storage */ }
}
