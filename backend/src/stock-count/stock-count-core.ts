/**
 * Conteo de la bodega de producto terminado (JP, 2026-12-11). Lógica pura, sin BD.
 *
 * Imprimir stickers y leer pares no mueve el inventario. Al aplicar, el saldo de cada
 * producto, talla y calidad queda en lo que se encontró: no se suma a lo que había.
 */

export type Quality = 'PRIMERA' | 'SEGUNDA';

export interface KeyParts {
  productId: number;
  sizeId: number;
  quality: Quality;
}

export const countKey = (k: KeyParts) => `${k.productId}|${k.sizeId}|${k.quality}`;

export const labelCode = (countNumber: number, seq: number) =>
  `INV${countNumber}-${String(seq).padStart(4, '0')}`;

/** Un par que hoy debería estar físicamente en la bodega: terminado y sin despachar. */
export interface StoredPair extends KeyParts {
  code: string;
  /** Se leyó en este conteo. */
  scanned: boolean;
  /** Entró a producto terminado después de abrir el conteo: está, aunque nadie lo lea. */
  arrivedAfterOpening: boolean;
}

export interface CountInput {
  balances: (KeyParts & { available: number; reserved: number })[];
  pairs: StoredPair[];
  labels: (KeyParts & { code: string; read: boolean })[];
}

export interface CountRow extends KeyParts {
  system: number;
  reserved: number;
  printed: number;
  scanned: number;
  arrived: number;
  /** Con lo que queda el saldo si se aplica: leídos + llegados después de abrir. */
  counted: number;
  difference: number;
  error: string | null;
}

export interface CountSummary {
  rows: CountRow[];
  totals: { system: number; counted: number; difference: number; errors: number };
  /** Stickers impresos que nadie leyó. */
  unreadLabels: string[];
  /** Pares con código que el sistema tiene en bodega y no aparecieron. */
  missingPairs: string[];
}

export function summarizeCount({ balances, pairs, labels }: CountInput): CountSummary {
  const rows = new Map<string, CountRow>();
  const rowOf = (k: KeyParts) => {
    const key = countKey(k);
    let row = rows.get(key);
    if (!row) {
      row = {
        productId: k.productId, sizeId: k.sizeId, quality: k.quality,
        system: 0, reserved: 0, printed: 0, scanned: 0, arrived: 0, counted: 0, difference: 0, error: null,
      };
      rows.set(key, row);
    }
    return row;
  };

  for (const b of balances) {
    const row = rowOf(b);
    row.system += b.available;
    row.reserved += b.reserved;
  }
  for (const l of labels) rowOf(l).printed++;
  const missingPairs: string[] = [];
  for (const p of pairs) {
    // Primero lo leído: un par recién llegado que además se leyó cuenta una sola vez.
    if (p.scanned) rowOf(p).scanned++;
    else if (p.arrivedAfterOpening) rowOf(p).arrived++;
    else missingPairs.push(p.code);
  }

  const totals = { system: 0, counted: 0, difference: 0, errors: 0 };
  for (const row of rows.values()) {
    row.counted = row.scanned + row.arrived;
    row.difference = row.counted - row.system;
    // Lo reservado ya está prometido: un saldo menor dejaría reservas sin botas detrás.
    if (row.counted < row.reserved)
      row.error = `Hay ${row.reserved} pares reservados para pedidos y se encontraron ${row.counted}: libera ${row.reserved - row.counted} antes de aplicar`;
    totals.system += row.system;
    totals.counted += row.counted;
    if (row.error) totals.errors++;
  }
  totals.difference = totals.counted - totals.system;
  return {
    rows: [...rows.values()],
    totals,
    unreadLabels: labels.filter((l) => !l.read).map((l) => l.code),
    missingPairs,
  };
}

export interface PairToScan {
  productId: number;
  status: string;
  cell: string;
  /** "DSP-8" si ya salió. */
  dispatchedIn: string | null;
}

/** Por qué un par no puede contarse; null si está bien. */
export function scanRejection(pair: PairToScan, productIds: readonly number[]): string | null {
  if (pair.dispatchedIn) return `Este par ya salió en ${pair.dispatchedIn}`;
  if (pair.status === 'EN_PROCESO') return 'Este par sigue en producción: falta leerlo en Producto terminado';
  if (pair.status !== 'TERMINADO' || pair.cell !== 'PT') return 'Este par no está en bodega: fue cancelado o dado de baja';
  if (!productIds.includes(pair.productId)) return 'Este producto no está en el conteo';
  return null;
}
