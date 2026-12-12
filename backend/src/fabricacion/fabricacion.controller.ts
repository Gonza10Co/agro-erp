import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Celula, EstadoPar } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { FabricacionService } from './fabricacion.service';
import { AvanzarDto } from './dto/avanzar.dto';
import { NacerDto } from './dto/nacer.dto';
import { PairCorrectionDto } from './dto/pair-correction.dto';
import { ReservarEtiquetasDto } from './dto/reservar-etiquetas.dto';
import { ActivarEstacionDto } from './dto/activar-estacion.dto';
import { RegistrarConsumoDto } from './dto/registrar-consumo.dto';
import { CerrarLoteDto, MoverLoteDto } from './dto/lote-pares.dto';

@UseGuards(JwtAuthGuard)
@Controller('fabricacion')
export class FabricacionController {
  constructor(private readonly service: FabricacionService) {}

  @Post('of')
  generarOF(@Body('opId', ParseIntPipe) opId: number) {
    return this.service.generarOF(opId);
  }

  @Get('of')
  listarOF() {
    return this.service.listarOF();
  }

  @Get('of/:id')
  obtenerOF(@Param('id', ParseIntPipe) id: number) {
    return this.service.obtenerOF(id);
  }

  /** Teórico (BOM × pares) vs entregado por el almacenista. */
  @Get('of/:id/consumo')
  consumoDeOf(@Param('id', ParseIntPipe) id: number) {
    return this.service.consumoDeOf(id);
  }

  /** Registro manual de la entrega de materiales a la OF (acumulativo). */
  @Post('of/:id/consumo')
  registrarConsumo(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RegistrarConsumoDto,
    @Req() req: any,
  ) {
    return this.service.registrarConsumo(id, dto, req.user);
  }

  /** Nacen pares de la OF en su estación inicial (se imprime la etiqueta de la lengua). */
  @Post('of/:id/nacer')
  nacer(@Param('id', ParseIntPipe) id: number, @Body() dto: NacerDto) {
    return this.service.nacer(id, dto);
  }

  /**
   * Imprimir por adelantado: reserva los códigos de la lengua sin que nazca el par
   * (nace en su primer pistolazo en Preparación).
   */
  @Post('of/:id/reservar-etiquetas')
  reservarEtiquetas(@Param('id', ParseIntPipe) id: number, @Body() dto: ReservarEtiquetasDto) {
    return this.service.reservarEtiquetas(id, dto);
  }

  /** Etiquetas impresas por adelantado que no han nacido (para reimprimirlas). */
  @Get('of/:id/etiquetas-reservadas')
  etiquetasReservadas(@Param('id', ParseIntPipe) id: number) {
    return this.service.etiquetasReservadas(id);
  }

  @Post('par/:codigo/avanzar')
  avanzar(@Param('codigo') codigo: string, @Body() dto: AvanzarDto, @Req() req: any) {
    // La sesión solo importa cuando el pistolazo trae un daño (una BAJA la
    // autoriza el gerente y queda firmada con su usuario).
    return this.service.avanzar(codigo, dto, req.user);
  }

  /** Mover pares a una estación sin pistolazo, con motivo (coordinación de planta). */
  @Post('pares/mover-lote')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  moverLote(@Body() dto: MoverLoteDto, @Req() req: any) {
    return this.service.moverLote(dto, req.user.sub);
  }

  /** Cerrar sin terminar pares perdidos, con motivo (coordinación de planta). */
  @Post('pares/cerrar-lote')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  cerrarLote(@Body() dto: CerrarLoteDto, @Req() req: any) {
    return this.service.cerrarLote(dto, req.user.sub);
  }

  /** Puntos de control del recorrido (activos e inactivos). */
  @Get('estaciones')
  estaciones() {
    return this.service.estaciones();
  }

  /** Prender/apagar una estación: cambia el recorrido sin desplegar. */
  @Patch('estaciones/:codigo')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  activarEstacion(@Param('codigo') codigo: string, @Body() dto: ActivarEstacionDto) {
    return this.service.activarEstacion(codigo, dto.activa);
  }

  /** TV de planta: entradas de hoy por estación contra la meta del día. */
  @Get('hoy')
  hoy() {
    return this.service.hoy();
  }

  /** Producción de un día por estación (por defecto hoy en Bogotá), con desglose. */
  @Get('production-by-day')
  productionByDay(@Query('date') date?: string) {
    return this.service.productionByDay(date);
  }

  /** Tablero por órdenes: cuántos pares de cada OF ya pasaron por cada estación. */
  @Get('tablero-ordenes')
  tableroOrdenes() {
    return this.service.tableroOrdenes();
  }

  /** Datos del sticker de caja de los pares que vienen hacia PT (la estación los guarda por si se cae la señal). */
  @Get('box-labels')
  boxLabels() {
    return this.service.boxLabels();
  }

  /** JP, 2026-12-12: corregir la marca de pares a los que se les pegó el sticker de otro producto. */
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  @Get('pair-correction/:codigo')
  opcionesCorreccion(@Param('codigo') codigo: string) {
    return this.service.opcionesCorreccion(codigo);
  }

  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'GERENTE')
  @Post('pair-correction')
  corregirProducto(@Body() dto: PairCorrectionDto, @Req() req: any) {
    return this.service.corregirProducto(dto, req.user.sub);
  }

  @Get('par/:codigo')
  obtenerPar(@Param('codigo') codigo: string) {
    return this.service.obtenerPar(codigo);
  }

  /** El tablero en números: la planta mueve ~1.206 pares al día, no caben en una lista. */
  @Get('tablero-resumen')
  tableroResumen(@Query('ofId', new ParseIntPipe({ optional: true })) ofId?: number) {
    return this.service.tableroResumen(ofId);
  }

  /** El detalle de una columna del tablero, paginado (se pide al abrir la célula). */
  @Get('tablero')
  tablero(
    @Query('ofId', new ParseIntPipe({ optional: true })) ofId?: number,
    @Query('estacion') estacion?: string,
    @Query('estados') estados?: string,
    @Query('take', new ParseIntPipe({ optional: true })) take?: number,
    @Query('skip', new ParseIntPipe({ optional: true })) skip?: number,
  ) {
    return this.service.tablero(ofId, { estacion, estados: parsearEstados(estados), take, skip });
  }

  @Get('operarios')
  operarios(@Query('celula', new ParseEnumPipe(Celula, { optional: true })) celula?: Celula) {
    return this.service.listarOperarios(celula);
  }

  @Get('maquinas')
  maquinas(@Query('celula', new ParseEnumPipe(Celula, { optional: true })) celula?: Celula) {
    return this.service.listarMaquinas(celula);
  }
}

/** `?estados=TERMINADO,CANCELADO` → enum validado; lo desconocido se ignora. */
function parsearEstados(crudo?: string): EstadoPar[] | undefined {
  if (!crudo) return undefined;
  const validos = crudo
    .split(',')
    .map((e) => e.trim().toUpperCase())
    .filter((e): e is EstadoPar => e in EstadoPar);
  return validos.length ? validos : undefined;
}
