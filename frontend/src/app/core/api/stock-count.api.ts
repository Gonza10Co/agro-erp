import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { SIN_TOAST_ERROR } from '../interceptors/error-toast.interceptor';
import {
  AppliedCount, CountScanResult, PrintedLabels, Quality, StockCountDetail, StockCountListItem,
} from './models/stock-count.models';

@Injectable({ providedIn: 'root' })
export class StockCountApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/stock-counts`;
  /** La pantalla muestra sus propios avisos: no se toastea dos veces. */
  private readonly quiet = { context: new HttpContext().set(SIN_TOAST_ERROR, true) };

  list() { return this.http.get<StockCountListItem[]>(this.base, this.quiet); }
  detail(id: number) { return this.http.get<StockCountDetail>(`${this.base}/${id}`, this.quiet); }
  open(productIds: number[]) { return this.http.post<{ id: number }>(this.base, { productIds }, this.quiet); }
  addProduct(id: number, productId: number) { return this.http.post(`${this.base}/${id}/products`, { productId }, this.quiet); }
  printLabels(id: number, dto: { productId: number; sizeId: number; quality: Quality; quantity: number }) {
    return this.http.post<PrintedLabels>(`${this.base}/${id}/labels`, dto, this.quiet);
  }
  voidLabel(id: number, code: string) { return this.http.post<{ code: string }>(`${this.base}/${id}/labels/void`, { code }, this.quiet); }
  scan(id: number, code: string) { return this.http.post<CountScanResult>(`${this.base}/${id}/scans`, { code }, this.quiet); }
  apply(id: number, reviewed: { counted: number; system: number }) {
    return this.http.post<AppliedCount>(`${this.base}/${id}/apply`, reviewed, this.quiet);
  }
  cancel(id: number) { return this.http.post(`${this.base}/${id}/cancel`, {}, this.quiet); }
}
