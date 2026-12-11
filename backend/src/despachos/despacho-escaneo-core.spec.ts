import { EscaneoError, SubstitutionNeeded, ParEscaneado, planEscaneo, TallaDelPedido } from './despacho-escaneo-core';

const par = (n: number, over: Partial<ParEscaneado> = {}): ParEscaneado => ({
  parId: n, codigo: `OF6-${n}`, productoConfiguradoId: 16, tallaId: 6, calidad: 'PRIMERA',
  estado: 'TERMINADO', celulaActual: 'PT', yaDespachado: false, ...over,
});
const talla = (over: Partial<TallaDelPedido> = {}): TallaDelPedido => ({
  opLineaTallaId: 70, productoConfiguradoId: 16, tallaId: 6, calidad: 'PRIMERA',
  cantAmarrada: 4, cantAProducir: 0, reassignedOut: 0, dispatched: 0, reservado: 4, ...over,
});

describe('planEscaneo', () => {
  it('cuenta los pares por talla del pedido', () => {
    const r = planEscaneo([par(1), par(2)], [talla()]);
    expect(r.lines).toEqual([{ opLineaTallaId: 70, quantity: 2 }]);
    expect(r.faltantes).toEqual([]);
    expect(r.asignacion).toEqual([{ parId: 1, opLineaTallaId: 70 }, { parId: 2, opLineaTallaId: 70 }]);
  });

  it('lo escaneado por encima de lo reservado queda como faltante (hay que traerlo de otro pedido)', () => {
    const r = planEscaneo([par(1), par(2), par(3), par(4)], [talla({ reservado: 0 })]);
    expect(r.lines).toEqual([{ opLineaTallaId: 70, quantity: 4 }]);
    expect(r.faltantes).toEqual([
      { opLineaTallaId: 70, productoConfiguradoId: 16, tallaId: 6, calidad: 'PRIMERA', faltan: 4 },
    ]);
  });

  it('rechaza un par ya despachado, repetido o que no está terminado en PT', () => {
    expect(() => planEscaneo([par(1, { yaDespachado: true })], [talla()])).toThrow(/ya salió/);
    expect(() => planEscaneo([par(1), par(1)], [talla()])).toThrow(/repetido/);
    expect(() => planEscaneo([par(1, { estado: 'EN_PROCESO', celulaActual: 'INYECCION' })], [talla()])).toThrow(
      /no está terminado/,
    );
  });

  it('rechaza un par de otro producto, talla o calidad que el pedido no pidió', () => {
    expect(() => planEscaneo([par(1, { tallaId: 7 })], [talla()])).toThrow(/no es de lo que pidió/);
    expect(() => planEscaneo([par(1, { calidad: 'SEGUNDA' })], [talla()])).toThrow(EscaneoError);
  });

  it('no deja despachar más de lo que le falta al pedido', () => {
    expect(() => planEscaneo([par(1), par(2), par(3)], [talla({ cantAmarrada: 4, dispatched: 2 })])).toThrow(
      /solo le faltan 2/,
    );
  });

  it('el aviso dice la talla de la bota, no el id interno, y junta todas las que se pasan (JP, 10-dic)', () => {
    const tallas = [talla({ tallaId: 4, talla: 41, cantAmarrada: 1 }), talla({ opLineaTallaId: 71, tallaId: 5, talla: 42, cantAmarrada: 1 })];
    const sinCodigo = [{ opLineaTallaId: 70, quantity: 3 }, { opLineaTallaId: 71, quantity: 2 }];
    expect(() => planEscaneo([], tallas, sinCodigo)).toThrow(/talla 41 salen 3 .*sobran 2\. De la talla 42 salen 2 .*sobran 1/);
  });

  it('suma los pares sin código de la misma talla a los escaneados', () => {
    const r = planEscaneo([par(1)], [talla({ reservado: 3 })], [{ opLineaTallaId: 70, quantity: 2 }]);
    expect(r.lines).toEqual([{ opLineaTallaId: 70, quantity: 3 }]);
    expect(r.faltantes).toEqual([]);
    const f = planEscaneo([par(1)], [talla({ reservado: 1 })], [{ opLineaTallaId: 70, quantity: 3 }]);
    expect(f.faltantes[0].faltan).toBe(3);
    expect(() => planEscaneo([par(1)], [talla()], [{ opLineaTallaId: 99, quantity: 1 }])).toThrow(/no pertenece/);
  });

  it('exige al menos un par o una cantidad sin código', () => {
    expect(() => planEscaneo([], [talla()])).toThrow(/al menos un par/);
    expect(() => planEscaneo([], [talla()], [{ opLineaTallaId: 70, quantity: 0 }])).toThrow(/al menos un par/);
  });

  it('todo sin código: sin ningún par escaneado, trae de otro pedido lo que no está reservado', () => {
    const r = planEscaneo([], [talla({ reservado: 0 })], [{ opLineaTallaId: 70, quantity: 2 }]);
    expect(r.lines).toEqual([{ opLineaTallaId: 70, quantity: 2 }]);
    expect(r.faltantes[0].faltan).toBe(2);
    expect(r.asignacion).toEqual([]);
  });
});

describe('planEscaneo: otra marca de la misma referencia (JP, 11-dic)', () => {
  const pedido = (o: Partial<TallaDelPedido> = {}) =>
    talla({ referenciaId: 5, producto: 'ALPACA ROJA', reservado: 2, ...o });
  const gris = (id: number, o: Partial<ParEscaneado> = {}) =>
    par(id, { productoConfiguradoId: 99, referenciaId: 5, producto: 'ALPACA GRIS', ...o });

  it('sin autorización se frena y dice qué sale en lugar de qué', () => {
    expect(() => planEscaneo([par(1), gris(2)], [pedido()])).toThrow(SubstitutionNeeded);
    expect(() => planEscaneo([gris(2)], [pedido()])).toThrow(/ALPACA GRIS en lugar de ALPACA ROJA/);
  });

  it('autorizado, cuenta para la talla pedida pero no gasta su reserva', () => {
    const r = planEscaneo([par(1), gris(2), gris(3)], [pedido()], [], true);
    expect(r.lines).toEqual([{ opLineaTallaId: 70, quantity: 1 }]);
    expect(r.faltantes).toEqual([]);
    expect(r.substitutions).toEqual([
      { opLineaTallaId: 70, orderedProductId: 16, shippedProductId: 99, tallaId: 6, calidad: 'PRIMERA', quantity: 2 },
    ]);
    expect(r.asignacion).toContainEqual({ parId: 2, opLineaTallaId: 70, shippedProductId: 99 });
  });

  it('todo de otra marca: no sale nada de lo pedido', () => {
    const r = planEscaneo([gris(2)], [pedido()], [], true);
    expect(r.lines).toEqual([]);
    expect(r.substitutions[0].quantity).toBe(1);
  });

  it('otra referencia, otra talla u otra calidad no se cambian', () => {
    expect(() => planEscaneo([gris(2, { referenciaId: 6 })], [pedido()], [], true)).toThrow(/no es de lo que pidió/);
    expect(() => planEscaneo([gris(2, { tallaId: 7 })], [pedido()], [], true)).toThrow(/no es de lo que pidió/);
    expect(() => planEscaneo([gris(2, { calidad: 'SEGUNDA' })], [pedido()], [], true)).toThrow(/no es de lo que pidió/);
  });

  it('con el cambio tampoco se pasa de lo que le falta al pedido', () => {
    const t = pedido({ cantAmarrada: 2, cantAProducir: 0, dispatched: 0 });
    expect(() => planEscaneo([par(1), par(2), gris(3)], [t], [], true)).toThrow(/sobran 1/);
  });
});
