/**
 * Bultos del despacho (JP, 2026-12-04). Lógica pura, sin BD.
 *
 * Mientras se escanea al cargar, el operario va armando bultos (bolsas o cajas): cada par
 * escaneado, y cada cantidad anotada sin código, cae en el bulto abierto. De los bultos
 * salen la lista de embarque y los rótulos. El despacho en sí no cambia: lo que sale es
 * la suma de todos los bultos.
 */
export type PackageType = 'BAG' | 'BOX';

export interface PackageInput {
  type?: PackageType;
  parCodes?: string[];
  lines?: { opLineaTallaId: number; quantity: number }[];
}

export class PackageError extends Error {}

/** Tope de pares por bulto (JP: "pueden salir bultos de 1 hasta 45 máximo"). */
export const MAX_PAIRS_PER_PACKAGE = 45;

export interface NormalizedPackage {
  number: number;
  type: PackageType;
  parCodes: string[];
  lines: { opLineaTallaId: number; quantity: number }[];
}

/**
 * Valida los bultos y los numera (1, 2, 3…). Devuelve además el despacho "plano": todos
 * los códigos y las cantidades sin código sumadas por talla, que es lo que entiende el
 * despacho con escaneo.
 */
export function flattenPackages(
  packages: PackageInput[],
  normalizar: (codigo: string) => string,
): { packages: NormalizedPackage[]; parCodes: string[]; lines: { opLineaTallaId: number; quantity: number }[] } {
  const vistos = new Set<string>();
  const porTalla = new Map<number, number>();
  const out: NormalizedPackage[] = [];
  packages.forEach((p, i) => {
    const number = i + 1;
    const parCodes = (p.parCodes ?? []).map((c) => normalizar(c)).filter(Boolean);
    for (const c of parCodes) {
      if (vistos.has(c)) throw new PackageError(`El par ${c} está repetido en el despacho`);
      vistos.add(c);
    }
    const lines = (p.lines ?? []).filter((l) => l.quantity > 0);
    for (const l of lines) {
      if (!Number.isInteger(l.quantity)) throw new PackageError('Las cantidades sin código deben ser números enteros de pares');
      porTalla.set(l.opLineaTallaId, (porTalla.get(l.opLineaTallaId) ?? 0) + l.quantity);
    }
    const pares = parCodes.length + lines.reduce((a, l) => a + l.quantity, 0);
    if (pares === 0) throw new PackageError(`El bulto ${number} está vacío: quítalo o agrégale pares`);
    if (pares > MAX_PAIRS_PER_PACKAGE)
      throw new PackageError(`El bulto ${number} lleva ${pares} pares y el máximo por bulto es ${MAX_PAIRS_PER_PACKAGE}`);
    out.push({ number, type: p.type === 'BOX' ? 'BOX' : 'BAG', parCodes, lines });
  });
  return {
    packages: out,
    parCodes: [...vistos],
    lines: [...porTalla].map(([opLineaTallaId, quantity]) => ({ opLineaTallaId, quantity })),
  };
}

export interface TallaRef {
  opLineaTallaId: number;
  productoConfiguradoId: number;
  tallaId: number;
  calidad: 'PRIMERA' | 'SEGUNDA';
}

export interface PackageRow {
  number: number;
  type: PackageType;
  parCodes: string[];
  lines: { productoConfiguradoId: number; tallaId: number; calidad: 'PRIMERA' | 'SEGUNDA'; cantidad: number }[];
}

/**
 * El contenido de cada bulto por producto × talla × calidad, juntando los pares escaneados
 * (según a qué talla del pedido contó cada uno) y los anotados sin código.
 */
export function buildPackageRows(
  packages: NormalizedPackage[],
  tallaDeCodigo: Map<string, number>,
  tallas: TallaRef[],
  /** Pares que salieron en lugar de lo pedido (cambio autorizado): el bulto lleva lo que salió. */
  productoDeCodigo: Map<string, number> = new Map(),
): PackageRow[] {
  const ref = new Map(tallas.map((t) => [t.opLineaTallaId, t]));
  return packages.map((p) => {
    const cuenta = new Map<string, { id: number; producto?: number; cantidad: number }>();
    const sumar = (id: number, n: number, producto?: number) => {
      const k = `${id}|${producto ?? ''}`;
      const c = cuenta.get(k);
      if (c) c.cantidad += n;
      else cuenta.set(k, { id, producto, cantidad: n });
    };
    for (const c of p.parCodes) {
      const id = tallaDeCodigo.get(c);
      if (id == null) throw new PackageError(`El par ${c} no quedó asignado a una talla del pedido`);
      sumar(id, 1, productoDeCodigo.get(c));
    }
    for (const l of p.lines) sumar(l.opLineaTallaId, l.quantity);
    const lines = [...cuenta.values()].map(({ id, producto, cantidad }) => {
      const t = ref.get(id);
      if (!t) throw new PackageError('Una de las tallas del bulto no pertenece a este pedido');
      return { productoConfiguradoId: producto ?? t.productoConfiguradoId, tallaId: t.tallaId, calidad: t.calidad, cantidad };
    });
    return { number: p.number, type: p.type, parCodes: p.parCodes, lines };
  });
}

/** Una fila de la lista de embarque: un bulto × producto, con los pares por talla. */
export interface PackingRow {
  package: number | null;
  type: PackageType | null;
  producto: string;
  referencia: string;
  marca: string;
  calidad: 'PRIMERA' | 'SEGUNDA';
  /** talla (valor) → pares */
  sizes: Record<number, number>;
  total: number;
}

export interface PackingLineIn {
  package: number | null;
  type: PackageType | null;
  productoConfiguradoId: number;
  producto: string;
  referencia: string;
  marca: string;
  calidad: 'PRIMERA' | 'SEGUNDA';
  talla: number;
  cantidad: number;
}

/** Agrupa las líneas en filas bulto × producto × calidad, en orden de bulto. */
export function packingRows(lines: PackingLineIn[]): PackingRow[] {
  const filas = new Map<string, PackingRow>();
  for (const l of lines) {
    const k = `${l.package ?? 0}|${l.productoConfiguradoId}|${l.calidad}`;
    let f = filas.get(k);
    if (!f) {
      f = { package: l.package, type: l.type, producto: l.producto, referencia: l.referencia, marca: l.marca, calidad: l.calidad, sizes: {}, total: 0 };
      filas.set(k, f);
    }
    f.sizes[l.talla] = (f.sizes[l.talla] ?? 0) + l.cantidad;
    f.total += l.cantidad;
  }
  return [...filas.values()].sort((a, b) => (a.package ?? 0) - (b.package ?? 0) || a.producto.localeCompare(b.producto));
}
