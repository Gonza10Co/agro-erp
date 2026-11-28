import {
  Body,
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { esRolAcotado, esRolSoloConsulta } from '../../common/guards/acceso-por-rol';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { LineaService } from './linea.service';
import { CrearLineaDto } from './dto/crear-linea.dto';
import { ActualizarLineaDto } from './dto/actualizar-linea.dto';

@UseGuards(JwtAuthGuard)
@Controller('catalog/lineas')
export class LineaController {
  constructor(private readonly lineas: LineaService) {}

  // Solo activas por defecto (selects, BOM, wizard de OC); `?incluirInactivas=true`
  // es opt-in para la pantalla de maestros, que necesita verlas para reactivarlas.
  // Un rol acotado (JEFE_CORTE) solo recibe lo que usa su filtro por línea: nada de
  // razón social, NIT ni datos de pago. El rol de solo consulta ve la línea completa.
  @Get() async listar(
    @Req() req: any,
    @Query('incluirInactivas', new ParseBoolPipe({ optional: true }))
    incluirInactivas?: boolean,
  ) {
    const lineas = await this.lineas.listar(incluirInactivas);
    const rol = req?.user?.role;
    if (!esRolAcotado(rol) || esRolSoloConsulta(rol)) return lineas;
    return lineas.map(({ id, codigo, nombre, activo }) => ({ id, codigo, nombre, activo }));
  }
  @Get(':id') obtener(@Param('id', ParseIntPipe) id: number) {
    return this.lineas.obtener(id);
  }
  // Gestión del catálogo: solo roles internos.
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  @Post() crear(@Body() dto: CrearLineaDto) {
    return this.lineas.crear(dto);
  }
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  @Patch(':id') actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActualizarLineaDto,
  ) {
    return this.lineas.actualizar(id, dto);
  }
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  @Patch(':id/desactivar') desactivar(@Param('id', ParseIntPipe) id: number) {
    return this.lineas.desactivar(id);
  }

  // Deshace un desactivar (clic accidental); mismos roles que desactivar.
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  @Patch(':id/reactivar') reactivar(@Param('id', ParseIntPipe) id: number) {
    return this.lineas.reactivar(id);
  }
}
