import { Injectable, inject } from '@angular/core';
import { FabricacionApi } from '../../core/api/fabricacion.api';
import { BoxLabels } from '../../core/api/models/fabricacion.models';
import { CalidadPT } from '../../core/api/models/inventario.models';
import { BoxLabelSource } from './etiqueta-par-pdf';

export const BOX_LABELS_KEY = 'agro.boxLabels';

/**
 * Stickers de caja guardados en el computador de PT (Valen, 2026-12-10): con la señal
 * yéndose a ratos, en empaque no pueden parar a esperar. Trae cada tanto los datos de los
 * pares que vienen hacia PT y el sticker sale sin preguntarle nada al servidor.
 */
@Injectable({ providedIn: 'root' })
export class BoxLabelCacheService {
  private readonly api = inject(FabricacionApi);
  private labels = new Map<string, BoxLabelSource>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private loading = false;
  /** Cada cuánto se actualiza. En las pruebas va en 0: sin reloj. */
  pollMs = 2 * 60_000;

  constructor() {
    try {
      const saved = localStorage.getItem(BOX_LABELS_KEY);
      if (saved) this.index(JSON.parse(saved) as BoxLabels);
    } catch { /* copia dañada o sin storage: se vuelve a traer */ }
  }

  /** Empieza a mantener la copia al día (varias llamadas no duplican el reloj). */
  start(): void {
    this.refresh();
    if (!this.timer && this.pollMs > 0) this.timer = setInterval(() => this.refresh(), this.pollMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get(code: string): BoxLabelSource | undefined {
    return this.labels.get(code);
  }

  /** El servidor acaba de decir el grado del par: la copia no puede reimprimirlo con el viejo. */
  setQuality(code: string, calidad: CalidadPT): void {
    const l = this.labels.get(code);
    if (l) this.labels.set(code, { ...l, calidad });
  }

  private refresh(): void {
    if (this.loading) return;
    this.loading = true;
    this.api.boxLabels().subscribe({
      next: (r) => {
        this.loading = false;
        this.index(r);
        try {
          localStorage.setItem(BOX_LABELS_KEY, JSON.stringify(r));
        } catch { /* sin storage: la copia vive en memoria */ }
      },
      error: () => { this.loading = false; },
    });
  }

  private index(r: BoxLabels): void {
    const products = new Map(r.products.map((p) => [p.id, p]));
    const next = new Map<string, BoxLabelSource>();
    for (const p of r.pairs) {
      const productoConfigurado = products.get(p.productId);
      // Sin producto el sticker saldría sin referencia ni color: mejor que lo pida al servidor.
      if (productoConfigurado) next.set(p.code, { codigo: p.code, talla: { valor: p.size }, calidad: p.quality, productoConfigurado });
    }
    this.labels = next;
  }
}
