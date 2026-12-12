import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { SIN_TOAST_ERROR } from '../interceptors/error-toast.interceptor';

/** Un par leído y a qué productos de su misma referencia se puede pasar. */
export interface PairToCorrect {
  codigo: string; talla: number; estado: string; celula: string; yaDespachado: boolean;
  producto: { id: number; nombre: string }; referenciaId: number;
  opciones: { id: number; nombre: string }[];
}
export interface PairCorrectionResult {
  product: string; changed: number;
  results: { code: string; ok: boolean; message: string }[];
}

@Injectable({ providedIn: 'root' })
export class PairCorrectionApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/fabricacion/pair-correction`;
  private readonly quiet = { context: new HttpContext().set(SIN_TOAST_ERROR, true) };

  lookUp(code: string) { return this.http.get<PairToCorrect>(`${this.base}/${encodeURIComponent(code)}`, this.quiet); }
  apply(codes: string[], productoConfiguradoId: number, reason: string) {
    return this.http.post<PairCorrectionResult>(this.base, { codes, productoConfiguradoId, reason }, this.quiet);
  }
}
