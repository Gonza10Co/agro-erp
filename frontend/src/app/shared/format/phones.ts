/** Lo mínimo que hace falta para mostrar los teléfonos de un cliente. */
export interface ConTelefonos {
  telefono?: string | null;
  telefono2?: string | null;
  telefono3?: string | null;
}

/**
 * Los teléfonos del cliente (hasta 3, 01-dic-2026) en una sola línea: "300 · 310 · 608".
 * Salta los vacíos y los repetidos; null si no hay ninguno.
 */
export function clientPhones(c: ConTelefonos | null | undefined): string | null {
  if (!c) return null;
  const vistos = new Set<string>();
  for (const t of [c.telefono, c.telefono2, c.telefono3]) {
    const v = t?.trim();
    if (v) vistos.add(v);
  }
  return vistos.size ? [...vistos].join(' · ') : null;
}
