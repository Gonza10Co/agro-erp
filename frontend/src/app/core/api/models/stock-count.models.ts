/** Conteo de la bodega de producto terminado, par por par. Espejo de `backend/src/stock-count`. */
import { BoxLabelSource } from '../../../features/fabricacion/etiqueta-par-pdf';

export type Quality = 'PRIMERA' | 'SEGUNDA';
export type StockCountStatus = 'OPEN' | 'APPLIED' | 'CANCELLED';

export interface StockCountListItem {
  id: number;
  number: number;
  status: StockCountStatus;
  openedAt: string;
  closedAt: string | null;
  adjustmentRef: string | null;
  openedBy: { username: string } | null;
  closedBy: { username: string } | null;
}

/** Producto tal como lo necesita el sticker de la caja, más su rango de tallas. */
export type CountedProduct = NonNullable<BoxLabelSource['productoConfigurado']> & {
  id: number;
  codigo: string;
  nombreComercial: string;
  referencia: { codigo: string; nombreInterno: string; tallaMin: { valor: number }; tallaMax: { valor: number } };
};

export interface StockCountRow {
  productId: number;
  sizeId: number;
  quality: Quality;
  system: number;
  reserved: number;
  printed: number;
  scanned: number;
  arrived: number;
  counted: number;
  difference: number;
  error: string | null;
}

export interface StockCountSummary {
  rows: StockCountRow[];
  totals: { system: number; counted: number; difference: number; errors: number };
  unreadLabels: string[];
  missingPairs: string[];
}

/** Un pedido con pares reservados de una talla que no alcanza. */
export interface CountReservation {
  productId: number;
  sizeId: number;
  quality: Quality;
  opId: number;
  order: number;
  forStock: boolean;
  quantity: number;
}

export interface StockCountDetail extends StockCountListItem {
  reservedBy: CountReservation[];
  products: CountedProduct[];
  /** NULL cuando ya se cerró: los saldos siguieron moviéndose. */
  summary: StockCountSummary | null;
}

export interface PrintedLabels {
  product: CountedProduct;
  size: number;
  quality: Quality;
  codes: string[];
}

export interface CountScanResult {
  result: 'COUNTED' | 'REPEATED';
  code: string;
  productId: number;
  sizeId: number;
  product: string;
  size: number;
  quality: Quality;
  scanned: number;
}

export interface AppliedCount {
  reference: string;
  totals: StockCountSummary['totals'];
  missing: number;
}
