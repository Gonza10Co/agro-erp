import { FabricacionService } from './fabricacion.service';

describe('boxLabels: stickers de caja de lo que viene hacia PT', () => {
  it('trae solo lo que está en Inyección y manda cada producto una vez', async () => {
    const par = { findMany: jest.fn().mockResolvedValue([
      { codigo: 'OF14-0001', calidad: 'PRIMERA', productoConfiguradoId: 16, talla: { valor: 40 } },
      { codigo: 'OF14-0002', calidad: 'SEGUNDA', productoConfiguradoId: 16, talla: { valor: 41 } },
    ]) };
    const productoConfigurado = { findMany: jest.fn().mockResolvedValue([{ id: 16 }]) };
    const service: FabricacionService = Object.create(FabricacionService.prototype);
    Object.assign(service, { prisma: { par, productoConfigurado } });

    expect(await service.boxLabels()).toEqual({
      products: [{ id: 16 }],
      pairs: [
        { code: 'OF14-0001', size: '40', productId: 16, quality: 'PRIMERA' },
        { code: 'OF14-0002', size: '41', productId: 16, quality: 'SEGUNDA' },
      ],
    });
    expect(par.findMany.mock.calls[0][0].where).toEqual({ celulaActual: 'INYECCION', estado: 'EN_PROCESO' });
    expect(productoConfigurado.findMany.mock.calls[0][0].where).toEqual({ id: { in: [16] } });
  });
});
