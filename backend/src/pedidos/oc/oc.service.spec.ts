import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OcService } from './oc.service';

describe('OcService', () => {
  const prisma = {
    $queryRawUnsafe: jest.fn(),
    ordenCompra: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    ordenCompraLinea: { deleteMany: jest.fn() },
    ordenCompraLineaTalla: { deleteMany: jest.fn() },
    cliente: { findUnique: jest.fn() },
    // crear()/actualizar() consultan las sedes del cliente para resolver el destino.
    sedeCliente: { findMany: jest.fn() },
    // La línea elegida a mano se valida contra el catálogo (existe y activa).
    linea: { findFirst: jest.fn() },
    // cambiarDestino() lleva la dirección nueva a los despachos del pedido.
    despacho: { updateMany: jest.fn() },
  } as any;
  // crear() corre dentro de $transaction; el tx reusa el mismo mock raíz.
  prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));
  const service = new OcService(prisma);
  beforeEach(() => {
    jest.clearAllMocks();
    // Por defecto, cliente sin sedes: la OC queda sin destino y no estorba a los tests viejos.
    prisma.sedeCliente.findMany.mockResolvedValue([]);
  });

  it('crear asigna el consecutivo de la secuencia y estado BORRADOR', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 3901n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 3901 });
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      lineas: [
        { productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] },
      ],
    });
    expect(prisma.ordenCompra.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          consecutivo: 3901,
          clienteId: 7,
          estado: 'BORRADOR',
        }),
      }),
    );
  });

  it('crear guarda la fecha de entrega prometida como día calendario', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      fechaEntrega: '2026-11-30',
      lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
    });
    expect(prisma.ordenCompra.create.mock.calls[0][0].data.fechaEntrega).toEqual(new Date('2026-11-30T00:00:00Z'));
  });

  it('crear guarda la fecha del pedido del cliente como día calendario', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      clienteId: 7,
      fechaPedidoCliente: '2026-11-10',
      lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
    });
    expect(prisma.ordenCompra.create.mock.calls[0][0].data.fechaPedidoCliente).toEqual(new Date('2026-11-10T00:00:00Z'));
  });

  it('crear exige la fecha del pedido del cliente', async () => {
    await expect(
      service.crear({
        clienteId: 7,
        lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
      }),
    ).rejects.toThrow('Falta la fecha del pedido del cliente');
    expect(prisma.ordenCompra.create).not.toHaveBeenCalled();
  });

  it('crear deja sin fecha del cliente un pedido de mínimos', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      clienteId: 7,
      paraStock: true,
      lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
    });
    expect(prisma.ordenCompra.create).toHaveBeenCalled();
  });

  it('crear rechaza una fecha del pedido del cliente futura', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    await expect(
      service.crear({
        clienteId: 7,
        fechaPedidoCliente: '2999-01-01',
        lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('cambiarFechaPedidoCliente', () => {
    it('cambia la fecha en cualquier estado del pedido (también con OP)', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'EN_PRODUCCION' });
      prisma.ordenCompra.update.mockResolvedValue({ id: 9 });
      await service.cambiarFechaPedidoCliente(9, '2026-11-02');
      expect(prisma.ordenCompra.update).toHaveBeenCalledWith({
        where: { id: 9 },
        data: { fechaPedidoCliente: new Date('2026-11-02T00:00:00Z') },
      });
    });

    it('null la borra', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'CONFIRMADA' });
      await service.cambiarFechaPedidoCliente(9, null);
      expect(prisma.ordenCompra.update).toHaveBeenCalledWith({ where: { id: 9 }, data: { fechaPedidoCliente: null } });
    });

    it('rechaza una fecha futura', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'CONFIRMADA' });
      await expect(service.cambiarFechaPedidoCliente(9, '2999-01-01')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
    });

    it('rechaza un pedido anulado y uno que no existe', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'ANULADA' });
      await expect(service.cambiarFechaPedidoCliente(9, '2026-11-02')).rejects.toBeInstanceOf(BadRequestException);
      prisma.ordenCompra.findUnique.mockResolvedValue(null);
      await expect(service.cambiarFechaPedidoCliente(9, '2026-11-02')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('setFollowUpNote', () => {
    it.each(['BORRADOR', 'CONFIRMADA', 'EN_PRODUCCION', 'CERRADA', 'ANULADA'])(
      'guarda la novedad con quién y cuándo en estado %s',
      async (estado) => {
        prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado });
        prisma.ordenCompra.update.mockResolvedValue({ id: 9 });
        await service.setFollowUpNote(9, '  Falta material: esperando suela  ', 3);
        const arg = prisma.ordenCompra.update.mock.calls[0][0];
        expect(arg.where).toEqual({ id: 9 });
        expect(arg.data).toEqual({
          followUpNote: 'Falta material: esperando suela',
          followUpNoteAt: expect.any(Date),
          followUpNoteById: 3,
        });
        // Del autor solo viaja el usuario, nunca la clave.
        expect(arg.select.followUpNoteBy).toEqual({ select: { id: true, username: true } });
      },
    );

    it('vacía, solo espacios o null la borra (también quién y cuándo)', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'EN_PRODUCCION' });
      for (const nota of ['', '   ', null]) {
        prisma.ordenCompra.update.mockClear();
        await service.setFollowUpNote(9, nota, 3);
        expect(prisma.ordenCompra.update.mock.calls[0][0].data).toEqual({
          followUpNote: null, followUpNoteAt: null, followUpNoteById: null,
        });
      }
    });

    it('rechaza más de 500 caracteres y un pedido que no existe', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'BORRADOR' });
      await expect(service.setFollowUpNote(9, 'x'.repeat(501), 3)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
      prisma.ordenCompra.findUnique.mockResolvedValue(null);
      await expect(service.setFollowUpNote(9, 'algo', 3)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('500 caracteres exactos pasan', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'CERRADA' });
      await service.setFollowUpNote(9, 'x'.repeat(500), null);
      expect(prisma.ordenCompra.update.mock.calls[0][0].data.followUpNote).toHaveLength(500);
    });
  });

  describe('cambiarVendedor', () => {
    it.each(['BORRADOR', 'CONFIRMADA', 'EN_PRODUCCION', 'CERRADA'])(
      'guarda el vendedor sin espacios sobrantes en estado %s',
      async (estado) => {
        prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado });
        prisma.ordenCompra.update.mockResolvedValue({ id: 9 });
        await service.cambiarVendedor(9, '  Carlos Rojas  ');
        expect(prisma.ordenCompra.update.mock.calls[0][0].data).toEqual({ vendedor: 'Carlos Rojas' });
      },
    );

    it('vacío o null lo borra', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'CONFIRMADA' });
      for (const v of ['', '   ', null]) {
        prisma.ordenCompra.update.mockClear();
        await service.cambiarVendedor(9, v);
        expect(prisma.ordenCompra.update.mock.calls[0][0].data).toEqual({ vendedor: null });
      }
    });

    it('un pedido anulado o inexistente no se edita', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'ANULADA' });
      await expect(service.cambiarVendedor(9, 'Ana')).rejects.toBeInstanceOf(BadRequestException);
      prisma.ordenCompra.findUnique.mockResolvedValue(null);
      await expect(service.cambiarVendedor(9, 'Ana')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
    });
  });

  describe('cambiarDestino', () => {
    const sedes = [
      { id: 9, ciudad: 'Ibagué', direccion: 'Cra 5 # 10-20', esPrincipal: true, activo: true },
      { id: 4, ciudad: 'Cali', direccion: 'Bodega Sur', esPrincipal: false, activo: true },
    ];
    beforeEach(() => {
      prisma.sedeCliente.findMany.mockResolvedValue(sedes);
      prisma.despacho.updateMany.mockResolvedValue({ count: 0 });
      prisma.ordenCompra.update.mockResolvedValue({ id: 9 });
    });

    it.each(['BORRADOR', 'CONFIRMADA', 'EN_PRODUCCION', 'CERRADA'])(
      'cambia a otra sede del cliente en estado %s',
      async (estado) => {
        prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, clienteId: 7, estado, direccionDespacho: 'Cra 5 # 10-20, Ibagué' });
        await service.cambiarDestino(9, { sedeEntregaId: 4 });
        expect(prisma.sedeCliente.findMany).toHaveBeenCalledWith({ where: { clienteId: 7 } });
        expect(prisma.ordenCompra.update.mock.calls[0][0]).toEqual(expect.objectContaining({
          where: { id: 9 },
          data: { sedeEntregaId: 4, direccionDespacho: 'Bodega Sur, Cali' },
        }));
      },
    );

    it('una dirección escrita a mano suelta la sede', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, clienteId: 7, estado: 'CERRADA', direccionDespacho: null });
      await service.cambiarDestino(9, { direccionDespacho: '  Obra calle 80, Bogotá  ' });
      expect(prisma.ordenCompra.update.mock.calls[0][0].data).toEqual({ sedeEntregaId: null, direccionDespacho: 'Obra calle 80, Bogotá' });
    });

    it('lleva la dirección nueva a los despachos con la vieja o sin dirección, no a los corregidos a mano', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, clienteId: 7, estado: 'CERRADA', direccionDespacho: 'Cra 5 # 10-20, Ibagué' });
      prisma.despacho.updateMany.mockResolvedValue({ count: 2 });
      prisma.ordenCompra.update.mockResolvedValue({ id: 9, sedeEntregaId: 4, direccionDespacho: 'Bodega Sur, Cali' });
      const r = await service.cambiarDestino(9, { sedeEntregaId: 4 });
      expect(prisma.despacho.updateMany).toHaveBeenCalledWith({
        where: {
          op: { ocId: 9 },
          OR: [{ direccionEntrega: null }, { direccionEntrega: 'Cra 5 # 10-20, Ibagué' }],
        },
        data: { direccionEntrega: 'Bodega Sur, Cali' },
      });
      expect(r.despachosActualizados).toBe(2);
    });

    it('si el pedido no tenía dirección, solo toca los despachos sin dirección', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, clienteId: 7, estado: 'CERRADA', direccionDespacho: null });
      await service.cambiarDestino(9, { sedeEntregaId: 9 });
      expect(prisma.despacho.updateMany.mock.calls[0][0].where.OR).toEqual([{ direccionEntrega: null }]);
    });

    it('rechaza una sede de otro cliente sin tocar nada', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, clienteId: 7, estado: 'CERRADA', direccionDespacho: null });
      await expect(service.cambiarDestino(9, { sedeEntregaId: 123 })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.despacho.updateMany).not.toHaveBeenCalled();
      expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
    });

    it('un pedido anulado o inexistente no se edita', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, clienteId: 7, estado: 'ANULADA' });
      await expect(service.cambiarDestino(9, { sedeEntregaId: 4 })).rejects.toBeInstanceOf(BadRequestException);
      prisma.ordenCompra.findUnique.mockResolvedValue(null);
      await expect(service.cambiarDestino(9, { sedeEntregaId: 4 })).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
    });
  });

  describe('cambiarFechaEntrega', () => {
    it('cambia la fecha en cualquier estado del pedido (también con OP)', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'EN_PRODUCCION' });
      prisma.ordenCompra.update.mockResolvedValue({ id: 9 });
      await service.cambiarFechaEntrega(9, '2026-12-05');
      expect(prisma.ordenCompra.update).toHaveBeenCalledWith({
        where: { id: 9 },
        data: { fechaEntrega: new Date('2026-12-05T00:00:00Z') },
      });
    });

    it('null la borra (vuelve al estimado)', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'CONFIRMADA' });
      await service.cambiarFechaEntrega(9, null);
      expect(prisma.ordenCompra.update).toHaveBeenCalledWith({ where: { id: 9 }, data: { fechaEntrega: null } });
    });

    it('rechaza un pedido anulado y uno que no existe', async () => {
      prisma.ordenCompra.findUnique.mockResolvedValue({ id: 9, estado: 'ANULADA' });
      await expect(service.cambiarFechaEntrega(9, '2026-12-05')).rejects.toBeInstanceOf(BadRequestException);
      prisma.ordenCompra.findUnique.mockResolvedValue(null);
      await expect(service.cambiarFechaEntrega(9, '2026-12-05')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('crear persiste la línea de producción elegida (línea por pedido)', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.linea.findFirst.mockResolvedValue({ id: 3, activo: true });
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      lineaId: 3,
      lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
    });
    expect(prisma.linea.findFirst).toHaveBeenCalledWith({ where: { id: 3, activo: true } });
    expect(prisma.ordenCompra.create.mock.calls[0][0].data.lineaId).toBe(3);
  });

  it('crear rechaza una línea de producción inexistente o inactiva', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.linea.findFirst.mockResolvedValue(null);
    await expect(
      service.crear({
        fechaPedidoCliente: '2026-11-10',
        clienteId: 7,
        lineaId: 99,
        lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sin lineaId la OC queda sin línea y no se consulta el catálogo', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
    });
    expect(prisma.linea.findFirst).not.toHaveBeenCalled();
    expect(prisma.ordenCompra.create.mock.calls[0][0].data.lineaId).toBeUndefined();
  });

  it('crear persiste el precioUnitario pactado de cada línea', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      lineas: [
        { productoConfiguradoId: 2, precioUnitario: 85000, tallas: [{ tallaId: 5, cantidad: 10 }] },
      ],
    });
    const arg = prisma.ordenCompra.create.mock.calls[0][0];
    expect(arg.data.lineas.create[0].precioUnitario).toBe(85000);
  });

  it('primer consecutivo es 1 cuando no hay OCs', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      lineas: [
        { productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] },
      ],
    });
    expect(prisma.ordenCompra.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ consecutivo: 1 }),
      }),
    );
  });

  it('crear hereda la sede principal del cliente y congela su dirección', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.ordenCompra.create.mockResolvedValue({ id: 1, consecutivo: 1 });
    prisma.sedeCliente.findMany.mockResolvedValue([
      { id: 4, ciudad: 'Cali', direccion: 'Bodega Sur', esPrincipal: false, activo: true },
      { id: 9, ciudad: 'Ibagué', direccion: 'Cra 5 # 10-20', esPrincipal: true, activo: true },
    ]);
    await service.crear({
      fechaPedidoCliente: '2026-11-10',
      clienteId: 7,
      lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
    });
    const data = prisma.ordenCompra.create.mock.calls[0][0].data;
    expect(data.sedeEntregaId).toBe(9);
    expect(data.direccionDespacho).toBe('Cra 5 # 10-20, Ibagué');
  });

  it('crear rechaza una sede que no es del cliente', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.sedeCliente.findMany.mockResolvedValue([
      { id: 9, ciudad: 'Ibagué', direccion: 'Cra 5', esPrincipal: true, activo: true },
    ]);
    await expect(
      service.crear({
        fechaPedidoCliente: '2026-11-10',
        clienteId: 7,
        sedeEntregaId: 123, // de otro cliente
        lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.ordenCompra.create).not.toHaveBeenCalled();
  });

  it('crear rechaza una sede inactiva del propio cliente', async () => {
    prisma.$queryRawUnsafe.mockResolvedValue([{ v: 1n }]);
    prisma.sedeCliente.findMany.mockResolvedValue([
      { id: 9, ciudad: 'Ibagué', direccion: 'Cra 5', esPrincipal: false, activo: false },
    ]);
    await expect(
      service.crear({
        fechaPedidoCliente: '2026-11-10',
        clienteId: 7,
        sedeEntregaId: 9,
        lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 10 }] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('confirmar lanza BadRequest con los errores de validación', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({
      id: 1,
      estado: 'BORRADOR',
      cliente: { activo: false }, // <- fuerza el error
      lineas: [
        {
          productoConfigurado: {
            referencia: { tallaMin: { valor: 34 }, tallaMax: { valor: 46 } },
          },
          tallas: [{ cantidad: 10, talla: { valor: 40 } }],
        },
      ],
    });
    await expect(service.confirmar(1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
  });

  it('confirmar pasa la OC a CONFIRMADA cuando es válida', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({
      id: 1,
      estado: 'BORRADOR',
      cliente: { activo: true },
      lineas: [
        {
          productoConfigurado: {
            referencia: { tallaMin: { valor: 34 }, tallaMax: { valor: 46 } },
          },
          tallas: [{ cantidad: 10, talla: { valor: 40 } }],
        },
      ],
    });
    prisma.ordenCompra.update.mockResolvedValue({
      id: 1,
      estado: 'CONFIRMADA',
    });
    const r = await service.confirmar(1);
    const arg = prisma.ordenCompra.update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 1 });
    expect(arg.data.estado).toBe('CONFIRMADA');
    // se sella la fecha de confirmación (arranca el reloj de demora)
    expect(arg.data.fechaConfirmacion).toBeInstanceOf(Date);
    expect(r).toMatchObject({ estado: 'CONFIRMADA' });
  });

  it('listar devuelve las OCs ordenadas por consecutivo desc', async () => {
    prisma.ordenCompra.findMany.mockResolvedValue([
      { id: 2, estado: 'BORRADOR', fechaConfirmacion: null, cliente: { estadoCartera: 'AL_DIA' } },
      { id: 1, estado: 'BORRADOR', fechaConfirmacion: null, cliente: { estadoCartera: 'AL_DIA' } },
    ]);
    const r = await service.listar();
    expect(prisma.ordenCompra.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { consecutivo: 'desc' } }),
    );
    expect(r).toHaveLength(2);
  });

  it('listar adjunta el semáforo de demora: OC confirmada vieja → ROJO', async () => {
    prisma.ordenCompra.findMany.mockResolvedValue([
      {
        id: 1,
        estado: 'CONFIRMADA',
        fechaConfirmacion: new Date('2000-01-01'),
        cliente: { estadoCartera: 'AL_DIA' },
      },
    ]);
    const r = await service.listar();
    expect(r[0].estadoDemora).toBe('ROJO');
    expect(typeof r[0].diasDemora).toBe('number');
  });

  it('listar marca "retenida por cartera" cuando el cliente está vencido', async () => {
    prisma.ordenCompra.findMany.mockResolvedValue([
      {
        id: 1,
        estado: 'CONFIRMADA',
        fechaConfirmacion: new Date('2000-01-01'),
        cliente: { estadoCartera: 'VENCIDO' },
      },
    ]);
    const r = await service.listar();
    expect(r[0].estadoDemora).toBe('RETENIDA_CARTERA');
  });

  it('listar trae el resumen de despacho de la OP en la misma consulta y no manda las tallas', async () => {
    prisma.ordenCompra.findMany.mockResolvedValue([
      {
        id: 1, estado: 'EN_PRODUCCION', fechaConfirmacion: null, cliente: { estadoCartera: 'AL_DIA' },
        ordenProduccion: {
          id: 4, consecutivo: 7, estado: 'EN_PRODUCCION', _count: { despachos: 2 },
          lineas: [{ tallas: [{ cantAmarrada: 0, cantAProducir: 20, reassignedOut: 0, dispatched: 12 }] }],
        },
      },
      { id: 2, estado: 'BORRADOR', fechaConfirmacion: null, cliente: { estadoCartera: 'AL_DIA' }, ordenProduccion: null },
    ]);
    const r: any[] = await service.listar();
    const args = prisma.ordenCompra.findMany.mock.calls.at(-1)[0];
    expect(args.include.ordenProduccion.select._count).toEqual({ select: { despachos: true } });
    expect(r[0].dispatch).toEqual({ deliveries: 2, dispatchedPairs: 12, neededPairs: 20, partial: true });
    expect(r[0].ordenProduccion).toEqual({ id: 4, consecutivo: 7, estado: 'EN_PRODUCCION' });
    expect(r[1].dispatch).toBeNull();
  });

  it('listar adjunta el resumen de pares, marcas y referencias y no manda las líneas', async () => {
    prisma.ordenCompra.findMany.mockResolvedValue([
      {
        id: 1, estado: 'CONFIRMADA', fechaConfirmacion: null, cliente: { estadoCartera: 'AL_DIA' }, ordenProduccion: null,
        lineas: [
          { productoConfigurado: { marca: { id: 3, nombre: 'Agro' }, referencia: { id: 5, codigo: '101' } }, tallas: [{ cantidad: 12 }, { cantidad: 8 }] },
        ],
      },
    ]);
    const r: any[] = await service.listar();
    const args = prisma.ordenCompra.findMany.mock.calls.at(-1)[0];
    expect(args.include.lineas.select.tallas).toEqual({ select: { cantidad: true } });
    expect(r[0].summary).toEqual({ pairs: 20, brands: [{ id: 3, nombre: 'Agro' }], references: [{ id: 5, codigo: '101' }] });
    expect(r[0].lineas).toBeUndefined();
  });

  it('obtener lanza NotFound si la OC no existe', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue(null);
    await expect(service.obtener(99)).rejects.toThrow('OC 99 no existe');
  });

  it('obtener devuelve la OC con sus relaciones', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({ id: 1, lineas: [] });
    const r = await service.obtener(1);
    expect(r).toMatchObject({ id: 1 });
  });

  it('actualizar recrea las líneas y la cabecera de una OC en BORRADOR', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({ id: 1, estado: 'BORRADOR' });
    prisma.ordenCompra.update.mockResolvedValue({ id: 1, estado: 'BORRADOR' });
    await service.actualizar(1, {
      clienteId: 7,
      observaciones: 'editada',
      lineas: [{ productoConfiguradoId: 2, precioUnitario: 90000, tallas: [{ tallaId: 5, cantidad: 12 }] }],
    });
    // borra tallas y líneas viejas antes de recrear
    expect(prisma.ordenCompraLineaTalla.deleteMany).toHaveBeenCalledWith({ where: { ocLinea: { ocId: 1 } } });
    expect(prisma.ordenCompraLinea.deleteMany).toHaveBeenCalledWith({ where: { ocId: 1 } });
    const arg = prisma.ordenCompra.update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 1 });
    expect(arg.data.observaciones).toBe('editada');
    expect(arg.data.lineas.create[0].precioUnitario).toBe(90000);
  });

  it('actualizar rechaza una OC que no está en BORRADOR', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({ id: 1, estado: 'CONFIRMADA' });
    await expect(
      service.actualizar(1, { clienteId: 7, lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 1 }] }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.ordenCompra.update).not.toHaveBeenCalled();
  });

  it('actualizar lanza NotFound si la OC no existe', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue(null);
    await expect(
      service.actualizar(99, { clienteId: 7, lineas: [{ productoConfiguradoId: 2, tallas: [{ tallaId: 5, cantidad: 1 }] }] }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('eliminar borra tallas, líneas y la OC cuando está en BORRADOR', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({ id: 1, estado: 'BORRADOR' });
    prisma.ordenCompra.delete.mockResolvedValue({ id: 1 });
    await service.eliminar(1);
    // el orden importa: primero las hojas, después el tronco
    expect(prisma.ordenCompraLineaTalla.deleteMany).toHaveBeenCalledWith({ where: { ocLinea: { ocId: 1 } } });
    expect(prisma.ordenCompraLinea.deleteMany).toHaveBeenCalledWith({ where: { ocId: 1 } });
    expect(prisma.ordenCompra.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });

  it('eliminar rechaza una OC que no está en BORRADOR', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue({ id: 1, estado: 'CONFIRMADA' });
    await expect(service.eliminar(1)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.ordenCompra.delete).not.toHaveBeenCalled();
    expect(prisma.ordenCompraLinea.deleteMany).not.toHaveBeenCalled();
  });

  it('eliminar lanza NotFound si la OC no existe', async () => {
    prisma.ordenCompra.findUnique.mockResolvedValue(null);
    await expect(service.eliminar(99)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('exportar hace UNA consulta con todos los pedidos (sin filtrar estado) y la aplana', async () => {
    prisma.ordenCompra.findMany.mockResolvedValue([
      {
        consecutivo: 1, ocCliente: null, estado: 'ANULADA', paraStock: false,
        fecha: new Date('2026-11-10T15:00:00Z'), fechaConfirmacion: null, fechaEntrega: null, fechaPedidoCliente: null,
        observaciones: null, cliente: { nit: '1', nombre: 'ACME' }, sedeEntrega: null, linea: null,
        lineas: [{
          productoConfiguradoId: 2, calidad: 'PRIMERA', precioUnitario: null,
          productoConfigurado: { codigo: 'P2', nombreComercial: 'FORTIA', referencia: { codigo: '107' }, marca: { nombre: 'FORTIA' } },
          tallas: [{ cantidad: 4, talla: { valor: 40, orden: 7 } }],
        }],
        ordenProduccion: null,
      },
    ]);
    const r = await service.exportar();
    expect(prisma.ordenCompra.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.ordenCompra.findMany.mock.calls[0][0].where).toBeUndefined();
    expect(r.pedidos).toHaveLength(1);
    expect(r.pedidos[0]).toEqual(expect.objectContaining({ estado: 'ANULADA', totalPares: 4, fechaSubida: '2026-11-10' }));
    expect(r.tallas).toHaveLength(1);
  });
});
