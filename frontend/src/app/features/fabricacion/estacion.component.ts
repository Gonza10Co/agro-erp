import { Observable, finalize, of } from 'rxjs';
import { Component, DestroyRef, ElementRef, HostListener, NgZone, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FabricacionApi } from '../../core/api/fabricacion.api';
import { CalidadApi } from '../../core/api/calidad.api';
import {
  Estacion, Operario, Maquina, OFListItem, OFDetalle, ProgramaOfLinea, LABEL_CELULA,
  AvanceResultado, DanoEscaneo, ParNacido, ROLES_BAJA, ROLES_SEGUNDA,
} from '../../core/api/models/fabricacion.models';
import { DESTINO_CLASE, TipoDano } from '../../core/api/models/calidad.models';
import { AuthService } from '../../core/auth/auth.service';
import { puedeVerSeccion } from '../../core/auth/modulos';
import { LectorCamara, abrirLectorCamara, hayCamara } from './lector-camara';
import {
  descargarEtiquetasLengua, descargarStickerCaja, datosCajaDePar, datosLenguaDePar,
  BoxLabelSource, motivoFalloEtiqueta, precargarGeneradorEtiquetas, printBoxLabel,
} from './etiqueta-par-pdf';
import { BoxLabelCacheService } from './box-label-cache.service';
import { agruparPrograma } from './programa-of';
import { normalizarCodigoPar } from './codigo-par';
import { mantenerPantallaEncendida } from './pantalla-encendida';
import { PistolazoPendiente, OfflineScanQueueService, ResultadoPistolazo, esFalloDeRed } from '../../core/offline/offline-scan-queue.service';
import { conRespaldoLocal } from '../../core/offline/respaldo-local';
import { sonar } from '../../core/pistola/sonido-pistola';

/** Lo que ve el operario después de un pistolazo o un nacimiento: grande, de reojo. */
interface Resultado {
  ok: boolean;
  /** Salió bien pero hay que mirarlo (segunda, baja, reproceso): ámbar, no verde. */
  alerta?: boolean;
  titulo: string;
  detalle?: string;
  /** Código del par para reimprimir el sticker de la caja (solo al terminar en PT). */
  sticker?: string;
  /** Pistolazo guardado sin señal: al sincronizar, este aviso se cambia por el resultado real. */
  queuedScanId?: string;
  /** Código de la reposición que acaba de nacer: hay que imprimirle la lengua. */
  lengua?: string;
  /** Pares de la tanda que acaba de nacer: para volver a imprimirlos si la descarga falló. */
  tanda?: ParNacido[];
  /** La etiqueta no salió: el par ya existe, solo falta imprimir. */
  errorImpresion?: string;
}

/** Contador de hoy por estación y día de Bogotá (sin horario de verano: UTC-5). */
function claveHoy(estacion: string): string {
  const dia = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  return `agro.hoy.${estacion}.${dia}`;
}
function leerHoy(estacion: string): number {
  try {
    return Number(localStorage.getItem(claveHoy(estacion))) || 0;
  } catch {
    return 0;
  }
}

/**
 * Stickers de caja por imprimir, guardados en la tablet: sobreviven a un F5 o a
 * cambiar de pantalla. EN_VUELO son los que se estaban imprimiendo solos: si la
 * pantalla se cierra a mitad de camino, al volver pasan a la lista de pendientes.
 */
export const CLAVE_STICKERS_PENDIENTES = 'agro.stickers.pendientes';
export const CLAVE_STICKERS_EN_VUELO = 'agro.stickers.enVuelo';
const MAX_STICKERS_GUARDADOS = 500;
function leerLista(clave: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(clave) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function guardarLista(clave: string, l: string[]): void {
  try {
    if (l.length) localStorage.setItem(clave, JSON.stringify(l.slice(-MAX_STICKERS_GUARDADOS)));
    else localStorage.removeItem(clave);
  } catch { /* sin storage: la lista vive solo en memoria */ }
}
/** Al abrir la pantalla: lo que quedó en vuelo pasa a pendientes. */
function recuperarPendientes(): string[] {
  const l = [...new Set([...leerLista(CLAVE_STICKERS_PENDIENTES), ...leerLista(CLAVE_STICKERS_EN_VUELO)])];
  guardarLista(CLAVE_STICKERS_PENDIENTES, l);
  guardarLista(CLAVE_STICKERS_EN_VUELO, []);
  return l;
}

/** Fallos de impresión seguidos a partir de los cuales el automático deja de bajar PDF. */
export const MAX_DESCARGAS_SEGUIDAS = 2;

/**
 * Un par escaneado sin señal saca su sticker solo al sincronizar si pasó menos de esto
 * (Valen, 2026-12-10: micro-cortes de segundos en PT). Tras un corte largo las cajas ya
 * van lejos y saldría una ráfaga de stickers sin caja al frente: quedan como botón.
 */
export const MAX_STICKER_LATE_MS = 3 * 60_000;

/** Nacer pares sin señal no se puede: el código lo da el servidor. */
const SIN_RED_NACER =
  'Sin señal: nacer pares necesita internet porque el servidor asigna los códigos. Usa las etiquetas impresas por adelantado y escanéalas: esas sí se guardan sin señal.';

/** Orden del catálogo en la estación: lo que más pasa primero, la baja al final. */
const ORDEN_CLASE: Record<TipoDano['clase'], number> = { SEGUNDA: 0, REPROCESO: 1, BAJA: 2 };

export { CLAVE_CONFIG, leerConfig, guardarConfig } from './config-estacion';
export type { ConfigEstacion } from './config-estacion';
import { ConfigEstacion, leerConfig, guardarConfig } from './config-estacion';

/**
 * Pantalla de ESTACIÓN (piloto 2026-09-09): el celular o la tablet está amarrado
 * a UN punto de control. Cero manipulación por pistolazo: estación y operario se
 * fijan una vez por turno, la máquina es opcional, el destino lo decide el
 * sistema. En Preparación NACEN los pares (se imprime la etiqueta de la lengua
 * contra lo programado en la OF). Desde el 2026-10-05 también se puede imprimir
 * por adelantado (mientras las botas siguen en corte): el código queda reservado
 * y el par nace cuando su etiqueta se escanea aquí.
 *
 * "Algo pasó con este par" (quincena de calidad, 2026-09-11): un botón secundario
 * arma el SIGUIENTE escaneo con un daño tipificado; la clase del tipo decide el
 * destino (segunda / reproceso / baja + reposición) en el mismo pistolazo. En PT
 * es la inspección que pidió Mauricio: si no aprueba, se marca y luego se lee.
 * Una lectura por reporte: después del escaneo la pantalla vuelve a lo normal.
 */
@Component({
  selector: 'app-estacion',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="page est">
      @if (!estaciones().length && !cargando()) {
        <div class="empty"><h4>No hay estaciones activas</h4><p class="cell-sub">Configura las estaciones del piloto en el backend.</p></div>
      }

      <!-- ── Configuración del dispositivo (una vez por turno) ── -->
      @if (configurando()) {
        <div class="card"><div class="card-body config">
          <div class="ph-title">¿Qué estación es este dispositivo?</div>
          <label>Estación
            <select [(ngModel)]="selEstacion" (ngModelChange)="onEstacion()">
              @for (e of activas(); track e.codigo) { <option [value]="e.codigo">{{ e.orden }} · {{ e.nombre }}</option> }
            </select>
          </label>
          <label>Operario del turno
            <select [(ngModel)]="selOperario">
              @for (o of operarios(); track o.id) { <option [ngValue]="o.id">{{ o.nombre }}</option> }
            </select>
          </label>
          <label>Máquina (opcional)
            <select [(ngModel)]="selMaquina">
              <option [ngValue]="undefined">— sin máquina —</option>
              @for (m of maquinas(); track m.id) { <option [ngValue]="m.id">{{ m.nombre }}</option> }
            </select>
          </label>
          @if (selEsPT()) {
            <label class="check-auto">
              <input type="checkbox" [(ngModel)]="selStickerAuto" />
              Imprimir el sticker de la caja al escanear
            </label>
          }
          <div class="acciones">
            <button class="btn btn-primary" type="button" [disabled]="!selEstacion || selOperario == null" (click)="guardar()">Listo, esta es {{ nombreSel() }} ✓</button>
            @if (config()) { <button class="btn" type="button" (click)="configurando.set(false)">Cancelar</button> }
          </div>
        </div></div>
      } @else if (config()) {
        <!-- ── Cabecera fija: estación, operario y el contador de hoy ── -->
        <div class="cabecera">
          <div>
            <div class="est-nombre">{{ estacionActual()?.nombre }}</div>
            <div class="cell-sub">{{ operarioNombre() }}@if (maquinaNombre()) { · {{ maquinaNombre() }} }@if (stickerAuto()) { · 🖨 sticker automático }</div>
          </div>
          <div class="hoy">
            <div class="hoy-num">{{ hoy() }}</div>
            <div class="hoy-lbl">hoy</div>
          </div>
          <button class="btn btn-cfg" type="button" title="Cambiar estación u operario" aria-label="Cambiar estación u operario" (click)="abrirConfig()">⚙</button>
        </div>

        <!-- ── Sin señal: lo guardado en la tablet y lo que el servidor no aceptó ── -->
        @if (pendientes().length) {
          <div class="cola" [class.sin-senal]="!enLinea()" role="status">
            <span class="cola-icono">{{ enLinea() ? '⟳' : '⚠' }}</span>
            <span>
              @if (enLinea()) {
                <b>{{ pendientes().length }} {{ pendientes().length === 1 ? 'pistolazo guardado' : 'pistolazos guardados' }}</b>, se envían en segundo plano.
              } @else {
                <b>Sin señal: {{ pendientes().length }} {{ pendientes().length === 1 ? 'pistolazo guardado' : 'pistolazos guardados' }}</b>, se envían solos cuando vuelva.
              }
            </span>
          </div>
        }
        @if (rechazados().length) {
          <div class="rechazados" role="alert">
            <div class="rech-cab">
              <div class="ph-title">Pistolazos rechazados al sincronizar ({{ rechazados().length }})</div>
              @if (rechazados().length > 1) {
                <button class="btn btn-sm" type="button" (click)="descartarRechazados()">Descartar todos</button>
              }
            </div>
            <p class="cell-sub">Se guardaron sin señal, pero el servidor no los aceptó. Revisa cada par.</p>
            @for (r of rechazados(); track r.id) {
              <div class="rech-fila">
                <div class="rech-txt">
                  <div class="mono"><b>{{ r.codigo }}</b> · {{ nombreEstacion(r.estacion) }} · {{ horaCorta(r.scannedAt) }}</div>
                  <div class="rech-motivo">{{ r.motivo }}</div>
                </div>
                <button class="btn btn-sm" type="button" (click)="descartarRechazo(r.id)">Descartar</button>
              </div>
            }
          </div>
        }

        <!-- ── Stickers de caja que no salieron solos (pistolazos sin señal o impresión fallida) ── -->
        @if (esPT() && stickersPendientes().length) {
          <div class="stickers-pend" role="status" style="margin-bottom:var(--sp-3);padding:var(--sp-3);border-radius:var(--r-lg);border:2px solid var(--warning)">
            <div class="rech-cab">
              <div class="ph-title">Stickers de caja por imprimir ({{ stickersPendientes().length }})</div>
              @if (stickersPendientes().length > 1) {
                <button class="btn btn-sm" type="button" (click)="imprimirPendientes()">Imprimir todos</button>
              }
            </div>
            <div class="stickers-lista">
              @for (cod of stickersPendientes(); track cod) {
                <button class="btn btn-sm mono" type="button" (click)="imprimirSticker(cod)">🏷️ {{ cod }}</button>
              }
            </div>
          </div>
        }

        @if (esNacimiento()) {
          <!-- ── Preparación: nacen los pares ── -->
          <div class="card"><div class="card-body">
            <label class="of-sel">Orden de fabricación
              <select [(ngModel)]="ofId" (ngModelChange)="cargarOf()">
                <option [ngValue]="undefined">— elegir OF —</option>
                @for (o of ofs(); track o.id) { <option [ngValue]="o.id">OF-{{ o.consecutivo }} · OP-{{ o.op.consecutivo }} · {{ o.estado }}</option> }
              </select>
            </label>
            @if (of(); as d) {
              @for (g of grupos(); track g.productoConfiguradoId) {
                <div class="grupo">
                  <div class="grupo-id">
                    <div class="grupo-nombre">{{ g.producto }}</div>
                    <div class="cell-sub mono">{{ g.productoCodigo }}</div>
                  </div>
                  <div class="grupo-total"><b>{{ g.nacidos }}</b> / {{ g.programado }}</div>
                </div>
                <table class="tabla programa">
                  <thead><tr><th>Talla</th><th class="num">Nacidos / programados</th><th class="acc">Tanda</th></tr></thead>
                  <tbody>
                    @for (l of g.lineas; track l.tallaId) {
                      <tr [class.completa]="libres(l) <= 0">
                        <td class="talla">{{ l.talla }}</td>
                        <td class="num"><b>{{ l.nacidos }}</b> / {{ l.programado }}
                          @if (l.reservados) { <div class="cell-sub impresas">{{ l.reservados }} impresas sin nacer</div> }
                          <div class="barra"><div class="barra-fill" [style.width.%]="pct(l)"></div></div>
                        </td>
                        <td class="acc">
                          <div class="lote">
                            <input class="tanda" type="number" min="1" [max]="libres(l)" [(ngModel)]="tanda[clave(l)]" [disabled]="libres(l) <= 0" aria-label="Cuántos pares nacen en esta tanda" />
                            <button class="btn btn-primary btn-nacer" type="button" [disabled]="libres(l) <= 0 || naciendo()" (click)="nacer(d, l)">Nacer + etiquetas 🏷️</button>
                          </div>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              } @empty {
                <p class="cell-sub">Esta OF no tiene producción programada.</p>
              }

              <!-- ── Imprimir por adelantado: las etiquetas salen mientras las botas siguen en corte ── -->
              @if (d.programa?.length) {
                <div class="adelanto" role="group" aria-label="Imprimir por adelantado">
                  <div class="ph-title">Imprimir por adelantado</div>
                  <p class="cell-sub">Las etiquetas salen ya, pero el par NO nace: nace cuando se escanea su etiqueta aquí en {{ estacionActual()?.nombre }}.</p>
                  <div class="adelanto-fila">
                    <label>Talla
                      <select [(ngModel)]="adelantoClave" (ngModelChange)="onAdelantoTalla()">
                        @for (l of d.programa; track clave(l)) {
                          <option [value]="clave(l)" [disabled]="libres(l) <= 0">{{ l.talla }} · {{ grupos().length > 1 ? l.productoCodigo + ' · ' : '' }}faltan {{ libres(l) }}</option>
                        }
                      </select>
                    </label>
                    <label>Cantidad
                      <input class="tanda" type="number" min="1" [max]="adelantoLinea() ? libres(adelantoLinea()!) : 1" [(ngModel)]="adelantoCantidad" aria-label="Cuántas etiquetas imprimir por adelantado" />
                    </label>
                    <button class="btn btn-primary btn-nacer" type="button" [disabled]="!adelantoLinea() || libres(adelantoLinea()!) <= 0 || naciendo()" (click)="imprimirAdelantado(d)">Imprimir por adelantado 🖨️</button>
                  </div>
                  @if (reservadosOf() > 0) {
                    <button class="btn btn-sm" type="button" [disabled]="naciendo()" (click)="reimprimirReservadas(d)">Reimprimir las {{ reservadosOf() }} impresas sin nacer 🏷️</button>
                  }
                </div>
              }
            }

            <!-- ── Las impresas por adelantado nacen con su pistolazo aquí ── -->
            <div class="scan-fila scan-nacer">
              <label class="scan-label">Escanear etiqueta impresa por adelantado
                <input #scan class="scan-input mono" [(ngModel)]="codigo" (keyup.enter)="escanear()" placeholder="OF5-0001" />
              </label>
              @if (tieneCamara) {
                <button class="btn btn-camara" type="button" (click)="camaraActiva() ? cerrarCamara() : abrirCamara()">
                  {{ camaraActiva() ? 'Cerrar cámara ✕' : 'Leer con la cámara 📷' }}
                </button>
              }
            </div>
            <div id="lector-camara" class="lector" [hidden]="!camaraActiva()"></div>
          </div></div>
        } @else {
          <!-- ── Cualquier otra estación: el pistolazo ── -->
          <div class="card"><div class="card-body">
            @if (puedeReportar) {
              @if (!modoCalidad()) {
                <button class="btn btn-calidad" type="button" (click)="abrirCalidad()">
                  {{ esPT() ? '✋ No aprobó la inspección' : '⚠ Algo pasó con este par' }}
                </button>
              } @else {
                <div class="calidad" role="group" aria-label="Qué tiene el par">
                  <div class="calidad-cab">
                    <div class="ph-title">{{ esPT() ? 'No aprobó: ¿qué tiene el par?' : '¿Qué tiene el par?' }}</div>
                    <button class="btn btn-sm" type="button" (click)="cerrarCalidad()">Cancelar ✕</button>
                  </div>
                  @if (!tipos().length) { <p class="cell-sub">Cargando el catálogo de daños…</p> }
                  <!-- Elegido el tipo, la lista se recoge: en el celular el lector queda a la vista. -->
                  @if (tipoActual(); as t) {
                    <div class="elegido">
                      <button type="button" class="tipo sel" [class.baja]="t.clase === 'BAJA'" (click)="tipoSel.set(undefined)">
                        <span class="tipo-nombre">{{ t.nombre }}</span>
                        <span class="tipo-destino">{{ destino(t) }} · tocar para cambiar</span>
                      </button>
                    </div>
                  } @else {
                    <div class="tipos">
                      @for (t of tipos(); track t.id) {
                        <button type="button" class="tipo" [class.baja]="t.clase === 'BAJA'" (click)="tipoSel.set(t.id)">
                          <span class="tipo-nombre">{{ t.nombre }}</span>
                          <span class="tipo-destino">{{ destino(t) }}</span>
                        </button>
                      }
                    </div>
                  }
                  @if (tipoActual(); as t) {
                    <label class="nota">Nota {{ t.clase === 'BAJA' ? '(acta, obligatoria)' : '(opcional)' }}
                      <input [(ngModel)]="nota" maxlength="500" [placeholder]="t.clase === 'BAJA' ? 'Qué pasó: queda en el acta' : ''" />
                    </label>
                    <!-- La sesión del celular es la de la operaria: quien firma pone su clave acá. -->
                    @if (necesitaFirma(t)) {
                      <div class="firma" role="group" [attr.aria-label]="tituloFirma(t)">
                        <div class="firma-titulo">{{ tituloFirma(t) }}</div>
                        <div class="firma-campos">
                          <input [(ngModel)]="autUsuario" placeholder="Usuario" autocomplete="off" autocapitalize="none" aria-label="Usuario de quien autoriza" />
                          <input [(ngModel)]="autClave" type="password" placeholder="Clave" autocomplete="off" aria-label="Clave de quien autoriza" />
                        </div>
                      </div>
                    }
                    <div class="armado">Ahora escanea el par → {{ destino(t) }}</div>
                  }
                </div>
              }
            }
            <div class="scan-fila">
              <label class="scan-label">Escanear el par
                <input #scan class="scan-input mono" [(ngModel)]="codigo" (keyup.enter)="escanear()" placeholder="OF5-0001" autofocus />
              </label>
              @if (tieneCamara) {
                <button class="btn btn-camara" type="button" (click)="camaraActiva() ? cerrarCamara() : abrirCamara()">
                  {{ camaraActiva() ? 'Cerrar cámara ✕' : 'Leer con la cámara 📷' }}
                </button>
              }
            </div>
            <div id="lector-camara" class="lector" [hidden]="!camaraActiva()"></div>
          </div></div>
        }

        <!-- ── Resultado del último pistolazo / nacimiento: grande, para verlo de reojo ── -->
        @if (resultado(); as r) {
          <div class="resultado" [class.ok]="r.ok && !r.alerta" [class.warn]="r.ok && r.alerta" [class.err]="!r.ok">
            <div class="res-icono">{{ !r.ok ? '✖' : r.alerta ? '⚠' : '✔' }}</div>
            <div>
              <div class="res-titulo">{{ r.titulo }}</div>
              @if (r.detalle) { <div class="res-detalle">{{ r.detalle }}</div> }
              @if (r.sticker) {
                <div class="sticker-acc">
                  <button class="btn btn-sm" type="button" (click)="imprimirSticker(r.sticker)">{{ stickerAuto() ? 'Volver a imprimir el sticker de la caja' : 'Imprimir sticker de la caja' }} 🏷️</button>
                  <a class="bajar-pdf cell-sub" href="" (click)="$event.preventDefault(); bajarSticker(r.sticker)">bajar PDF</a>
                </div>
              }
              @if (r.tanda?.length) {
                <button class="btn btn-sm" type="button" (click)="imprimirTanda(r.tanda!)">Volver a imprimir {{ r.tanda!.length === 1 ? 'la etiqueta' : 'las ' + r.tanda!.length + ' etiquetas' }} de esta tanda 🏷️</button>
              }
              @if (r.errorImpresion) { <div class="res-detalle res-error-imp">⚠ La etiqueta no salió. {{ r.errorImpresion }}</div> }
              @if (r.lengua) {
                <button class="btn btn-sm" type="button" (click)="imprimirLengua(r.lengua)">Imprimir etiqueta de la lengua de {{ r.lengua }} 🏷️</button>
              }
            </div>
          </div>
        }
      }
    </div>
  `,
  styles: [`
    .est{max-width:720px}
    .impresas{color:var(--text-subtle);font-size:var(--text-micro)}
    .adelanto{margin-top:var(--sp-5);padding-top:var(--sp-3);border-top:var(--bw) solid var(--border);display:flex;flex-direction:column;gap:var(--sp-2)}
    .adelanto-fila{display:flex;gap:var(--sp-3);align-items:flex-end;flex-wrap:wrap}
    .adelanto-fila label{display:flex;flex-direction:column;gap:var(--sp-1);font-size:var(--text-caption);color:var(--text-subtle)}
    .adelanto-fila .tanda{width:90px;height:48px}
    .adelanto .btn-sm{align-self:flex-start}
    .scan-nacer{margin-top:var(--sp-5);padding-top:var(--sp-3);border-top:var(--bw) solid var(--border)}
    .config .check-auto{flex-direction:row;align-items:center}
    .sticker-acc,.stickers-lista{display:flex;gap:var(--sp-2);align-items:center;flex-wrap:wrap}
    .res-error-imp{color:var(--error);font-weight:var(--fw-semibold);margin-top:var(--sp-2)}
    .config{display:flex;flex-direction:column;gap:var(--sp-3)}
    .config label,.scan-label,.of-sel{display:flex;flex-direction:column;gap:var(--sp-1);font-size:var(--text-caption);color:var(--text-subtle)}
    select,.scan-input,.tanda{padding:var(--sp-2);border:var(--bw) solid var(--border);border-radius:var(--r-md);font-size:var(--text-body)}
    .cabecera{display:flex;align-items:center;gap:var(--sp-4);padding:var(--sp-3) var(--sp-4);margin-bottom:var(--sp-3);background:var(--surface);border:var(--bw) solid var(--border);border-radius:var(--r-lg)}
    .cabecera > div:first-child{flex:1;min-width:0}
    .est-nombre{font-size:var(--text-h2);font-weight:var(--fw-bold);letter-spacing:var(--ls-h2)}
    .hoy{text-align:center;padding:0 var(--sp-3)}
    .hoy-num{font-size:40px;line-height:1;font-weight:var(--fw-bold);font-variant-numeric:tabular-nums;color:var(--primary)}
    .hoy-lbl{font-size:var(--text-micro);text-transform:uppercase;letter-spacing:.08em;color:var(--text-subtle)}
    .btn-cfg{width:56px;height:56px;padding:0;font-size:40px;line-height:1;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
    .scan-fila{display:flex;gap:var(--sp-3);align-items:flex-end;flex-wrap:wrap}
    .scan-input{font-size:var(--text-lg);min-height:52px;max-width:280px}
    .btn-camara,.btn-primary{min-height:48px}
    .lector{margin-top:var(--sp-3);width:100%;max-width:360px;border-radius:var(--r-lg);overflow:hidden}
    .mono{font-family:var(--font-mono)}
    .acciones{display:flex;gap:var(--sp-2);flex-wrap:wrap;justify-content:flex-end;margin-top:var(--sp-2)}
    .acciones .btn{min-height:48px;padding-left:var(--sp-5);padding-right:var(--sp-5)}
    .grupo{display:flex;align-items:baseline;gap:var(--sp-3);margin-top:var(--sp-4);padding-bottom:var(--sp-2);border-bottom:var(--bw) solid var(--border)}
    .grupo-id{flex:1;min-width:0}
    .grupo-nombre{font-size:var(--text-h3);font-weight:var(--fw-bold)}
    .grupo-total{font-variant-numeric:tabular-nums;color:var(--text-muted);white-space:nowrap}
    .programa{margin-top:var(--sp-2);width:100%}
    .programa .num{text-align:right;white-space:nowrap;padding-right:var(--sp-4)}
    .programa .talla{font-size:var(--text-h3);font-weight:var(--fw-bold)}
    .programa tr.completa td{color:var(--text-subtle)}
    .programa .acc{white-space:nowrap;width:1%}
    .programa th.acc{text-align:left}
    .lote{display:flex;align-items:stretch;gap:var(--sp-2);justify-content:flex-end}
    .tanda{width:66px;text-align:center;font-size:var(--text-lg);font-weight:var(--fw-medium);font-variant-numeric:tabular-nums;padding:0 var(--sp-2)}
    .lote .tanda,.btn-nacer{height:48px}
    .btn-nacer{border-radius:var(--r-md);padding:0 var(--sp-4);font-weight:var(--fw-medium);white-space:nowrap}
    .lote .tanda:disabled{background:var(--inset);color:var(--text-subtle)}
    .programa tbody tr td{padding-top:var(--sp-2);padding-bottom:var(--sp-2)}
    .barra{height:4px;max-width:200px;margin:var(--sp-1) 0 0 auto;background:var(--inset);border-radius:2px;overflow:hidden}
    .barra-fill{height:100%;background:var(--primary)}
    .resultado{display:flex;gap:var(--sp-4);align-items:center;margin-top:var(--sp-3);padding:var(--sp-4);border-radius:var(--r-lg);border:2px solid transparent}
    .resultado.ok{background:var(--success-subtle);border-color:var(--success)}
    .resultado.warn{background:var(--warning-subtle);border-color:var(--warning)}
    .resultado.err{background:var(--error-subtle);border-color:var(--error)}
    .res-icono{font-size:44px;line-height:1}
    .resultado.ok .res-icono{color:var(--success)} .resultado.warn .res-icono{color:var(--warning)} .resultado.err .res-icono{color:var(--error)}
    .resultado .btn{margin-top:var(--sp-2);margin-right:var(--sp-2)}
    /* "Algo pasó con este par": ámbar, secundario, pero con el tamaño de un dedo con guante. */
    .btn-calidad{min-height:48px;margin-bottom:var(--sp-3);border-color:var(--warning);background:var(--warning-subtle);color:var(--text)}
    .calidad{margin-bottom:var(--sp-3);padding:var(--sp-3);border:2px solid var(--warning);border-radius:var(--r-lg);background:var(--warning-subtle)}
    .calidad-cab{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);margin-bottom:var(--sp-2)}
    .tipos{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:var(--sp-2)}
    .tipo{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-height:56px;padding:var(--sp-2) var(--sp-3);border:var(--bw) solid var(--border);border-radius:var(--r-md);background:var(--surface);color:inherit;font:inherit;text-align:left;cursor:pointer}
    .tipo.sel{border-color:var(--primary);box-shadow:0 0 0 2px var(--primary)}
    .elegido .tipo{width:100%}
    .tipo-nombre{font-weight:var(--fw-medium)}
    .tipo-destino{font-size:var(--text-micro);text-transform:uppercase;letter-spacing:.06em;color:var(--text-subtle)}
    .tipo.baja .tipo-destino{color:var(--error)}
    .nota{display:flex;flex-direction:column;gap:var(--sp-1);margin-top:var(--sp-3);font-size:var(--text-caption);color:var(--text-subtle)}
    .nota input{padding:var(--sp-2);border:var(--bw) solid var(--border);border-radius:var(--r-md);font-size:var(--text-body)}
    .armado{margin-top:var(--sp-2);font-weight:var(--fw-bold)}
    .firma{margin-top:var(--sp-3);padding:var(--sp-3);border:var(--bw) solid var(--border);border-radius:var(--r-md);background:var(--surface)}
    .firma-titulo{font-weight:var(--fw-bold);margin-bottom:var(--sp-2)}
    .firma-campos{display:flex;gap:var(--sp-2);flex-wrap:wrap}
    .firma-campos input{flex:1;min-width:120px;min-height:44px;padding:var(--sp-2);border:var(--bw) solid var(--border);border-radius:var(--r-md);font-size:var(--text-body)}
    .cola{display:flex;gap:var(--sp-3);align-items:center;margin-bottom:var(--sp-3);padding:var(--sp-3) var(--sp-4);border-radius:var(--r-lg);border:2px solid var(--primary);background:var(--surface)}
    .cola.sin-senal{border-color:var(--warning);background:var(--warning-subtle)}
    .cola-icono{font-size:28px;line-height:1}
    .rechazados{margin-bottom:var(--sp-3);padding:var(--sp-3) var(--sp-4);border-radius:var(--r-lg);border:2px solid var(--error);background:var(--error-subtle)}
    .rech-cab{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2)}
    .rech-fila{display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-2) 0;border-top:var(--bw) solid var(--border)}
    .rech-txt{flex:1;min-width:0}
    .rech-motivo{color:var(--error);font-size:var(--text-caption)}
    .res-titulo{font-size:var(--text-h2);font-weight:var(--fw-bold)}
    .res-detalle{color:var(--text-muted);margin-top:var(--sp-1)}
    @media (max-width:640px){
      .config label,.scan-label,.scan-input,.btn-camara,.acciones .btn,.of-sel,.btn-calidad{width:100%;max-width:none;min-width:0}
      .tipos{grid-template-columns:1fr}
      /* En el celular cada talla es una TARJETA, no una fila: la talla y su avance
         arriba, y el botón a todo el ancho abajo — es el que se toca con guantes. */
      .programa thead{display:none}
      .programa,.programa tbody{display:block}
      .programa tr{display:grid;grid-template-columns:auto 1fr;gap:var(--sp-1) var(--sp-3);align-items:center;
        padding:var(--sp-3);margin-bottom:var(--sp-2);border:var(--bw) solid var(--border);border-radius:var(--r-lg)}
      .programa tr.completa{background:var(--inset)}
      .programa td{display:block;border:0;padding:0}
      .programa .talla{font-size:var(--text-h2)}
      .programa .num{text-align:right;padding-right:0}
      .barra{max-width:none}
      .programa .acc{grid-column:1 / -1;width:auto}
      .lote{justify-content:stretch}
      .lote .btn-nacer{flex:1}
      .lote .tanda{width:76px;flex:0 0 auto}
    }
  `],
})
export class EstacionComponent implements OnInit, OnDestroy {
  private readonly api = inject(FabricacionApi);
  private readonly calidadApi = inject(CalidadApi);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly zone = inject(NgZone);
  private readonly cola = inject(OfflineScanQueueService);
  /** Stickers de lo que viene hacia PT, guardados acá para imprimir aunque no haya señal. */
  private readonly labelCache = inject(BoxLabelCacheService);

  // Modo sin internet (2026-11-21): lo guardado en la tablet y lo rechazado al sincronizar.
  readonly pendientes = this.cola.pendientes;
  readonly rechazados = this.cola.rechazados;
  readonly enLinea = this.cola.enLinea;

  // "Algo pasó con este par" — gate EN_STAGE hasta la demo de la quincena.
  readonly puedeReportar = puedeVerSeccion(this.auth.rol(), 'calidad-en-planta');
  /** Una baja destruye producto: la firma el gerente (misma regla que el backend). */
  readonly puedeBaja = ROLES_BAJA.includes(this.auth.rol() ?? '');
  /** Una segunda mueve inventario y plata: la firma calidad (JP, 2026-09-11). */
  readonly puedeSegunda = ROLES_SEGUNDA.includes(this.auth.rol() ?? '');
  modoCalidad = signal(false);
  tipos = signal<TipoDano[]>([]);
  tipoSel = signal<number | undefined>(undefined);
  nota = '';
  /** Quien firma cuando la sesión del celular no puede sola: se pide en el momento. */
  autUsuario = '';
  autClave = '';
  tipoActual = computed(() => this.tipos().find((t) => t.id === this.tipoSel()));
  destino = (t: TipoDano) => DESTINO_CLASE[t.clase];

  readonly tieneCamara = hayCamara();
  camaraActiva = signal(false);
  private lector: LectorCamara | null = null;
  private ultimaLectura = { codigo: '', en: 0 };

  cargando = signal(true);
  estaciones = signal<Estacion[]>([]);
  activas = computed(() => this.estaciones().filter((e) => e.activa));
  config = signal<ConfigEstacion | null>(leerConfig());
  configurando = signal(false);
  operarios = signal<Operario[]>([]);
  maquinas = signal<Maquina[]>([]);
  hoy = signal(0);
  resultado = signal<Resultado | null>(null);

  // Preparación
  ofs = signal<OFListItem[]>([]);
  of = signal<OFDetalle | null>(null);
  ofId?: number;
  tanda: Record<string, number> = {};
  naciendo = signal(false);
  /** Imprimir por adelantado: qué talla (clave producto-talla) y cuántas. */
  adelantoClave = '';
  adelantoCantidad = 1;
  adelantoLinea = signal<ProgramaOfLinea | undefined>(undefined);
  reservadosOf = computed(() => (this.of()?.programa ?? []).reduce((acc, l) => acc + (l.reservados ?? 0), 0));

  // Formulario de configuración
  selEstacion = '';
  selOperario?: number;
  selMaquina?: number;
  selStickerAuto = false;
  codigo = '';
  @ViewChild('scan') private scanInput?: ElementRef<HTMLInputElement>;

  estacionActual = computed(() => this.estaciones().find((e) => e.codigo === this.config()?.estacion));
  /** En PT el botón de calidad es la inspección: "no aprobó" en vez de "algo pasó". */
  esPT = computed(() => this.estacionActual()?.celula === 'PT');
  /** PT con la casilla prendida: cada par que termina saca su sticker solo. */
  stickerAuto = computed(() => this.esPT() && !!this.config()?.stickerAuto);
  selEsPT = () => this.estaciones().find((e) => e.codigo === this.selEstacion)?.celula === 'PT';

  /**
   * Stickers que no salieron solos: pistolazos guardados sin señal en PT (el par
   * termina cuando se sincronice) o impresiones que fallaron. Quedan como botón.
   */
  stickersPendientes = signal<string[]>(recuperarPendientes());
  /** Pares que ya mandaron su sticker solo en esta pantalla: nunca dos veces el mismo. */
  private readonly impresosAuto = new Set<string>();
  /** Impresiones automáticas fallidas seguidas: pasado el tope, ya no se bajan PDF solos. */
  private fallosSeguidos = 0;
  /** Inyectable en los tests: la impresión real abre iframes y la descarga baja archivos. */
  stickers = { imprimir: printBoxLabel, bajar: descargarStickerCaja };
  /** La primera estación activa es donde nacen los pares: ahí no se escanea, se imprime. */
  esNacimiento = computed(() => {
    const c = this.config();
    const primera = this.activas()[0];
    return !!c && !!primera && primera.codigo === c.estacion;
  });
  operarioNombre = computed(() => this.operarios().find((o) => o.id === this.config()?.operarioId)?.nombre ?? '');
  maquinaNombre = computed(() => this.maquinas().find((m) => m.id === this.config()?.maquinaId)?.nombre ?? '');
  nombreSel = () => this.estaciones().find((e) => e.codigo === this.selEstacion)?.nombre ?? '';

  /** Suelta el candado de pantalla al salir de la estación. */
  private soltarPantalla: () => void = () => {};

  /** El contador de hoy queda en la tablet: si recargan sin señal, no vuelve a 0. */
  /** El contador ya vino del servidor (o del respaldo): antes de eso no se guarda un 0. */
  private readonly hoyListo = signal(false);
  private readonly guardarHoy = effect(() => {
    const n = this.hoy();
    const est = this.config()?.estacion;
    if (!est || !this.hoyListo()) return;
    try {
      const k = claveHoy(est);
      localStorage.setItem(k, String(n));
      // Los de días anteriores ya no sirven.
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const x = localStorage.key(i);
        if (x?.startsWith('agro.hoy.') && x !== k) localStorage.removeItem(x);
      }
    } catch { /* sin storage */ }
  });

  ngOnInit(): void {
    precargarGeneradorEtiquetas();
    this.soltarPantalla = mantenerPantallaEncendida();
    this.escucharCola();
    this.api.estaciones().pipe(conRespaldoLocal('estaciones'), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (es) => {
        this.estaciones.set(es);
        this.cargando.set(false);
        const c = this.config();
        // Config guardada de una estación que ya no está activa: se vuelve a configurar.
        if (c && !es.some((e) => e.codigo === c.estacion && e.activa)) {
          this.config.set(null);
          guardarConfig(null);
        }
        if (this.config()) this.arrancar();
        else this.abrirConfig();
      },
      error: () => {
        this.cargando.set(false);
        this.resultado.set({ ok: false, titulo: 'No se pudieron cargar las estaciones', detalle: 'Revisa la conexión con el servidor.' });
      },
    });
  }

  ngOnDestroy(): void {
    this.soltarPantalla();
    this.labelCache.stop();
    void this.cerrarCamara();
  }

  abrirConfig(): void {
    const c = this.config();
    this.selEstacion = c?.estacion ?? this.activas()[0]?.codigo ?? '';
    this.selOperario = c?.operarioId;
    this.selMaquina = c?.maquinaId;
    this.selStickerAuto = !!c?.stickerAuto;
    this.configurando.set(true);
    void this.cerrarCamara();
    this.onEstacion();
  }

  /** Al cambiar la estación se recargan operarios y máquinas de SU célula. */
  onEstacion(): void {
    const est = this.estaciones().find((e) => e.codigo === this.selEstacion);
    if (!est) return;
    this.api.operarios(est.celula).pipe(conRespaldoLocal(`operarios.${est.celula}`), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (o) => {
        this.operarios.set(o);
        if (!o.some((x) => x.id === this.selOperario)) this.selOperario = o[0]?.id;
      },
      error: () => this.operarios.set([]),
    });
    this.api.maquinas(est.celula).pipe(conRespaldoLocal(`maquinas.${est.celula}`), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (m) => {
        this.maquinas.set(m);
        if (!m.some((x) => x.id === this.selMaquina)) this.selMaquina = undefined;
      },
      error: () => this.maquinas.set([]),
    });
  }

  guardar(): void {
    if (!this.selEstacion || this.selOperario == null) return;
    const c: ConfigEstacion = {
      estacion: this.selEstacion, operarioId: this.selOperario, maquinaId: this.selMaquina,
      ...(this.selEsPT() && this.selStickerAuto ? { stickerAuto: true } : {}),
    };
    this.config.set(c);
    guardarConfig(c);
    this.configurando.set(false);
    this.enfocarScan();
    this.resultado.set(null);
    this.arrancar();
  }

  /** Con la estación fijada: contador de hoy y, si es Preparación, las OF vivas. */
  private arrancar(): void {
    const est = this.estacionActual();
    if (!est) return;
    if (!this.operarios().length) this.onEstacionActual(est);
    this.hoyListo.set(false);
    if (this.stickerAuto()) this.labelCache.start();
    else this.labelCache.stop();
    this.api.hoy().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (h) => {
        this.hoy.set(h.estaciones.find((e) => e.codigo === est.codigo)?.hoy ?? 0);
        this.hoyListo.set(true);
      },
      // Sin señal: lo último que contó esta tablet hoy; si no, 0 y se corrige con el primer pistolazo.
      error: () => {
        this.hoy.set(leerHoy(est.codigo));
        this.hoyListo.set(true);
      },
    });
    if (this.esNacimiento()) {
      this.api.listarOF().pipe(conRespaldoLocal('ofs'), takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (ofs) => this.ofs.set(ofs.filter((o) => o.estado === 'ABIERTA' || o.estado === 'EN_PROCESO')),
        error: () => this.ofs.set([]),
      });
    }
  }

  private onEstacionActual(est: Estacion): void {
    this.api.operarios(est.celula).pipe(conRespaldoLocal(`operarios.${est.celula}`), takeUntilDestroyed(this.destroyRef)).subscribe({ next: (o) => this.operarios.set(o), error: () => {} });
    this.api.maquinas(est.celula).pipe(conRespaldoLocal(`maquinas.${est.celula}`), takeUntilDestroyed(this.destroyRef)).subscribe({ next: (m) => this.maquinas.set(m), error: () => {} });
  }

  // ─────────────── Preparación: nacer pares ───────────────

  cargarOf(): void {
    this.of.set(null);
    if (this.ofId == null) return;
    this.api.obtenerOF(this.ofId).pipe(conRespaldoLocal(`of.${this.ofId}`), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => {
        this.of.set(d);
        for (const l of d.programa ?? []) {
          const k = this.clave(l);
          if (!this.tanda[k]) this.tanda[k] = Math.min(20, Math.max(this.libres(l), 1)); // una canasta
        }
        // Por adelantado se ofrece la primera talla con cupo, prellenada con todo lo que falta.
        const programa = d.programa ?? [];
        const actual = programa.find((l) => this.clave(l) === this.adelantoClave);
        const elegida = actual && this.libres(actual) > 0 ? actual : programa.find((l) => this.libres(l) > 0) ?? programa[0];
        this.adelantoClave = elegida ? this.clave(elegida) : '';
        this.onAdelantoTalla();
        this.enfocarScan(); // el foco sale del selector de OF: el siguiente pistolazo va al campo
      },
      error: () => this.resultado.set({ ok: false, titulo: 'No se pudo cargar la OF' }),
    });
  }

  clave = (l: ProgramaOfLinea) => `${l.productoConfiguradoId}-${l.tallaId}`;
  /** Cupo de la talla: lo programado menos lo nacido y lo ya impreso por adelantado. */
  libres = (l: ProgramaOfLinea) => l.programado - l.nacidos - (l.reservados ?? 0);
  pct = (l: ProgramaOfLinea) => (l.programado ? Math.min(100, Math.round((l.nacidos / l.programado) * 100)) : 0);

  grupos = computed(() => agruparPrograma(this.of()?.programa));

  nacer(d: OFDetalle, l: ProgramaOfLinea): void {
    const c = this.config();
    if (!c) return;
    const cantidad = Math.max(1, Math.min(Number(this.tanda[this.clave(l)] || 1), this.libres(l)));
    this.naciendo.set(true);
    this.resultado.set(null);
    this.api
      .nacer(d.id, { productoConfiguradoId: l.productoConfiguradoId, tallaId: l.tallaId, cantidad, operarioId: c.operarioId, maquinaId: c.maquinaId })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (r) => {
          this.naciendo.set(false);
          this.hoy.set(r.hoy);
          const primero = r.pares[0]?.codigo ?? '';
          const ultimo = r.pares[r.pares.length - 1]?.codigo ?? '';
          this.resultado.set({
            ok: true,
            titulo: `${r.pares.length} par${r.pares.length === 1 ? '' : 'es'} de talla ${l.talla} nacieron`,
            detalle: r.pares.length === 1 ? primero : `${primero} → ${ultimo} · imprimiendo etiquetas`,
            tanda: r.pares,
          });
          this.imprimirTanda(r.pares);
          this.cargarOf();
        },
        error: (e) => {
          this.naciendo.set(false);
          this.resultado.set({
            ok: false,
            titulo: 'No nacieron',
            detalle: esFalloDeRed(e) ? SIN_RED_NACER : this.msgError(e, 'No se pudo crear la tanda'),
          });
        },
      });
  }

  // ─────────────── Preparación: imprimir por adelantado ───────────────

  onAdelantoTalla(): void {
    const l = (this.of()?.programa ?? []).find((x) => this.clave(x) === this.adelantoClave);
    this.adelantoLinea.set(l);
    this.adelantoCantidad = l ? Math.max(this.libres(l), 1) : 1;
  }

  /** Reserva los códigos y baja el PDF; el par nace después, al escanear su etiqueta aquí. */
  imprimirAdelantado(d: OFDetalle): void {
    const l = this.adelantoLinea();
    if (!l) return;
    const cantidad = Math.max(1, Math.min(Number(this.adelantoCantidad || 1), this.libres(l)));
    this.naciendo.set(true);
    this.resultado.set(null);
    this.api
      .reservarEtiquetas(d.id, { productoConfiguradoId: l.productoConfiguradoId, tallaId: l.tallaId, cantidad })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (r) => {
          this.naciendo.set(false);
          const e = r.etiquetas;
          this.resultado.set({
            ok: true,
            titulo: `${e.length} etiqueta${e.length === 1 ? '' : 's'} de talla ${l.talla} impresa${e.length === 1 ? '' : 's'} por adelantado`,
            detalle: `${e[0]?.codigo ?? ''}${e.length > 1 ? ' → ' + e[e.length - 1].codigo : ''} · nacen al escanearlas aquí`,
            tanda: e,
          });
          this.imprimirTanda(e);
          this.cargarOf();
        },
        error: (err) => {
          this.naciendo.set(false);
          this.resultado.set({
            ok: false,
            titulo: 'No se imprimieron',
            detalle: esFalloDeRed(err) ? SIN_RED_NACER : this.msgError(err, 'No se pudieron reservar las etiquetas'),
          });
        },
      });
  }

  /** Vuelve a bajar las etiquetas impresas por adelantado que todavía no nacen. */
  reimprimirReservadas(d: OFDetalle): void {
    this.api.etiquetasReservadas(d.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => {
        if (!r.etiquetas.length) {
          this.resultado.set({ ok: true, titulo: 'No hay etiquetas pendientes', detalle: 'Todas las impresas ya nacieron.' });
          return;
        }
        this.resultado.set({ ok: true, titulo: `Reimprimiendo ${r.etiquetas.length} etiquetas sin nacer`, tanda: r.etiquetas });
        this.imprimirTanda(r.etiquetas);
      },
      error: (err) => this.resultado.set({ ok: false, titulo: 'No se pudieron traer las etiquetas', detalle: this.msgError(err, 'Intenta de nuevo') }),
    });
  }

  // ─────────────── Cualquier otra estación: el pistolazo ───────────────

  escanear(): void {
    const c = this.config();
    const cod = normalizarCodigoPar(this.codigo);
    if (!c || !cod) return;
    this.codigo = '';
    let dano: DanoEscaneo | undefined;
    let tipo: TipoDano | undefined;
    if (this.modoCalidad()) {
      const t = this.tipoActual();
      const falta = this.faltaParaReportar(t);
      if (falta) {
        this.resultado.set({ ok: false, titulo: cod, detalle: falta });
        this.reanudarCamaraConGracia();
        this.enfocarScan();
        return;
      }
      tipo = t!;
      dano = {
        tipoDanoId: t!.id,
        descripcion: this.nota,
        ...(this.necesitaFirma(t!) ? { autorizacion: { username: this.autUsuario.trim(), password: this.autClave } } : {}),
      };
    }
    // Una segunda o una baja paren una reposición cuya etiqueta se imprime ya, y la
    // firma no se guarda en la tablet: esas necesitan señal. Un reproceso sí se guarda.
    const encolable = !tipo || (tipo.clase === 'REPROCESO' && !dano?.autorizacion);
    if (!encolable && this.pendientes().length) {
      this.resultado.set({
        ok: false,
        titulo: cod,
        detalle: `Hay ${this.pendientes().length} pistolazos guardados sin enviar. Una ${tipo!.clase === 'BAJA' ? 'baja' : 'segunda'} se reporta cuando se hayan enviado.`,
      });
      this.reanudarCamaraConGracia();
      this.enfocarScan();
      return;
    }
    this.cola.registrar(
      { codigo: cod, operarioId: c.operarioId, maquinaId: c.maquinaId, estacion: c.estacion, ...(dano ? { dano } : {}) },
      { encolable },
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => {
        this.alRegistrar(cod, r);
        // Una lectura por reporte: el siguiente escaneo vuelve a ser normal.
        if (dano) this.cerrarCalidad();
        this.reanudarCamaraConGracia();
        this.enfocarScan();
      },
      error: (e) => {
        // Un doble pistolazo no es un error: no quedó nada mal, se avisa en ámbar.
        const repetido = e?.status === 409 && e?.error?.motivo === 'REPETIDO';
        this.resultado.set({
          ok: repetido,
          alerta: repetido,
          titulo: repetido ? `${cod} ya estaba registrado` : cod,
          detalle: !encolable && esFalloDeRed(e)
            ? 'Sin señal: reportar una segunda o una baja necesita internet. Espera la señal y vuelve a escanear.'
            : this.msgError(e, 'No se pudo registrar el pistolazo'),
          // En PT un par repetido ya está terminado: el sticker de la caja se puede sacar de nuevo.
          sticker: repetido && this.esPT() ? cod : undefined,
        });
        this.reanudarCamaraConGracia();
        this.enfocarScan();
      },
    });
  }

  /** Lo que ve el operario según cómo quedó el pistolazo: en el servidor o guardado en la tablet. */
  private alRegistrar(cod: string, r: ResultadoPistolazo): void {
    if (r.tipo === 'servidor') {
      this.hoy.set(r.resultado.avance.hoy);
      this.resultado.set(this.resumen(r.resultado));
      const a = r.resultado.avance;
      this.labelCache.setQuality(r.resultado.codigo, a.calidad);
      // Solo lo que el servidor acaba de terminar: ni un reintento idempotente ni lo encolado.
      if (this.stickerAuto() && a.terminado && !a.repetido) this.imprimirStickerAuto(r.resultado.codigo);
      // Nació una impresa por adelantado: los números de la OF cambiaron.
      if (r.resultado.avance.nacio && this.of()) this.cargarOf();
      return;
    }
    if (r.tipo === 'repetido-en-cola') {
      this.resultado.set({ ok: true, alerta: true, titulo: `${cod} ya estaba guardado`, detalle: 'Ya está en la cola de esta estación: no se guarda dos veces.' });
      return;
    }
    // Aceptado en la tablet: el contador sube ya; el servidor lo corrige al sincronizar.
    this.hoy.update((h) => h + 1);
    // En PT el sticker sale de una con los datos guardados: empaque no para a esperar la señal.
    // Si ese par no está guardado queda el botón y sale al sincronizar (ver printLateSticker).
    // Con un reproceso encima se espera al servidor: él dice si el par termina.
    const printNow = this.stickerAuto() && !r.item.dano && !!this.labelCache.get(cod);
    if (this.stickerAuto() && !printNow) this.agregarPendiente(cod);
    const n = r.pendientes;
    const cuantos = `${n} ${n === 1 ? 'pendiente' : 'pendientes'}`;
    this.resultado.set({
      ok: true,
      titulo: `${cod} guardado ✓`,
      queuedScanId: r.item.id,
      detalle: (printNow ? 'El sticker sale ya. ' : '') + (r.porque === 'sin-red' || !this.enLinea()
        ? `Sin señal: se envía solo cuando vuelva (${cuantos})`
        : `Guardado, se envía en segundo plano (${cuantos})`),
      sticker: printNow ? cod : undefined,
    });
    if (printNow) this.imprimirStickerAuto(cod);
  }

  /** Lo que pasa con la cola mientras la pantalla está abierta. */
  private escucharCola(): void {
    this.cola.aceptado$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({ item, resultado }) => {
      if (item.estacion !== this.config()?.estacion) return;
      this.hoy.set(resultado.avance.hoy);
      // Si en pantalla sigue "guardado, sin señal" de ese par, se cambia por lo que respondió el servidor.
      if (this.resultado()?.queuedScanId === item.id) this.resultado.set(this.resumen(resultado));
      this.printLateSticker(item, resultado);
    });
    this.cola.rechazo$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((r) => {
      if (r.estacion === this.config()?.estacion) this.hoy.update((h) => Math.max(0, h - 1));
      this.quitarPendiente(r.codigo);
      sonar('error');
      const printed = this.impresosAuto.has(r.codigo) ? ' · Su sticker ya salió: aparta esa caja.' : '';
      this.resultado.set({ ok: false, titulo: `${r.codigo} no quedó al sincronizar`, detalle: r.motivo + printed });
    });
  }

  /** El pistolazo guardado llegó al servidor: su sticker sale solo si el corte fue corto. */
  private printLateSticker(item: PistolazoPendiente, r: AvanceResultado): void {
    // Si ya no está en pendientes, lo imprimieron con el botón.
    if (!this.stickerAuto() || !r.avance.terminado || !this.stickersPendientes().includes(r.codigo)) return;
    if (Date.now() - new Date(item.scannedAt).getTime() > MAX_STICKER_LATE_MS) return;
    this.quitarPendiente(r.codigo);
    this.imprimirStickerAuto(r.codigo);
  }

  descartarRechazo(id: string): void {
    this.cola.descartarRechazo(id);
  }

  descartarRechazados(): void {
    this.cola.descartarRechazados();
  }

  nombreEstacion = (codigo: string) => this.estaciones().find((e) => e.codigo === codigo)?.nombre ?? codigo;
  horaCorta = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  };

  /** Lo que ve el operario después del pistolazo. Una segunda o una baja van en ámbar. */
  private resumen(r: AvanceResultado): Resultado {
    const a = r.avance;
    const inc = a.incidencia?.tipoDano;
    if (inc?.clase === 'BAJA') {
      const rep = a.parReposicion;
      return {
        ok: true,
        alerta: true,
        titulo: `${r.codigo} dado de baja ✖`,
        detalle: rep ? `${inc.nombre} · lo repone ${rep.codigo}, que nace en Preparación` : inc.nombre,
        lengua: rep?.codigo,
      };
    }
    if (a.nacio) return { ok: true, titulo: `${r.codigo} nació en ${a.nombre} ✓`, detalle: `van ${a.hoy} hoy` };
    const segunda = a.calidad === 'SEGUNDA';
    const grado = segunda ? ' · SEGUNDA' : '';
    const titulo = a.terminado ? `${r.codigo} terminado${segunda ? grado : ' ✓'}` : `${r.codigo} → ${a.nombre}${grado}`;
    const partes: string[] = [];
    const saltadas = a.saltadas ?? [];
    if (saltadas.length) partes.push(`Sin pistolazo en ${saltadas.map((x) => x.nombre).join(', ')}`);
    if (inc) partes.push(inc.clase === 'REPROCESO' ? `Reproceso: ${inc.nombre}` : inc.nombre);
    if (a.terminado) partes.push(segunda ? 'Cargado a bodega como segunda: va a saldos' : 'Cargado a producto terminado');
    else partes.push(`van ${a.hoy} hoy`);
    // Una segunda se repone (JP, 2026-09-11): la reposición nace en Preparación sin etiqueta.
    if (a.parReposicion) partes.push(`lo repone ${a.parReposicion.codigo}, que nace en Preparación`);
    return {
      ok: true,
      alerta: !!inc || segunda || saltadas.length > 0,
      titulo,
      detalle: partes.join(' · '),
      sticker: a.terminado ? r.codigo : undefined,
      lengua: a.parReposicion?.codigo,
    };
  }

  // ─────────────── "Algo pasó con este par" ───────────────

  abrirCalidad(): void {
    this.modoCalidad.set(true);
    this.tipoSel.set(undefined);
    this.nota = '';
    this.resultado.set(null);
    if (this.tipos().length) return;
    this.calidadApi.tiposDano().pipe(conRespaldoLocal('tipos-dano'), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (t) => this.tipos.set([...t].sort((a, b) => ORDEN_CLASE[a.clase] - ORDEN_CLASE[b.clase] || a.nombre.localeCompare(b.nombre))),
      error: () => {
        this.modoCalidad.set(false);
        this.resultado.set({ ok: false, titulo: 'No se pudo cargar el catálogo de daños', detalle: 'Revisa la conexión con el servidor.' });
      },
    });
  }

  cerrarCalidad(): void {
    this.modoCalidad.set(false);
    this.tipoSel.set(undefined);
    this.nota = '';
    this.autUsuario = '';
    this.autClave = '';
  }

  /** ¿La sesión del celular no puede firmar sola este tipo de daño? */
  necesitaFirma(t: TipoDano): boolean {
    if (t.clase === 'SEGUNDA') return !this.puedeSegunda;
    if (t.clase === 'BAJA') return !this.puedeBaja;
    return false;
  }

  tituloFirma(t: TipoDano): string {
    return t.clase === 'SEGUNDA' ? 'Autoriza calidad' : 'Autoriza el gerente';
  }

  /** Por qué todavía no se puede escanear en modo calidad (null = listo). */
  private faltaParaReportar(t: TipoDano | undefined): string | null {
    if (!t) return 'Primero elige qué tiene el par';
    if (t.clase === 'BAJA' && !this.nota.trim()) return 'La baja necesita una nota: es el acta';
    if (this.necesitaFirma(t) && (!this.autUsuario.trim() || !this.autClave)) {
      return t.clase === 'SEGUNDA'
        ? 'Una segunda la autoriza calidad: falta su usuario y clave'
        : 'Una baja la autoriza el gerente: falta su usuario y clave';
    }
    return null;
  }

  /** Imprime (o reimprime) las lenguas de la tanda que acaba de nacer. */
  imprimirTanda(pares: ParNacido[]): void {
    this.resultado.update((r) => (r ? { ...r, errorImpresion: undefined } : r));
    descargarEtiquetasLengua(pares).catch((e) => this.falloImpresion(e));
  }

  // Los pares ya existen: que se vea que falta la etiqueta, no que "no pasó nada".
  private falloImpresion(e: unknown): void {
    const motivo = motivoFalloEtiqueta(e);
    this.resultado.update((r) => (r ? { ...r, errorImpresion: motivo } : { ok: false, titulo: 'La etiqueta no salió', detalle: motivo }));
  }

  /** Los datos del sticker: los guardados en este computador o, si no está, los del servidor. */
  private boxLabel(codigo: string): Observable<BoxLabelSource> {
    const saved = this.labelCache.get(codigo);
    return saved ? of(saved) : this.api.par(codigo);
  }

  /** Botón "Imprimir sticker de la caja": a la impresora; si falla, baja el PDF. */
  imprimirSticker(codigo: string): Promise<void> {
    return new Promise((fin) => {
      this.boxLabel(codigo).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => fin())).subscribe({
        next: (p) => {
          this.stickers.imprimir(datosCajaDePar(p))
            .then((r) => {
              // Salió por la impresora o en PDF: ya no está pendiente.
              this.quitarPendiente(codigo);
              if (r.via !== 'impresora') this.avisoSticker(codigo, `Se bajó el PDF para imprimirlo a mano. ${r.motivo}`);
            })
            .catch((e) => this.falloImpresion(e))
            .finally(() => this.enfocarScan());
        },
        error: () => this.resultado.set({ ok: false, titulo: 'No se pudo armar el sticker', detalle: codigo }),
      });
    });
  }

  /** "bajar PDF": el respaldo de siempre, por si la impresora no está. */
  bajarSticker(codigo: string): void {
    this.boxLabel(codigo).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (p) => this.stickers.bajar(datosCajaDePar(p)).catch((e) => this.falloImpresion(e)),
      error: () => this.resultado.set({ ok: false, titulo: 'No se pudo armar el sticker', detalle: codigo }),
    });
  }

  /** Imprime los pendientes de a uno (la térmica los saca en orden). */
  async imprimirPendientes(): Promise<void> {
    for (const cod of [...this.stickersPendientes()]) await this.imprimirSticker(cod);
  }

  /**
   * El sticker sale solo tras el pistolazo. Los datos de la caja (cliente, color)
   * no vienen en la respuesta del avance: salen de la copia local o se piden con el par,
   * pero DESPUÉS de mostrar el resultado, así que la pistola no espera.
   * Mientras tanto el par queda "en vuelo" en la tablet: si la pantalla se cierra
   * a mitad de camino, al volver aparece en pendientes. Si la impresora falla,
   * baja el PDF (y cuenta como impreso, igual que el botón); después de
   * MAX_DESCARGAS_SEGUIDAS fallos seguidos ya no baja más: va a pendientes.
   */
  private imprimirStickerAuto(codigo: string): void {
    if (this.impresosAuto.has(codigo)) return;
    this.impresosAuto.add(codigo);
    // Una jornada son ~1.200 pares: se recuerdan los últimos 5.000.
    if (this.impresosAuto.size > 5000) this.impresosAuto.delete(this.impresosAuto.values().next().value!);
    this.marcarEnVuelo(codigo, true);
    const fallo = (motivo: string) => {
      this.agregarPendiente(codigo);
      this.avisoSticker(codigo, motivo);
    };
    this.boxLabel(codigo).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (p) => {
        this.stickers.imprimir(datosCajaDePar(p), { bajarSiFalla: this.fallosSeguidos < MAX_DESCARGAS_SEGUIDAS })
          .then((r) => {
            if (r.via === 'impresora') {
              this.fallosSeguidos = 0;
              return;
            }
            this.fallosSeguidos++;
            if (r.via === 'descarga') this.avisoSticker(codigo, `Se bajó el PDF para imprimirlo a mano. ${r.motivo}`);
            else fallo('La impresora no respondió: imprime desde la lista de pendientes.');
          })
          .catch((e) => fallo(motivoFalloEtiqueta(e)))
          .finally(() => {
            this.marcarEnVuelo(codigo, false);
            this.enfocarScan();
          });
      },
      error: () => {
        this.marcarEnVuelo(codigo, false);
        fallo('No se pudieron traer los datos del par: queda el botón para imprimirlo.');
      },
    });
  }

  /** El aviso va en el resultado SOLO si sigue en pantalla el de ese par; si no, basta la lista. */
  private avisoSticker(codigo: string, motivo: string): void {
    this.resultado.update((r) => (r?.sticker === codigo ? { ...r, errorImpresion: motivo } : r));
  }

  // Siempre el código normalizado (el que devuelve el servidor o el que guardó la cola).
  // Se guarda a mano, no con un effect: también tiene que quedar si la pantalla ya se cerró.
  private agregarPendiente(codigo: string): void {
    this.stickersPendientes.update((l) => (l.includes(codigo) ? l : [...l, codigo]));
    guardarLista(CLAVE_STICKERS_PENDIENTES, this.stickersPendientes());
  }

  private quitarPendiente(codigo: string): void {
    this.stickersPendientes.update((l) => (l.includes(codigo) ? l.filter((c) => c !== codigo) : l));
    guardarLista(CLAVE_STICKERS_PENDIENTES, this.stickersPendientes());
  }

  private marcarEnVuelo(codigo: string, enVuelo: boolean): void {
    const l = leerLista(CLAVE_STICKERS_EN_VUELO).filter((c) => c !== codigo);
    guardarLista(CLAVE_STICKERS_EN_VUELO, enVuelo ? [...l, codigo] : l);
  }

  /** La reposición nace en Preparación, pero la etiqueta se imprime desde donde se dio la baja. */
  imprimirLengua(codigo: string): void {
    this.api.par(codigo).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (p) => descargarEtiquetasLengua([datosLenguaDePar(p)]).catch((e) => this.falloImpresion(e)),
      error: () => this.resultado.set({ ok: false, titulo: 'No se pudo armar la etiqueta', detalle: codigo }),
    });
  }

  async abrirCamara(): Promise<void> {
    this.camaraActiva.set(true);
    await new Promise((r) => setTimeout(r));
    try {
      this.lector = await abrirLectorCamara('lector-camara', (codigo) => this.zone.run(() => this.onLectura(codigo)));
    } catch {
      this.camaraActiva.set(false);
      this.resultado.set({ ok: false, titulo: 'Sin cámara', detalle: 'Hace falta HTTPS y permiso de cámara en el navegador.' });
    }
  }

  async cerrarCamara(): Promise<void> {
    const lector = this.lector;
    this.lector = null;
    this.camaraActiva.set(false);
    await lector?.cerrar();
  }

  /** Una lectura por cámara = el código + Enter. Sin confirmación: una sola lectura por movimiento. */
  onLectura(codigo: string): void {
    if (!codigo) return;
    const ahora = Date.now();
    if (codigo === this.ultimaLectura.codigo && ahora - this.ultimaLectura.en < 3000) return;
    this.ultimaLectura = { codigo, en: ahora };
    this.lector?.pausar();
    this.codigo = codigo;
    this.escanear();
  }

  private reanudarCamaraConGracia(): void {
    if (!this.lector) return;
    setTimeout(() => this.lector?.reanudar(), 1500);
  }

  /**
   * La pistola teclea donde esté el foco: sin foco en el campo, el pistolazo se pierde.
   * Por eso el campo lo recupera tras cada lectura, y si el operario tocó la pantalla
   * (el foco quedó en la página o en un botón) la primera tecla de la pistola lo devuelve al campo.
   */
  private enfocarScan(): void {
    requestAnimationFrame(() => this.scanInput?.nativeElement.focus());
  }

  @HostListener('document:keydown', ['$event'])
  rescatarPistolazo(ev: KeyboardEvent): void {
    const input = this.scanInput?.nativeElement;
    if (!input || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // Si el foco quedó en un botón, el Enter final de la pistola lo "clicaría":
    // solo se respeta el foco cuando el operario está escribiendo en otro campo.
    // Un SELECT no cuenta: ahí las teclas de la pistola saltan de opción (la OF
    // cambiaba sola con cada pistolazo después de elegirla, 19-nov) y el código se perdía.
    const activo = document.activeElement as HTMLElement | null;
    const escribiendo = !!activo && (['INPUT', 'TEXTAREA'].includes(activo.tagName) || activo.isContentEditable);
    if (escribiendo || ev.key.length !== 1) return;
    input.focus();
    // La tecla que despertó el foco ya pasó: se agrega para no perder el primer carácter.
    this.codigo += ev.key;
    ev.preventDefault();
  }

  private msgError(e: { status?: number; error?: { message?: string | string[] } }, porDefecto: string): string {
    if (e?.status === 0) return 'Sin conexión con el servidor. Revisa la red y vuelve a intentar.';
    const m = e?.error?.message;
    return (Array.isArray(m) ? m.join(', ') : m) || porDefecto;
  }

  label = (c: keyof typeof LABEL_CELULA) => LABEL_CELULA[c];
}
