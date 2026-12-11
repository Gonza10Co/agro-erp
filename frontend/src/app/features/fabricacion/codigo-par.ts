/**
 * Deja el código de un par tal como se guardó (`OF19-0021`). Es el mismo criterio del
 * backend (`normalizarCodigoPar` en fabricacion-core.ts): la pistola teclea según su
 * idioma de teclado y con el latino el guion puede llegar como `'` o `?`.
 */
export function normalizarCodigoPar(crudo: string): string {
  const limpio = (crudo ?? '').toUpperCase().replace(/\s+/g, '');
  // INV: sticker de un par de bodega marcado en un conteo (no salió de una OF).
  const m = /^(OF|INV)(\d+)[^A-Z0-9]+(\d+)$/.exec(limpio);
  if (!m) return limpio;
  return `${m[1]}${Number(m[2])}-${m[3].padStart(4, '0')}`;
}
