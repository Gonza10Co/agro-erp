import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PairCorrectionApi, PairCorrectionResult, PairToCorrect } from '../../../core/api/pair-correction.api';

/**
 * Corregir la marca de pares (JP, 2026-12-12): en Preparación se pegaron stickers de
 * FORTIA en botas PASTORE. Se leen los pares, se elige el producto que de verdad son
 * (misma referencia) y el sistema mueve el par, su saldo en bodega y su reserva.
 */
@Component({
  selector: 'app-pair-correction',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="page">
      <header class="page-head">
        <h1>Corregir marca de pares</h1>
        <p class="cell-sub">Para pares a los que se les pegó el sticker de otro producto de la misma referencia (por ejemplo, sticker de FORTIA en una bota PASTORE). No hay que reimprimir: el código sigue siendo el mismo.</p>
      </header>

      <section class="card">
        <label class="cb-label" for="pc-scan">Lee el código de cada par</label>
        <input id="pc-scan" class="cb-input" autocomplete="off" placeholder="Pistola o teclado, y Enter" (keydown.enter)="leer($any($event.target))" />
        @if (aviso()) { <p class="msg-error">{{ aviso() }}</p> }

        @if (pares().length) {
          <div class="table-scroll">
            <table class="data">
              <thead><tr><th>Código</th><th>Dice el sistema</th><th>Talla</th><th>Dónde está</th><th></th></tr></thead>
              <tbody>
                @for (p of pares(); track p.codigo) {
                  <tr>
                    <td class="cell-mono">{{ p.codigo }}</td>
                    <td>{{ p.producto.nombre }}</td>
                    <td class="cell-mono">{{ p.talla }}</td>
                    <td>{{ p.estado === 'TERMINADO' ? 'En bodega' : 'En proceso (' + p.celula + ')' }}</td>
                    <td><button class="btn btn-ghost btn-sm" type="button" (click)="quitar(p.codigo)">Quitar</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <div class="form-row">
            <label class="cb-label" for="pc-dest">De verdad son</label>
            <select id="pc-dest" class="cb-input" [ngModel]="destino()" (ngModelChange)="destino.set($event)">
              <option [ngValue]="null">Elige el producto correcto</option>
              @for (o of opciones(); track o.id) { <option [ngValue]="o.id">{{ o.nombre }}</option> }
            </select>
            <label class="cb-label" for="pc-reason">Motivo</label>
            <input id="pc-reason" class="cb-input" maxlength="500" placeholder="Ej. sticker de FORTIA pegado en bota PASTORE en Preparación"
              [ngModel]="motivo()" (ngModelChange)="motivo.set($event)" />
          </div>
          <div class="actions">
            <button class="btn btn-secondary" type="button" (click)="limpiar()">Empezar de nuevo</button>
            <button class="btn btn-primary" type="button" [class.is-loading]="enviando()" [disabled]="!puedeAplicar()" (click)="aplicar()">
              Corregir {{ pares().length }} {{ pares().length === 1 ? 'par' : 'pares' }}
            </button>
          </div>
        }
      </section>

      @if (resultado(); as r) {
        <section class="card">
          <h2>{{ r.changed }} de {{ r.results.length }} quedaron como {{ r.product }}</h2>
          <ul class="result-list">
            @for (x of r.results; track x.code) {
              <li [class.bad]="!x.ok"><span class="cell-mono">{{ x.code }}</span> · {{ x.message }}</li>
            }
          </ul>
        </section>
      }
    </div>
  `,
  styles: [`
    .card{margin-top:var(--sp-4);padding:var(--sp-4);border:var(--bw) solid var(--border);border-radius:var(--r-md);background:var(--surface)}
    .form-row{display:grid;grid-template-columns:auto 1fr;gap:var(--sp-2) var(--sp-3);align-items:center;margin-top:var(--sp-4)}
    .actions{display:flex;justify-content:flex-end;gap:var(--sp-3);margin-top:var(--sp-4)}
    .msg-error{color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-2)}
    .result-list{margin:var(--sp-2) 0 0;padding-left:var(--sp-4)}
    .result-list .bad{color:var(--error)}
    .table-scroll{margin-top:var(--sp-3)}
  `],
})
export class PairCorrectionComponent {
  private readonly api = inject(PairCorrectionApi);
  pares = signal<PairToCorrect[]>([]);
  destino = signal<number | null>(null);
  motivo = signal('');
  aviso = signal('');
  enviando = signal(false);
  resultado = signal<PairCorrectionResult | null>(null);

  /** Las opciones salen del primer par: todos tienen que ser de la misma referencia. */
  opciones = computed(() => this.pares()[0]?.opciones ?? []);
  puedeAplicar = computed(() => !this.enviando() && this.pares().length > 0 && this.destino() != null && this.motivo().trim().length >= 3);

  leer(input: HTMLInputElement): void {
    const code = input.value.trim();
    input.value = '';
    if (!code) return;
    this.aviso.set('');
    this.api.lookUp(code).subscribe({
      next: (p) => {
        if (this.pares().some((x) => x.codigo === p.codigo)) return this.aviso.set(`${p.codigo} ya está en la lista`);
        if (p.yaDespachado) return this.aviso.set(`${p.codigo} ya salió en un despacho: no se corrige`);
        const primero = this.pares()[0];
        if (primero && primero.referenciaId !== p.referenciaId)
          return this.aviso.set(`${p.codigo} es de otra referencia: corrige una referencia a la vez`);
        if (!p.opciones.length) return this.aviso.set(`${p.codigo}: su pedido no lleva otra marca de esa referencia`);
        this.resultado.set(null);
        this.pares.update((l) => [...l, p]);
      },
      error: (e) => this.aviso.set(e?.error?.message ?? `No se pudo leer ${code}`),
    });
  }

  quitar(code: string): void { this.pares.update((l) => l.filter((p) => p.codigo !== code)); }

  limpiar(): void {
    this.pares.set([]);
    this.destino.set(null);
    this.motivo.set('');
    this.aviso.set('');
  }

  aplicar(): void {
    const d = this.destino();
    if (!this.puedeAplicar() || d == null) return;
    this.enviando.set(true);
    this.api.apply(this.pares().map((p) => p.codigo), d, this.motivo().trim()).subscribe({
      next: (r) => {
        this.enviando.set(false);
        this.resultado.set(r);
        const fallidos = new Set(r.results.filter((x) => !x.ok).map((x) => x.code));
        this.pares.update((l) => l.filter((p) => fallidos.has(p.codigo)));
      },
      error: (e) => { this.enviando.set(false); this.aviso.set(e?.error?.message ?? 'No se pudo corregir'); },
    });
  }
}
