import { buildPackageRows, flattenPackages, packingRows, PackageError } from './dispatch-packages-core';

const norm = (c: string) => c.trim().toUpperCase();

describe('flattenPackages', () => {
  it('numera los bultos y devuelve el despacho plano (códigos + sin código sumado por talla)', () => {
    const r = flattenPackages(
      [
        { type: 'BAG', parCodes: [' of6-0001 ', 'OF6-0002'], lines: [{ opLineaTallaId: 30, quantity: 3 }] },
        { type: 'BOX', lines: [{ opLineaTallaId: 30, quantity: 10 }, { opLineaTallaId: 31, quantity: 6 }, { opLineaTallaId: 32, quantity: 0 }] },
      ],
      norm,
    );
    expect(r.packages.map((p) => [p.number, p.type, p.parCodes.length])).toEqual([[1, 'BAG', 2], [2, 'BOX', 0]]);
    expect(r.parCodes).toEqual(['OF6-0001', 'OF6-0002']);
    expect(r.lines).toEqual([{ opLineaTallaId: 30, quantity: 13 }, { opLineaTallaId: 31, quantity: 6 }]);
    // Las cantidades en cero no viajan al bulto.
    expect(r.packages[1].lines).toHaveLength(2);
  });

  it('sin tipo, el bulto es bolsa', () => {
    expect(flattenPackages([{ parCodes: ['A'] }], norm).packages[0].type).toBe('BAG');
  });

  it('rechaza un par repetido entre bultos, un bulto vacío y uno con más de 45 pares', () => {
    expect(() => flattenPackages([{ parCodes: ['A'] }, { parCodes: ['a'] }], norm)).toThrow(/repetido/);
    expect(() => flattenPackages([{ parCodes: ['A'] }, { lines: [{ opLineaTallaId: 1, quantity: 0 }] }], norm)).toThrow(/bulto 2 está vacío/);
    expect(() => flattenPackages([{ lines: [{ opLineaTallaId: 1, quantity: 46 }] }], norm)).toThrow(/máximo por bulto es 45/);
    expect(() => flattenPackages([{ lines: [{ opLineaTallaId: 1, quantity: 45 }] }], norm)).not.toThrow();
  });
});

describe('buildPackageRows', () => {
  const tallas = [
    { opLineaTallaId: 30, productoConfiguradoId: 7, tallaId: 10, calidad: 'PRIMERA' as const },
    { opLineaTallaId: 31, productoConfiguradoId: 7, tallaId: 11, calidad: 'PRIMERA' as const },
  ];
  it('junta en cada bulto los pares escaneados y los sin código, por producto y talla', () => {
    const { packages } = flattenPackages(
      [{ parCodes: ['A', 'B', 'C'], lines: [{ opLineaTallaId: 30, quantity: 2 }] }, { type: 'BOX', lines: [{ opLineaTallaId: 31, quantity: 16 }] }],
      norm,
    );
    const rows = buildPackageRows(packages, new Map([['A', 30], ['B', 30], ['C', 31]]), tallas);
    expect(rows[0].lines).toEqual([
      { productoConfiguradoId: 7, tallaId: 10, calidad: 'PRIMERA', cantidad: 4 },
      { productoConfiguradoId: 7, tallaId: 11, calidad: 'PRIMERA', cantidad: 1 },
    ]);
    expect(rows[1]).toMatchObject({ number: 2, type: 'BOX', lines: [{ tallaId: 11, cantidad: 16 }] });
  });
  it('falla si un par no quedó asignado', () => {
    const { packages } = flattenPackages([{ parCodes: ['Z'] }], norm);
    expect(() => buildPackageRows(packages, new Map(), tallas)).toThrow(PackageError);
  });
});

describe('packingRows', () => {
  const base = { productoConfiguradoId: 7, producto: 'FORTIA', referencia: '103', marca: 'FORTIA', calidad: 'PRIMERA' as const };
  it('una fila por bulto × producto con los pares por talla y el total', () => {
    const rows = packingRows([
      { ...base, package: 2, type: 'BAG', talla: 42, cantidad: 20 },
      { ...base, package: 1, type: 'BAG', talla: 38, cantidad: 10 },
      { ...base, package: 1, type: 'BAG', talla: 41, cantidad: 10 },
      { ...base, package: 1, type: 'BAG', productoConfiguradoId: 9, producto: 'ALPACA', talla: 41, cantidad: 2 },
    ]);
    expect(rows.map((r) => [r.package, r.producto, r.total])).toEqual([[1, 'ALPACA', 2], [1, 'FORTIA', 20], [2, 'FORTIA', 20]]);
    expect(rows[1].sizes).toEqual({ 38: 10, 41: 10 });
  });
});

describe('bultos con un cambio autorizado', () => {
  it('el bulto lleva el producto que salió, no el pedido', () => {
    const rows = buildPackageRows(
      [{ number: 1, type: 'BAG', parCodes: ['A', 'B'], lines: [] }],
      new Map([['A', 70], ['B', 70]]),
      [{ opLineaTallaId: 70, productoConfiguradoId: 16, tallaId: 6, calidad: 'PRIMERA' }],
      new Map([['B', 99]]),
    );
    expect(rows[0].lines).toEqual([
      { productoConfiguradoId: 16, tallaId: 6, calidad: 'PRIMERA', cantidad: 1 },
      { productoConfiguradoId: 99, tallaId: 6, calidad: 'PRIMERA', cantidad: 1 },
    ]);
  });
});
