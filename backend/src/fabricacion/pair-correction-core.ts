/**
 * Corregir el producto de un par (JP, 2026-12-12): en Preparación se pegaron stickers
 * de un producto en botas de otro de la MISMA referencia (FORTIA en botas PASTORE).
 * Solo se cambia dentro de la referencia: si la bota es de otra referencia, el error
 * es otro y se arregla dando de baja el sticker.
 */
export interface ParParaCorregir {
  codigo: string;
  productoConfiguradoId: number;
  referenciaId: number;
  estado: string;
  yaDespachado: boolean;
}
export interface ProductoDestino {
  id: number;
  referenciaId: number;
  nombre: string;
}

export function validarCorreccion(par: ParParaCorregir, destino: ProductoDestino, productosDelPedido: number[] | null): string | null {
  if (par.productoConfiguradoId === destino.id) return `El par ${par.codigo} ya es ${destino.nombre}`;
  if (par.referenciaId !== destino.referenciaId)
    return `El par ${par.codigo} es de otra referencia: solo se corrige la marca o el color dentro de la misma referencia`;
  if (par.estado === 'CANCELADO') return `El par ${par.codigo} está dado de baja`;
  if (par.yaDespachado) return `El par ${par.codigo} ya salió en un despacho`;
  if (productosDelPedido && !productosDelPedido.includes(destino.id))
    return `El pedido del par ${par.codigo} no lleva ${destino.nombre}: no se puede pasar a ese producto`;
  return null;
}
