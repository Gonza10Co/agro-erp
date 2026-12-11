import { Component, OnInit, computed, inject, signal, DestroyRef } from '@angular/core';
import { of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { ClientesApi } from '../../../core/api/clientes.api';
import { PedidosApi } from '../../../core/api/pedidos.api';
import { CatalogoApi } from '../../../core/api/catalogo.api';
import { LineasApi, Linea } from '../../../core/api/lineas.api';
import { AuthService } from '../../../core/auth/auth.service';
import { puedeVerSeccion } from '../../../core/auth/modulos';
import { Cliente, SedeCliente, Talla } from '../../../core/api/models/pedidos.models';
import { MarcaOpt, ProductoConfiguradoFull, ReferenciaConfig, ReferenciaListItem } from '../../../core/api/models/catalogo.models';
import { BuscadorSelectComponent } from '../../../shared/ui/buscador-select/buscador-select.component';
import { TallaGridComponent } from '../../../shared/ui/talla-grid/talla-grid.component';
import { LineaWizard, tallasDeProducto, construirDto, seleccionInicialEjes, hoyColombia, cuerpoEstimacion, textoSugerencia } from './oc-crear.util';
import { DeliveryEstimate } from '../../../core/api/models/proyeccion.models';
import { obligatoriosFaltantes, opcionIdsSel } from '../../catalog/configurador/configurador.util';
import { totalCurva } from '../../../shared/ui/talla-grid/curva.util';

@Component({
  selector: 'app-oc-crear',
  standalone: true,
  imports: [FormsModule, BuscadorSelectComponent, TallaGridComponent],
  template: `
    <div class="page" style="max-width:920px;margin:0 auto">
      <div class="page-header">
        <div><div class="ph-title">Nueva Orden de Compra</div></div>
      </div>

      <!-- STEPPER -->
      <div class="card" style="padding:var(--sp-4) var(--sp-5);margin-bottom:var(--sp-5)">
        <div class="wz-steps">
          @for (s of pasosLabels; track $index) {
            <div class="wz-step" [class.is-active]="paso() === $index" [class.is-done]="paso() > $index">
              <span class="wz-marker">{{ $index + 1 }}</span><span class="wz-label">{{ s }}</span>
            </div>
          }
        </div>
      </div>

      <div class="card"><div class="card-body">
        <!-- PASO 0: CLIENTE -->
        @if (paso() === 0) {
          <div class="panel-title">Cliente</div>
          <label class="label">Cliente <span style="color:var(--accent)">*</span></label>
          <app-buscador-select [items]="clientes()" [etiqueta]="nombreCliente" [sub]="nitCliente"
            placeholder="Buscar cliente…" (seleccionar)="onClienteSel($event)" />
          @if (clienteSel(); as cl) { <p class="cell-sub" style="margin-top:var(--sp-2)">Seleccionado: <b>{{ cl.nombre }}</b> · {{ cl.nit }}</p> }
          <div class="grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-4);margin-top:var(--sp-4)">
            <div><label class="label">OC del cliente (opcional)</label><input class="input" [ngModel]="ocCliente()" (ngModelChange)="ocCliente.set($event)" /></div>
            <div><label class="label">Vendedor (opcional)</label><input class="input" maxlength="80" [ngModel]="vendedor()" (ngModelChange)="vendedor.set($event)" /></div>
            <div><label class="label">Observaciones (opcional)</label><input class="input" [ngModel]="observaciones()" (ngModelChange)="observaciones.set($event)" /></div>
          </div>
          <!-- Con la fecha sugerida el campo pasa a Revisar: ahí ya están las tallas. -->
          @if (!sugiereFecha) {
            <div style="margin-top:var(--sp-4);max-width:240px">
              <label class="label">Fecha de entrega (opcional)</label>
              <input class="input" type="date" [ngModel]="fechaEntrega()" (ngModelChange)="fechaEntrega.set($event)" />
            </div>
          }
          <div style="margin-top:var(--sp-4);max-width:240px">
            <label class="label">Fecha del pedido del cliente @if (!paraStock()) { <span style="color:var(--accent)">*</span> }</label>
            <input class="input" type="date" [max]="hoy" [ngModel]="fechaPedidoCliente()" (ngModelChange)="fechaPedidoCliente.set($event)" />
            @if (!paraStock() && !fechaPedidoCliente()) { <p class="cell-sub falta-fecha-pedido" style="margin-top:var(--sp-1)">Obligatoria: el día en que el cliente hizo el pedido.</p> }
          </div>
          <label class="check" style="margin-top:var(--sp-4)">
            <input type="checkbox" [checked]="paraStock()" (change)="paraStock.set(!paraStock())" />
            <span class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7"/></svg></span>
            Pedido de mínimos (para stock): se fabrica completo y no toma de la bodega
          </label>
          <div style="margin-top:var(--sp-4)">
            <label class="label">Entregar en</label>
            @if (sedes().length > 0) {
              <select class="input" [ngModel]="sedeEntregaId()" (ngModelChange)="onSedeSel($event)">
                @for (s of sedes(); track s.id) {
                  <option [ngValue]="s.id">{{ s.nombre }} — {{ s.direccion }}, {{ s.ciudad }}@if (s.esPrincipal) { (principal) }</option>
                }
                <option [ngValue]="null">Otra dirección…</option>
              </select>
            } @else if (clienteSel()) {
              <p class="cell-sub" style="margin-bottom:var(--sp-2)">Este cliente no tiene sedes registradas. Escribe la dirección de entrega.</p>
            }
            @if (sedeEntregaId() === null) {
              <input class="input" style="margin-top:var(--sp-2)" [ngModel]="direccionDespacho()" (ngModelChange)="direccionDespacho.set($event)" placeholder="Dónde se entrega este pedido" />
              <p class="cell-sub" style="margin-top:var(--sp-2)">Entrega puntual: no queda amarrada a una sede del cliente.</p>
            }
          </div>
          <!-- Línea por pedido (EN_STAGE): el mapeo marca→línea no es fijo, se decide acá. -->
          @if (puedeElegirLinea) {
            <div style="margin-top:var(--sp-4)">
              <label class="label">Línea de producción <span style="color:var(--accent)">*</span></label>
              <select class="input" [ngModel]="lineaProdId()" (ngModelChange)="lineaProdId.set($event)">
                <option [ngValue]="null">— Elegir línea —</option>
                @for (l of lineasProduccion(); track l.id) {
                  <option [ngValue]="l.id">{{ l.nombre }}</option>
                }
              </select>
              <p class="cell-sub" style="margin-top:var(--sp-2)">Por qué línea se fabrica este pedido; la producción y los reportes se segmentan por acá.</p>
            </div>
          }
        }

        <!-- PASO 1: PRODUCTOS -->
        @if (paso() === 1) {
          <div class="panel-title">Productos</div>
          <!-- Armar producto: cualquier referencia se vende con cualquier marca (~110), así que
               el producto se arma acá y el backend lo obtiene o lo crea. La línea de producción
               del paso 0 NO filtra marcas ni referencias. -->
          <div class="armar">
            <div class="armar-title">Armar producto</div>
            <label class="label">Referencia <span style="color:var(--accent)">*</span></label>
            <app-buscador-select [items]="referencias()" [etiqueta]="etiquetaRef" [sub]="subRef"
              placeholder="Buscar referencia…" (seleccionar)="elegirReferencia($event)" />
            @if (configRef(); as c) {
              <label class="label" style="margin-top:var(--sp-3)">Marca <span style="color:var(--accent)">*</span></label>
              <!-- El @for por referencia (y por cada producto agregado) recrea el buscador
                   para que no quede escrito el texto de la marca anterior. -->
              @for (k of [c.referencia.id + '-' + reinicioMarca()]; track k) {
                <app-buscador-select [items]="c.marcas" [etiqueta]="etiquetaMarca" [sub]="subMarca"
                  placeholder="Buscar marca…" (seleccionar)="marcaArmar.set($event)" />
              }
              @if (marcaArmar(); as m) { <p class="cell-sub" style="margin-top:var(--sp-1)">Marca: <b>{{ m.nombre }}</b></p> }
              <div class="armar-ejes">
                @for (e of c.ejes; track e.grupo.id) {
                  <div>
                    <label class="label">{{ e.grupo.nombre }} @if (e.grupo.obligatorio) { <span style="color:var(--accent)">*</span> }</label>
                    <select class="input" [ngModel]="ejesArmar().get(e.grupo.id) ?? null" (ngModelChange)="setEje(e.grupo.id, $event)">
                      <option [ngValue]="null">— elegir —</option>
                      @for (o of e.opciones; track o.id) { <option [ngValue]="o.id">{{ o.nombre }}</option> }
                    </select>
                  </div>
                }
              </div>
            }
            <div class="armar-foot">
              <button class="btn btn-primary btn-sm" type="button" [class.is-loading]="armando()"
                [disabled]="!puedeArmar() || armando()" (click)="agregarArmado()">Agregar al pedido</button>
              @if (avisoArmar()) { <span class="cell-sub">{{ avisoArmar() }}</span> }
            </div>
            @if (errorArmar()) { <p style="color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-2)">{{ errorArmar() }}</p> }
          </div>

          <label class="label" style="margin-top:var(--sp-4)">o busca un producto ya creado</label>
          <app-buscador-select [items]="productosDisponibles()" [etiqueta]="nombreProducto" [sub]="codigoProducto"
            placeholder="Buscar producto…" (seleccionar)="agregarProducto($event)" />
          <div style="margin-top:var(--sp-4);display:flex;flex-direction:column;gap:var(--sp-2)">
            @for (l of lineas(); track l.producto.id) {
              <!-- &ngsp;: Angular elimina los text nodes de solo-espacio; sin esto el código queda pegado al nombre -->
              <div class="kv"><span class="v"><b>{{ l.producto.nombreComercial }}</b>&ngsp;<span class="cell-sub cell-mono">{{ l.producto.codigo }}</span></span>
                <button class="btn btn-ghost btn-sm" type="button" (click)="quitarProducto(l.producto.id)">Quitar</button></div>
            }
            @if (!lineas().length) { <p class="cell-sub">Agrega al menos un producto.</p> }
          </div>
        }

        <!-- PASO 2: CURVA -->
        @if (paso() === 2) {
          <div class="panel-title">Curva de tallas</div>
          @for (l of lineas(); track l.producto.id) {
            <div style="margin-bottom:var(--sp-5)">
              <div style="font-weight:var(--fw-medium);margin-bottom:var(--sp-2)">{{ l.producto.nombreComercial }}
                <span class="cell-sub cell-mono">curva {{ l.producto.referencia.tallaMin.valor }}–{{ l.producto.referencia.tallaMax.valor }}</span></div>
              <app-talla-grid [tallas]="tallasDe(l.producto)" [valores]="l.valores" (cambio)="setValores(l.producto.id, $event)" />
              <div class="fila-precio">
                <div>
                  <label class="label">Precio por par (COP) <span style="color:var(--accent)">*</span></label>
                  <input class="input" type="number" min="0" step="100" style="max-width:220px"
                    [ngModel]="l.precio" (ngModelChange)="setPrecio(l.producto.id, $event)" />
                </div>
                @if (puedeVenderSegundas) {
                  <div>
                    <label class="label">Calidad</label>
                    <select class="input" style="max-width:200px"
                      [ngModel]="l.calidad ?? 'PRIMERA'" (ngModelChange)="setCalidad(l.producto.id, $event)">
                      <option value="PRIMERA">Primera</option>
                      <option value="SEGUNDA">Segunda</option>
                    </select>
                    @if (l.calidad === 'SEGUNDA') {
                      <p class="nota-seg">Sale del stock de segundas; lo que no alcance no se fabrica.</p>
                    }
                  </div>
                }
              </div>
            </div>
          }
        }

        <!-- PASO 3: REVISAR -->
        @if (paso() === 3) {
          <div class="panel-title">Revisar</div>
          <div class="kv"><span class="k">Cliente</span><span class="v">{{ clienteSel()?.nombre }}</span></div>
          <div class="kv"><span class="k">Entrega en</span><span class="v">{{ destinoResumen() }}</span></div>
          @if (puedeElegirLinea) {
            <div class="kv"><span class="k">Línea de producción</span><span class="v">{{ lineaResumen() }}</span></div>
          }
          @for (l of lineas(); track l.producto.id) {
            @if (puedeVenderSegundas && l.calidad === 'SEGUNDA') {
              <div class="kv"><span class="k">Calidad</span><span class="v"><b>Segunda</b> · {{ l.producto.nombreComercial }}</span></div>
            }
            <div class="kv" style="margin-top:var(--sp-3)">
              <span class="v"><b>{{ l.producto.nombreComercial }}</b> — {{ totalLinea(l) }} pares × {{ moneda(l.precio) }}</span>
              <span class="v cell-mono">{{ moneda(subtotalLinea(l)) }}</span>
            </div>
          }
          <div class="kv" style="margin-top:var(--sp-3);font-weight:var(--fw-semibold)">
            <span>Total general: {{ totalGeneral() }} pares</span>
            <span class="cell-mono">{{ moneda(totalPesos()) }}</span>
          </div>
          @if (sugiereFecha) {
            <div class="fecha-entrega">
              <label class="label">Fecha de entrega</label>
              <input class="input" type="date" style="max-width:240px" [ngModel]="fechaEntrega()" (ngModelChange)="editarFechaEntrega($event)" />
              @if (estimando()) {
                <p class="cell-sub sugerencia">Calculando con la carga de planta…</p>
              } @else if (errorEstimacion()) {
                <p class="cell-sub sugerencia">No se pudo calcular la fecha sugerida; escríbela a mano.</p>
              } @else {
                @if (estimacion(); as e) {
                  <p class="cell-sub sugerencia">{{ textoSugerencia(e) }}</p>
                  <p class="cell-sub">{{ e.explanation }}</p>
                  @if (fechaManual() && e.suggestedDate && fechaEntrega() !== e.suggestedDate) {
                    <button class="btn btn-ghost btn-sm" type="button" (click)="usarSugerida()">Usar la sugerida</button>
                  }
                }
              }
            </div>
          }
          @if (error()) { <p style="color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-3)">{{ error() }}</p> }
        }
      </div></div>

      <!-- FOOT -->
      <div class="wizard-foot" style="display:flex;justify-content:space-between;align-items:center;margin-top:var(--sp-5)">
        <button class="btn btn-ghost" type="button" [style.visibility]="paso() === 0 ? 'hidden' : 'visible'" (click)="atras()">Atrás</button>
        <div class="cell-sub">Paso {{ paso() + 1 }} de 4</div>
        @if (paso() < 3) {
          <button class="btn btn-primary" type="button" [disabled]="!pasoValido()" (click)="siguiente()">Continuar</button>
        } @else {
          <button class="btn btn-primary" type="button" [class.is-loading]="enviando()" [disabled]="enviando() || !pasoValido()" (click)="crear()">Crear OC</button>
        }
      </div>
    </div>
  `,
  styles: [`
    .wz-steps{display:flex;gap:var(--sp-4)}
    .wz-step{display:flex;align-items:center;gap:var(--sp-2);color:var(--text-subtle);font-size:var(--text-sm)}
    .wz-step.is-active{color:var(--text);font-weight:var(--fw-medium)}
    .wz-step.is-done{color:var(--primary)}
    .wz-marker{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;border:var(--bw) solid var(--border);font-size:var(--text-caption);font-family:var(--font-mono)}
    .wz-step.is-active .wz-marker{background:var(--primary);color:var(--primary-fg);border-color:var(--primary)}
    .wz-step.is-done .wz-marker{background:var(--primary-subtle);color:var(--primary);border-color:var(--primary)}
    .panel-title{font-size:var(--text-h3);font-weight:var(--fw-semibold);margin-bottom:var(--sp-4)}
    .label{display:block;font-size:var(--text-sm);color:var(--text-muted);margin-bottom:var(--sp-2)}
    .input{width:100%;padding:var(--sp-2) var(--sp-3);border:var(--bw) solid var(--border);border-radius:var(--r-sm);background:var(--surface);color:var(--text)}
    .kv{display:flex;justify-content:space-between;align-items:center;gap:var(--sp-3);padding:var(--sp-2) 0}
    /* Precio y calidad van juntos: el grado es lo que justifica el precio. */
    .fila-precio{display:flex;gap:var(--sp-5);flex-wrap:wrap;margin-top:var(--sp-3)}
    .armar{border:var(--bw) solid var(--border);border-radius:var(--r-sm);padding:var(--sp-4);background:var(--surface-sunken)}
    .armar-title{font-weight:var(--fw-semibold);margin-bottom:var(--sp-3)}
    .armar-ejes{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:var(--sp-3);margin-top:var(--sp-3)}
    .armar-foot{display:flex;align-items:center;gap:var(--sp-3);margin-top:var(--sp-4);flex-wrap:wrap}
    .fecha-entrega{margin-top:var(--sp-4);padding-top:var(--sp-3);border-top:var(--bw) solid var(--border)}
    .sugerencia{margin-top:var(--sp-2);color:var(--text-muted)}
    .nota-seg{font-size:var(--text-caption);color:var(--warn,#d97706);margin-top:var(--sp-1);max-width:220px}
  `],
})
export class OcCrearComponent implements OnInit {
  private readonly clientesApi = inject(ClientesApi);
  private readonly pedidosApi = inject(PedidosApi);
  private readonly catalogoApi = inject(CatalogoApi);
  private readonly lineasApi = inject(LineasApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  // Línea por pedido (Entrega 3): el nivel vive en NIVEL_SECCION (modulos.ts).
  readonly puedeElegirLinea = puedeVerSeccion(this.auth.rol(), 'linea-pedido');
  // Venta de segundas (Entrega 5): elegir el grado al pedir.
  readonly puedeVenderSegundas = puedeVerSeccion(this.auth.rol(), 'venta-segundas');
  // Fecha de entrega sugerida según la carga de planta (2026-11-21).
  readonly sugiereFecha = puedeVerSeccion(this.auth.rol(), 'fecha-entrega-sugerida');

  pasosLabels = ['Cliente', 'Productos', 'Curva de tallas', 'Revisar'];

  clientes = signal<Cliente[]>([]);
  productos = signal<ProductoConfiguradoFull[]>([]);
  tallas = signal<Talla[]>([]);

  clienteSel = signal<Cliente | null>(null);
  ocCliente = signal('');
  vendedor = signal('');
  observaciones = signal('');
  /** Orden de mínimos: se fabrica para reponer la bodega. */
  paraStock = signal(false);
  /** Fecha prometida al cliente; sin ella la proyección estima confirmación + 15 días. */
  fechaEntrega = signal('');
  /** Día en que el cliente puso el pedido (no el de hoy, que es cuando se sube al ERP). */
  fechaPedidoCliente = signal('');
  readonly hoy = hoyColombia();
  sedes = signal<SedeCliente[]>([]);
  // null = "Otra dirección…": el usuario escribe una entrega puntual a mano.
  sedeEntregaId = signal<number | null>(null);
  direccionDespacho = signal('');
  lineasProduccion = signal<Linea[]>([]);
  lineaProdId = signal<number | null>(null);
  lineas = signal<LineaWizard[]>([]);
  paso = signal<0 | 1 | 2 | 3>(0);

  // --- Armar producto (paso 1) ---
  referencias = signal<ReferenciaListItem[]>([]);
  refArmar = signal<ReferenciaListItem | null>(null);
  configRef = signal<ReferenciaConfig | null>(null);
  marcaArmar = signal<MarcaOpt | null>(null);
  ejesArmar = signal<Map<number, number | null>>(new Map());
  // Se incrementa para recrear el buscador de marca (y borrar su texto) tras agregar.
  reinicioMarca = signal(0);
  armando = signal(false);
  avisoArmar = signal('');
  errorArmar = signal('');

  puedeArmar = computed(() => {
    const c = this.configRef();
    return !!c && !!this.marcaArmar() && obligatoriosFaltantes(c.ejes, this.ejesArmar()).length === 0;
  });
  enviando = signal(false);
  error = signal('');

  // --- Fecha de entrega sugerida (paso 3) ---
  estimacion = signal<DeliveryEstimate | null>(null);
  estimando = signal(false);
  errorEstimacion = signal(false);
  /** true en cuanto el usuario escribe la fecha: desde ahí la sugerencia no la pisa. */
  fechaManual = signal(false);
  readonly textoSugerencia = textoSugerencia;
  /** Lo que mueve la sugerencia: productos, tallas, cantidades, calidad y mínimos. */
  private readonly cuerpoEstimacion = computed(() => cuerpoEstimacion(this.lineas(), this.paraStock()));

  constructor() {
    if (!this.sugiereFecha) return;
    toObservable(this.cuerpoEstimacion)
      .pipe(
        map((b) => (b ? JSON.stringify(b) : '')),
        distinctUntilChanged(),
        debounceTime(400),
        switchMap((k) => {
          if (!k) return of(null);
          this.estimando.set(true);
          return this.pedidosApi.deliveryEstimate(JSON.parse(k)).pipe(
            catchError(() => { this.errorEstimacion.set(true); return of(null); }),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((e) => {
        this.estimando.set(false);
        this.estimacion.set(e);
        if (e) this.errorEstimacion.set(false);
        // Sin cupo (suggestedDate null) no se deja la sugerencia vieja en el campo.
        if (e && !this.fechaManual()) this.fechaEntrega.set(e.suggestedDate ?? '');
      });
  }

  editarFechaEntrega(fecha: string) {
    this.fechaManual.set(true);
    this.fechaEntrega.set(fecha ?? '');
  }

  usarSugerida() {
    const f = this.estimacion()?.suggestedDate;
    if (!f) return;
    this.fechaManual.set(false);
    this.fechaEntrega.set(f);
  }

  onClienteSel(c: Cliente) {
    this.clienteSel.set(c);
    this.direccionDespacho.set('');
    this.sedeEntregaId.set(null);
    // El destino por defecto del pedido es la sede principal del cliente.
    this.clientesApi
      .listarSedes(c.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((sedes) => {
        const activas = sedes.filter((s) => s.activo);
        this.sedes.set(activas);
        this.sedeEntregaId.set(activas.find((s) => s.esPrincipal)?.id ?? null);
      });
  }

  onSedeSel(id: number | null) {
    this.sedeEntregaId.set(id);
    if (id !== null) this.direccionDespacho.set('');
  }

  /** Lo que se muestra en el paso de revisión. */
  destinoResumen(): string {
    const sede = this.sedes().find((s) => s.id === this.sedeEntregaId());
    if (sede) return `${sede.direccion}, ${sede.ciudad}`;
    return this.direccionDespacho() || '—';
  }

  nombreCliente = (c: Cliente) => c.nombre;
  nitCliente = (c: Cliente) => c.nit;
  etiquetaRef = (r: ReferenciaListItem) => `${r.codigo} · ${r.nombreInterno}`;
  subRef = (r: ReferenciaListItem) => r.codigo;
  etiquetaMarca = (m: MarcaOpt) => m.nombre;
  subMarca = (m: MarcaOpt) => `código ${m.codigo}`;
  nombreProducto = (p: ProductoConfiguradoFull) => p.nombreComercial;
  codigoProducto = (p: ProductoConfiguradoFull) => p.codigo;

  productosDisponibles = computed(() => {
    const usados = new Set(this.lineas().map((l) => l.producto.id));
    return this.productos().filter((p) => !usados.has(p.id));
  });

  totalGeneral = computed(() => this.lineas().reduce((acc, l) => acc + totalCurva(l.valores), 0));
  totalPesos = computed(() => this.lineas().reduce((acc, l) => acc + this.subtotalLinea(l), 0));

  ngOnInit(): void {
    this.clientesApi.listar().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((c) => this.clientes.set(c));
    this.catalogoApi.listarProductos().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => this.productos.set(p));
    this.catalogoApi.listarReferencias().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((r) => this.referencias.set(r));
    this.catalogoApi.listarTallas().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((t) => this.tallas.set(t));
    if (this.puedeElegirLinea) {
      this.lineasApi.listar().pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((ls) => this.lineasProduccion.set(ls.filter((l) => l.activo)));
    }
  }

  lineaResumen(): string {
    return this.lineasProduccion().find((l) => l.id === this.lineaProdId())?.nombre ?? '—';
  }

  tallasDe(p: ProductoConfiguradoFull): Talla[] { return tallasDeProducto(p, this.tallas()); }
  totalLinea(l: LineaWizard): number { return totalCurva(l.valores); }
  subtotalLinea(l: LineaWizard): number { return totalCurva(l.valores) * (l.precio || 0); }
  moneda(n: number): string { return '$' + Math.round(n).toLocaleString('es-CO'); }

  agregarProducto(p: ProductoConfiguradoFull) {
    if (this.lineas().some((l) => l.producto.id === p.id)) return;
    this.lineas.update((ls) => [...ls, { producto: p, precio: 0, valores: {} }]);
  }
  elegirReferencia(r: ReferenciaListItem) {
    this.refArmar.set(r);
    this.configRef.set(null);
    this.limpiarArmado();
    this.errorArmar.set('');
    this.catalogoApi.configReferencia(r.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (c) => {
        // Si el usuario ya cambió de referencia, esta respuesta llegó tarde: se ignora.
        if (this.refArmar()?.id !== r.id) return;
        this.configRef.set(c);
        this.ejesArmar.set(seleccionInicialEjes(c.ejes));
      },
      error: (e) => this.errorArmar.set(this.msg(e, 'No se pudo cargar la configuración de la referencia')),
    });
  }

  setEje(grupoId: number, opcionId: number | null) {
    this.ejesArmar.update((m) => new Map(m).set(grupoId, opcionId));
  }

  agregarArmado() {
    const ref = this.refArmar();
    const marca = this.marcaArmar();
    if (!ref || !marca || !this.puedeArmar() || this.armando()) return;
    this.armando.set(true);
    this.avisoArmar.set('');
    this.errorArmar.set('');
    this.catalogoApi
      .obtenerOCrearProducto({ referenciaId: ref.id, marcaId: marca.id, opcionIds: opcionIdsSel(this.ejesArmar()) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ creado, ...p }) => {
          this.armando.set(false);
          if (this.lineas().some((l) => l.producto.id === p.id)) {
            this.avisoArmar.set(`${p.nombreComercial} ya está en el pedido`);
          } else {
            // Al listado local también, para que no reaparezca en "ya creado".
            if (!this.productos().some((x) => x.id === p.id)) this.productos.update((ps) => [...ps, p]);
            this.agregarProducto(p);
            this.avisoArmar.set(`Agregado: ${p.nombreComercial} (${creado ? 'nuevo' : 'ya existía'})`);
          }
          // Se deja la referencia elegida para agregar rápido otra marca de la misma.
          this.limpiarArmado();
        },
        error: (e) => { this.armando.set(false); this.errorArmar.set(this.msg(e, 'No se pudo armar el producto')); },
      });
  }

  private limpiarArmado() {
    this.marcaArmar.set(null);
    const c = this.configRef();
    this.ejesArmar.set(c ? seleccionInicialEjes(c.ejes) : new Map());
    this.reinicioMarca.update((n) => n + 1);
  }

  quitarProducto(id: number) { this.lineas.update((ls) => ls.filter((l) => l.producto.id !== id)); }
  setValores(productoId: number, valores: Record<number, number>) {
    this.lineas.update((ls) => ls.map((l) => (l.producto.id === productoId ? { ...l, valores } : l)));
  }
  setPrecio(productoId: number, precio: number) {
    this.lineas.update((ls) => ls.map((l) => (l.producto.id === productoId ? { ...l, precio: Number(precio) || 0 } : l)));
  }
  setCalidad(productoId: number, calidad: 'PRIMERA' | 'SEGUNDA') {
    this.lineas.update((ls) => ls.map((l) => (l.producto.id === productoId ? { ...l, calidad } : l)));
  }

  pasoValido(): boolean {
    switch (this.paso()) {
      // Quien ve el selector de línea debe elegirla: el reporte por línea depende de esto.
      // La fecha del cliente es obligatoria salvo en pedidos de mínimos (JP, 2026-12-11).
      case 0: return this.clienteSel() !== null && (!this.puedeElegirLinea || this.lineaProdId() !== null)
        && (this.paraStock() || !!this.fechaPedidoCliente());
      case 1: return this.lineas().length >= 1;
      case 2: return this.lineas().every((l) => totalCurva(l.valores) > 0 && l.precio > 0);
      default: return this.lineas().length >= 1 && this.clienteSel() !== null;
    }
  }

  siguiente() { if (this.pasoValido() && this.paso() < 3) this.paso.update((p) => (p + 1) as 0 | 1 | 2 | 3); }
  atras() { if (this.paso() > 0) this.paso.update((p) => (p - 1) as 0 | 1 | 2 | 3); }

  crear() {
    const cl = this.clienteSel();
    if (!cl || this.enviando() || !this.pasoValido()) return;
    this.enviando.set(true); this.error.set('');
    const dto = construirDto({ clienteId: cl.id, ocCliente: this.ocCliente(), vendedor: this.vendedor(), observaciones: this.observaciones(), sedeEntregaId: this.sedeEntregaId(), direccionDespacho: this.direccionDespacho(), lineaId: this.lineaProdId(), paraStock: this.paraStock(), fechaEntrega: this.fechaEntrega(), fechaPedidoCliente: this.fechaPedidoCliente(), lineas: this.lineas() });
    this.pedidosApi.crearOC(dto).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.enviando.set(false); this.router.navigateByUrl('/pedidos/oc'); },
      error: (e) => { this.enviando.set(false); this.error.set(this.msg(e, 'No se pudo crear la OC')); },
    });
  }

  private msg(e: any, porDefecto: string): string {
    const m = e?.error?.message;
    return Array.isArray(m) ? m.join(' ') : (m ?? porDefecto);
  }
}
