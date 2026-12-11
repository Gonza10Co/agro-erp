import { Component, OnInit, inject, input, output, signal, DestroyRef } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PedidosApi } from '../../../core/api/pedidos.api';
import { LineasApi, Linea } from '../../../core/api/lineas.api';
import { ClientesApi } from '../../../core/api/clientes.api';
import { OrdenCompra, OCLinea, EstadoOP, ResumenCosteoOC, SedeCliente } from '../../../core/api/models/pedidos.models';
import { AuthService } from '../../../core/auth/auth.service';
import { puedeEditar, puedeVerSeccion } from '../../../core/auth/modulos';
import { ToastService } from '../../../core/notificaciones/toast.service';
import { badgeOC, badgeOP } from './estado-badge';
import { destinoAlEditar, hoyColombia } from './oc-crear.util';
import { armarProforma } from './oc-proforma.util';
import { descargarProformaPdf } from './oc-proforma-pdf';

interface LineaEdit {
  productoConfiguradoId: number;
  nombre: string;
  codigo: string;
  precioUnitario: number | null;
  tallas: { tallaId: number; valor: number; cantidad: number }[];
}

@Component({
  selector: 'app-oc-detalle',
  standalone: true,
  imports: [DatePipe, DecimalPipe, RouterLink, FormsModule],
  template: `
    @if (cargando()) {
      <p class="cell-sub">Cargando orden…</p>
    }
    @if (!cargando() && oc(); as o) {
      <div class="kv-list">
        <div class="kv"><span class="k">Cliente</span><span class="v">{{ o.cliente?.nombre }}</span></div>
        <div class="kv"><span class="k">NIT</span><span class="v cell-mono">{{ o.cliente?.nit }}</span></div>
        <div class="kv"><span class="k">OC cliente</span><span class="v">{{ o.ocCliente || '—' }}</span></div>
        @if (o.paraStock) { <div class="kv"><span class="k">Tipo</span><span class="v">Pedido de mínimos (para stock)</span></div> }
        <div class="kv"><span class="k">Fecha del pedido del cliente</span><span class="v">
          @if (o.estado === 'ANULADA' || !puedeEditar) { {{ o.fechaPedidoCliente ? o.fechaPedidoCliente.slice(0, 10) : '—' }} }
          @else {
            <input class="input fecha-pedido-cliente" type="date" style="max-width:180px" aria-label="Fecha del pedido del cliente"
                   [max]="hoy" [value]="o.fechaPedidoCliente ? o.fechaPedidoCliente.slice(0, 10) : ''" [disabled]="guardandoFechaPedido()"
                   (change)="guardarFechaPedidoCliente($any($event.target).value)" />
          }
          <span class="cell-sub subido-erp"> Subido al ERP: {{ o.fecha | date:'dd/MM/yyyy' }}</span>
        </span></div>
        <div class="kv"><span class="k">Fecha de entrega</span><span class="v">
          @if (o.estado === 'ANULADA' || !puedeEditar) { {{ o.fechaEntrega ? o.fechaEntrega.slice(0, 10) : '—' }} }
          @else {
            <input class="input fecha-entrega" type="date" style="max-width:180px" aria-label="Fecha de entrega"
                   [value]="o.fechaEntrega ? o.fechaEntrega.slice(0, 10) : ''" [disabled]="guardandoFecha()"
                   (change)="guardarFechaEntrega($any($event.target).value)" />
            @if (!o.fechaEntrega) { <span class="cell-sub"> sin fecha: se estima a 15 días de confirmado</span> }
          }
        </span></div>
        <div class="kv"><span class="k">Vendedor</span><span class="v">
          @if (o.estado === 'ANULADA' || !puedeEditar) { {{ o.vendedor || '—' }} }
          @else {
            <input class="input vendedor" type="text" maxlength="80" style="max-width:260px" aria-label="Vendedor del pedido" placeholder="Quién lo vendió"
                   [value]="o.vendedor ?? ''" [disabled]="guardandoVendedor()"
                   (change)="guardarVendedor($any($event.target).value)" />
          }
        </span></div>
        <!-- Se corrige en cualquier estado salvo anulado, también cerrado (JP, 11-dic: rótulo incompleto). -->
        <div class="kv"><span class="k">Entrega en</span><span class="v">
          @if (!editandoDestino()) {
            {{ o.direccionDespacho || '—' }}
            @if (puedeEditar && o.estado !== 'ANULADA' && !editando()) {
              <button class="btn btn-ghost btn-sm btn-editar-destino" type="button" (click)="editarDestino()">Editar</button>
            }
          } @else {
            <span class="destino-edit">
              @if (destinoSedes().length > 0) {
                <select class="input destino-sede" aria-label="Sede de entrega" [ngModel]="destinoSedeId()" (ngModelChange)="destinoSedeId.set($event)" name="destinoSede">
                  @for (s of destinoSedes(); track s.id) {
                    <option [ngValue]="s.id">{{ s.nombre }}: {{ s.direccion }}, {{ s.ciudad }}@if (s.esPrincipal) { (principal) }</option>
                  }
                  <option [ngValue]="null">Otra dirección…</option>
                </select>
              }
              @if (destinoSedeId() === null) {
                <input class="input destino-direccion" type="text" maxlength="300" aria-label="Dirección de entrega"
                       placeholder="Dirección, ciudad" [(ngModel)]="destinoTexto" name="destinoTexto" />
              }
              @if (o.ordenProduccion) {
                <span class="cell-sub">El cambio llega a los despachos del pedido y a sus rótulos.</span>
              }
              <span class="destino-acc">
                <button class="btn btn-ghost btn-sm" type="button" [disabled]="guardandoDestino()" (click)="editandoDestino.set(false)">Cancelar</button>
                <button class="btn btn-primary btn-sm btn-guardar-destino" type="button" [class.is-loading]="guardandoDestino()" [disabled]="guardandoDestino()" (click)="guardarDestino()">Guardar</button>
              </span>
            </span>
          }
        </span></div>
        @if (o.observaciones) {
          <div class="kv"><span class="k">Observaciones</span><span class="v obs-oc">{{ o.observaciones }}</span></div>
        }
        @if (puedeVerLinea) {
          <div class="kv"><span class="k">Línea de producción</span><span class="v">{{ o.linea?.nombre || '—' }}</span></div>
        }
        <div class="kv"><span class="k">Estado</span><span class="v"><span class="badge {{ badge(o).clase }}"><span class="dot"></span>{{ badge(o).label }}</span></span></div>
        @if (o.ordenProduccion; as op) {
          <div class="kv"><span class="k">Orden de producción</span><span class="v">OP #{{ op.consecutivo }} <span class="badge {{ badgeOp(op.estado).clase }}"><span class="dot"></span>{{ badgeOp(op.estado).label }}</span></span></div>
        }
      </div>

      <!-- Novedad del pedido (David, gerente, 01-dic): por qué va demorado o qué pasa.
           Se escribe en CUALQUIER estado, aunque el pedido confirmado ya no se edite. -->
      <section class="novedad" [class.novedad-vacia]="!o.followUpNote" aria-labelledby="novedad-h">
        <div class="novedad-head">
          <span id="novedad-h" class="novedad-t">Novedad del pedido</span>
          @if (puedeEditar && !editandoNota()) {
            <button class="btn btn-ghost btn-sm btn-editar-nota" type="button" (click)="editarNota()">{{ o.followUpNote ? 'Editar' : 'Agregar' }}</button>
          }
        </div>
        @if (editandoNota()) {
          <textarea class="input nota-input" rows="3" [maxlength]="notaMax" aria-label="Novedad del pedido"
                    placeholder="Ej.: falta material, esperando suela…" [(ngModel)]="notaTexto" name="notaTexto"></textarea>
          <div class="novedad-acc">
            <span class="cell-sub">{{ notaTexto.length }}/{{ notaMax }} · vacía la borra</span>
            <button class="btn btn-ghost btn-sm" type="button" [disabled]="guardandoNota()" (click)="editandoNota.set(false)">Cancelar</button>
            <button class="btn btn-primary btn-sm btn-guardar-nota" type="button" [class.is-loading]="guardandoNota()" [disabled]="guardandoNota()" (click)="guardarNota()">Guardar</button>
          </div>
        } @else if (o.followUpNote) {
          <p class="novedad-txt">{{ o.followUpNote }}</p>
          <span class="cell-sub novedad-meta">{{ o.followUpNoteBy?.username || 'Alguien' }} · {{ o.followUpNoteAt | date:'dd/MM/yyyy HH:mm' }}</span>
        } @else {
          <span class="cell-sub">Sin novedad.</span>
        }
      </section>

      <div class="drawer-section-h">Líneas</div>

      @if (!editando()) {
        @for (l of o.lineas || []; track l.id) {
          <div style="margin-bottom:var(--sp-4)">
            <div style="display:flex;justify-content:space-between;align-items:baseline;font-weight:var(--fw-medium);margin-bottom:var(--sp-2)">
              <span>{{ l.productoConfigurado?.nombreComercial }}
                <span class="cell-sub cell-mono">{{ l.productoConfigurado?.codigo }}</span>
                @if (l.calidad === 'SEGUNDA') { <span class="badge-seg">Segunda</span> }</span>
              <span class="cell-sub cell-mono">{{ l.precioUnitario ? (moneda(precio(l)) + ' /par') : 'sin precio' }}</span>
            </div>
            <table class="data">
              <thead><tr><th>Talla</th><th class="num">Cantidad</th></tr></thead>
              <tbody>
                @for (t of l.tallas; track t.id) {
                  <tr><td>{{ t.talla?.valor }}</td><td class="num">{{ t.cantidad }}</td></tr>
                }
              </tbody>
            </table>
            <div class="kv" style="font-weight:var(--fw-medium)"><span class="k">Subtotal línea</span><span class="v cell-mono">{{ moneda(subtotalLinea(l)) }}</span></div>
          </div>
        }
        <div class="kv" style="font-weight:var(--fw-semibold);border-top:var(--bw) solid var(--border);padding-top:var(--sp-3)">
          <span>Total OC (sin IVA)</span><span class="cell-mono">{{ moneda(totalOC()) }}</span>
        </div>

        @if (puedeVerCosteo && costeo(); as c) {
          <div class="drawer-section-h">Costo y utilidad</div>
          <div class="kv-list">
            <div class="kv"><span class="k">Venta</span><span class="v cell-mono">{{ moneda(c.totalVenta) }}</span></div>
            <div class="kv"><span class="k">Costo estimado (materiales)</span><span class="v cell-mono">{{ moneda(c.costoTotal) }}</span></div>
            <div class="kv" style="font-weight:var(--fw-semibold)">
              <span class="k">Utilidad</span>
              <span class="v cell-mono" [style.color]="c.utilidad >= 0 ? 'var(--success)' : 'var(--error)'">{{ moneda(c.utilidad) }}</span>
            </div>
            <div class="kv"><span class="k">Margen</span><span class="v cell-mono">{{ c.margenPct | number:'1.0-1' }}%</span></div>
            @if (c.materialesSinCosto > 0) {
              <div class="kv"><span class="cell-sub">⚠️ {{ c.materialesSinCosto }} insumo(s) sin costo cargado — el costo es parcial.</span></div>
            }
          </div>
        }
      } @else {
        <!-- Modo edición: ajustar cantidades y precios (solo en BORRADOR) -->
        <div class="field" style="margin-bottom:var(--sp-4)">
          <label class="label">Observaciones</label>
          <input class="input" [(ngModel)]="edObs" name="edObs" />
        </div>
        <div class="field" style="margin-bottom:var(--sp-4)">
          <label class="label">Dirección de despacho</label>
          <input class="input" [(ngModel)]="edDireccionDespacho" name="edDireccionDespacho" />
        </div>
        @for (le of edLineas(); track le.productoConfiguradoId) {
          <div style="margin-bottom:var(--sp-4)">
            <div style="display:flex;justify-content:space-between;align-items:center;font-weight:var(--fw-medium);margin-bottom:var(--sp-2);gap:var(--sp-3)">
              <span>{{ le.nombre }} <span class="cell-sub cell-mono">{{ le.codigo }}</span></span>
              <span class="cell-sub">Precio/par <input type="number" min="0" step="1000" style="width:110px" class="input" [(ngModel)]="le.precioUnitario" [name]="'precio'+le.productoConfiguradoId" /></span>
            </div>
            <table class="data">
              <thead><tr><th>Talla</th><th class="num">Cantidad</th></tr></thead>
              <tbody>
                @for (t of le.tallas; track t.tallaId) {
                  <tr><td>{{ t.valor }}</td><td class="num"><input type="number" min="0" style="width:90px;text-align:right" class="input" [(ngModel)]="t.cantidad" [name]="'cant'+le.productoConfiguradoId+'_'+t.tallaId" /></td></tr>
                }
              </tbody>
            </table>
          </div>
        }
      }

      @if (error()) { <p style="color:var(--error);font-size:var(--text-sm);margin:var(--sp-3) 0">{{ error() }}</p> }

      @if (o.estado === 'BORRADOR' && editando()) {
        <div class="drawer-foot" style="gap:var(--sp-2);align-items:center">
          <button class="btn btn-primary" type="button" [class.is-loading]="accion()" [disabled]="accion()" (click)="guardarEdicion()">Guardar cambios</button>
          <button class="btn btn-ghost" type="button" [disabled]="accion()" (click)="cancelarEdicion()">Cancelar</button>
          <!-- Eliminar vive en el modo edición: es la otra forma de "deshacer" la cotización. -->
          @if (puedeVerProforma) {
            @if (!confirmandoEliminar()) {
              <button class="btn btn-ghost" type="button" style="color:var(--error);margin-left:auto" [disabled]="accion()" (click)="confirmandoEliminar.set(true)">Eliminar</button>
            } @else {
              <span class="cell-sub" style="margin-left:auto">¿Eliminar del todo?</span>
              <button class="btn btn-ghost" type="button" style="color:var(--error)" [class.is-loading]="accion()" [disabled]="accion()" (click)="eliminar()">Sí, eliminar</button>
              <button class="btn btn-ghost" type="button" [disabled]="accion()" (click)="confirmandoEliminar.set(false)">No</button>
            }
          }
        </div>
      } @else if (o.estado === 'BORRADOR') {
        <div class="drawer-foot" style="gap:var(--sp-2);align-items:center;flex-wrap:wrap">
          @if (puedeVerProforma) {
            @if (emisores().length > 1) {
              <select class="input" style="width:auto" [(ngModel)]="emisorId" name="emisorProforma">
                @for (e of emisores(); track e.id) {
                  <option [ngValue]="e.id">{{ e.nombre }}</option>
                }
              </select>
            }
            <button class="btn btn-accent" type="button" [title]="emisores().length ? '' : 'Ninguna línea tiene datos de emisor configurados'" [class.is-loading]="generandoPdf()" [disabled]="generandoPdf() || !emisores().length" (click)="descargarProforma()">Cotización PDF</button>
          }
          @if (puedeEditar) {
            <button class="btn btn-primary" type="button" [class.is-loading]="accion()" [disabled]="accion()" (click)="confirmar()">Confirmar OC</button>
            <button class="btn btn-ghost" type="button" [disabled]="accion()" (click)="entrarEdicion()">Editar</button>
          }
        </div>
      } @else if (o.estado === 'CONFIRMADA' && puedeEditar) {
        <div class="drawer-foot">
          <button class="btn btn-accent" type="button" [class.is-loading]="accion()" [disabled]="accion()" (click)="generarOP()">Generar OP</button>
        </div>
      }

      @if (puedeDevolverBorrador && (o.estado === 'CONFIRMADA' || o.estado === 'EN_PRODUCCION')) {
        @if (!confirmandoDevolver()) {
          <div class="drawer-foot">
            <button class="btn btn-ghost btn-devolver-borrador" type="button" [disabled]="accion()" (click)="pedirDevolverBorrador()">Devolver a borrador</button>
          </div>
        } @else {
          <div class="confirm-devolver" role="alertdialog" aria-labelledby="devolver-titulo">
            <p id="devolver-titulo" style="font-weight:var(--fw-semibold);margin:0 0 var(--sp-2)">¿Devolver este pedido a borrador?</p>
            <p class="cell-sub" style="margin:0 0 var(--sp-2)">
              Sirve para corregir un pedido que se confirmó con un error (cantidad, talla, referencia o cliente).
              @if (o.ordenProduccion; as op) { Se anula y se borra la OP #{{ op.consecutivo }}, }
              se libera lo que estaba apartado en bodega (botas e insumos) y se quita el requerimiento de compra automático.
              Después se edita y se vuelve a confirmar.
            </p>
            <p class="cell-sub" style="margin:0">Solo se puede si nada arrancó en planta: sin pares nacidos, etiquetas, consumo, despachos ni facturas.</p>
            <div class="confirm-acc">
              <button class="btn btn-ghost" type="button" [disabled]="accion()" (click)="confirmandoDevolver.set(false)">Cancelar</button>
              <button class="btn btn-primary btn-si-devolver" type="button" [class.is-loading]="accion()" [disabled]="accion()" (click)="devolverBorrador()">Sí, devolver a borrador</button>
            </div>
          </div>
        }
      }

      @if (o.ordenProduccion; as op) {
        <div class="drawer-foot">
          <a class="btn btn-primary btn-block" [routerLink]="['/pedidos/op', op.id]">Ver orden de producción · OP #{{ op.consecutivo }}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
        </div>
      }
    }
  `,
  styles: [`
    .obs-oc{white-space:pre-wrap}
    .destino-edit{display:flex;flex-direction:column;gap:var(--sp-2);width:100%}
    .destino-acc{display:flex;gap:var(--sp-2);justify-content:flex-end}
    .novedad{margin-top:var(--sp-4);padding:var(--sp-3);border:var(--bw) solid var(--warning);border-radius:var(--r-sm);background:var(--warning-subtle)}
    .novedad.novedad-vacia{border-color:var(--border);background:transparent}
    .novedad-head{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);margin-bottom:var(--sp-2)}
    .novedad-t{font-weight:var(--fw-semibold)}
    .novedad-txt{margin:0 0 var(--sp-1);white-space:pre-wrap;overflow-wrap:anywhere}
    .nota-input{width:100%;resize:vertical}
    .novedad-acc{display:flex;align-items:center;gap:var(--sp-2);justify-content:flex-end;margin-top:var(--sp-2);flex-wrap:wrap}
    .novedad-acc .cell-sub{margin-right:auto}
    .confirm-devolver{margin-top:var(--sp-4);padding:var(--sp-3);border:var(--bw) solid var(--border);border-radius:var(--r-sm);background:var(--surface)}
    .confirm-acc{display:flex;gap:var(--sp-2);justify-content:flex-end;margin-top:var(--sp-3)}
    /* El grado tiene que verse en el pedido: una segunda va a otro precio. */
    .badge-seg{display:inline-block;margin-left:var(--sp-2);padding:1px 8px;border-radius:99px;font-size:var(--text-caption);font-weight:var(--fw-semibold);color:var(--warn,#d97706);border:var(--bw) solid currentColor}
  `],
})
export class OcDetalleComponent implements OnInit {
  private readonly api = inject(PedidosApi);
  private readonly lineasApi = inject(LineasApi);
  private readonly clientesApi = inject(ClientesApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  ocId = input.required<number>();
  changed = output<void>();
  eliminado = output<void>();

  oc = signal<OrdenCompra | null>(null);
  costeo = signal<ResumenCosteoOC | null>(null);
  // Gates por sección: el nivel de cada una vive en NIVEL_SECCION (modulos.ts).
  /** Solo consulta: sin confirmar, editar, generar OP ni cambiar fechas. */
  readonly puedeEditar = puedeEditar(this.auth.rol());
  readonly puedeVerCosteo = puedeVerSeccion(this.auth.rol(), 'costo-utilidad-oc');
  readonly puedeVerProforma = puedeVerSeccion(this.auth.rol(), 'proforma-oc');
  readonly puedeVerLinea = puedeVerSeccion(this.auth.rol(), 'linea-pedido');
  // Mismo permiso que confirmar (cualquiera con acceso a pedidos); el nivel lo da la sección.
  readonly puedeDevolverBorrador = puedeVerSeccion(this.auth.rol(), 'devolver-borrador-oc');
  confirmandoDevolver = signal(false);
  cargando = signal(true);
  accion = signal(false);
  error = signal('');

  // Líneas con datos de emisor (razón social/NIT/pago): candidatas a emitir la proforma.
  emisores = signal<Linea[]>([]);
  emisorId: number | null = null;
  generandoPdf = signal(false);
  confirmandoEliminar = signal(false);

  // Edición inline (cantidades/precios) de una OC en BORRADOR.
  editando = signal(false);
  edLineas = signal<LineaEdit[]>([]);
  edObs = '';
  edDireccionDespacho = '';

  ngOnInit(): void {
    this.cargar();
    if (this.puedeVerProforma) {
      this.lineasApi.listar()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (ls) => {
            const emisores = ls.filter((l) => l.razonSocial && l.nit && l.datosPago);
            this.emisores.set(emisores);
            this.emisorId = emisores[0]?.id ?? null;
          },
          error: () => this.emisores.set([]),
        });
    }
  }

  async descargarProforma(): Promise<void> {
    const o = this.oc();
    const e = this.emisores().find((l) => l.id === this.emisorId);
    if (!o || !e || this.generandoPdf()) return;
    this.generandoPdf.set(true);
    this.error.set('');
    try {
      const proforma = armarProforma(
        o,
        { nombre: e.nombre, razonSocial: e.razonSocial!, nit: e.nit!, datosPago: e.datosPago! },
        new Date(),
      );
      await descargarProformaPdf(proforma);
    } catch {
      this.error.set('No se pudo generar la cotización');
    } finally {
      this.generandoPdf.set(false);
    }
  }

  eliminar(): void {
    if (this.accion()) return;
    this.accion.set(true);
    this.error.set('');
    this.api.eliminarOC(this.ocId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => { this.accion.set(false); this.toast.exito('Cotización eliminada'); this.eliminado.emit(); },
        error: (e) => { this.accion.set(false); this.confirmandoEliminar.set(false); this.error.set(this.msg(e)); },
      });
  }

  entrarEdicion(): void {
    const o = this.oc();
    if (!o) return;
    this.edObs = o.observaciones ?? '';
    this.edDireccionDespacho = o.direccionDespacho ?? '';
    this.edLineas.set(
      (o.lineas ?? []).map((l) => ({
        productoConfiguradoId: l.productoConfiguradoId,
        nombre: l.productoConfigurado?.nombreComercial ?? '',
        codigo: l.productoConfigurado?.codigo ?? '',
        precioUnitario: l.precioUnitario != null ? Number(l.precioUnitario) : null,
        tallas: l.tallas.map((t) => ({ tallaId: t.tallaId, valor: t.talla?.valor ?? 0, cantidad: t.cantidad })),
      })),
    );
    this.error.set('');
    this.confirmandoEliminar.set(false);
    this.editando.set(true);
  }

  cancelarEdicion(): void { this.editando.set(false); this.confirmandoEliminar.set(false); }

  guardarEdicion(): void {
    const o = this.oc();
    if (!o || this.accion()) return;
    this.accion.set(true); this.error.set('');
    const destino = destinoAlEditar({
      sedeEntregaIdActual: o.sedeEntregaId,
      direccionOriginal: o.direccionDespacho,
      direccionEditada: this.edDireccionDespacho,
    });
    const dto = {
      clienteId: o.clienteId,
      observaciones: this.edObs.trim() || undefined,
      ...destino,
      lineas: this.edLineas().map((le) => ({
        productoConfiguradoId: le.productoConfiguradoId,
        precioUnitario: le.precioUnitario != null ? Number(le.precioUnitario) : undefined,
        tallas: le.tallas
          .filter((t) => Number(t.cantidad) > 0)
          .map((t) => ({ tallaId: t.tallaId, cantidad: Number(t.cantidad) })),
      })).filter((l) => l.tallas.length > 0),
    };
    this.api.actualizarOC(this.ocId(), dto)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => { this.accion.set(false); this.editando.set(false); this.cargar(); this.changed.emit(); },
        error: (e) => { this.accion.set(false); this.error.set(this.msg(e)); },
      });
  }

  cargar(): void {
    this.cargando.set(true);
    this.oc.set(null);
    this.costeo.set(null);
    this.api.obtenerOC(this.ocId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (o) => { this.oc.set(o); this.cargando.set(false); },
        error: () => this.cargando.set(false),
      });
    if (this.puedeVerCosteo) {
      this.api.obtenerCosteoOC(this.ocId())
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: (c) => this.costeo.set(c), error: () => this.costeo.set(null) });
    }
  }

  /** Novedad del pedido: edición en el recuadro, en cualquier estado. */
  readonly notaMax = 500;
  editandoNota = signal(false);
  guardandoNota = signal(false);
  notaTexto = '';

  editarNota(): void {
    this.notaTexto = this.oc()?.followUpNote ?? '';
    this.error.set('');
    this.editandoNota.set(true);
  }

  guardarNota(): void {
    if (this.guardandoNota()) return;
    const texto = this.notaTexto.trim();
    this.guardandoNota.set(true);
    this.api.setFollowUpNoteOC(this.ocId(), texto || null)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (r) => {
          this.guardandoNota.set(false);
          this.editandoNota.set(false);
          const o = this.oc();
          if (o) {
            this.oc.set({
              ...o,
              followUpNote: r?.followUpNote ?? (texto || null),
              followUpNoteAt: r?.followUpNoteAt ?? null,
              followUpNoteBy: r?.followUpNoteBy ?? null,
            });
          }
          this.toast.exito(texto ? 'Novedad guardada' : 'Novedad borrada');
          this.changed.emit();
        },
        error: (e) => { this.guardandoNota.set(false); this.error.set(this.msg(e)); },
      });
  }

  /** Destino del pedido: se corrige en cualquier estado salvo anulado (llega al rótulo). */
  editandoDestino = signal(false);
  guardandoDestino = signal(false);
  destinoSedes = signal<SedeCliente[]>([]);
  destinoSedeId = signal<number | null>(null);
  destinoTexto = '';

  editarDestino(): void {
    const o = this.oc();
    if (!o) return;
    this.error.set('');
    this.destinoTexto = o.sedeEntregaId == null ? (o.direccionDespacho ?? '') : '';
    this.destinoSedeId.set(o.sedeEntregaId ?? null);
    this.destinoSedes.set([]);
    this.editandoDestino.set(true);
    // Las sedes se piden al abrir: el detalle no las necesita para mostrarse.
    this.clientesApi.listarSedes(o.clienteId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sedes) => {
          const activas = sedes.filter((s) => s.activo);
          this.destinoSedes.set(activas);
          // Si la sede del pedido ya no está activa, se pasa a dirección a mano con el texto actual.
          if (this.destinoSedeId() != null && !activas.some((s) => s.id === this.destinoSedeId())) {
            this.destinoSedeId.set(null);
            this.destinoTexto = o.direccionDespacho ?? '';
          }
        },
        error: () => {
          this.destinoSedes.set([]);
          this.destinoSedeId.set(null);
          this.destinoTexto = o.direccionDespacho ?? '';
        },
      });
  }

  guardarDestino(): void {
    if (this.guardandoDestino()) return;
    const sedeId = this.destinoSedeId();
    const texto = this.destinoTexto.trim();
    if (sedeId == null && !texto) {
      this.error.set('Escribe la dirección de entrega o elige una sede');
      return;
    }
    const dto = sedeId != null ? { sedeEntregaId: sedeId } : { direccionDespacho: texto };
    this.guardandoDestino.set(true);
    this.error.set('');
    this.api.cambiarDestinoOC(this.ocId(), dto)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (r) => {
          this.guardandoDestino.set(false);
          this.editandoDestino.set(false);
          const o = this.oc();
          if (o) this.oc.set({ ...o, sedeEntregaId: r.sedeEntregaId ?? null, direccionDespacho: r.direccionDespacho ?? null });
          const n = r.despachosActualizados ?? 0;
          this.toast.exito(n > 0 ? `Dirección guardada y llevada a ${n} despacho(s)` : 'Dirección guardada');
          this.changed.emit();
        },
        error: (e) => { this.guardandoDestino.set(false); this.error.set(this.msg(e)); },
      });
  }

  guardandoFecha = signal(false);
  guardandoVendedor = signal(false);
  guardarVendedor(valor: string): void {
    const v = valor.trim();
    this.guardandoVendedor.set(true);
    this.api.cambiarVendedorOC(this.ocId(), v || null)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.guardandoVendedor.set(false);
          const o = this.oc();
          if (o) this.oc.set({ ...o, vendedor: v || null });
          this.toast.exito(v ? 'Vendedor guardado' : 'Vendedor borrado');
          this.changed.emit();
        },
        error: (e) => { this.guardandoVendedor.set(false); this.error.set(this.msg(e)); },
      });
  }

  guardarFechaEntrega(valor: string): void {
    this.guardandoFecha.set(true);
    this.api.cambiarFechaEntregaOC(this.ocId(), valor || null)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.guardandoFecha.set(false);
          const o = this.oc();
          if (o) this.oc.set({ ...o, fechaEntrega: valor ? `${valor}T00:00:00.000Z` : null });
          this.toast.exito(valor ? 'Fecha de entrega guardada' : 'Fecha de entrega borrada');
          this.changed.emit();
        },
        error: (e) => { this.guardandoFecha.set(false); this.error.set(this.msg(e)); },
      });
  }

  /** Tope del input: el cliente no pudo poner el pedido en el futuro. */
  readonly hoy = hoyColombia();
  guardandoFechaPedido = signal(false);
  guardarFechaPedidoCliente(valor: string): void {
    this.guardandoFechaPedido.set(true);
    this.api.cambiarFechaPedidoClienteOC(this.ocId(), valor || null)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.guardandoFechaPedido.set(false);
          const o = this.oc();
          if (o) this.oc.set({ ...o, fechaPedidoCliente: valor ? `${valor}T00:00:00.000Z` : null });
          this.toast.exito(valor ? 'Fecha del pedido del cliente guardada' : 'Fecha del pedido del cliente borrada');
          this.changed.emit();
        },
        error: (e) => { this.guardandoFechaPedido.set(false); this.error.set(this.msg(e)); },
      });
  }

  confirmar(): void {
    if (this.accion()) return;
    this.accion.set(true); this.error.set('');
    this.api.confirmarOC(this.ocId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => { this.accion.set(false); this.cargar(); this.changed.emit(); },
        error: (e) => { this.accion.set(false); this.error.set(this.msg(e)); },
      });
  }

  pedirDevolverBorrador(): void { this.error.set(''); this.confirmandoDevolver.set(true); }

  devolverBorrador(): void {
    if (this.accion()) return;
    this.accion.set(true); this.error.set('');
    this.api.unconfirmOC(this.ocId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.accion.set(false);
          this.confirmandoDevolver.set(false);
          this.toast.exito('Pedido devuelto a borrador: ya se puede editar');
          this.cargar();
          this.changed.emit();
        },
        // El back dice qué lo bloquea ("Ya hay 40 pares nacidos en la OF-23"...).
        error: (e) => { this.accion.set(false); this.confirmandoDevolver.set(false); this.error.set(this.msg(e)); },
      });
  }

  generarOP(): void {
    if (this.accion()) return;
    this.accion.set(true); this.error.set('');
    this.api.generarOP(this.ocId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => { this.accion.set(false); this.cargar(); this.changed.emit(); },
        error: (e) => { this.accion.set(false); this.error.set(this.msg(e)); },
      });
  }

  badge(o: OrdenCompra) { return badgeOC(o.estado); }
  badgeOp(estado: EstadoOP) { return badgeOP(estado); }

  precio(l: OCLinea): number { return Number(l.precioUnitario ?? 0); }
  subtotalLinea(l: OCLinea): number {
    const pares = l.tallas.reduce((acc, t) => acc + t.cantidad, 0);
    return pares * this.precio(l);
  }
  totalOC(): number { return (this.oc()?.lineas ?? []).reduce((acc, l) => acc + this.subtotalLinea(l), 0); }
  moneda(n: number): string { return '$' + Math.round(n).toLocaleString('es-CO'); }

  private msg(e: any): string {
    const m = e?.error?.message;
    return Array.isArray(m) ? m.join(' ') : (m ?? 'La acción falló');
  }
}
