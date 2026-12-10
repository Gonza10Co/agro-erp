import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { SIN_TOAST_ERROR } from '../interceptors/error-toast.interceptor';
import { environment } from '../../../environments/environment';
import {
  OFGenerada, OFListItem, OFDetalle, ParTablero, ParDetalle, Operario, Maquina,
  ConsumoOf, Estacion, AvanceResultado, NacerResultado, EtiquetasReservadas, HoyPlanta, TableroOrdenes, TableroResumen, DanoEscaneo, LoteResultado, ProductionByDay, BoxLabels,
} from './models/fabricacion.models';

@Injectable({ providedIn: 'root' })
export class FabricacionApi {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiUrl;

  generarOF(opId: number) {
    return this.http.post<OFGenerada>(`${this.base}/fabricacion/of`, { opId });
  }
  listarOF() {
    return this.http.get<OFListItem[]>(`${this.base}/fabricacion/of`);
  }
  obtenerOF(id: number) {
    return this.http.get<OFDetalle>(`${this.base}/fabricacion/of/${id}`);
  }
  /**
   * Un pistolazo. La máquina es opcional (en Bodega o PT no hay) y la estación,
   * si se manda, hace que el backend rechace el escaneo si el par se saltó una.
   */
  avanzar(
    codigo: string,
    operarioId: number,
    maquinaId?: number,
    estacion?: string,
    dano?: DanoEscaneo,
    sinToastError = false,
    /** Modo sin internet: hora real del escaneo e id para que un reintento no duplique. */
    sello?: { scannedAt?: string; clientScanId?: string },
  ) {
    const nota = dano?.descripcion?.trim();
    return this.http.post<AvanceResultado>(
      `${this.base}/fabricacion/par/${codigo}/avanzar`,
      {
        operarioId,
        ...(maquinaId != null ? { maquinaId } : {}),
        ...(estacion ? { estacion } : {}),
        // "Algo pasó con este par": el daño viaja en el mismo escaneo.
        ...(dano
          ? {
              tipoDanoId: dano.tipoDanoId,
              ...(nota ? { descripcion: nota } : {}),
              ...(dano.autorizacion ? { autorizacion: dano.autorizacion } : {}),
            }
          : {}),
        ...(sello?.scannedAt ? { scannedAt: sello.scannedAt } : {}),
        ...(sello?.clientScanId ? { clientScanId: sello.clientScanId } : {}),
      },
      { context: new HttpContext().set(SIN_TOAST_ERROR, sinToastError) },
    );
  }
  /** La coordinadora mueve pares a una estación sin pistolazo, con motivo. */
  moverLote(codigos: string[], estacion: string, motivo: string) {
    return this.http.post<LoteResultado>(`${this.base}/fabricacion/pares/mover-lote`, { codigos, estacion, motivo });
  }
  /** La coordinadora cierra sin terminar pares perdidos, con motivo. */
  cerrarLote(codigos: string[], motivo: string) {
    return this.http.post<LoteResultado>(`${this.base}/fabricacion/pares/cerrar-lote`, { codigos, motivo });
  }
  /** Nacen pares de la OF en su estación inicial: una etiqueta por lengua. */
  nacer(ofId: number, dto: { productoConfiguradoId: number; tallaId: number; cantidad: number; operarioId: number; maquinaId?: number }) {
    return this.http.post<NacerResultado>(`${this.base}/fabricacion/of/${ofId}/nacer`, dto);
  }
  /** Imprimir por adelantado: reserva los códigos sin que nazca el par (nace al escanearlo en Preparación). */
  reservarEtiquetas(ofId: number, dto: { productoConfiguradoId: number; tallaId: number; cantidad: number }) {
    return this.http.post<EtiquetasReservadas>(`${this.base}/fabricacion/of/${ofId}/reservar-etiquetas`, dto);
  }
  /** Las impresas por adelantado que aún no nacen: para reimprimirlas. */
  etiquetasReservadas(ofId: number) {
    return this.http.get<EtiquetasReservadas>(`${this.base}/fabricacion/of/${ofId}/etiquetas-reservadas`);
  }
  estaciones() {
    return this.http.get<Estacion[]>(`${this.base}/fabricacion/estaciones`);
  }
  activarEstacion(codigo: string, activa: boolean) {
    return this.http.patch<Estacion>(`${this.base}/fabricacion/estaciones/${codigo}`, { activa });
  }
  hoy() {
    return this.http.get<HoyPlanta>(`${this.base}/fabricacion/hoy`);
  }
  /** Pares que entraron a cada estación ese día (sin fecha: hoy en Bogotá). */
  productionByDay(date?: string) {
    let params = new HttpParams();
    if (date) params = params.set('date', date);
    // La pantalla ya muestra el error en su sitio: sin aviso doble.
    return this.http.get<ProductionByDay>(`${this.base}/fabricacion/production-by-day`, {
      params,
      context: new HttpContext().set(SIN_TOAST_ERROR, true),
    });
  }
  tableroOrdenes() {
    return this.http.get<TableroOrdenes>(`${this.base}/fabricacion/tablero-ordenes`);
  }
  /** Se pide sola en segundo plano: si falla, sin aviso (queda la copia anterior). */
  boxLabels() {
    return this.http.get<BoxLabels>(`${this.base}/fabricacion/box-labels`, { context: new HttpContext().set(SIN_TOAST_ERROR, true) });
  }
  par(codigo: string) {
    return this.http.get<ParDetalle>(`${this.base}/fabricacion/par/${codigo}`);
  }
  tableroResumen(ofId?: number) {
    let params = new HttpParams();
    if (ofId != null) params = params.set('ofId', ofId);
    return this.http.get<TableroResumen>(`${this.base}/fabricacion/tablero-resumen`, { params });
  }
  tablero(ofId?: number, filtro?: { estacion?: string; estados?: string[]; take?: number }) {
    let params = new HttpParams();
    if (ofId != null) params = params.set('ofId', ofId);
    if (filtro?.estacion) params = params.set('estacion', filtro.estacion);
    if (filtro?.estados?.length) params = params.set('estados', filtro.estados.join(','));
    if (filtro?.take != null) params = params.set('take', filtro.take);
    return this.http.get<ParTablero[]>(`${this.base}/fabricacion/tablero`, { params });
  }
  operarios(celula?: string) {
    let params = new HttpParams();
    if (celula) params = params.set('celula', celula);
    return this.http.get<Operario[]>(`${this.base}/fabricacion/operarios`, { params });
  }
  maquinas(celula?: string) {
    let params = new HttpParams();
    if (celula) params = params.set('celula', celula);
    return this.http.get<Maquina[]>(`${this.base}/fabricacion/maquinas`, { params });
  }
  consumoDeOf(id: number) {
    return this.http.get<ConsumoOf>(`${this.base}/fabricacion/of/${id}/consumo`);
  }
  /** El registro es acumulativo: dos entregas del mismo material suman. */
  registrarConsumo(
    id: number,
    lineas: { materialId: number; cantidad: number }[],
    observaciones?: string,
  ) {
    return this.http.post<ConsumoOf>(`${this.base}/fabricacion/of/${id}/consumo`, {
      lineas,
      ...(observaciones ? { observaciones } : {}),
    });
  }
}
