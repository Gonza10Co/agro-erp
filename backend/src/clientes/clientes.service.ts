import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CrearClienteDto } from './dto/crear-cliente.dto';
import { ActualizarClienteDto } from './dto/actualizar-cliente.dto';

/**
 * Hasta 3 teléfonos (01-dic-2026). Ausente = no se toca; vacío = se borra (NULL),
 * así en la edición se puede quitar el teléfono 2 o 3 sin dejar un '' guardado.
 */
export function telefonos(dto: { telefono?: string; telefono2?: string; telefono3?: string }) {
  const limpio = (v?: string) => (v === undefined ? undefined : v.trim() || null);
  return { telefono: limpio(dto.telefono), telefono2: limpio(dto.telefono2), telefono3: limpio(dto.telefono3) };
}

@Injectable()
export class ClientesService {
  constructor(private readonly prisma: PrismaService) {}

  async crear(dto: CrearClienteDto) {
    const existe = await this.prisma.cliente.findUnique({
      where: { nit: dto.nit },
    });
    if (existe)
      throw new ConflictException(`Ya existe un cliente con NIT ${dto.nit}`);
    return this.prisma.cliente.create({
      data: {
        nit: dto.nit,
        nombre: dto.nombre,
        ciudad: dto.ciudad,
        ...telefonos(dto),
        direccion: dto.direccion,
        tipoCredito: dto.tipoCredito,
        cupo: dto.cupo,
      },
    });
  }

  listar() {
    return this.prisma.cliente.findMany({ orderBy: { nombre: 'asc' } });
  }

  // El detalle trae las sedes: son el destino de despacho del cliente.
  obtener(id: number) {
    return this.prisma.cliente.findUnique({
      where: { id },
      include: {
        sedes: {
          where: { activo: true },
          orderBy: [{ esPrincipal: 'desc' }, { nombre: 'asc' }],
        },
      },
    });
  }

  async actualizar(id: number, dto: ActualizarClienteDto) {
    await this.existeOFalla(id);
    return this.prisma.cliente.update({
      where: { id },
      data: {
        nombre: dto.nombre,
        ciudad: dto.ciudad,
        ...telefonos(dto),
        direccion: dto.direccion,
        tipoCredito: dto.tipoCredito,
        cupo: dto.cupo,
      },
    });
  }

  async desactivar(id: number) {
    await this.existeOFalla(id);
    return this.prisma.cliente.update({ where: { id }, data: { activo: false } });
  }

  async reactivar(id: number) {
    await this.existeOFalla(id);
    return this.prisma.cliente.update({ where: { id }, data: { activo: true } });
  }

  private async existeOFalla(id: number) {
    const c = await this.prisma.cliente.findUnique({ where: { id } });
    if (!c) throw new NotFoundException(`Cliente ${id} no existe`);
    return c;
  }
}
