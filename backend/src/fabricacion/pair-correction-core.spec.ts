import { validarCorreccion } from './pair-correction-core';

describe('validarCorreccion', () => {
  const par = { codigo: 'OF16-0034', productoConfiguradoId: 20, referenciaId: 7, estado: 'TERMINADO', yaDespachado: false };
  const pastore = { id: 40, referenciaId: 7, nombre: 'FORTIA · PASTORE' };

  it('deja pasar a otra marca de la misma referencia que el pedido lleva', () => {
    expect(validarCorreccion(par, pastore, [20, 40])).toBeNull();
    expect(validarCorreccion(par, pastore, null)).toBeNull();
  });
  it('rechaza el mismo producto, otra referencia, baja, despachado o fuera del pedido', () => {
    expect(validarCorreccion({ ...par, productoConfiguradoId: 40 }, pastore, null)).toMatch(/ya es/);
    expect(validarCorreccion(par, { ...pastore, referenciaId: 8 }, null)).toMatch(/otra referencia/);
    expect(validarCorreccion({ ...par, estado: 'CANCELADO' }, pastore, null)).toMatch(/baja/);
    expect(validarCorreccion({ ...par, yaDespachado: true }, pastore, null)).toMatch(/despacho/);
    expect(validarCorreccion(par, pastore, [20])).toMatch(/no lleva/);
  });
});
