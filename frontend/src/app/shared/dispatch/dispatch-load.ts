/**
 * Lo que va cargado en el despacho, por talla y por bulto (JP, 2026-12-10). Lógica pura.
 *
 * JP armó 8 bultos y solo al confirmar supo que una talla se había pasado por 20 pares, sin
 * cómo ver en cuál bulto estaba el error. Acá se cuenta mientras se escanea: cuántos pares
 * van de cada talla, qué lleva cada bulto y qué está mal. El servidor sigue siendo el que decide.
 */
export interface ScannedPair {
  productoConfiguradoId?: number;
  talla: number;
  calidad: 'PRIMERA' | 'SEGUNDA';
  estado: string;
  celulaActual: string;
  /** "DSP-4 (pedido OC-44, CLIENTE)" si el par ya salió. */
  dispatchedIn?: string;
}

/** Una talla del pedido y lo que todavía le falta por despachar. */
export interface OrderSize {
  opLineaTallaId: number;
  productoConfiguradoId: number;
  producto: string;
  calidad: 'PRIMERA' | 'SEGUNDA';
  talla: number;
  pending: number;
}

export interface LoadPackage {
  codes: string[];
  /** Pares sin código: opLineaTallaId → cantidad. */
  qty: Record<number, number>;
}

export interface LoadSummary {
  /** opLineaTallaId → pares cargados (escaneados + sin código). */
  perSize: Record<number, number>;
  /** Por bulto, en el orden recibido: "39: 12 · 40: 8". */
  contents: string[];
  warnings: string[];
}

const union = (xs: number[]) => (xs.length < 2 ? `${xs[0] ?? ''}` : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

/** `pairs`: código → par leído; `null` = el código no existe; sin entrada = todavía no se sabe. */
export function summarizeLoad(
  packages: LoadPackage[],
  sizes: OrderSize[],
  pairs: Record<string, ScannedPair | null | undefined>,
): LoadSummary {
  const byId = new Map(sizes.map((s) => [s.opLineaTallaId, s]));
  const severalProducts = new Set(sizes.map((s) => `${s.productoConfiguradoId}|${s.calidad}`)).size > 1;
  const name = (s: OrderSize) =>
    `${s.talla}${severalProducts ? ` (${s.producto}${s.calidad === 'SEGUNDA' ? ', segunda' : ''})` : ''}`;
  const perSize: Record<number, number> = {};
  const inPackages = new Map<number, Set<number>>();
  const problems: string[] = [];

  const contents = packages.map((p, i) => {
    const count = new Map<number, number>();
    const add = (id: number, n: number) => {
      if (!(n > 0)) return;
      count.set(id, (count.get(id) ?? 0) + n);
      perSize[id] = (perSize[id] ?? 0) + n;
      if (!inPackages.has(id)) inPackages.set(id, new Set());
      inPackages.get(id)!.add(i + 1);
    };
    const where = packages.length > 1 ? ` (bulto ${i + 1})` : '';
    for (const code of p.codes) {
      const par = pairs[code];
      if (par === undefined) continue;
      if (par === null) { problems.push(`No existe el par ${code}${where}`); continue; }
      const s = sizes.find((x) => x.productoConfiguradoId === par.productoConfiguradoId && x.talla === par.talla && x.calidad === par.calidad);
      if (par.dispatchedIn) problems.push(`El par ${code} ya salió en ${par.dispatchedIn}${where}`);
      else if (par.estado !== 'TERMINADO' || par.celulaActual !== 'PT') problems.push(`El par ${code} todavía no está terminado en bodega${where}`);
      else if (!s) problems.push(`El par ${code}, talla ${par.talla}, no es de lo que pidió este pedido${where}. Si es otra marca de la misma referencia, gerencia puede autorizar el cambio al confirmar`);
      if (s) add(s.opLineaTallaId, 1);
    }
    for (const [id, n] of Object.entries(p.qty)) if (byId.has(Number(id))) add(Number(id), Number(n));
    return [...count]
      .map(([id, n]) => ({ s: byId.get(id)!, n }))
      .sort((a, b) => a.s.producto.localeCompare(b.s.producto) || a.s.talla - b.s.talla)
      .map(({ s, n }) => `${name(s)}: ${n}`)
      .join(' · ');
  });

  const excess = sizes
    .filter((s) => (perSize[s.opLineaTallaId] ?? 0) > s.pending)
    .map((s) => {
      const n = perSize[s.opLineaTallaId];
      const nums = [...(inPackages.get(s.opLineaTallaId) ?? [])];
      const where = packages.length > 1 ? ` Está en ${nums.length > 1 ? 'los bultos' : 'el bulto'} ${union(nums)}.` : '';
      return `De la talla ${name(s)} van ${n} pares y al pedido le faltan ${s.pending}: sobran ${n - s.pending}.${where}`;
    });
  return { perSize, contents, warnings: [...excess, ...problems] };
}
