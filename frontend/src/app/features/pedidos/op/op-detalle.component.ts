import { Component, OnInit, inject, signal, computed, DestroyRef } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, RouterLink, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PedidosApi } from '../../../core/api/pedidos.api';
import { DespacharParams, OrdenProduccion, PackageType } from '../../../core/api/models/pedidos.models';
import { normalizarCodigoPar } from '../../fabricacion/codigo-par';
import { DespachosApi } from '../../../core/api/despachos.api';
import { ComprasApi } from '../../../core/api/compras.api';
import { RequerimientoResumen } from '../../../core/api/models/compras.models';
import { FabricacionApi } from '../../../core/api/fabricacion.api';
import { AuthService } from '../../../core/auth/auth.service';
import { puedeEditar, puedeVerSeccion } from '../../../core/auth/modulos';
import { badgeOP } from '../oc/estado-badge';
import { orderSizes,
  resumenAmarre, filasPorTalla, filasPorBodega, despachadoTotal, reservadoTotal,
  filasDespacho, filasEscaneo, despachoCierraOP, FilaDespacho,
} from './amarre-view';
import { OrderSize, ScannedPair, summarizeLoad } from '../../../shared/dispatch/dispatch-load';
import { PtReassignmentPanelComponent } from './pt-reassignment-panel.component';
import { deliveryLabel } from '../../../shared/dispatch/dispatch-labels';

@Component({
  selector: 'app-op-detalle',
  standalone: true,
  imports: [DatePipe, DecimalPipe, RouterLink, FormsModule, PtReassignmentPanelComponent],
  template: `
    <div class="page page-wide">
      @if (cargando()) {
        <div class="card"><div class="card-body">Cargando orden de producción…</div></div>
      } @else if (op()) {
        @if (op(); as o) {
        <nav class="breadcrumb" style="margin-bottom:var(--sp-4)">
          <a routerLink="/pedidos/oc">Órdenes de Compra</a><span class="sep">/</span>
          <span class="current">OP-{{ o.consecutivo }}</span>
        </nav>

        <!-- HERO -->
        <div class="op-hero">
          <div class="op-id">
            <span class="seal"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg></span>
            <div>
              <h1>OP-{{ o.consecutivo }}</h1>
              <div class="meta">
                <span class="badge {{ badge(o).clase }}"><span class="dot"></span>{{ badge(o).label }}</span>
                <span>·</span><span>OC <a routerLink="/pedidos/oc">OC-{{ o.oc?.consecutivo }}</a></span>
                <span>·</span><span>{{ o.oc?.cliente?.nombre }}</span>
                <span>·</span><span>Generada {{ o.fecha | date:'dd MMM' }}</span>
              </div>
              <!-- La observación del pedido viaja a producción: la planta la tiene que ver. -->
              @if (o.oc?.observaciones) {
                <div class="obs-oc"><b>Observaciones del pedido:</b> {{ o.oc?.observaciones }}</div>
              }
            </div>
          </div>
          @if (puedeEditar && (o.estado === 'AMARRADA' || o.estado === 'CREADA' || despachable() || puedeEscanear() || ((puedeOperarProduccion || puedeRecalcular) && requerible()))) {
            <div class="page-actions">
              @if ((despachable() || puedeEscanear()) && puedeOperarProduccion && !despachoAbierto()) {
                <button class="btn btn-primary" type="button" [disabled]="accion()" (click)="abrirDespacho()">Despachar</button>
              }
              @if (requerible() && puedeOperarProduccion) {
                <button class="btn btn-primary" type="button" [class.is-loading]="generandoOF()" [disabled]="generandoOF()" (click)="generarOF(o.id)">{{ generandoOF() ? 'Generando…' : 'Generar OF' }}</button>
              }
              @if (requerible() && puedeRecalcular) {
                <button class="btn btn-secondary" type="button" [class.is-loading]="accion()" [disabled]="accion()" (click)="requerir()">Calcular requerimientos</button>
              }
              @if ((o.estado === 'AMARRADA' || o.estado === 'CREADA') && puedeEditar) {
                <button class="btn btn-secondary" type="button" [class.is-loading]="accion()" [disabled]="accion()" (click)="anular()">Anular OP</button>
              }
            </div>
          }
        </div>

        @if (despachado() > 0) {
          <div class="desp-strip">
            <b>Despachado:</b> {{ despachado() | number:'1.0-0' }} de {{ resumen().pedido | number:'1.0-0' }} pares
            @if (o.estado !== 'DESPACHADA' && o.estado !== 'ANULADA') { <span class="cell-sub">· despacho parcial, el pedido sigue abierto</span> }
          </div>
        }

        <!-- Entregas del pedido: cuántas veces se le ha despachado y cuál lo cerró -->
        @if (o.despachos?.length) {
          <div class="card desp-entregas">
            <div class="card-body">
              <h3 style="font-size:var(--text-h3);font-weight:var(--fw-semibold)">Entregas ({{ o.despachos!.length }})</h3>
              <table class="data">
                <thead><tr><th>Entrega</th><th>Despacho</th><th>Fecha</th><th class="num">Pares</th><th>Factura</th></tr></thead>
                <tbody>
                  @for (d of o.despachos; track d.id) {
                    <tr>
                      <td>
                        <span class="badge" [class.badge-success]="d.isFinal" [class.badge-accent]="!d.isFinal"><span class="dot"></span>{{ entrega(d.deliveryNumber, d.isFinal) }}</span>
                      </td>
                      <td class="cell-mono">DSP-{{ d.consecutivo }}</td>
                      <td class="cell-sub">{{ d.fecha | date:'dd/MM/yyyy' }}</td>
                      <td class="num cell-mono">{{ paresEntrega(d) | number:'1.0-0' }}</td>
                      <td class="cell-mono">{{ d.factura ? 'FAC-' + d.factura.consecutivo : '—' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        <!-- DESPACHO (total o parcial): por talla, hasta lo reservado en bodega para la OP -->
        @if (despachoAbierto()) {
          <div class="card desp-card"><div class="card-body">
            <h3 style="font-size:var(--text-h3);font-weight:var(--fw-semibold)">Despachar</h3>
            <p class="cell-sub">Escanea los pares que de verdad vas a cargar: el sistema los descuenta y, si alguno estaba reservado para otro pedido, lo pasa a este solo. O, sin escanear, cambia las cantidades para despachar una parte de lo que ya está en bodega para este pedido.</p>
            <div class="scan-box">
              <input class="cb-input scan-input" type="text" autocomplete="off" autocapitalize="characters" placeholder="Escanea o escribe el código del par (OF6-0976) y Enter"
                aria-label="Código del par a despachar"
                [ngModel]="codigoEscaneo()" (ngModelChange)="codigoEscaneo.set($event)" (keydown.enter)="agregarCodigo(); $event.preventDefault()" />
              <button class="btn btn-secondary" type="button" (click)="agregarCodigo()" [disabled]="!codigoEscaneo().trim()">Agregar</button>
            </div>
            @if (errorEscaneo()) { <p style="color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-2)">{{ errorEscaneo() }}</p> }
            @if (modoEscaneo()) {
              <ul class="scan-list">
                @for (c of escaneados(); track c) {
                  <li><span class="cell-mono">{{ c }}</span> <button class="btn btn-ghost btn-sm" type="button" [attr.aria-label]="'Quitar ' + c" (click)="quitarCodigo(c)">Quitar</button></li>
                }
              </ul>
            }
            @if (!modoEscaneo()) {
              <p class="cell-sub" style="margin-top:var(--sp-2)">¿Los pares no tienen código? <button class="btn btn-ghost btn-sm" type="button" (click)="anotarSinCodigo()">Anotar pares sin código por talla</button></p>
            } @else {
              <p class="cell-sub" style="margin-top:var(--sp-2)">Si además sale algún par sin código (inventario sin etiqueta), anótalo por talla:
                @if (sinCodigoManual() && escaneados().length === 0 && bultos().length === 0) { <button class="btn btn-ghost btn-sm" type="button" (click)="volverALoReservado()">Volver a despachar lo reservado</button> }
              </p>
            }
            <div class="table-scroll">
              <table class="data desp-table">
                <thead><tr><th>Producto</th><th>Talla</th><th class="num">Ya despachado</th><th class="num">Por despachar</th><th class="num">En bodega</th>@if (modoEscaneo()) { <th class="num">Cargado</th> }<th class="num">{{ modoEscaneo() ? 'Sin código' : 'A despachar' }}</th></tr></thead>
                <tbody>
                  @for (f of filasTabla(); track f.opLineaTallaId) {
                    <tr>
                      <td>{{ f.producto }}@if (f.calidad === 'SEGUNDA') { <span class="badge badge-accent">segunda</span> }</td>
                      <td class="cell-mono">{{ f.talla }}</td>
                      <td class="num cell-mono">{{ f.despachado | number:'1.0-0' }}</td>
                      <td class="num cell-mono">{{ f.porDespachar | number:'1.0-0' }}</td>
                      <td class="num cell-mono">{{ f.reservado | number:'1.0-0' }}</td>
                      @if (modoEscaneo()) {
                        <td class="num cell-mono" [class.load-over]="(load().perSize[f.opLineaTallaId] ?? 0) > f.porDespachar">{{ load().perSize[f.opLineaTallaId] ?? 0 | number:'1.0-0' }}</td>
                      }
                      <td class="num">
                        <input class="cb-input desp-input" type="number" min="0" [max]="modoEscaneo() ? f.porDespachar - enBultosCerrados(f.opLineaTallaId) : f.reservado" step="1"
                          [attr.aria-label]="'Pares a despachar de la talla ' + f.talla"
                          [ngModel]="cantidades()[f.opLineaTallaId]" (ngModelChange)="setCantidad(f, $event)" />
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (modoEscaneo()) {
              <div class="pkg-box">
                <div class="pkg-open">
                  <b>Bulto {{ bultos().length + 1 }}</b>
                  <span class="cell-sub">{{ paresBultoAbierto() | number:'1.0-0' }} pares</span>
                  <select class="cb-input pkg-type" aria-label="Tipo de bulto" [ngModel]="tipoBulto()" (ngModelChange)="tipoBulto.set($event)">
                    <option value="BAG">Bolsa</option>
                    <option value="BOX">Caja</option>
                  </select>
                  <button class="btn btn-secondary btn-sm" type="button" [disabled]="paresBultoAbierto() === 0 || bultoAbiertoInvalido()" (click)="nuevoBulto()">Nuevo bulto</button>
                  <span class="cell-sub">Cierra este bulto y abre el siguiente. Con los bultos salen la lista de embarque y los rótulos.</span>
                </div>
                @if (bultoPasado()) { <p style="color:var(--error);font-size:var(--text-sm)">Un bulto lleva máximo {{ maxParesBulto }} pares: cierra este y abre otro.</p> }
                @if (bultos().length) {
                  <ul class="scan-list">
                    @for (b of bultos(); track $index) {
                      <li><b>Bulto {{ $index + 1 }}</b> · {{ b.type === 'BOX' ? 'Caja' : 'Bolsa' }} · {{ paresDeBulto(b) | number:'1.0-0' }} pares
                        @if (load().contents[$index]) { <span class="cell-sub">tallas {{ load().contents[$index] }}</span> }
                        <button class="btn btn-ghost btn-sm" type="button" [attr.aria-label]="'Quitar bulto ' + ($index + 1)" (click)="quitarBulto($index)">Quitar</button></li>
                    }
                  </ul>
                }
              </div>
            }
            @if (modoEscaneo() && load().warnings.length) {
              <ul class="load-warnings" role="alert">
                @for (w of load().warnings; track $index) { <li>{{ w }}</li> }
              </ul>
            }
            @if (error() && !carteraBloqueada() && !cambioPendiente()) { <p style="color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-3)">{{ error() }}</p> }
            @if (cambioPendiente(); as aviso) {
              <div class="cambio-box" role="alert">
                <p><b>Sale otra marca en lugar de lo pedido.</b> {{ aviso }}</p>
                @if (puedeAutorizar()) {
                  <p class="cell-sub">Queda registrado qué se pidió, qué salió, quién lo autorizó y por qué. Se cobra al precio de lo pedido.</p>
                  <div style="display:flex;gap:var(--sp-3);align-items:center;margin-top:var(--sp-2)">
                    <input class="cb-input" style="flex:1" maxlength="500" placeholder="Motivo (ej. no hay talla 40 en rojo; el cliente acepta gris)" aria-label="Motivo del cambio"
                      [ngModel]="motivoCambio()" (ngModelChange)="motivoCambio.set($event)" />
                    <button class="btn btn-primary" type="button" [class.is-loading]="accion()" [disabled]="accion() || !motivoCambio().trim()" (click)="autorizarCambio()">Autorizar el cambio y despachar</button>
                  </div>
                } @else {
                  <p class="cell-sub">Solo gerencia puede autorizar el cambio. Quita esos pares o pídele a gerencia que confirme este despacho.</p>
                }
              </div>
            }
            <div class="desp-foot">
              <div>
                <b>{{ totalDespacho() | number:'1.0-0' }} pares</b>
                @if (modoEscaneo()) {
                  <span class="cell-sub"> · {{ totalEscaneados() }} escaneados@if (bultos().length) { en {{ bultos().length + (paresBultoAbierto() > 0 ? 1 : 0) }} bultos }; los que este pedido no tenía en bodega se traen de otro pedido</span>
                } @else if (despachoInvalido()) {
                  <span style="color:var(--error)"> · cada talla va de 0 a lo que hay en bodega</span>
                } @else if (cierraOP()) {
                  <span class="cell-sub"> · sale todo lo pedido: la OP se cierra</span>
                } @else {
                  <span class="cell-sub"> · despacho parcial: la OP queda abierta con lo que falta</span>
                }
              </div>
              <div style="display:flex;gap:var(--sp-2)">
                <button class="btn btn-secondary" type="button" [disabled]="accion()" (click)="cerrarDespacho()">Cancelar</button>
                <button class="btn btn-primary" type="button" [class.is-loading]="accion()" [disabled]="accion() || despachoInvalido() || bultoPasado() || totalDespacho() === 0" (click)="despachar()">Confirmar despacho</button>
              </div>
            </div>
          </div></div>
        }

        @if (carteraBloqueada()) {
          <div class="card cartera-banner"><div class="card-body">
            <p style="color:var(--error);font-weight:var(--fw-medium)">⚠ {{ error() }}</p>
            @if (puedeAutorizar()) {
              <div style="display:flex;gap:var(--sp-3);align-items:center;margin-top:var(--sp-3)">
                <input class="cb-input" style="flex:1" placeholder="Motivo de la autorización" [ngModel]="motivo()" (ngModelChange)="motivo.set($event)" />
                <button class="btn btn-primary" type="button" [class.is-loading]="accion()" [disabled]="accion() || !motivo().trim()" (click)="despachar(true)">Autorizar y despachar</button>
              </div>
            } @else {
              <p class="cell-sub" style="margin-top:var(--sp-2)">Solo un gerente puede autorizar este despacho.</p>
            }
          </div></div>
        }

        <!-- SUMMARY -->
        <div class="summary">
          <div class="sum"><div class="sl"><i style="background:var(--text-subtle)"></i>Pedido total</div><div class="sv">{{ resumen().pedido | number:'1.0-0' }}</div><div class="sd">pares</div></div>
          <div class="sum hl-stock"><div class="sl"><i style="background:var(--success)"></i>Amarrado en stock</div><div class="sv" style="color:var(--success)">{{ resumen().stock | number:'1.0-0' }}</div><div class="sd">{{ resumen().pctStock }}% del pedido</div></div>
          <div class="sum hl-prod"><div class="sl"><i style="background:var(--accent)"></i>A producir</div><div class="sv" style="color:var(--accent)">{{ resumen().producir | number:'1.0-0' }}</div><div class="sd">{{ 100 - resumen().pctStock }}% del pedido</div></div>
          <div class="sum"><div class="sl"><i style="background:var(--primary)"></i>Bodegas</div><div class="sv">{{ resumen().bodegas.length }}</div><div class="sd">{{ nombresBodegas() }}</div></div>
        </div>

        <!-- OVERALL -->
        <div class="overall">
          <div class="ring" [style.--p]="resumen().pctStock.toString()"><b>{{ resumen().pctStock }}%</b></div>
          <div class="ov-text">
            <h3>Cumplimiento por inventario</h3>
            <p>De los {{ resumen().pedido | number:'1.0-0' }} pares pedidos, {{ resumen().stock | number:'1.0-0' }} ya están en bodega y se amarraron al pedido. Faltan {{ resumen().producir | number:'1.0-0' }} por fabricar.
              @if (resumen().cedidos) { <b class="cedidos">{{ resumen().cedidos | number:'1.0-0' }} de esos reponen pares que gerencia pasó a otro pedido o liberó: el pedido los debe.</b> }</p>
            <div class="ov-bar" style="margin-top:14px">
              <div class="stack-bar">
                <div class="s-stock" [style.width.%]="resumen().pctStock"></div>
                <div class="s-prod" [style.width.%]="100 - resumen().pctStock"></div>
              </div>
              <div class="stack-legend">
                <span><i style="background:var(--success)"></i>En stock (amarrado)</span>
                <span><i style="background:var(--accent)"></i>A producir</span>
                <span><i style="background:var(--inset);border:1px solid var(--border)"></i>Pedido total</span>
              </div>
            </div>
          </div>
        </div>

        <!-- INSUMOS DEL PEDIDO (sección 'amarre-insumos'): amarre de bodega + qué falta comprar -->
        @if (puedeVerAmarre && reqs().length) {
          <div class="card" style="margin-bottom:var(--sp-4)"><div class="card-body req-strip">
            <div>
              <h3 style="font-size:var(--text-h3);font-weight:var(--fw-semibold)">Insumos del pedido</h3>
              <p class="cell-sub">Al confirmar el pedido se amarraron los insumos disponibles en bodega y se calculó exactamente qué falta comprar.</p>
            </div>
            <div class="req-links">
              @for (r of reqs(); track r.id) {
                <a class="btn btn-ghost" [routerLink]="['/compras/requerimiento', r.id]">
                  REQ-{{ r.consecutivo }}
                  @if (r.reservaActiva) { <span class="req-activo">· amarre activo</span> }
                </a>
              }
            </div>
          </div></div>
        }

        <!-- AMARRE -->
        <div class="card">
          <div class="card-head" style="display:flex;align-items:center;justify-content:space-between;padding:var(--sp-4) var(--sp-5);border-bottom:var(--bw) solid var(--border)">
            <h3 style="font-size:var(--text-h3);font-weight:var(--fw-semibold)">Amarre por talla</h3>
            <div class="tabs" role="tablist">
              <button class="tab" type="button" role="tab" [attr.aria-selected]="vista() === 'talla'" (click)="vista.set('talla')">Por talla</button>
              <button class="tab" type="button" role="tab" [attr.aria-selected]="vista() === 'bodega'" (click)="vista.set('bodega')">Por bodega</button>
            </div>
          </div>
          <div class="card-body">
            @if (vista() === 'talla') {
              <div class="amarre-head"><span>Talla</span><span>Disponibilidad (stock + a producir vs. pedido)</span><span class="r">Stock / Prod / Ped</span></div>
              @for (f of porTalla(); track f.tallaId) {
                <div class="a-line">
                  <span class="a-talla">{{ f.valor }}<small>{{ f.completo ? 'completo' : 'parcial' }}</small></span>
                  <div class="a-bar" [class.full]="f.completo" [style.width.%]="f.wBar">
                    <div class="b-stock" [style.width.%]="f.wStock"></div>
                    <div class="b-prod" [style.width.%]="f.wProd"></div>
                    <div class="b-empty"></div>
                  </div>
                  <div class="a-vals"><span class="vstock">{{ f.stock | number:'1.0-0' }}</span> / <span class="vprod">{{ f.producir | number:'1.0-0' }}</span> / <span class="vped">{{ f.pedido | number:'1.0-0' }}</span></div>
                </div>
              }
              <div class="a-line a-total">
                <span class="a-talla">Σ</span>
                <div class="a-bar full">
                  <div class="b-stock" [style.width.%]="resumen().pctStock"></div>
                  <div class="b-prod" [style.width.%]="100 - resumen().pctStock"></div>
                </div>
                <div class="a-vals"><span class="vstock">{{ resumen().stock | number:'1.0-0' }}</span> / <span class="vprod">{{ resumen().producir | number:'1.0-0' }}</span> / <span class="vped">{{ resumen().pedido | number:'1.0-0' }}</span></div>
              </div>
            } @else {
              <div class="table-scroll">
                <table class="data bod-table">
                  <thead><tr><th>Talla</th><th class="num">Pedido</th>@for (b of resumen().bodegas; track b.id) {<th class="num">{{ b.nombre }}</th>}<th class="num">Total stock</th><th class="num">A producir</th></tr></thead>
                  <tbody>
                    @for (f of porBodega(); track f.tallaId) {
                      <tr>
                        <td class="cell-mono">{{ f.valor }}</td>
                        <td class="num bod-cell">{{ f.pedido | number:'1.0-0' }}</td>
                        @for (b of resumen().bodegas; track b.id) {<td class="num bod-cell" [class.bod-zero]="!f.porBodega[b.id]">{{ f.porBodega[b.id] ? (f.porBodega[b.id] | number:'1.0-0') : '—' }}</td>}
                        <td class="num bod-cell" style="color:var(--success);font-weight:600">{{ f.stock | number:'1.0-0' }}</td>
                        <td class="num bod-cell" style="color:var(--accent);font-weight:600">{{ f.producir ? (f.producir | number:'1.0-0') : '—' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        </div>

        <!-- Pares cedidos y recibidos (sección 'reasignar-pares'): pedido de JP, 2026-11-19 -->
        @if (verReasignacion) {
          <app-pt-reassignment-panel [opId]="o.id" [opConsecutivo]="o.consecutivo" [viva]="o.estado !== 'ANULADA' && o.estado !== 'DESPACHADA'" (changed)="cargar(o.id)" />
        }

        @if (error() && !carteraBloqueada() && !despachoAbierto()) { <p style="color:var(--error);font-size:var(--text-sm);margin:var(--sp-3) 0">{{ error() }}</p> }
        }
      } @else {
        <div class="card"><div class="card-body"><div class="empty"><h4>No se encontró la orden de producción</h4></div></div></div>
      }
    </div>
  `,
  styles: [`
    .cambio-box{margin-top:var(--sp-3);padding:var(--sp-3) var(--sp-4);border:var(--bw) solid var(--warning);border-radius:var(--r-md);background:var(--warning-subtle)}
    .cambio-box p{margin:0 0 var(--sp-1)}
    .cedidos{display:block;margin-top:4px;color:var(--text);font-weight:var(--fw-medium)}
    .obs-oc{margin-top:var(--sp-2);font-size:var(--text-sm);white-space:pre-wrap;color:var(--text)}
    .req-strip{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-4);flex-wrap:wrap}
    .req-links{display:flex;gap:var(--sp-2);flex-wrap:wrap}
    .req-activo{color:var(--success, #2e9e5b);font-size:var(--text-caption)}
    .op-hero{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--sp-5);flex-wrap:wrap;margin-bottom:var(--sp-5)}
    .op-id{display:flex;align-items:center;gap:14px}
    .op-id .seal{width:50px;height:50px;border-radius:var(--r-md);background:var(--primary-subtle);color:var(--primary);display:grid;place-items:center;flex:none}
    .op-id .seal svg{width:26px;height:26px}
    .op-id h1{font-size:var(--text-h1);font-weight:var(--fw-bold);letter-spacing:var(--ls-h1);line-height:1}
    .op-id .meta{display:flex;gap:10px;align-items:center;margin-top:7px;font-size:var(--text-caption);color:var(--text-muted);flex-wrap:wrap}
    .op-id .meta a{color:var(--primary);font-weight:var(--fw-medium)}
    .summary{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--sp-4);margin-bottom:var(--sp-5)}
    .sum{background:var(--surface);border:var(--bw) solid var(--border);border-radius:var(--r-lg);padding:var(--sp-4) var(--sp-5);position:relative;overflow:hidden}
    .sum.hl-stock{border-color:color-mix(in oklch,var(--success) 35%,var(--border))}
    .sum.hl-prod{border-color:color-mix(in oklch,var(--accent) 40%,var(--border))}
    .sum .sl{font-size:var(--text-caption);color:var(--text-muted);font-weight:var(--fw-medium);display:flex;align-items:center;gap:7px}
    .sum .sl i{width:9px;height:9px;border-radius:3px}
    .sum .sv{font-family:var(--font-mono);font-size:28px;font-weight:var(--fw-semibold);letter-spacing:-0.02em;margin-top:8px}
    .sum .sd{font-size:var(--text-micro);color:var(--text-subtle);margin-top:3px}
    .overall{display:flex;align-items:center;gap:var(--sp-5);padding:var(--sp-5);background:var(--surface);border:var(--bw) solid var(--border);border-radius:var(--r-lg);margin-bottom:var(--sp-5)}
    .overall .ring{--p:0;width:84px;height:84px;border-radius:50%;flex:none;background:conic-gradient(var(--success) calc(var(--p)*1%),var(--accent) calc(var(--p)*1%) 100%);display:grid;place-items:center;position:relative}
    .overall .ring::before{content:"";position:absolute;inset:9px;border-radius:50%;background:var(--surface)}
    .overall .ring b{position:relative;font-family:var(--font-mono);font-size:19px;font-weight:var(--fw-bold)}
    .overall .ov-text{flex:1}
    .overall .ov-text h3{font-size:var(--text-h3);font-weight:var(--fw-semibold)}
    .overall .ov-text p{font-size:var(--text-sm);color:var(--text-muted);margin-top:3px;max-width:60ch}
    .stack-bar{height:14px;border-radius:var(--r-full);background:var(--inset);overflow:hidden;display:flex;border:var(--bw) solid var(--border)}
    .stack-bar .s-stock{background:var(--success)}
    .stack-bar .s-prod{background:var(--accent)}
    .stack-legend{display:flex;gap:18px;margin-top:11px;font-size:var(--text-caption);color:var(--text-muted);flex-wrap:wrap}
    .stack-legend span{display:inline-flex;align-items:center;gap:7px}
    .stack-legend i{width:11px;height:11px;border-radius:3px}
    .tabs{display:flex;gap:4px}
    .tab{background:none;border:0;padding:6px 12px;border-radius:var(--r-sm);font-size:var(--text-sm);color:var(--text-muted);cursor:pointer;font-weight:var(--fw-medium)}
    .tab[aria-selected="true"]{background:var(--primary-subtle);color:var(--primary)}
    .amarre-head{display:grid;grid-template-columns:54px 1fr 150px;gap:14px;padding:0 2px 10px;font-family:var(--font-mono);font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--text-subtle);border-bottom:var(--bw) solid var(--border);margin-bottom:14px}
    .amarre-head .r{text-align:right}
    .a-line{display:grid;grid-template-columns:54px 1fr 150px;gap:14px;align-items:center;padding:7px 2px}
    .a-talla{font-family:var(--font-mono);font-size:var(--text-sm);font-weight:var(--fw-semibold);color:var(--text)}
    .a-talla small{display:block;font-weight:400;color:var(--text-subtle);font-size:9px}
    .a-bar{position:relative;height:26px;border-radius:var(--r-sm);background:var(--inset);border:var(--bw) solid var(--border);overflow:hidden;display:flex}
    .a-bar .b-stock{background:var(--success);height:100%;transition:width var(--dur-slow) var(--ease)}
    .a-bar .b-prod{background:var(--accent);height:100%;transition:width var(--dur-slow) var(--ease)}
    .a-bar .b-empty{flex:1}
    .a-vals{text-align:right;font-family:var(--font-mono);font-size:var(--text-caption);font-variant-numeric:tabular-nums}
    .a-vals .vstock{color:var(--success);font-weight:var(--fw-semibold)}
    .a-vals .vprod{color:var(--accent)}
    .a-vals .vped{color:var(--text-subtle)}
    .a-total{border-top:1.5px solid var(--border-strong);margin-top:8px;padding-top:12px}
    .bod-table th.num,.bod-table td.num{text-align:right}
    .bod-cell{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
    .bod-zero{color:var(--text-subtle)}
    @media(max-width:1100px){.summary{grid-template-columns:repeat(2,1fr)}}
    .desp-strip{margin:0 0 var(--sp-4);font-size:var(--text-sm)}
    .desp-entregas{margin-bottom:var(--sp-4)}
    .desp-entregas h3{margin-bottom:var(--sp-3)}
    .desp-entregas th.num,.desp-entregas td.num{text-align:right}
    .desp-card{margin-bottom:var(--sp-5)}
    .desp-table th.num,.desp-table td.num{text-align:right}
    .desp-input{width:90px;text-align:right}
    .scan-box{display:flex;gap:var(--sp-2);margin:var(--sp-3) 0}
    .scan-input{flex:1;font-family:var(--font-mono)}
    .load-over{color:var(--error);font-weight:var(--fw-bold)}
    .load-warnings{margin:var(--sp-3) 0 0;padding-left:var(--sp-4);color:var(--error);font-size:var(--text-sm)}
    .pkg-box{margin-top:var(--sp-3);padding-top:var(--sp-3);border-top:var(--bw) solid var(--border)}
    .pkg-open{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2)}
    .pkg-type{width:auto;min-width:90px}
    .scan-list{list-style:none;margin:var(--sp-2) 0;padding:0;display:flex;flex-wrap:wrap;gap:var(--sp-2)}
    .scan-list li{display:flex;align-items:center;gap:var(--sp-1);border:var(--bw) solid var(--border);border-radius:var(--radius-sm);padding:2px var(--sp-2)}
    .desp-foot{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3);flex-wrap:wrap;margin-top:var(--sp-4)}
    .cartera-banner{border-color:color-mix(in oklch,var(--error) 40%,var(--border));margin-bottom:var(--sp-5)}
    .cb-input{padding:var(--sp-2) var(--sp-3);border:var(--bw) solid var(--border);border-radius:var(--r-sm);background:var(--surface);color:var(--text)}
  `],
})
export class OpDetalleComponent implements OnInit {
  private readonly api = inject(PedidosApi);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly despachosApi = inject(DespachosApi);
  private readonly comprasApi = inject(ComprasApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly fabricacionApi = inject(FabricacionApi);

  op = signal<OrdenProduccion | null>(null);
  cargando = signal(true);
  accion = signal(false);
  error = signal('');
  carteraBloqueada = signal(false);
  /** Otra marca de la misma referencia en lugar de lo pedido (JP, 11-dic): el aviso del servidor. */
  cambioPendiente = signal<string | null>(null);
  motivoCambio = signal('');
  /** Motivo ya autorizado: viaja también si después hay que autorizar la cartera. */
  private cambioAutorizado: string | null = null;
  motivo = signal('');
  generandoOF = signal(false);
  reqs = signal<RequerimientoResumen[]>([]);

  resumen = computed(() => {
    const o = this.op();
    return o ? resumenAmarre(o) : { pedido: 0, stock: 0, producir: 0, pctStock: 0, bodegas: [], cedidos: 0 };
  });
  nombresBodegas = computed(() => this.resumen().bodegas.map(b => b.nombre).join(' · ') || '—');

  vista = signal<'talla' | 'bodega'>('talla');
  porTalla = computed(() => { const o = this.op(); return o ? filasPorTalla(o) : []; });
  porBodega = computed(() => { const o = this.op(); return o ? filasPorBodega(o) : []; });
  puedeAutorizar = computed(() => { const r = this.auth.rol(); return r === 'GERENTE' || r === 'ADMIN'; });
  // Operar producción (Generar OF / requerimientos / Despachar) e insumos del pedido:
  // sección EN_STAGE — el día de la demo de Compras sube a ENTREGADO ("merge a cliente").
  // Gates por sección (NIVEL_SECCION es el tablero: acá no se decide el nivel).
  // Separados a propósito: el amarre y su recálculo ya son del cliente, mientras
  // que generar OF y despachar siguen siendo piso de planta.
  /** Solo consulta: sin despachar, generar OF, recalcular ni anular. */
  readonly puedeEditar = puedeEditar(this.auth.rol());
  readonly puedeOperarProduccion = puedeVerSeccion(this.auth.rol(), 'operar-produccion');
  readonly puedeVerAmarre = puedeVerSeccion(this.auth.rol(), 'amarre-insumos');
  readonly puedeRecalcular = puedeVerSeccion(this.auth.rol(), 'recalcular-requerimiento');
  readonly verReasignacion = puedeVerSeccion(this.auth.rol(), 'reasignar-pares');

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      const id = Number(p.get('id'));
      this.cargar(id);
    });
  }

  cargar(id: number): void {
    this.cargando.set(true);
    this.op.set(null);
    this.carteraBloqueada.set(false);
    this.despachoAbierto.set(false);
    this.motivo.set('');
    this.api.obtenerOP(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: o => { this.op.set(o); this.cargando.set(false); },
      error: () => this.cargando.set(false),
    });
    // Insumos del pedido (la promesa): requerimientos que amarraron bodega al confirmar.
    if (this.puedeVerAmarre) {
      this.comprasApi.listarPorOp(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: r => this.reqs.set(r),
        error: () => this.reqs.set([]),
      });
    }
  }

  badge(o: OrdenProduccion) { return badgeOP(o.estado); }

  anular(): void {
    const o = this.op();
    if (!o || this.accion()) return;
    this.accion.set(true); this.error.set('');
    this.api.anularOP(o.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.accion.set(false); this.cargar(o.id); },
      error: e => { this.accion.set(false); this.error.set(this.msg(e)); },
    });
  }

  /**
   * Hay algo que despachar: la OP está viva y tiene pares reservados en bodega. Desde el
   * despacho parcial (JP, 2026-11-19) no hace falta que esté completa: sale lo que hay.
   */
  despachable = computed(() => {
    const o = this.op();
    return !!o && (o.estado === 'AMARRADA' || o.estado === 'EN_PRODUCCION') && reservadoTotal(o) > 0;
  });

  despachado = computed(() => { const o = this.op(); return o ? despachadoTotal(o) : 0; });
  entrega = deliveryLabel;
  paresEntrega(d: { lineas?: { cantidad: number }[] }): number {
    return (d.lineas ?? []).reduce((a, l) => a + l.cantidad, 0);
  }

  // Formulario de despacho: opLineaTallaId → pares que salen.
  despachoAbierto = signal(false);
  cantidades = signal<Record<number, number>>({});
  filasDesp = computed(() => { const o = this.op(); return o ? filasDespacho(o) : []; });
  /** Con escaneo, también las tallas sin nada en bodega para este pedido (los pares pueden venir de otro). */
  filasTabla = computed(() => { const o = this.op(); return o ? (this.modoEscaneo() ? filasEscaneo(o) : filasDespacho(o)) : []; });
  /** Pares sin código anotados en el bulto abierto (o en el despacho, si no se arman bultos). */
  private sinCodigoAbierto = computed(() => Object.values(this.cantidades()).reduce((a, c) => a + (Number(c) || 0), 0));
  totalDespacho = computed(() =>
    this.escaneados().length + this.sinCodigoAbierto() + this.bultos().reduce((a, b) => a + this.paresDeBulto(b), 0));

  // Bultos (JP, 2026-12-04): mientras se escanea se van cerrando bolsas o cajas. Lo escaneado
  // y lo anotado sin código es el bulto ABIERTO; "Nuevo bulto" lo cierra y abre el siguiente.
  readonly maxParesBulto = 45;
  bultos = signal<{ type: PackageType; codes: string[]; qty: Record<number, number> }[]>([]);
  tipoBulto = signal<PackageType>('BAG');
  paresDeBulto = (b: { codes: string[]; qty: Record<number, number> }): number =>
    b.codes.length + Object.values(b.qty).reduce((a, c) => a + c, 0);
  paresBultoAbierto = computed(() => (this.modoEscaneo() ? this.escaneados().length + this.sinCodigoAbierto() : 0));
  bultoPasado = computed(() => this.bultos().length > 0 && this.paresBultoAbierto() > this.maxParesBulto);
  totalEscaneados = computed(() => this.escaneados().length + this.bultos().reduce((a, b) => a + b.codes.length, 0));
  /** Pares sin código de esa talla que ya quedaron en bultos cerrados. */
  enBultosCerrados(opLineaTallaId: number): number {
    return this.bultos().reduce((a, b) => a + (b.qty[opLineaTallaId] ?? 0), 0);
  }
  bultoAbiertoInvalido = computed(() => this.despachoInvalido() || this.paresBultoAbierto() > this.maxParesBulto);

  // JP, 2026-12-10: qué va cargado por talla y por bulto, avisando apenas algo no cuadra.
  // Cada código se consulta al escanearlo; si no hay respuesta, el servidor valida al confirmar.
  private pairs = signal<Record<string, ScannedPair | null>>({});
  private orderSizes = computed<OrderSize[]>(() => { const o = this.op(); return o ? orderSizes(o) : []; });
  load = computed(() => summarizeLoad(
    [...this.bultos(), { codes: this.escaneados(), qty: this.modoEscaneo() ? this.cantidades() : {} }], this.orderSizes(), this.pairs()));
  private lookUpPair(code: string): void {
    this.fabricacionApi.par(code).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (p) => {
        const d = p.despachoPar?.despacho;
        this.pairs.update((m) => ({ ...m, [code]: {
          productoConfiguradoId: p.productoConfigurado?.id, talla: Number(p.talla.valor), calidad: p.calidad,
          estado: p.estado, celulaActual: p.celulaActual, dispatchedIn: d ? `DSP-${d.consecutivo}` : undefined,
        } }));
      },
      error: (e) => { if (e?.status === 404) this.pairs.update((m) => ({ ...m, [code]: null })); },
    });
  }

  nuevoBulto(): void {
    if (this.paresBultoAbierto() === 0 || this.bultoAbiertoInvalido()) return;
    const qty = Object.fromEntries(
      Object.entries(this.cantidades()).map(([id, c]) => [Number(id), Number(c) || 0] as [number, number]).filter(([, c]) => c > 0),
    );
    this.bultos.update((l) => [...l, { type: this.tipoBulto(), codes: [...this.escaneados()], qty }]);
    this.escaneados.set([]);
    this.sinCodigoManual.set(true);
    this.cantidades.set(Object.fromEntries(this.filasDesp().map((f) => [f.opLineaTallaId, 0])));
    this.errorEscaneo.set('');
  }

  quitarBulto(i: number): void {
    this.bultos.update((l) => l.filter((_, j) => j !== i));
  }

  // Despacho con escaneo (JP, 2026-12-03): los códigos escaneados reemplazan a las cantidades.
  escaneados = signal<string[]>([]);
  codigoEscaneo = signal('');
  errorEscaneo = signal('');
  /** JP, 2026-12-05: si todo el pedido va sin código no hay un primer par que escanear; se entra al modo a mano. */
  sinCodigoManual = signal(false);
  modoEscaneo = computed(() => this.escaneados().length > 0 || this.sinCodigoManual() || this.bultos().length > 0);

  anotarSinCodigo(): void {
    this.sinCodigoManual.set(true);
    this.cantidades.set(Object.fromEntries(this.filasDesp().map((f) => [f.opLineaTallaId, 0])));
  }
  volverALoReservado(): void {
    this.sinCodigoManual.set(false);
    this.cantidades.set(Object.fromEntries(this.filasDesp().map((f) => [f.opLineaTallaId, f.reservado])));
  }
  /** Se puede despachar escaneando aunque el pedido no tenga nada reservado: los pares pueden estar en otro pedido. */
  puedeEscanear = computed(() => { const o = this.op(); return !!o && (o.estado === 'AMARRADA' || o.estado === 'EN_PRODUCCION'); });

  agregarCodigo(): void {
    // La pistola teclea según el idioma del teclado: el guion puede llegar como `'`.
    const c = normalizarCodigoPar(this.codigoEscaneo());
    if (!c) return;
    this.codigoEscaneo.set('');
    if (this.escaneados().includes(c)) { this.errorEscaneo.set(`El par ${c} ya está en la lista`); return; }
    const enBulto = this.bultos().findIndex((b) => b.codes.includes(c));
    if (enBulto >= 0) { this.errorEscaneo.set(`El par ${c} ya está en el bulto ${enBulto + 1}`); return; }
    this.errorEscaneo.set('');
    // Al empezar a escanear, lo precargado por cantidad se apaga: salen los escaneados y,
    // si hace falta, lo que se anote aparte como "sin código".
    if (this.escaneados().length === 0 && !this.sinCodigoManual()) this.cantidades.set(Object.fromEntries(this.filasDesp().map((f) => [f.opLineaTallaId, 0])));
    this.escaneados.update((l) => [...l, c]);
    this.lookUpPair(c);
  }

  quitarCodigo(c: string): void {
    this.escaneados.update((l) => l.filter((x) => x !== c));
    // Sin códigos vuelve el despacho de siempre: todo lo reservado (salvo que se esté anotando a mano lo sin código: eso se conserva).
    if (this.escaneados().length === 0 && !this.sinCodigoManual() && this.bultos().length === 0) this.cantidades.set(Object.fromEntries(this.filasDesp().map((f) => [f.opLineaTallaId, f.reservado])));
  }
  despachoInvalido = computed(() => this.filasTabla().some((f) => {
    // Con escaneo, una talla que no se tocó no tiene cantidad: es 0. El tope es lo que le
    // falta al pedido (los pares pueden venir de otro pedido); sin escaneo, lo que hay en bodega.
    const c = this.modoEscaneo() ? (this.cantidades()[f.opLineaTallaId] ?? 0) : this.cantidades()[f.opLineaTallaId];
    return !Number.isInteger(c) || c < 0 || c > (this.modoEscaneo() ? f.porDespachar - this.enBultosCerrados(f.opLineaTallaId) : f.reservado);
  }));
  cierraOP = computed(() => { const o = this.op(); return !!o && despachoCierraOP(o, this.cantidades()); });

  /** Abre el formulario precargado con todo lo reservado (el despacho de siempre). */
  abrirDespacho(): void {
    const c: Record<number, number> = {};
    for (const f of this.filasDesp()) c[f.opLineaTallaId] = f.reservado;
    this.cantidades.set(c);
    this.error.set('');
    this.carteraBloqueada.set(false);
    this.escaneados.set([]); this.codigoEscaneo.set(''); this.errorEscaneo.set(''); this.sinCodigoManual.set(false); this.bultos.set([]); this.tipoBulto.set('BAG');
    this.pairs.set({});
    this.limpiarCambio();
    this.despachoAbierto.set(true);
  }

  cerrarDespacho(): void {
    this.escaneados.set([]); this.codigoEscaneo.set(''); this.errorEscaneo.set(''); this.sinCodigoManual.set(false); this.bultos.set([]); this.tipoBulto.set('BAG');
    this.despachoAbierto.set(false);
    this.carteraBloqueada.set(false);
    this.limpiarCambio();
    this.error.set('');
  }

  private limpiarCambio(): void {
    this.cambioPendiente.set(null);
    this.motivoCambio.set('');
    this.cambioAutorizado = null;
  }

  autorizarCambio(): void {
    const m = this.motivoCambio().trim();
    if (!m) return;
    this.cambioAutorizado = m;
    this.despachar();
  }

  setCantidad(f: FilaDespacho, v: unknown): void {
    // Con escaneo, una casilla "Sin código" borrada es 0: en blanco bloqueaba los botones sin
    // decir por qué (JP, 11-dic). Sin escaneo sigue siendo inválida: ahí se precarga lo reservado.
    const vacio = v === '' || v === null || v === undefined;
    const n = vacio ? (this.modoEscaneo() ? 0 : NaN) : Number(v);
    this.cantidades.update((c) => ({ ...c, [f.opLineaTallaId]: n }));
  }

  requerible = computed(() => {
    const o = this.op();
    return !!o && o.estado !== 'ANULADA' && this.resumen().producir > 0;
  });

  requerir(): void {
    const o = this.op();
    if (!o || this.accion()) return;
    this.accion.set(true); this.error.set('');
    this.comprasApi.calcular(o.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => { this.accion.set(false); this.router.navigateByUrl('/compras/requerimiento/' + r.id); },
      error: (e) => { this.accion.set(false); this.error.set(this.msg(e)); },
    });
  }

  generarOF(opId: number): void {
    if (this.generandoOF()) return;
    this.generandoOF.set(true); this.error.set('');
    this.fabricacionApi.generarOF(opId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (of) => this.router.navigate(['/fabricacion/tablero'], { queryParams: { ofId: of.id } }),
      error: (e) => { this.generandoOF.set(false); this.error.set(this.msg(e)); },
    });
  }

  despachar(autorizar = false) {
    const o = this.op();
    if (!o || this.accion()) return;
    this.carteraBloqueada.set(false);
    this.accion.set(true); this.error.set('');
    const body: DespacharParams = autorizar ? { opId: o.id, autorizar: true, motivo: this.motivo() } : { opId: o.id };
    if (this.cambioAutorizado) body.substitutionReason = this.cambioAutorizado;
    // Con el formulario abierto viajan las cantidades por talla (las en cero no salen).
    if (this.despachoAbierto()) {
      const lines = Object.entries(this.cantidades())
        .map(([id, q]) => ({ opLineaTallaId: Number(id), quantity: Number(q) }))
        .filter((l) => l.quantity > 0);
      if (this.bultos().length > 0) {
        // Por bultos: los cerrados y, si tiene algo, el que quedó abierto.
        body.packages = this.bultos().map((b) => ({
          type: b.type, parCodes: [...b.codes],
          lines: Object.entries(b.qty).map(([id, q]) => ({ opLineaTallaId: Number(id), quantity: q })),
        }));
        if (this.paresBultoAbierto() > 0) body.packages.push({ type: this.tipoBulto(), parCodes: [...this.escaneados()], lines });
      } else {
        if (this.modoEscaneo()) body.parCodes = [...this.escaneados()];
        // Con códigos, las cantidades son los pares sin código y pueden no haber ninguno.
        if (!this.modoEscaneo() || lines.length > 0) body.lines = lines;
      }
    }
    this.despachosApi.despachar(body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.accion.set(false); this.router.navigateByUrl('/despachos'); },
      error: (e) => {
        this.accion.set(false);
        if (e?.status === 409 && e?.error?.motivo === 'SUBSTITUTION') {
          this.cambioAutorizado = null;
          this.cambioPendiente.set(this.msg(e));
          return;
        }
        this.cambioPendiente.set(null);
        // Un 409 también puede ser "el pedido cambió mientras se despachaba": ese no
        // es de cartera y no debe ofrecer autorizar.
        if (e?.status === 409 && /cartera/i.test(this.msg(e))) { this.carteraBloqueada.set(true); this.error.set(this.msg(e)); }
        else { this.error.set(this.msg(e)); }
      },
    });
  }

  protected msg(e: any): string {
    const m = e?.error?.message;
    return Array.isArray(m) ? m.join(' ') : (m ?? 'La acción falló');
  }
}
