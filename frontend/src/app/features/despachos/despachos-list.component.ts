import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DespachosApi } from '../../core/api/despachos.api';
import { AuthService } from '../../core/auth/auth.service';
import { puedeEditar } from '../../core/auth/modulos';
import { FacturasApi } from '../../core/api/facturas.api';
import { DespachoListItem } from '../../core/api/models/pedidos.models';
import { deliveryLabel } from '../../shared/dispatch/dispatch-labels';
import { hojaListaEmbarque, nombreArchivoEmbarque } from '../../shared/dispatch/packing-list';
import { avisoRotuloIncompleto, descargarRotulos } from '../../shared/dispatch/packing-labels-pdf';
import { descargarXlsx } from '../../shared/xlsx/xlsx-mini';
import { motivoFalloEtiqueta } from '../fabricacion/etiqueta-par-pdf';

@Component({
  selector: 'app-despachos-list',
  standalone: true,
  imports: [DatePipe],
  template: `
    <div class="page">
      <div class="page-header"><div class="ph-title">Despachos</div></div>
      <div class="card"><div class="card-body">
        @if (despachos().length) {
          <table class="tbl">
            <thead><tr><th>Despacho</th><th>OP</th><th>Entrega</th><th>Cliente</th><th class="num">Pares</th><th>Entrega en</th><th>Fecha</th><th>Autorizado</th><th>Embarque</th><th>Factura</th></tr></thead>
            <tbody>
              @for (d of despachos(); track d.id) {
                <tr>
                  <td class="mono">DSP-{{ d.consecutivo }}</td>
                  <td class="mono">OP-{{ d.op.consecutivo }}@if (esParcial(d)) { <span class="badge badge-accent">parcial</span> }</td>
                  <td>@if (entrega(d); as e) { <span class="badge" [class.badge-success]="d.isFinal" [class.badge-neutral]="!d.isFinal">{{ e }}</span> } @else { <span class="cell-sub">—</span> }</td>
                  <td>{{ d.op.oc.cliente.nombre }}</td>
                  <td class="mono num">{{ pares(d) }}</td>
                  <td>{{ d.direccionEntrega || '—' }}</td>
                  <td>{{ d.fecha | date:'dd MMM y' }}</td>
                  <td>@if (d.autorizadoPorId) { <span class="badge badge-accent">autorizado</span> } @else { <span class="cell-sub">—</span> }</td>
                  <td class="emb">
                    <button class="btn btn-ghost btn-sm" type="button" [disabled]="bajando() !== null" title="Lista de embarque en Excel" (click)="listaEmbarque(d)">Lista</button>
                    @if (d._count?.packages) {
                      <button class="btn btn-ghost btn-sm" type="button" [disabled]="bajando() !== null" [title]="'Rótulos de los ' + d._count?.packages + ' bultos (PDF)'" (click)="rotulos(d)">Rótulos</button>
                    }
                  </td>
                  <td>
                    @if (d.factura) {
                      <button class="btn btn-ghost btn-sm" type="button" (click)="verFactura()">FAC-{{ d.factura.consecutivo }}</button>
                    } @else if (puedeEditar) {
                      <button class="btn btn-primary btn-sm" type="button" [class.is-loading]="facturando() === d.id" [disabled]="facturando() !== null" (click)="facturar(d)">Facturar</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <div class="empty"><h4>Sin despachos todavía</h4><p class="cell-sub">Los despachos aparecerán acá cuando se despache una OP.</p></div>
        }
        @if (error()) { <p style="color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-3)">{{ error() }}</p> }
        @if (avisoRotulo()) { <p class="aviso-rotulo" role="status" style="color:var(--warning);font-size:var(--text-sm);margin-top:var(--sp-3)">{{ avisoRotulo() }}</p> }
      </div></div>
    </div>
  `,
  styles: [`
    .tbl{width:100%;border-collapse:collapse}
    .tbl th{text-align:left;font-size:var(--text-caption);color:var(--text-subtle);font-weight:var(--fw-medium);padding:0 0 var(--sp-2);border-bottom:var(--bw) solid var(--border)}
    .tbl td{padding:var(--sp-3) var(--sp-3) var(--sp-3) 0;border-bottom:var(--bw) solid var(--border);font-size:var(--text-sm)}
    .mono{font-family:var(--font-mono)}
    .tbl th.num,.tbl td.num{text-align:right;padding-right:var(--sp-4)}
    .emb{white-space:nowrap}
  `],
})
export class DespachosListComponent implements OnInit {
  private readonly api = inject(DespachosApi);
  /** Solo consulta: esconde los botones que escriben. */
  readonly puedeEditar = puedeEditar(inject(AuthService).rol());
  private readonly facturasApi = inject(FacturasApi);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  despachos = signal<DespachoListItem[]>([]);
  facturando = signal<number | null>(null);
  error = signal('');

  ngOnInit(): void { this.cargar(); }

  cargar(): void {
    this.api.listar().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((d) => this.despachos.set(d));
  }

  facturar(d: DespachoListItem): void {
    if (this.facturando() !== null) return;
    this.facturando.set(d.id); this.error.set('');
    this.facturasApi.facturar({ despachoId: d.id })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => { this.facturando.set(null); this.router.navigateByUrl('/facturas'); },
        error: (e) => { this.facturando.set(null); this.error.set(this.msg(e)); },
      });
  }

  /** Parte de un despacho parcial: la OP salió en varios despachos o sigue abierta. */
  esParcial(d: DespachoListItem): boolean {
    return (d.op._count?.despachos ?? 1) > 1 || (!!d.op.estado && d.op.estado !== 'DESPACHADA');
  }

  /** "Entrega 2" o "Entrega 3 (final)": el número del despacho dentro de su pedido. */
  entrega(d: DespachoListItem): string | null {
    return deliveryLabel(d.deliveryNumber, d.isFinal);
  }

  pares(d: DespachoListItem): number {
    return (d.lineas ?? []).reduce((a, l) => a + l.cantidad, 0);
  }

  /** Qué despacho está bajando su lista o sus rótulos (uno a la vez). */
  bajando = signal<number | null>(null);
  /** Rótulo sin ciudad o sin dirección: qué falta y dónde corregirlo. */
  avisoRotulo = signal<string | null>(null);

  /** La lista de embarque en Excel: una fila por bulto con los pares por talla. */
  listaEmbarque(d: DespachoListItem): void {
    if (this.bajando() !== null) return;
    this.bajando.set(d.id); this.error.set('');
    this.api.packingList(d.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (pl) => { this.bajando.set(null); descargarXlsx(nombreArchivoEmbarque(pl), [hojaListaEmbarque(pl)]); },
      error: (e) => { this.bajando.set(null); this.error.set(this.msg(e, 'No se pudo bajar la lista de embarque')); },
    });
  }

  /** Los rótulos de los bultos en PDF (bolsas de a dos por hoja, cajas de a una). */
  rotulos(d: DespachoListItem): void {
    if (this.bajando() !== null) return;
    this.bajando.set(d.id); this.error.set(''); this.avisoRotulo.set(null);
    this.api.packingList(d.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (pl) => {
        // Salen igual (con raya para llenar a mano), pero se avisa qué falta y dónde corregirlo.
        this.avisoRotulo.set(avisoRotuloIncompleto(pl));
        descargarRotulos(pl)
          .catch((e) => this.error.set(motivoFalloEtiqueta(e, 'generar los rótulos')))
          .finally(() => this.bajando.set(null));
      },
      error: (e) => { this.bajando.set(null); this.error.set(this.msg(e, 'No se pudieron bajar los rótulos')); },
    });
  }

  verFactura(): void { this.router.navigateByUrl('/facturas'); }

  private msg(e: any, porDefecto = 'No se pudo facturar'): string {
    const m = e?.error?.message;
    return Array.isArray(m) ? m.join(' ') : (m ?? porDefecto);
  }
}
