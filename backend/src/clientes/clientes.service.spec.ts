import { ConflictException, NotFoundException } from '@nestjs/common';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ClientesService, telefonos } from './clientes.service';
import { CrearClienteDto } from './dto/crear-cliente.dto';
import { ActualizarClienteDto } from './dto/actualizar-cliente.dto';

describe('ClientesService', () => {
  const prisma = {
    cliente: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  } as any;
  const service = new ClientesService(prisma);
  beforeEach(() => jest.clearAllMocks());

  it('crea un cliente con los datos provistos', async () => {
    prisma.cliente.findUnique.mockResolvedValue(null);
    prisma.cliente.create.mockResolvedValue({
      id: 1,
      nit: '900',
      nombre: 'ACME',
    });
    const r = await service.crear({ nit: '900', nombre: 'ACME' });
    expect(prisma.cliente.create).toHaveBeenCalledWith({
      data: {
        nit: '900',
        nombre: 'ACME',
        ciudad: undefined,
        tipoCredito: undefined,
        cupo: undefined,
      },
    });
    expect(r).toMatchObject({ id: 1, nit: '900' });
  });

  it('rechaza NIT duplicado', async () => {
    prisma.cliente.findUnique.mockResolvedValue({ id: 1, nit: '900' });
    await expect(
      service.crear({ nit: '900', nombre: 'X' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('actualiza un cliente existente', async () => {
    prisma.cliente.findUnique.mockResolvedValue({ id: 1, nit: '900' });
    prisma.cliente.update.mockResolvedValue({ id: 1, nombre: 'NUEVO' });
    const r = await service.actualizar(1, { nombre: 'NUEVO' });
    expect(prisma.cliente.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { nombre: 'NUEVO', ciudad: undefined, tipoCredito: undefined, cupo: undefined },
    });
    expect(r).toMatchObject({ nombre: 'NUEVO' });
  });

  it('lanza NotFound al actualizar un cliente inexistente', async () => {
    prisma.cliente.findUnique.mockResolvedValue(null);
    await expect(service.actualizar(99, { nombre: 'X' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('desactiva un cliente (activo:false)', async () => {
    prisma.cliente.findUnique.mockResolvedValue({ id: 1 });
    prisma.cliente.update.mockResolvedValue({ id: 1, activo: false });
    await service.desactivar(1);
    expect(prisma.cliente.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { activo: false } });
  });

  // Reactivar deshace un desactivar accidental (activo:true).
  it('reactiva (activo:true)', async () => {
    prisma.cliente.findUnique.mockResolvedValue({ id: 1, activo: false });
    prisma.cliente.update.mockResolvedValue({ id: 1, activo: true });
    const r = await service.reactivar(1);
    expect(prisma.cliente.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { activo: true },
    });
    expect(r).toMatchObject({ id: 1, activo: true });
  });

  it('lanza NotFound al reactivar uno inexistente', async () => {
    prisma.cliente.findUnique.mockResolvedValue(null);
    await expect(service.reactivar(99)).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('hasta 3 teléfonos', () => {
    it('crea con los 3 teléfonos (recortados)', async () => {
      prisma.cliente.findUnique.mockResolvedValue(null);
      prisma.cliente.create.mockResolvedValue({ id: 2 });
      await service.crear({ nit: '901', nombre: 'B', telefono: ' 3001 ', telefono2: '3002', telefono3: '6082' });
      expect(prisma.cliente.create.mock.calls[0][0].data).toMatchObject({ telefono: '3001', telefono2: '3002', telefono3: '6082' });
    });

    it('al actualizar: vacío borra (NULL) y ausente no toca', async () => {
      prisma.cliente.findUnique.mockResolvedValue({ id: 1 });
      prisma.cliente.update.mockResolvedValue({ id: 1 });
      await service.actualizar(1, { telefono2: '', telefono3: '3109998877' });
      const data = prisma.cliente.update.mock.calls[0][0].data;
      expect(data.telefono2).toBeNull();
      expect(data.telefono3).toBe('3109998877');
      expect(data.telefono).toBeUndefined();
    });

    it('telefonos() normaliza cada campo por separado', () => {
      expect(telefonos({})).toEqual({ telefono: undefined, telefono2: undefined, telefono3: undefined });
      expect(telefonos({ telefono: '  ', telefono2: 'x' })).toEqual({ telefono: null, telefono2: 'x', telefono3: undefined });
    });

    it('los DTO declaran telefono2 y telefono3 (el ValidationPipe con whitelist no los descarta)', async () => {
      const casos: [any, object][] = [
        [CrearClienteDto, { nit: '900', nombre: 'ACME', telefono2: '3002', telefono3: '' }],
        [ActualizarClienteDto, { nombre: 'ACME', telefono2: '3002', telefono3: '' }],
      ];
      for (const [Dto, body] of casos) {
        const dto = plainToInstance(Dto, body) as any;
        expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
        expect(dto.telefono2).toBe('3002');
        expect(dto.telefono3).toBe('');
      }
      const largo = plainToInstance(ActualizarClienteDto, { telefono3: '1'.repeat(41) });
      expect((await validate(largo)).map((e) => e.property)).toEqual(['telefono3']);
    });
  });
});
