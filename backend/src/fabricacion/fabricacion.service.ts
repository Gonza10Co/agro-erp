import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PairCorrectionDto } from './dto/pair-correction.dto';
import { ProductoDestino, validarCorreccion } from './pair-correction-core';
import { Celula, EstadoPar, Prisma } from '@prisma/client';
import { CalidadService, Usuario } from '../calidad/calidad.service';
import { PrismaService } from '../prisma/prisma.service';
import { siguienteConsecutivo } from '../prisma/consecutivo';
import {
  estacionDeEstado,
  generarPares,
  LineaProduccion,
  EstacionDef,
  siguienteEstacion,
  esEstacionTerminal,
  estacionNacimiento,
  validarEstacion,
  esPistolazoRepetido,
  estacionesSaltadas,
  tramosDeAvance,
  DESTINO_CERRADO,
  paresPorEstacion,
  avanceHoyPorEstacion,
  inicioDelDiaBogota,
  OFFSET_BOGOTA_HORAS,
  conNombreDeEstacion,
  normalizarCodigoPar,
  horaDelEscaneo,
} from './fabricacion-core';
import { bogotaDate, bogotaDayRange, productionByDay } from './production-by-day-core';
import { diasHabilesDelMes, metaDiaria } from '../reportes/calendario-habil';
import { AvanzarDto } from './dto/avanzar.dto';
import { CerrarLoteDto, MoverLoteDto } from './dto/lote-pares.dto';
import { NacerDto } from './dto/nacer.dto';
import { ReservarEtiquetasDto } from './dto/reservar-etiquetas.dto';
import { RegistrarConsumoDto } from './dto/registrar-consumo.dto';
import {
  consolidarConsumo,
  repartirDescargaDeReserva,
  LineaReservaMin,
} from './consumo-of-core';
import { BomLoaderService } from '../catalog/bom/bom-loader.service';
import { resolverBom } from '../catalog/bom/bom-resolver';
import { EntradaResolucion } from '../catalog/bom/bom-resolver.types';
import { pendingOf } from '../pedidos/op/op-need';

type DecimalLike = { toNumber(): number } | number | null | undefined;
const num = (d: DecimalLike): number =>
  d == null ? 0 : typeof d === 'number' ? d : d.toNumber();

/** Columna del tablero para los pares que no están en ninguna estación activa. */
export const OTRAS_ESTACIONES = 'OTROS';
/** Columna del tablero para lo programado que todavía no nació: sus piezas están en corte. */
export const CORTE_PENDIENTE = 'CORTE_PENDIENTE';

/** Hora real e id del pistolazo (modo sin internet); vacío = como siempre. */
type SelloEscaneo = { timestamp?: Date; clientScanId?: string };

@Injectable()
export class FabricacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bomLoader: BomLoaderService,
    private readonly calidad: CalidadService,
  ) {}

  /** Envoltorio espiable del resolver puro de Demo 2 (igual que en compras). */
  protected resolver(entrada: EntradaResolucion) {
    return resolverBom(entrada);
  }

  async generarOF(opId: number) {
    const op = await this.prisma.ordenProduccion.findUnique({
      where: { id: opId },
      include: {
        // La línea del PEDIDO (heredada de la OC) define el punto de arranque del
        // par; la de la marca queda solo como fallback histórico.
        linea: true,
        lineas: {
          include: {
            tallas: true,
            productoConfigurado: { include: { marca: { include: { linea: true } } } },
          },
        },
        ordenesFabricacion: true,
      },
    });
    if (!op) throw new NotFoundException(`OP ${opId} no existe`);
    if (op.ordenesFabricacion.length > 0)
      throw new ConflictException('La OP ya tiene una OF');

    const lineas: LineaProduccion[] = op.lineas.flatMap((l: any) =>
      l.tallas
        .filter((t: any) => t.cantAProducir > 0)
        .map((t: any) => ({
          productoConfiguradoId: l.productoConfiguradoId,
          tallaId: t.tallaId,
          cantAProducir: t.cantAProducir,
          // Línea por pedido: la de la OP manda; marca = fallback; sin línea → CORTE.
          celulaInicial:
            op.linea?.celulaInicial ??
            l.productoConfigurado?.marca?.linea?.celulaInicial ??
            'CORTE',
          // Punto de conversión lote→par. Hoy nadie lo tiene puesto, así que el
          // par sigue entrando a guarnición por AREA; el día que la planta
          // decida dónde se pega la etiqueta, se llena el campo y no el código.
          subPasoInicial:
            op.linea?.subPasoInicial ??
            l.productoConfigurado?.marca?.linea?.subPasoInicial ??
            null,
          lineaId: op.lineaId ?? l.productoConfigurado?.marca?.lineaId ?? null,
        })),
    );
    if (lineas.length === 0)
      throw new BadRequestException('La OP no tiene producción pendiente');

    // La OF nace VACÍA. Hasta el 2026-09-09 acá se creaban todos los pares de
    // una vez, naciendo en CORTE, donde el par no existe (Gabriel, 04-ago). Ahora
    // cada par nace cuando se le imprime la etiqueta en Preparación (`nacer`),
    // y la OF solo lleva lo programado (las tallas de la OP).
    const programados = lineas.reduce((acc, l) => acc + l.cantAProducir, 0);
    return this.prisma.$transaction(async (tx) => {
      const consecutivo = await siguienteConsecutivo(tx, 'of');
      const of = await tx.ordenFabricacion.create({ data: { consecutivo, opId } });
      return { id: of.id, consecutivo, opId, totalPares: 0, programados };
    });
  }

  /** Las estaciones (puntos de control) en el orden del recorrido, activas o no. */
  estaciones(): Promise<EstacionDef[]> {
    return this.prisma.estacion.findMany({ orderBy: { orden: 'asc' } });
  }

  /** Prender o apagar una estación. PT no se apaga: es donde termina el par. */
  async activarEstacion(codigo: string, activa: boolean) {
    const est = await this.prisma.estacion.findUnique({ where: { codigo } });
    if (!est) throw new NotFoundException(`Estación ${codigo} no existe`);
    if (est.celula === 'PT' && !activa)
      throw new BadRequestException('Producto terminado no se puede apagar: ahí termina el par');
    return this.prisma.estacion.update({ where: { codigo }, data: { activa } });
  }

  /**
   * Lo que hace falta para que nazca (o se reserve) un par de una OF: la OF viva,
   * la línea del programa y la talla, la línea de producción y la estación donde
   * nace. Lo comparten `nacer`, `reservarEtiquetas` y el pistolazo de una etiqueta
   * impresa por adelantado, para que las tres validen igual.
   */
  private async contextoNacimiento(ofId: number, productoConfiguradoId: number, tallaId: number) {
    const of = await this.prisma.ordenFabricacion.findUnique({
      where: { id: ofId },
      include: {
        op: {
          include: {
            linea: true,
            lineas: {
              include: {
                tallas: { include: { talla: true } },
                productoConfigurado: { include: { marca: { include: { linea: true } } } },
              },
            },
          },
        },
      },
    });
    if (!of) throw new NotFoundException(`OF ${ofId} no existe`);
    if (of.estado === 'ANULADA' || of.estado === 'TERMINADA')
      throw new ConflictException(`La OF está ${of.estado.toLowerCase()}: no nacen más pares`);

    const linea: any = of.op.lineas.find(
      (l: any) => l.productoConfiguradoId === productoConfiguradoId,
    );
    if (!linea) throw new BadRequestException('La OF no fabrica ese producto');
    const talla: any = linea.tallas.find((t: any) => t.tallaId === tallaId);
    if (!talla || talla.cantAProducir <= 0)
      throw new BadRequestException('La OF no programa esa talla');

    const celulaInicial: Celula =
      of.op.linea?.celulaInicial ??
      linea.productoConfigurado?.marca?.linea?.celulaInicial ??
      'CORTE';
    const lineaId: number | null =
      of.op.lineaId ?? linea.productoConfigurado?.marca?.lineaId ?? null;
    const estaciones = await this.estaciones();
    const nac = estacionNacimiento(celulaInicial, estaciones);
    if (!nac) throw new BadRequestException('No hay ninguna estación activa donde nazca el par');
    return { of, talla, lineaId, nac };
  }

  /**
   * Dentro de la tx (con la OF bloqueada): valida el tope de la talla y devuelve
   * desde qué número sigue la secuencia. El tope cuenta los nacidos MÁS las
   * etiquetas reservadas que no han nacido; la secuencia cuenta pares y TODAS las
   * reservas pendientes (anuladas incluidas: su número ya está impreso), así un
   * par y una reserva nunca comparten código. Las reposiciones llevan sufijo
   * (-R1), así que no ocupan número.
   */
  private async cupoYSecuencia(
    tx: Prisma.TransactionClient,
    ofId: number,
    productoConfiguradoId: number,
    tallaId: number,
    cantidad: number,
    talla: { cantAProducir: number; talla?: { valor: number } | null },
  ): Promise<number> {
    await tx.$queryRaw`SELECT id FROM "OrdenFabricacion" WHERE id = ${ofId} FOR UPDATE`;
    const [nacidos, reservados, paresSeq, reservasSeq] = await Promise.all([
      tx.par.count({
        where: { ofId, productoConfiguradoId, tallaId, reponeAParId: null, estado: { not: 'CANCELADO' } },
      }),
      tx.etiquetaReservada.count({
        where: { ofId, productoConfiguradoId, tallaId, parId: null, anulada: false },
      }),
      tx.par.count({ where: { ofId, reponeAParId: null } }),
      tx.etiquetaReservada.count({ where: { ofId, parId: null } }),
    ]);
    const ocupados = nacidos + reservados;
    if (ocupados + cantidad > talla.cantAProducir) {
      const detalle = reservados > 0 ? ` (${nacidos} nacidos + ${reservados} con etiqueta impresa)` : '';
      throw new ConflictException(
        `La talla ${talla.talla?.valor ?? tallaId} ya tiene ${ocupados} de ${talla.cantAProducir} pares programados${detalle}; caben ${Math.max(talla.cantAProducir - ocupados, 0)}`,
      );
    }
    return paresSeq + reservasSeq;
  }

  /**
   * Crea los pares en la estación de nacimiento con su evento de entrada (la TV
   * lo cuenta) y pone la OF EN_PROCESO. Es el corazón de `nacer` y del nacimiento
   * de una etiqueta impresa por adelantado: los códigos ya vienen decididos.
   */
  private async crearParesNacidos(
    tx: Prisma.TransactionClient,
    of: { id: number; estado: string },
    pares: { codigo: string; productoConfiguradoId: number; tallaId: number; lineaId: number | null }[],
    nac: EstacionDef,
    operarioId: number,
    maquinaId: number | null | undefined,
    sello: SelloEscaneo = {},
  ) {
    await tx.par.createMany({
      data: pares.map((p) => ({
        ofId: of.id,
        codigo: p.codigo,
        productoConfiguradoId: p.productoConfiguradoId,
        tallaId: p.tallaId,
        celulaActual: nac.celula,
        subPasoActual: nac.subPaso,
        subPasoInyeccion: nac.subPasoInyeccion,
        lineaId: p.lineaId,
      })),
    });
    const nuevos = await tx.par.findMany({
      where: { codigo: { in: pares.map((p) => p.codigo) } },
      orderBy: { codigo: 'asc' },
      select: {
        id: true,
        codigo: true,
        celulaActual: true,
        estado: true,
        talla: { select: { valor: true } },
        productoConfigurado: {
          select: {
            codigo: true,
            nombreComercial: true,
            referencia: { select: { codigo: true, nombreInterno: true } },
            marca: { select: { nombre: true } },
          },
        },
        linea: { select: { codigo: true, nombre: true } },
      },
    });
    // El nacimiento es un evento de entrada a la estación inicial: la TV lo cuenta.
    await tx.eventoTrazabilidad.createMany({
      data: nuevos.map((n) => ({
        parId: n.id,
        celula: nac.celula,
        subPaso: nac.subPaso,
        subPasoInyeccion: nac.subPasoInyeccion,
        estacionDestino: nac.codigo,
        celulaDestino: nac.celula,
        operarioId,
        maquinaId: maquinaId ?? null,
        ...sello,
      })),
    });
    if (of.estado === 'ABIERTA')
      await tx.ordenFabricacion.update({ where: { id: of.id }, data: { estado: 'EN_PROCESO' } });
    return nuevos;
  }

  /**
   * Nace una tanda de pares de la OF en su estación inicial (Preparación para
   * Basarili: se imprime la etiqueta y se pega en la lengua). Devuelve los pares
   * con lo que va en la etiqueta. Es el primer pistolazo: "de no existir a existir".
   */
  async nacer(ofId: number, dto: NacerDto) {
    const cantidad = dto.cantidad ?? 1;
    const { of, talla, lineaId, nac } = await this.contextoNacimiento(
      ofId,
      dto.productoConfiguradoId,
      dto.tallaId,
    );

    const creados = await this.prisma.$transaction(async (tx) => {
      // Dos celulares imprimiendo a la vez sobre la misma OF no se pisan la numeración.
      const seqBase = await this.cupoYSecuencia(tx, ofId, dto.productoConfiguradoId, dto.tallaId, cantidad, talla);
      const pares = generarPares(
        of.consecutivo,
        [{
          productoConfiguradoId: dto.productoConfiguradoId,
          tallaId: dto.tallaId,
          cantAProducir: cantidad,
          celulaInicial: nac.celula,
          subPasoInicial: nac.subPaso,
          lineaId,
        }],
        seqBase,
      );
      return this.crearParesNacidos(tx, of, pares, nac, dto.operarioId, dto.maquinaId);
    });

    const hoy = await this.hoyEnEstacion(nac.codigo);
    return {
      estacion: nac,
      hoy,
      pares: creados.map((n: any) => datosEtiqueta(n, of.consecutivo)),
    };
  }

  /**
   * Imprimir por adelantado (2026-10-05): la planta imprime y corta las etiquetas
   * mientras las botas siguen en corte. Se reservan los códigos (misma secuencia
   * que los pares) pero NO nace nada: ni pares, ni eventos, ni TV. Cada par nace
   * en el pistolazo de su etiqueta en Preparación.
   */
  async reservarEtiquetas(ofId: number, dto: ReservarEtiquetasDto) {
    const { of, talla } = await this.contextoNacimiento(ofId, dto.productoConfiguradoId, dto.tallaId);
    const reservas = await this.prisma.$transaction(async (tx) => {
      const seqBase = await this.cupoYSecuencia(tx, ofId, dto.productoConfiguradoId, dto.tallaId, dto.cantidad, talla);
      const codigos = generarPares(
        of.consecutivo,
        [{ productoConfiguradoId: dto.productoConfiguradoId, tallaId: dto.tallaId, cantAProducir: dto.cantidad }],
        seqBase,
      ).map((p) => p.codigo);
      await tx.etiquetaReservada.createMany({
        data: codigos.map((codigo) => ({
          codigo,
          ofId,
          productoConfiguradoId: dto.productoConfiguradoId,
          tallaId: dto.tallaId,
        })),
      });
      return tx.etiquetaReservada.findMany({
        where: { codigo: { in: codigos } },
        orderBy: { codigo: 'asc' },
        select: SELECT_ETIQUETA_RESERVADA,
      });
    });
    return { etiquetas: reservas.map((r: any) => datosEtiquetaReservada(r, of.consecutivo, of.op)) };
  }

  /** Las etiquetas impresas por adelantado que no han nacido: para reimprimirlas. */
  async etiquetasReservadas(ofId: number) {
    const of = await this.prisma.ordenFabricacion.findUnique({
      where: { id: ofId },
      select: { consecutivo: true, op: { select: { linea: { select: { codigo: true, nombre: true } } } } },
    });
    if (!of) throw new NotFoundException(`OF ${ofId} no existe`);
    const reservas = await this.prisma.etiquetaReservada.findMany({
      where: { ofId, parId: null, anulada: false },
      orderBy: { codigo: 'asc' },
      select: SELECT_ETIQUETA_RESERVADA,
    });
    return { etiquetas: reservas.map((r: any) => datosEtiquetaReservada(r, of.consecutivo, of.op)) };
  }

  /**
   * El pistolazo de una etiqueta impresa por adelantado: si es en la estación de
   * nacimiento, el par NACE ahora (hora real, operario y máquina del escaneo);
   * en cualquier otra estación se rechaza, porque el par todavía no existe.
   */
  private async nacerDesdeReserva(
    reserva: { id: number; codigo: string; ofId: number; productoConfiguradoId: number; tallaId: number; parId: number | null; anulada: boolean },
    dto: AvanzarDto,
    sello: SelloEscaneo = {},
  ) {
    if (reserva.anulada) throw new ConflictException(`La etiqueta ${reserva.codigo} fue anulada: no se usa`);
    const { of, lineaId, nac } = await this.contextoNacimiento(
      reserva.ofId,
      reserva.productoConfiguradoId,
      reserva.tallaId,
    );
    if (dto.estacion !== nac.codigo)
      throw new ConflictException(
        `Este código todavía no ha nacido: se escanea primero en ${nac.nombre}`,
      );
    if (dto.tipoDanoId != null)
      throw new BadRequestException(
        'Este par apenas va a nacer: escanéalo normal y reporta el daño en la siguiente estación',
      );

    let par: any;
    try {
      par = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "OrdenFabricacion" WHERE id = ${reserva.ofId} FOR UPDATE`;
        // Dos pistolazos seguidos de la misma etiqueta: el segundo ya la encuentra nacida.
        const vigente = await tx.etiquetaReservada.findUnique({ where: { id: reserva.id } });
        if (!vigente || vigente.parId != null || vigente.anulada)
          throw new ConflictException(`El par ${reserva.codigo} ya nació`);
        const [nuevo] = await this.crearParesNacidos(
          tx,
          of,
          [{ codigo: reserva.codigo, productoConfiguradoId: reserva.productoConfiguradoId, tallaId: reserva.tallaId, lineaId }],
          nac,
          dto.operarioId,
          dto.maquinaId,
          sello,
        );
        await tx.etiquetaReservada.update({ where: { id: reserva.id }, data: { parId: nuevo.id } });
        return nuevo;
      });
    } catch (e: unknown) {
      if ((e as { code?: string })?.code === 'P2003')
        throw new BadRequestException('Operario o máquina inexistente');
      throw e;
    }
    const hoy = await this.hoyEnEstacion(nac.codigo);
    return {
      id: par.id,
      codigo: par.codigo,
      celulaActual: par.celulaActual,
      estado: par.estado,
      avance: {
        estacion: nac.codigo,
        nombre: nac.nombre,
        terminado: false,
        hoy,
        calidad: 'PRIMERA' as const,
        incidencia: null,
        parReposicion: null,
        nacio: true,
      },
    };
  }

  /** Cuántos pares entraron hoy (día de Bogotá) a una estación. */
  private hoyEnEstacion(codigo: string): Promise<number> {
    return this.prisma.eventoTrazabilidad.count({
      where: { estacionDestino: codigo, timestamp: { gte: inicioDelDiaBogota(new Date()) } },
    });
  }

  async avanzar(codigoLeido: string, dto: AvanzarDto, user?: Usuario) {
    const codigo = normalizarCodigoPar(codigoLeido);
    // Modo sin internet: la cola de la tablet reintenta con el mismo id. Si ya
    // quedó (la petición original sí llegó), se responde lo registrado y nada más.
    if (dto.clientScanId) {
      const previo = await this.respuestaDeEscaneoPrevio(dto.clientScanId);
      if (previo) return previo;
    }
    let hora: Date | undefined;
    try {
      hora = horaDelEscaneo(dto.scannedAt, new Date());
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const sello: SelloEscaneo = {
      ...(hora ? { timestamp: hora } : {}),
      ...(dto.clientScanId ? { clientScanId: dto.clientScanId } : {}),
    };
    try {
      return await this.registrarAvance(codigo, dto, user, sello);
    } catch (e: unknown) {
      // Dos envíos del mismo pistolazo a la vez: el segundo choca con el índice
      // único y responde lo que dejó el primero.
      if (dto.clientScanId && (e as { code?: string })?.code === 'P2002') {
        const previo = await this.respuestaDeEscaneoPrevio(dto.clientScanId);
        if (previo) return previo;
      }
      throw e;
    }
  }

  /**
   * Lo que ya quedó registrado con ese id de pistolazo, con la misma forma que
   * la respuesta de un avance (`repetido: true`). null si nunca llegó.
   */
  private async respuestaDeEscaneoPrevio(clientScanId: string) {
    const ev = await this.prisma.eventoTrazabilidad.findUnique({
      where: { clientScanId },
      include: { par: { select: { id: true, codigo: true, celulaActual: true, estado: true, calidad: true } } },
    });
    if (!ev) return null;
    const estacionCodigo = ev.estacionDestino ?? 'PT';
    const [estaciones, anteriores, hoy] = await Promise.all([
      this.estaciones(),
      this.prisma.eventoTrazabilidad.count({ where: { parId: ev.parId, id: { lt: ev.id } } }),
      this.hoyEnEstacion(estacionCodigo),
    ]);
    const est = estaciones.find((x) => x.codigo === estacionCodigo) ?? null;
    return {
      id: ev.par.id,
      codigo: ev.par.codigo,
      celulaActual: ev.par.celulaActual,
      estado: ev.par.estado,
      avance: {
        estacion: estacionCodigo,
        nombre: est?.nombre ?? 'Producto terminado',
        terminado: esEstacionTerminal(est) && ev.par.estado === 'TERMINADO',
        hoy,
        calidad: ev.par.calidad,
        incidencia: null,
        parReposicion: null,
        saltadas: [],
        ...(anteriores === 0 ? { nacio: true } : {}),
        repetido: true,
      },
    };
  }

  private async registrarAvance(codigo: string, dto: AvanzarDto, user: Usuario | undefined, sello: SelloEscaneo) {
    const par = await this.prisma.par.findUnique({
      where: { codigo },
      // La línea decide dónde nace la reposición de una segunda (Feroz → Montaje).
      include: {
        of: true,
        linea: true,
        productoConfigurado: { include: { marca: { include: { linea: true } } } },
      },
    });
    if (!par) {
      // ¿Es una etiqueta impresa por adelantado? Nace en este pistolazo.
      const reserva = await this.prisma.etiquetaReservada.findUnique({ where: { codigo } });
      if (reserva) return this.nacerDesdeReserva(reserva, dto, sello);
      throw new NotFoundException(`Par ${codigo} no existe`);
    }
    if (par.estado !== 'EN_PROCESO') {
      const message =
        {
          TERMINADO: 'El par ya está terminado',
          CANCELADO: 'El par está cancelado (OP anulada)',
          DADO_DE_BAJA: 'El par fue dado de baja',
        }[par.estado] ?? 'El par no está en proceso';
      // Volver a escanear un par ya terminado es un doble pistolazo, no un error (amarillo).
      if (par.estado === 'TERMINADO' && dto.estacion) {
        throw new ConflictException({ statusCode: 409, error: 'Conflict', message, motivo: 'REPETIDO' });
      }
      throw new ConflictException(message);
    }

    const celulaActual = par.celulaActual;
    const estado = {
      celula: par.celulaActual,
      subPaso: par.subPasoActual,
      subPasoInyeccion: par.subPasoInyeccion,
    };
    // La siguiente estación ACTIVA decide a dónde va el par; el operario no elige
    // nada. Si el dispositivo declara su estación, el par entra ahí: si se saltó
    // alguna, quedan eventos inferidos (el piloto de octubre perdió el rastro porque
    // un pistolazo olvidado trababa el par en todas las estaciones siguientes).
    const estaciones = await this.estaciones();
    if (dto.estacion) {
      const rechazo = validarEstacion(estado, dto.estacion, estaciones);
      if (rechazo) {
        // `motivo` deja a la pantalla distinguir el doble pistolazo (amarillo) del error real (rojo).
        const motivo = esPistolazoRepetido(estado, dto.estacion, estaciones) ? 'REPETIDO' : 'ESTACION_INVALIDA';
        throw new ConflictException({ statusCode: 409, error: 'Conflict', message: rechazo, motivo });
      }
    }
    const next = dto.estacion
      ? estaciones.find((x) => x.codigo === dto.estacion)!
      : siguienteEstacion(estado, estaciones);
    const saltadas = next ? estacionesSaltadas(estado, next, estaciones) : [];
    const tramos = next ? tramosDeAvance(estado, next, estaciones) : [];
    // Entrar a Producto terminado ES terminar (5º pistolazo: carga la bodega).
    const terminar = esEstacionTerminal(next);
    const destino = {
      estacionDestino: next?.codigo ?? 'PT',
      celulaDestino: (next?.celula ?? 'PT') as Celula,
    };

    // "Algo pasó con este par": el escaneo trae el daño tipificado y la clase del
    // tipo decide el destino. BAJA: el par no entra, muere acá y nace su
    // reposición. SEGUNDA: entra con el grado sellado (en PT carga el saldo de
    // segundas, no el de primeras). REPROCESO: entra y queda el registro.
    const tipo = dto.tipoDanoId != null ? await this.calidad.obtenerTipo(dto.tipoDanoId) : null;
    // Quién firma: la sesión del celular o quien puso su clave (calidad / gerente).
    let autorizador: Usuario | null = null;
    if (tipo) {
      autorizador = await this.calidad.resolverAutorizador(user ?? { sub: 0, role: '' }, dto.autorizacion);
      this.calidad.exigirFirma(tipo.clase, dto.descripcion, autorizador.role);
      if (tipo.clase === 'BAJA') return this.darDeBajaEnEstacion(par, dto, user!, destino);
    }
    const calidad = tipo?.clase === 'SEGUNDA' ? 'SEGUNDA' : par.calidad;

    // La bodega destino es configuración global (no cambia durante la tx):
    // se resuelve fuera de la transacción para no alargarla.
    let bodegaPT: { id: number } | null = null;
    if (terminar) {
      bodegaPT = await this.prisma.bodega.findFirst({
        where: { tipo: 'PROPIA', activo: true },
        orderBy: { prioridad: 'asc' },
      });
      if (!bodegaPT)
        throw new BadRequestException('No hay bodega PROPIA configurada');
    }

    let resultado: any;
    let incidencia: { tipoDano: { codigo: string; nombre: string; clase: string } } | null = null;
    let parReposicion: { codigo: string; celulaActual: Celula } | null = null;
    try {
      resultado = await this.prisma.$transaction(async (tx) => {
        // Las estaciones saltadas quedan marcadas: nadie hizo ese pistolazo.
        for (const t of tramos.filter((x) => x.inferido)) {
          await tx.eventoTrazabilidad.create({
            data: {
              parId: par.id,
              celula: t.desde.celula,
              subPaso: t.desde.subPaso,
              subPasoInyeccion: t.desde.subPasoInyeccion ?? null,
              estacionDestino: t.hacia.codigo,
              celulaDestino: t.hacia.celula,
              inferido: true,
              // Los saltos quedan con la hora del pistolazo que los destapó.
              ...(sello.timestamp ? { timestamp: sello.timestamp } : {}),
            },
          });
        }
        const ultimo = tramos[tramos.length - 1]?.desde;
        await tx.eventoTrazabilidad.create({
          data: {
            parId: par.id,
            celula: ultimo?.celula ?? celulaActual,
            subPaso: ultimo ? ultimo.subPaso : par.subPasoActual,
            subPasoInyeccion: ultimo ? (ultimo.subPasoInyeccion ?? null) : par.subPasoInyeccion,
            ...destino,
            operarioId: dto.operarioId,
            maquinaId: dto.maquinaId ?? null,
            ...sello,
          },
        });

        // El daño se detecta en la estación a la que ENTRA el par (es su operario
        // quien lo ve); la célula causante viaja en el tipo, puede ser otra.
        if (tipo?.clase === 'SEGUNDA') {
          // La segunda sigue (se vende como segunda) y el pedido se completa con
          // una reposición que nace en Preparación (JP, 2026-09-11).
          const marca = (par as any).productoConfigurado?.marca;
          const celulaInicial: Celula =
            (par as any).linea?.celulaInicial ?? marca?.linea?.celulaInicial ?? 'CORTE';
          const r = await this.calidad.marcarSegundaEn(
            tx,
            par,
            {
              tipoDanoId: tipo.id,
              celulaDeteccion: destino.celulaDestino,
              operarioId: dto.operarioId,
              descripcion: dto.descripcion,
              autorizadoPorId: autorizador!.sub,
            },
            celulaInicial,
            par.lineaId ?? marca?.lineaId ?? null,
            estaciones,
          );
          incidencia = r.incidencia;
          parReposicion = { codigo: r.parReposicion.codigo, celulaActual: r.parReposicion.celulaActual };
        } else if (tipo) {
          incidencia = await this.calidad.registrarIncidencia(tx, {
            parId: par.id,
            tipoDanoId: tipo.id,
            celulaDeteccion: destino.celulaDestino,
            operarioId: dto.operarioId,
            descripcion: dto.descripcion,
          });
        }

        // El primer escaneo de cualquier par activa la OF, sin importar en qué
        // célula arranque (la línea Feroz entra en INYECCION, no en CORTE).
        if (par.of?.estado === 'ABIERTA') {
          await tx.ordenFabricacion.update({
            where: { id: par.of.id },
            data: { estado: 'EN_PROCESO' },
          });
        }

        if (terminar) {
          return this.terminarEnTx(tx, par, calidad, bodegaPT!.id);
        }

        // Avance normal a la siguiente estación (la activación de la OF ya se
        // resolvió arriba, en el primer escaneo).
        return tx.par.update({
          where: { id: par.id },
          data: {
            celulaActual: next!.celula,
            subPasoActual: next!.subPaso,
            subPasoInyeccion: next!.subPasoInyeccion ?? null,
          },
        });
      });
    } catch (e: unknown) {
      // FK inválida del escaneo → 400 con el campo concreto; cualquier otra
      // violación (p.ej. parId) se relanza para no enmascarar bugs reales.
      if ((e as { code?: string })?.code === 'P2003') {
        const campo = String(
          (e as { meta?: { field_name?: unknown } })?.meta?.field_name ?? '',
        );
        if (/operario/i.test(campo))
          throw new BadRequestException('Operario inexistente');
        if (/maquina/i.test(campo))
          throw new BadRequestException('Máquina inexistente');
        // Sin field_name (depende del driver) asumimos el caso típico del escaneo.
        if (campo === '')
          throw new BadRequestException('Operario o máquina inexistente');
      }
      throw e;
    }
    // Lo que ve el operario después del pistolazo: a dónde entró y cuántos van hoy.
    const hoy = await this.hoyEnEstacion(destino.estacionDestino);
    return {
      ...resultado,
      avance: {
        estacion: destino.estacionDestino,
        nombre: next?.nombre ?? 'Producto terminado',
        terminado: terminar,
        hoy,
        calidad,
        incidencia: this.resumenIncidencia(incidencia),
        parReposicion,
        saltadas: saltadas.map((x) => ({ codigo: x.codigo, nombre: x.nombre })),
      },
    };
  }

  /** Producto terminado: el par queda en bodega, en el kardex y reservado para su OP. */
  private async terminarEnTx(tx: any, par: any, calidad: 'PRIMERA' | 'SEGUNDA', bodegaId: number) {
    // Producto terminado: terminar el par y sumar a InventarioPT.
    const updated = await tx.par.update({
      where: { id: par.id },
      data: { estado: 'TERMINADO', celulaActual: 'PT', subPasoActual: null, subPasoInyeccion: null },
    });
    // El grado viaja del par al stock: una segunda no engorda el saldo de
    // primeras (son saldos distintos bajo la misma llave + calidad).
    const inv = await tx.inventarioPT.upsert({
      where: {
        productoConfiguradoId_tallaId_bodegaId_calidad: {
          productoConfiguradoId: par.productoConfiguradoId,
          tallaId: par.tallaId,
          bodegaId: bodegaId,
          calidad,
        },
      },
      create: {
        productoConfiguradoId: par.productoConfiguradoId,
        tallaId: par.tallaId,
        bodegaId: bodegaId,
        calidad,
        cantDisponible: 1,
      },
      update: { cantDisponible: { increment: 1 } },
    });
    // Kardex: cada par terminado es una ENTRADA de PT trazable al par.
    // La línea del par se sella en el movimiento (kardex PT por línea).
    await tx.movimientoInventario.create({
      data: {
        tipo: 'ENTRADA',
        motivo: 'PRODUCCION',
        inventarioPTId: inv.id,
        cantidad: 1,
        referencia: par.codigo,
        lineaId: par.lineaId ?? null,
      },
    });
    // Cierre del ciclo: el par que termina queda reservado para el pedido
    // que lo mandó a fabricar. Sin esto la OP nunca llega a despacharse:
    // el despacho sale de las reservas y el stock quedaría suelto en bodega.
    await this.reservarParaSuOP(tx, par, inv.id, calidad);
    // El par ya fue marcado TERMINADO en esta misma tx, así que
    // este count no lo incluye (cuenta solo los que aún siguen en proceso).
    const restantes = await tx.par.count({
      where: { ofId: par.ofId, estado: 'EN_PROCESO' },
    });
    // Sin pares en proceso no basta: la OF nace vacía y sus pares nacen por tandas, así
    // que puede quedarse sin nada en proceso con la mayoría de lo programado por nacer.
    if (restantes === 0 && (await this.faltanPorNacer(tx, par)) === 0)
      // Condición sobre el estado para no pisar una OF que otra tx
      // acaba de ANULAR (anulación de OP concurrente al último escaneo).
      await tx.ordenFabricacion.updateMany({
        where: { id: par.ofId, estado: { not: 'ANULADA' } },
        data: { estado: 'TERMINADA' },
      });
    return updated;
  }

  /** Lo programado que no ha nacido. Cuenta igual que el cupo de `cupoYSecuencia`. */
  private async faltanPorNacer(tx: any, par: { ofId: number; of?: { opId?: number } | null }) {
    const opId = par.of?.opId;
    if (!opId) return 0;
    const programado = await tx.ordenProduccionLineaTalla.aggregate({
      where: { opLinea: { opId } },
      _sum: { cantAProducir: true },
    });
    const nacidos = await tx.par.count({
      where: { ofId: par.ofId, reponeAParId: null, estado: { not: 'CANCELADO' } },
    });
    return Math.max((programado._sum.cantAProducir ?? 0) - nacidos, 0);
  }

  private async bodegaDeTerminados() {
    const bodega = await this.prisma.bodega.findFirst({
      where: { tipo: 'PROPIA', activo: true },
      orderBy: { prioridad: 'asc' },
    });
    if (!bodega) throw new BadRequestException('No hay bodega PROPIA configurada');
    return bodega;
  }

  /**
   * La coordinadora mueve varios pares a una estación sin pistolazo: pares que
   * pasaron y nadie escaneó. Todos los eventos quedan inferidos, con el motivo y
   * quién lo hizo. Cada par va en su transacción: uno rechazado no frena a los demás.
   */
  async moverLote(dto: MoverLoteDto, usuarioId: number) {
    const estaciones = await this.estaciones();
    const objetivo = estaciones.find((x) => x.codigo === dto.estacion);
    if (!objetivo || !objetivo.activa)
      throw new BadRequestException(`La estación "${dto.estacion}" no existe o está apagada`);
    const terminar = esEstacionTerminal(objetivo);
    const bodegaPT = terminar ? await this.bodegaDeTerminados() : null;
    const motivo = dto.motivo.trim();
    const codigos = [...new Set(dto.codigos.map(normalizarCodigoPar))];
    const pares = await this.prisma.par.findMany({ where: { codigo: { in: codigos } }, include: { of: true } });
    const porCodigo = new Map(pares.map((p: any) => [p.codigo, p]));
    const movidos: string[] = [];
    const rechazados: { codigo: string; motivo: string }[] = [];
    for (const codigo of codigos) {
      const par: any = porCodigo.get(codigo);
      if (!par) {
        rechazados.push({ codigo, motivo: 'No existe' });
        continue;
      }
      if (par.estado !== 'EN_PROCESO') {
        rechazados.push({ codigo, motivo: 'No está en proceso' });
        continue;
      }
      const estado = { celula: par.celulaActual, subPaso: par.subPasoActual, subPasoInyeccion: par.subPasoInyeccion };
      const rechazo = validarEstacion(estado, objetivo.codigo, estaciones);
      if (rechazo) {
        rechazados.push({ codigo, motivo: rechazo });
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        for (const t of tramosDeAvance(estado, objetivo, estaciones)) {
          await tx.eventoTrazabilidad.create({
            data: {
              parId: par.id,
              celula: t.desde.celula,
              subPaso: t.desde.subPaso,
              subPasoInyeccion: t.desde.subPasoInyeccion ?? null,
              estacionDestino: t.hacia.codigo,
              celulaDestino: t.hacia.celula,
              inferido: true,
              motivo,
              registradoPorId: usuarioId,
            },
          });
        }
        if (par.of?.estado === 'ABIERTA') {
          await tx.ordenFabricacion.update({ where: { id: par.of.id }, data: { estado: 'EN_PROCESO' } });
        }
        if (terminar) {
          await this.terminarEnTx(tx, par, par.calidad, bodegaPT!.id);
        } else {
          await tx.par.update({
            where: { id: par.id },
            data: {
              celulaActual: objetivo.celula,
              subPasoActual: objetivo.subPaso,
              subPasoInyeccion: objetivo.subPasoInyeccion ?? null,
            },
          });
        }
      });
      movidos.push(codigo);
    }
    return { movidos, rechazados };
  }

  /**
   * Cierra sin terminar pares que se perdieron o no van a seguir: quedan CANCELADOS,
   * sin tocar inventario, y su cupo vuelve a quedar libre para nacer otro. El evento
   * no cuenta como producción (no sale de su célula).
   */
  async cerrarLote(dto: CerrarLoteDto, usuarioId: number) {
    const motivo = dto.motivo.trim();
    const codigos = [...new Set(dto.codigos.map(normalizarCodigoPar))];
    const pares = await this.prisma.par.findMany({ where: { codigo: { in: codigos } } });
    const porCodigo = new Map(pares.map((p: any) => [p.codigo, p]));
    const cerrados: string[] = [];
    const rechazados: { codigo: string; motivo: string }[] = [];
    for (const codigo of codigos) {
      const par: any = porCodigo.get(codigo);
      if (!par) {
        rechazados.push({ codigo, motivo: 'No existe' });
        continue;
      }
      if (par.estado !== 'EN_PROCESO') {
        rechazados.push({ codigo, motivo: 'No está en proceso' });
        continue;
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.eventoTrazabilidad.create({
          data: {
            parId: par.id,
            celula: par.celulaActual,
            subPaso: par.subPasoActual,
            subPasoInyeccion: par.subPasoInyeccion,
            estacionDestino: DESTINO_CERRADO,
            celulaDestino: par.celulaActual,
            inferido: true,
            motivo,
            registradoPorId: usuarioId,
          },
        });
        await tx.par.update({ where: { id: par.id }, data: { estado: 'CANCELADO' } });
      });
      cerrados.push(codigo);
    }
    return { cerrados, rechazados };
  }

  /**
   * Un par PRIMERA que entra a PT se reserva para la talla de la OP que lo
   * programó (misma OP, producto y grado), hasta cubrir lo amarrado + lo
   * a producir − lo cedido a otro pedido (`pendingOf`). `cantAProducir` NO se toca: es lo programado y lo leen el
   * corte y los tableros. Lo que sobre (reposiciones de más, segundas) queda
   * libre en bodega para otro pedido.
   */
  private async reservarParaSuOP(
    tx: any,
    par: { ofId: number; productoConfiguradoId: number; tallaId: number; of?: { opId?: number } | null },
    inventarioPTId: number,
    calidad: 'PRIMERA' | 'SEGUNDA',
  ) {
    const opId = par.of?.opId;
    if (!opId) return;
    const talla = await tx.ordenProduccionLineaTalla.findFirst({
      where: {
        tallaId: par.tallaId,
        opLinea: { opId, productoConfiguradoId: par.productoConfiguradoId, calidad },
      },
      include: { reservas: { select: { id: true, inventarioPTId: true, cantidad: true } } },
    });
    if (!talla) return;
    // Lo cedido a otro pedido no cuenta: la OP lo reprogramó, pero el cliente no pidió más.
    if (pendingOf(talla) <= 0) return;

    const existente = await tx.reservaInventarioPT.findFirst({
      where: { opLineaTallaId: talla.id, inventarioPTId },
    });
    if (existente)
      await tx.reservaInventarioPT.update({
        where: { id: existente.id },
        data: { cantidad: { increment: 1 } },
      });
    else
      await tx.reservaInventarioPT.create({
        data: { opLineaTallaId: talla.id, inventarioPTId, cantidad: 1 },
      });
    await tx.inventarioPT.update({
      where: { id: inventarioPTId },
      data: { cantReservada: { increment: 1 } },
    });
  }

  /**
   * BAJA desde la estación: el par no entra (muere donde está) y nace su
   * reposición en Preparación. Delegado a calidad para no duplicar el acta ni
   * la cadena -R1/-R2. Se responde con la misma forma que un pistolazo para que
   * la pantalla lo muestre igual de grande.
   */
  private async darDeBajaEnEstacion(
    par: { id: number; codigo: string; celulaActual: Celula; calidad: 'PRIMERA' | 'SEGUNDA' },
    dto: AvanzarDto,
    user: Usuario,
    destino: { estacionDestino: string; celulaDestino: Celula },
  ) {
    const r = await this.calidad.reportar(
      par.codigo,
      {
        tipoDanoId: dto.tipoDanoId!,
        operarioId: dto.operarioId,
        descripcion: dto.descripcion,
        autorizacion: dto.autorizacion,
      },
      user,
    );
    const hoy = await this.hoyEnEstacion(destino.estacionDestino);
    return {
      id: par.id,
      codigo: par.codigo,
      celulaActual: par.celulaActual,
      estado: 'DADO_DE_BAJA' as const,
      avance: {
        estacion: destino.estacionDestino,
        nombre: 'Dado de baja',
        terminado: false,
        hoy,
        calidad: par.calidad,
        incidencia: this.resumenIncidencia(r.incidencia),
        parReposicion: r.parReposicion
          ? { codigo: r.parReposicion.codigo, celulaActual: r.parReposicion.celulaActual }
          : null,
      },
    };
  }

  private resumenIncidencia(
    i: { tipoDano: { codigo: string; nombre: string; clase: string } } | null,
  ) {
    if (!i) return null;
    const { codigo, nombre, clase } = i.tipoDano;
    return { tipoDano: { codigo, nombre, clase } };
  }

  async listarOF() {
    const ofs = await this.prisma.ordenFabricacion.findMany({
      orderBy: { consecutivo: 'desc' },
      select: {
        id: true,
        consecutivo: true,
        estado: true,
        fecha: true,
        op: {
          select: {
            consecutivo: true,
            // Lo programado vive en la OP: la OF nace vacía y solo acumula los pares nacidos.
            lineas: { select: { tallas: { select: { cantAProducir: true } } } },
          },
        },
        _count: { select: { pares: true } },
      },
    });
    return ofs.map(({ op, ...of }) => ({
      ...of,
      op: { consecutivo: op.consecutivo },
      programados: op.lineas.reduce(
        (acc, l) => acc + l.tallas.reduce((a, t) => a + t.cantAProducir, 0),
        0,
      ),
    }));
  }

  async obtenerOF(id: number) {
    const of = await this.prisma.ordenFabricacion.findUnique({
      where: { id },
      include: {
        op: {
          select: {
            consecutivo: true,
            // Lo programado por producto × talla: contra eso nacen los pares.
            lineas: {
              select: {
                productoConfiguradoId: true,
                productoConfigurado: { select: { codigo: true, nombreComercial: true } },
                tallas: {
                  select: { tallaId: true, cantAProducir: true, talla: { select: { valor: true } } },
                },
              },
            },
          },
        },
        pares: {
          orderBy: { codigo: 'asc' },
          select: {
            id: true,
            codigo: true,
            celulaActual: true,
            estado: true,
            calidad: true,
            talla: { select: { valor: true } },
            // Para las etiquetas físicas: qué es el par y por qué línea se fabrica.
            productoConfigurado: { select: { codigo: true, nombreComercial: true } },
            linea: { select: { codigo: true, nombre: true } },
            tallaId: true,
            productoConfiguradoId: true,
            reponeAParId: true,
          },
        },
        // Etiquetas impresas por adelantado que no han nacido: ocupan cupo de la talla.
        etiquetasReservadas: {
          where: { parId: null, anulada: false },
          // El código, para que la oficina vea cuál etiqueta impresa sigue sin escanear.
          select: { codigo: true, productoConfiguradoId: true, tallaId: true },
          orderBy: { codigo: 'asc' },
        },
      },
    });
    if (!of) throw new NotFoundException(`OF ${id} no existe`);
    return { ...of, programa: programaDeOf(of) };
  }

  /**
   * Tablero en números: cuántos pares hay parados en cada ESTACIÓN y con qué tallas.
   * Se cuenta por estación y no por célula porque es lo que la planta reconoce: un
   * operario está en "Bodega de corte", no en "Almacén", y Montaje y Finizaje son
   * dos puestos distintos aunque compartan célula. Un día son ~1.206 pares, así que
   * la vista no pide la lista: se cuenta en la base y el detalle se pide al abrir.
   */
  async tableroResumen(ofId?: number) {
    const where = ofId ? { ofId } : {};
    const [grupos, tallas, estaciones, ofs] = await Promise.all([
      this.prisma.par.groupBy({
        by: ['celulaActual', 'subPasoActual', 'subPasoInyeccion', 'estado', 'tallaId', 'calidad'],
        where,
        _count: { _all: true },
      }),
      this.prisma.talla.findMany({ select: { id: true, valor: true, orden: true } }),
      this.estaciones(),
      // Lo programado vive en la OP: contra eso se mide lo que falta por nacer.
      this.prisma.ordenFabricacion.findMany({
        where: ofId ? { id: ofId } : { estado: { in: ['ABIERTA', 'EN_PROCESO'] } },
        select: {
          op: { select: { lineas: { select: { tallas: { select: { tallaId: true, cantAProducir: true } } } } } },
        },
      }),
    ]);
    const laTalla = new Map(tallas.map((t) => [t.id, t]));
    const activas = estaciones.filter((e) => e.activa).sort((a, b) => a.orden - b.orden);

    // Una columna por estación activa, más "Otros" para los pares que no están en
    // ninguna (los que nacieron en CORTE antes del piloto, o en una estación apagada).
    const columnas = new Map<string, { codigo: string; nombre: string; total: number; porTalla: Map<number, number> }>();
    // Corte va primero: el par todavía no existe (no hay lengua a la cual pegarle el QR),
    // pero sus piezas sí se están cortando. Es lo programado menos lo ya nacido, no una
    // fila en la base — inventar 1.206 pares que nadie puede tocar fue el modelo anterior.
    columnas.set(CORTE_PENDIENTE, { codigo: CORTE_PENDIENTE, nombre: 'Corte', total: 0, porTalla: new Map() });
    for (const e of activas) columnas.set(e.codigo, { codigo: e.codigo, nombre: e.nombre, total: 0, porTalla: new Map() });
    columnas.set(OTRAS_ESTACIONES, { codigo: OTRAS_ESTACIONES, nombre: 'Otros', total: 0, porTalla: new Map() });

    let terminados = 0;
    let segundas = 0;
    let fueraDeFlujo = 0;
    let total = 0;
    for (const g of grupos) {
      const cuantos = g._count._all;
      total += cuantos;
      if (g.estado === 'TERMINADO') {
        // Una segunda terminada no completa el pedido (se repone): va aparte.
        if ((g as any).calidad === 'SEGUNDA') segundas += cuantos;
        else terminados += cuantos;
        continue;
      }
      if (g.estado === 'DADO_DE_BAJA' || g.estado === 'CANCELADO') {
        fueraDeFlujo += cuantos;
        continue;
      }
      const estacion = estacionDeEstado(
        { celula: g.celulaActual, subPaso: g.subPasoActual, subPasoInyeccion: g.subPasoInyeccion },
        activas,
      );
      const col = columnas.get(estacion?.codigo ?? OTRAS_ESTACIONES)!;
      col.total += cuantos;
      col.porTalla.set(g.tallaId, (col.porTalla.get(g.tallaId) ?? 0) + cuantos);
    }

    // Nacidos por talla (en cualquier estado: el par ya existe) contra lo programado.
    const nacidosPorTalla = new Map<number, number>();
    for (const g of grupos) nacidosPorTalla.set(g.tallaId, (nacidosPorTalla.get(g.tallaId) ?? 0) + g._count._all);
    const corte = columnas.get(CORTE_PENDIENTE)!;
    for (const of of ofs) {
      for (const linea of of.op.lineas) {
        for (const t of linea.tallas) {
          corte.porTalla.set(t.tallaId, (corte.porTalla.get(t.tallaId) ?? 0) + t.cantAProducir);
        }
      }
    }
    for (const [tallaId, programado] of corte.porTalla) {
      const faltan = Math.max(programado - (nacidosPorTalla.get(tallaId) ?? 0), 0);
      if (faltan) corte.porTalla.set(tallaId, faltan);
      else corte.porTalla.delete(tallaId);
    }
    corte.total = [...corte.porTalla.values()].reduce((a, b) => a + b, 0);
    const programado = ofs.reduce(
      (acc, of) => acc + of.op.lineas.reduce((a, l) => a + l.tallas.reduce((x, t) => x + t.cantAProducir, 0), 0),
      0,
    );

    const salida = [...columnas.values()]
      // "Otros" solo estorba cuando está vacío: es la excepción, no una etapa del flujo.
      .filter((c) => (c.codigo !== OTRAS_ESTACIONES && c.codigo !== CORTE_PENDIENTE) || c.total > 0)
      .map((c) => ({
        codigo: c.codigo,
        nombre: c.nombre,
        total: c.total,
        // Por talla, en el orden del catálogo: es lo que la planta pregunta
        // ("¿cuántas 38 hay en guarnición?"), no el total pelado.
        tallas: [...c.porTalla.entries()]
          .map(([tallaId, cantidad]) => ({
            talla: laTalla.get(tallaId)?.valor ?? tallaId,
            orden: laTalla.get(tallaId)?.orden ?? 0,
            cantidad,
          }))
          .sort((a, b) => a.orden - b.orden)
          .map(({ talla, cantidad }) => ({ talla, cantidad })),
      }));

    return { estaciones: salida, terminados, segundas, fueraDeFlujo, total, programado };
  }

  /**
   * El detalle de una columna del tablero: la lista de pares. Va paginado
   * porque una célula puede tener cientos de pares en un día normal.
   */
  async tablero(
    ofId?: number,
    filtro?: { estacion?: string; estados?: EstadoPar[]; take?: number; skip?: number },
  ) {
    const { estacion, estados, take = 100, skip = 0 } = filtro ?? {};
    return this.prisma.par.findMany({
      where: {
        ...(ofId ? { ofId } : {}),
        ...(estacion ? await this.dondeEstaLaEstacion(estacion) : {}),
        // "Fuera de flujo" son dos estados (baja y cancelado), por eso es una lista.
        ...(estados?.length ? { estado: { in: estados } } : {}),
      },
      take: Math.min(take, 500),
      skip,
      orderBy: { codigo: 'asc' },
      select: {
        id: true,
        codigo: true,
        celulaActual: true,
        subPasoActual: true,
        estado: true,
        talla: { select: { valor: true } },
        of: { select: { consecutivo: true } },
      },
    });
  }

  /**
   * Dónde está parado un par de esa estación. "Otros" es el complemento: todo lo que
   * no cae en ninguna estación activa (pares de antes del piloto, o de una apagada).
   */
  private async dondeEstaLaEstacion(codigo: string): Promise<Prisma.ParWhereInput> {
    const activas = (await this.estaciones()).filter((e) => e.activa);
    const posicion = (e: EstacionDef): Prisma.ParWhereInput => ({
      celulaActual: e.celula,
      subPasoActual: e.subPaso,
      subPasoInyeccion: e.subPasoInyeccion,
    });
    if (codigo === OTRAS_ESTACIONES) return { NOT: { OR: activas.map(posicion) } };
    const est = activas.find((e) => e.codigo === codigo);
    if (!est) throw new NotFoundException(`Estación ${codigo} no existe o está apagada`);
    return posicion(est);
  }

  /**
   * Lo que lleva el sticker de caja de cada par que está en Inyección, la célula anterior
   * a PT (Valen, 2026-12-10: en empaque no pueden parar a esperar la señal). El producto va
   * una sola vez y los pares en filas cortas: son cientos y viajan por un wifi malo.
   */
  async boxLabels() {
    const rows = await this.prisma.par.findMany({
      where: { celulaActual: 'INYECCION', estado: 'EN_PROCESO' },
      select: { codigo: true, calidad: true, productoConfiguradoId: true, talla: { select: { valor: true } } },
      orderBy: { id: 'asc' },
    });
    const products = await this.prisma.productoConfigurado.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.productoConfiguradoId))] } },
      select: {
        id: true,
        nombreComercial: true,
        referencia: { select: { codigo: true, nombreInterno: true } },
        marca: { select: { nombre: true } },
        opciones: { select: { opcion: { select: { nombre: true, grupoOpcion: { select: { codigo: true } } } } } },
      },
    });
    return {
      products,
      pairs: rows.map((r) => ({ code: r.codigo, size: String(r.talla.valor), productId: r.productoConfiguradoId, quality: r.calidad })),
    };
  }

  /**
   * Antes de corregir: el par leído y a qué productos se puede pasar (misma referencia y,
   * si nació de una OF, que su pedido los lleve).
   */
  async opcionesCorreccion(codigoLeido: string) {
    const codigo = normalizarCodigoPar(codigoLeido);
    const par = await this.prisma.par.findUnique({
      where: { codigo },
      include: {
        talla: { select: { valor: true } },
        productoConfigurado: { select: { id: true, nombreComercial: true, referenciaId: true } },
        despachoPar: { select: { despachoId: true } },
        of: { select: { op: { select: { lineas: { select: { productoConfiguradoId: true } } } } } },
      },
    });
    if (!par) throw new NotFoundException(`No existe el par ${codigo}`);
    const delPedido = par.of ? [...new Set(par.of.op.lineas.map((l) => l.productoConfiguradoId))] : null;
    const productos = await this.prisma.productoConfigurado.findMany({
      where: {
        referenciaId: par.productoConfigurado.referenciaId,
        id: { not: par.productoConfiguradoId, ...(delPedido ? { in: delPedido } : {}) },
        activo: true,
      },
      select: { id: true, nombreComercial: true },
      orderBy: { nombreComercial: 'asc' },
    });
    return {
      codigo: par.codigo,
      talla: par.talla.valor,
      estado: par.estado,
      celula: par.celulaActual,
      yaDespachado: !!par.despachoPar,
      producto: { id: par.productoConfigurado.id, nombre: par.productoConfigurado.nombreComercial },
      referenciaId: par.productoConfigurado.referenciaId,
      opciones: productos.map((p) => ({ id: p.id, nombre: p.nombreComercial })),
    };
  }

  /**
   * Corrige el producto de varios pares (cada uno en su transacción: uno rechazado no
   * frena a los demás). Si el par está en bodega, el saldo pasa de un producto al otro
   * con salida y entrada en el kardex, la reserva de su pedido se mueve a la línea del
   * producto correcto y lo que su pedido debía del producto viejo vuelve a quedar por nacer.
   */
  async corregirProducto(dto: PairCorrectionDto, userId: number) {
    const destino = await this.prisma.productoConfigurado.findUnique({
      where: { id: dto.productoConfiguradoId },
      select: { id: true, referenciaId: true, nombreComercial: true },
    });
    if (!destino) throw new NotFoundException('Ese producto no existe');
    const reason = dto.reason.trim();
    const codigos = [...new Set(dto.codes.map((c) => normalizarCodigoPar(c)))];
    const results: { code: string; ok: boolean; message: string }[] = [];
    for (const codigo of codigos) {
      try {
        await this.prisma.$transaction((tx) =>
          this.corregirUnPar(tx, codigo, { id: destino.id, referenciaId: destino.referenciaId, nombre: destino.nombreComercial }, reason, userId),
        );
        results.push({ code: codigo, ok: true, message: `Quedó como ${destino.nombreComercial}` });
      } catch (e: any) {
        const r = e?.response;
        results.push({ code: codigo, ok: false, message: (typeof r === 'object' ? r?.message : null) ?? e?.message ?? 'No se pudo corregir' });
      }
    }
    return { product: destino.nombreComercial, changed: results.filter((r) => r.ok).length, results };
  }

  private async corregirUnPar(tx: any, codigo: string, destino: ProductoDestino, reason: string, userId: number) {
    const [fila] = await tx.$queryRaw`SELECT id FROM "Par" WHERE codigo = ${codigo} FOR UPDATE`;
    if (!fila) throw new NotFoundException(`No existe el par ${codigo}`);
    const par = await tx.par.findUnique({
      where: { id: fila.id },
      include: {
        productoConfigurado: { select: { referenciaId: true } },
        despachoPar: { select: { despachoId: true } },
        of: { select: { opId: true, op: { select: { lineas: { select: { productoConfiguradoId: true } } } } } },
      },
    });
    const delPedido = par.of ? par.of.op.lineas.map((l: any) => l.productoConfiguradoId) : null;
    const error = validarCorreccion(
      { codigo, productoConfiguradoId: par.productoConfiguradoId, referenciaId: par.productoConfigurado.referenciaId, estado: par.estado, yaDespachado: !!par.despachoPar },
      destino, delPedido,
    );
    if (error) throw new BadRequestException(error);
    const origen = par.productoConfiguradoId;

    if (par.estado === 'TERMINADO' && par.celulaActual === 'PT') {
      await tx.$queryRaw`SELECT id FROM "InventarioPT" WHERE "productoConfiguradoId" IN (${origen}, ${destino.id}) AND "tallaId" = ${par.tallaId} AND calidad = ${par.calidad}::"CalidadPT" ORDER BY id FOR UPDATE`;
      const filas = (await tx.inventarioPT.findMany({
        where: { productoConfiguradoId: origen, tallaId: par.tallaId, calidad: par.calidad, cantDisponible: { gt: 0 } },
        include: { bodega: true, reservas: { include: { opLineaTalla: { include: { opLinea: { select: { opId: true } } } } } } },
      })).sort((a: any, b: any) => (a.bodega?.prioridad ?? 100) - (b.bodega?.prioridad ?? 100) || a.id - b.id);
      // De dónde sale: primero lo libre; si no hay, la reserva de su propio pedido (era este par).
      let inv = filas.find((f: any) => f.cantDisponible - f.cantReservada > 0);
      if (!inv) {
        inv = filas.find((f: any) => f.reservas.some((r: any) => par.of && r.opLineaTalla.opLinea.opId === par.of.opId));
        if (!inv)
          throw new ConflictException(`El saldo de ${codigo} está reservado para otro pedido: libéralo primero desde ese pedido`);
        const r = inv.reservas.filter((x: any) => x.opLineaTalla.opLinea.opId === par.of.opId).sort((a: any, b: any) => b.id - a.id)[0];
        if (r.cantidad === 1) await tx.reservaInventarioPT.delete({ where: { id: r.id } });
        else await tx.reservaInventarioPT.update({ where: { id: r.id }, data: { cantidad: { decrement: 1 } } });
        await tx.inventarioPT.update({ where: { id: inv.id }, data: { cantReservada: { decrement: 1 } } });
      }
      const n = await tx.$executeRaw`UPDATE "InventarioPT" SET "cantDisponible" = "cantDisponible" - 1 WHERE id = ${inv.id} AND "cantDisponible" - "cantReservada" >= 1`;
      if (n === 0) throw new ConflictException('El saldo cambió mientras se corregía, vuelve a intentar');
      const nueva = await tx.inventarioPT.upsert({
        where: { productoConfiguradoId_tallaId_bodegaId_calidad: { productoConfiguradoId: destino.id, tallaId: par.tallaId, bodegaId: inv.bodegaId, calidad: par.calidad } },
        create: { productoConfiguradoId: destino.id, tallaId: par.tallaId, bodegaId: inv.bodegaId, calidad: par.calidad, cantDisponible: 1 },
        update: { cantDisponible: { increment: 1 } },
      });
      const obs = `Corrección de marca: el sticker decía otro producto (${reason})`.slice(0, 500);
      await tx.movimientoInventario.createMany({
        data: [
          { tipo: 'SALIDA', motivo: 'AJUSTE_MANUAL', inventarioPTId: inv.id, cantidad: 1, referencia: codigo, observaciones: obs, usuarioId: userId, lineaId: par.lineaId ?? null },
          { tipo: 'ENTRADA', motivo: 'AJUSTE_MANUAL', inventarioPTId: nueva.id, cantidad: 1, referencia: codigo, observaciones: obs, usuarioId: userId, lineaId: par.lineaId ?? null },
        ],
      });
      // Queda para su pedido si este lleva el producto correcto en esa talla.
      await this.reservarParaSuOP(tx, { ...par, productoConfiguradoId: destino.id }, nueva.id, par.calidad);
    }

    await tx.par.update({ where: { id: par.id }, data: { productoConfiguradoId: destino.id } });
    await tx.etiquetaReservada.updateMany({ where: { parId: par.id }, data: { productoConfiguradoId: destino.id } });
    await tx.stockLabel.updateMany({ where: { parId: par.id }, data: { productId: destino.id } });
    await tx.pairProductChange.create({ data: { parId: par.id, fromProductId: origen, toProductId: destino.id, reason, userId } });
    // La OF vuelve a deber el producto viejo: si estaba cerrada, se reabre para que nazca.
    if (par.ofId)
      await tx.ordenFabricacion.updateMany({ where: { id: par.ofId, estado: 'TERMINADA' }, data: { estado: 'EN_PROCESO' } });
  }

  async obtenerPar(codigoLeido: string) {
    const codigo = normalizarCodigoPar(codigoLeido);
    const par = await this.prisma.par.findUnique({
      where: { codigo },
      include: {
        // El cliente sale de la cadena Par → OF → OP → OC: va en el sticker de la caja,
        // que es lo que el almacenista lee para saber a quién despachar.
        of: {
          select: {
            consecutivo: true,
            op: { select: { oc: { select: { paraStock: true, cliente: { select: { nombre: true, nit: true } } } } } },
          },
        },
        talla: { select: { valor: true } },
        // Nombres para la pantalla de estación y el sticker de la caja en PT.
        productoConfigurado: {
          select: {
            id: true,
            codigo: true,
            nombreComercial: true,
            referencia: { select: { codigo: true, nombreInterno: true } },
            marca: { select: { nombre: true } },
            // El color es una opción del configurador; el sticker reemplaza el sello a mano.
            opciones: {
              select: { opcion: { select: { nombre: true, grupoOpcion: { select: { codigo: true } } } } },
            },
          },
        },
        linea: { select: { codigo: true, nombre: true } },
        eventos: {
          // El salto crea varios eventos con la misma hora: el id da el orden real.
          orderBy: [{ timestamp: 'asc' }, { id: 'asc' }],
          include: {
            operario: { select: { nombre: true } },
            maquina: { select: { nombre: true } },
            registradoPor: { select: { username: true } },
          },
        },
        incidencias: {
          orderBy: { timestamp: 'asc' },
          include: {
            tipoDano: true,
            operario: { select: { nombre: true } },
            autorizadoPor: { select: { username: true } },
            parReposicion: { select: { codigo: true } },
          },
        },
        reponeA: { select: { codigo: true } },
        repuestoPor: { select: { codigo: true } },
        // Si ya salió de bodega: en qué despacho y para qué pedido (despacho con escaneo).
        despachoPar: {
          select: {
            despacho: {
              select: {
                id: true, consecutivo: true, fecha: true,
                op: { select: { consecutivo: true, oc: { select: { consecutivo: true, cliente: { select: { nombre: true } } } } } },
              },
            },
          },
        },
      },
    });
    if (!par) throw new NotFoundException(`Par ${codigo} no existe`);
    return { ...par, eventos: conNombreDeEstacion(par.eventos, await this.estaciones()) };
  }

  listarOperarios(celula?: Celula) {
    return this.prisma.operario.findMany({
      where: { activo: true, ...(celula ? { celula } : {}) },
      orderBy: { nombre: 'asc' },
    });
  }

  listarMaquinas(celula?: Celula) {
    return this.prisma.maquina.findMany({
      where: { activo: true, ...(celula ? { celula } : {}) },
      orderBy: { nombre: 'asc' },
    });
  }

  // ─────────────────── Consumo real de materiales por OF ───────────────────
  // El almacenista registra a mano lo que entregó (decisión del cliente del
  // 2026-07-29: no hay backflush contra el BOM). Hasta acá el material solo se
  // reservaba al confirmar el pedido; esto es lo que por fin lo descuenta.

  /** Consumo teórico de la OF: BOM resuelto × pares programados (+ reposiciones), por material. */
  private async teoricoDeOf(ofId: number): Promise<Map<number, number>> {
    // Desde el piloto los pares nacen de a pocos en Preparación, pero el material
    // se corta ANTES de que exista el par: el teórico sale de lo programado en la
    // OP. Las reposiciones (un par dado de baja que se vuelve a hacer) sí gastaron
    // material extra, así que suman aparte; el CANCELADO nunca se produjo.
    const of = await this.prisma.ordenFabricacion.findUnique({
      where: { id: ofId },
      select: {
        op: {
          select: {
            lineas: {
              select: {
                productoConfiguradoId: true,
                tallas: { select: { tallaId: true, cantAProducir: true } },
              },
            },
          },
        },
      },
    });
    const conteo = new Map<string, { productoConfiguradoId: number; tallaId: number; _count: number }>();
    const sumar = (productoConfiguradoId: number, tallaId: number, n: number) => {
      const k = `${productoConfiguradoId}:${tallaId}`;
      const g = conteo.get(k) ?? { productoConfiguradoId, tallaId, _count: 0 };
      g._count += n;
      conteo.set(k, g);
    };
    for (const l of (of?.op?.lineas ?? []) as any[])
      for (const t of l.tallas as any[])
        if (t.cantAProducir > 0) sumar(l.productoConfiguradoId, t.tallaId, t.cantAProducir);
    const reposiciones = await this.prisma.par.groupBy({
      by: ['productoConfiguradoId', 'tallaId'],
      where: { ofId, reponeAParId: { not: null }, estado: { not: 'CANCELADO' } },
      _count: true,
    });
    for (const r of reposiciones as any[]) sumar(r.productoConfiguradoId, r.tallaId, r._count as number);
    const grupos = [...conteo.values()];
    if (!grupos.length) return new Map();

    const pcs = await this.prisma.productoConfigurado.findMany({
      where: { id: { in: [...new Set(grupos.map((g) => g.productoConfiguradoId))] } },
      include: { opciones: true },
    });
    const tallas = await this.prisma.talla.findMany({
      where: { id: { in: [...new Set(grupos.map((g) => g.tallaId))] } },
      select: { id: true, valor: true },
    });
    const pcPorId = new Map(pcs.map((p: any) => [p.id, p]));
    const valorTalla = new Map(tallas.map((t) => [t.id, t.valor]));

    // El BOM no depende de la talla: se carga una vez por producto y solo se
    // varía `talla` al resolver cada curva (mismo patrón que el requerimiento).
    const entradaPorPc = new Map<number, EntradaResolucion>();
    const teorico = new Map<number, number>();
    for (const g of grupos) {
      const pc: any = pcPorId.get(g.productoConfiguradoId);
      const talla = valorTalla.get(g.tallaId);
      if (!pc || talla == null) continue;
      if (!entradaPorPc.has(pc.id)) {
        entradaPorPc.set(
          pc.id,
          await this.bomLoader.cargarEntrada({
            referenciaId: pc.referenciaId,
            marcaId: pc.marcaId,
            opcionIds: pc.opciones.map((o: any) => o.opcionId),
            talla,
          }),
        );
      }
      const { comprados } = this.resolver({ ...entradaPorPc.get(pc.id)!, talla });
      for (const c of comprados) {
        teorico.set(
          c.materialId,
          (teorico.get(c.materialId) ?? 0) + c.consumo * (g._count as number),
        );
      }
    }
    return teorico;
  }

  /** Lo ya entregado a la OF, por material, según el kardex. */
  private async entregadoDeOf(ofId: number): Promise<Map<number, number>> {
    const filas = await this.prisma.movimientoInventario.groupBy({
      by: ['materialId'],
      where: { ofId, motivo: 'CONSUMO_PRODUCCION' },
      _sum: { cantidad: true },
    });
    return new Map(
      filas
        .filter((f) => f.materialId != null)
        .map((f) => [f.materialId as number, num(f._sum.cantidad)]),
    );
  }

  /**
   * Tabla teórico vs entregado de la OF: es la pantalla del almacenista y la
   * base del costeo real (la diferencia es lo que se gastó de más o de menos).
   */
  async consumoDeOf(ofId: number) {
    const of = await this.prisma.ordenFabricacion.findUnique({ where: { id: ofId } });
    if (!of) throw new NotFoundException(`OF ${ofId} no existe`);

    const [teorico, entregado] = await Promise.all([
      this.teoricoDeOf(ofId),
      this.entregadoDeOf(ofId),
    ]);
    const filas = consolidarConsumo(teorico, entregado);

    const materiales = await this.prisma.material.findMany({
      where: { id: { in: filas.map((f) => f.materialId) } },
      select: {
        id: true,
        codigo: true,
        nombreCanonico: true,
        unidadMedida: { select: { codigo: true } },
      },
    });
    const info = new Map(materiales.map((m: any) => [m.id, m]));

    return {
      ofId,
      consecutivo: of.consecutivo,
      lineas: filas.map((f) => ({
        ...f,
        materialCodigo: info.get(f.materialId)?.codigo ?? null,
        materialNombre: info.get(f.materialId)?.nombreCanonico ?? null,
        unidad: info.get(f.materialId)?.unidadMedida?.codigo ?? null,
      })),
    };
  }

  /**
   * Registra una entrega de materiales a la OF. Es acumulativo a propósito: el
   * almacenista entrega varias veces a lo largo de la corrida, así que dos
   * registros del mismo material suman, no se pisan.
   */
  async registrarConsumo(ofId: number, dto: RegistrarConsumoDto, user: any) {
    const of = await this.prisma.ordenFabricacion.findUnique({
      where: { id: ofId },
      select: { id: true, consecutivo: true, estado: true, opId: true },
    });
    if (!of) throw new NotFoundException(`OF ${ofId} no existe`);
    if (of.estado === 'ANULADA')
      throw new ConflictException('La OF está anulada: no admite consumo');

    // Dos entregas del mismo material en el mismo POST se suman antes de tocar
    // la bodega, para no descontar la reserva en dos pasadas.
    const pedido = new Map<number, number>();
    for (const l of dto.lineas) {
      pedido.set(l.materialId, (pedido.get(l.materialId) ?? 0) + l.cantidad);
    }
    const ids = [...pedido.keys()].sort((a, b) => a - b);

    await this.prisma.$transaction(async (tx) => {
      // Lock pesimista en el mismo orden que el amarre de insumos, para que dos
      // almacenistas registrando a la vez no se pisen el stock.
      await tx.$queryRaw`SELECT id FROM "InventarioMaterial" WHERE "materialId" IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;

      const stock = await tx.inventarioMaterial.findMany({
        where: { materialId: { in: ids } },
      });
      const stockPorMaterial = new Map(stock.map((s: any) => [s.materialId, s]));

      const materiales = await tx.material.findMany({
        where: { id: { in: ids } },
        select: { id: true, codigo: true, costoPromedio: true, costoBase: true },
      });
      const costoPorMaterial = new Map(
        materiales.map((m: any) => [m.id, num(m.costoPromedio) || num(m.costoBase)]),
      );
      const codigoPorMaterial = new Map(materiales.map((m: any) => [m.id, m.codigo]));

      // Reservas vivas de la OP dueña, para descargarlas contra lo consumido.
      const reqs = await tx.requerimientoCompra.findMany({
        where: { opId: of.opId, reservaActiva: true },
        orderBy: { id: 'asc' },
        include: {
          lineas: {
            where: { materialId: { in: ids } },
            select: { id: true, materialId: true, cantReservada: true },
            orderBy: { id: 'asc' },
          },
        },
      });
      const reservasPorMaterial = new Map<number, LineaReservaMin[]>();
      for (const r of reqs) {
        for (const l of r.lineas as any[]) {
          const acc = reservasPorMaterial.get(l.materialId) ?? [];
          acc.push({ id: l.id, cantReservada: num(l.cantReservada) });
          reservasPorMaterial.set(l.materialId, acc);
        }
      }

      for (const [materialId, cantidad] of pedido) {
        const inv: any = stockPorMaterial.get(materialId);
        const disponible = num(inv?.cantDisponible);
        if (!inv || disponible < cantidad)
          throw new BadRequestException(
            `Material ${codigoPorMaterial.get(materialId) ?? materialId}: hay ${disponible} en bodega y se quieren entregar ${cantidad}`,
          );

        // Lo consumido deja de estar amarrado: baja de la reserva al mismo
        // tiempo que del stock, o al cerrar la OP se liberaría dos veces.
        const descarga = repartirDescargaDeReserva(
          cantidad,
          reservasPorMaterial.get(materialId) ?? [],
        );
        for (const l of descarga.porLinea) {
          await tx.requerimientoCompraLinea.update({
            where: { id: l.id },
            data: { cantReservada: { decrement: l.descontar } },
          });
        }

        await tx.inventarioMaterial.update({
          where: { materialId },
          data: {
            cantDisponible: { decrement: cantidad },
            ...(descarga.total > 0
              ? { cantReservada: { decrement: descarga.total } }
              : {}),
          },
        });

        await tx.movimientoInventario.create({
          data: {
            tipo: 'SALIDA',
            motivo: 'CONSUMO_PRODUCCION',
            materialId,
            cantidad,
            costoUnitario: costoPorMaterial.get(materialId) || null,
            ofId,
            referencia: `OF-${of.consecutivo}`,
            observaciones: dto.observaciones,
            usuarioId: user?.sub ?? null,
          },
        });
      }
    });

    return this.consumoDeOf(ofId);
  }

  // ─────────────────── TV de planta y tablero por órdenes (piloto) ───────────────────

  /**
   * Lo que ven los operarios en la pantalla grande: pares que entraron HOY a cada
   * estación activa, los de la última hora y la meta del día. Reemplaza el tablero
   * manual "HORA / N° PARES" que hoy llevan con marcador en guarnición e inyección.
   */
  async hoy() {
    const ahora = new Date();
    const inicio = inicioDelDiaBogota(ahora);
    const [estaciones, eventos, metas] = await Promise.all([
      this.estaciones(),
      this.prisma.eventoTrazabilidad.findMany({
        where: { timestamp: { gte: inicio }, estacionDestino: { not: null } },
        select: { estacionDestino: true, timestamp: true, inferido: true },
      }),
      this.metaDiariaPorCelula(ahora),
    ]);
    const filas = avanceHoyPorEstacion(eventos, estaciones, inicio, ahora);
    return {
      fecha: inicio.toISOString().slice(0, 10),
      actualizado: ahora.toISOString(),
      estaciones: filas.map((f) => ({ ...f, meta: metas.get(f.celula) ?? META_DIARIA_DEFAULT })),
    };
  }

  /**
   * Producción de un día (hoy o pasado) por estación, con desglose por OF, producto y
   * talla. Aparte de `hoy()`: esa la refrescan las TV cada 5 s y no debe pesar más.
   */
  async productionByDay(date?: string) {
    const now = new Date();
    const today = bogotaDate(now);
    const day = date ?? today;
    const range = bogotaDayRange(day);
    if (!range) throw new BadRequestException('La fecha no es válida: use el formato AAAA-MM-DD');
    const [stations, events] = await Promise.all([
      this.estaciones(),
      this.prisma.eventoTrazabilidad.findMany({
        where: { timestamp: { gte: range.start, lt: range.end }, estacionDestino: { not: null } },
        select: {
          parId: true,
          estacionDestino: true,
          timestamp: true,
          inferido: true,
          par: {
            select: {
              of: { select: { id: true, consecutivo: true } },
              productoConfigurado: { select: { id: true, nombreComercial: true } },
              talla: { select: { id: true, valor: true, orden: true } },
            },
          },
        },
      }),
    ]);
    // Sin OF no es producción: es un par de bodega marcado en un conteo (no genera eventos).
    const entries = events.filter((e) => e.par.of).map((e) => ({
      parId: e.parId,
      station: e.estacionDestino,
      timestamp: e.timestamp,
      inferred: e.inferido,
      ofId: e.par.of!.id,
      ofNumber: e.par.of!.consecutivo,
      productId: e.par.productoConfigurado.id,
      product: e.par.productoConfigurado.nombreComercial,
      sizeId: e.par.talla.id,
      size: e.par.talla.valor,
      sizeOrder: e.par.talla.orden,
    }));
    return { date: day, today, updatedAt: now.toISOString(), stations: productionByDay(entries, stations, range, now) };
  }

  /**
   * Meta diaria por célula del mes en curso: la meta mensual del reporte gerencial
   * dividida en días hábiles. Sin meta cargada, el número mágico de la planta: 1.206.
   */
  private async metaDiariaPorCelula(ahora: Date): Promise<Map<Celula, number>> {
    const local = new Date(ahora.getTime() - OFFSET_BOGOTA_HORAS * 3600 * 1000);
    const anio = local.getUTCFullYear();
    const mes = local.getUTCMonth() + 1;
    const desde = new Date(Date.UTC(anio, mes - 1, 1));
    const hasta = new Date(Date.UTC(anio, mes, 1));
    const [metas, cal, noHabiles] = await Promise.all([
      this.prisma.meta.findMany({ where: { anio, mes, lineaId: null } }),
      this.prisma.calendarioLaboral.findUnique({ where: { id: 1 } }),
      this.prisma.diaNoHabil.findMany({ where: { fecha: { gte: desde, lt: hasta } }, select: { fecha: true } }),
    ]);
    const habiles = cal
      ? diasHabilesDelMes(anio, mes, {
          diasSemana: [cal.domingo, cal.lunes, cal.martes, cal.miercoles, cal.jueves, cal.viernes, cal.sabado],
          noHabiles: noHabiles.map((d) => d.fecha.toISOString().slice(0, 10)),
        }).length
      : HABILES_POR_DEFECTO;
    const out = new Map<Celula, number>();
    for (const m of metas as any[]) {
      if (!CELULAS_META.includes(m.tipo)) continue;
      out.set(m.tipo as Celula, metaDiaria(Number(m.valor), habiles));
    }
    return out;
  }

  /**
   * Tablero por órdenes: una fila por OF viva, una columna por estación activa,
   * y en cada celda cuántos pares ya pasaron por ahí sobre lo programado. Ver
   * 1.206 pares uno por uno es imposible; la unidad de pantalla es la orden.
   */
  async tableroOrdenes() {
    const estaciones = await this.estaciones();
    const ofs = await this.prisma.ordenFabricacion.findMany({
      where: { estado: { in: ['ABIERTA', 'EN_PROCESO'] } },
      orderBy: { consecutivo: 'desc' },
      select: {
        id: true,
        consecutivo: true,
        estado: true,
        fecha: true,
        op: {
          select: {
            consecutivo: true,
            linea: { select: { codigo: true, nombre: true } },
            oc: { select: { consecutivo: true, cliente: { select: { nombre: true } } } },
            lineas: {
              select: {
                productoConfiguradoId: true,
                productoConfigurado: { select: { codigo: true, nombreComercial: true } },
                tallas: { select: { tallaId: true, cantAProducir: true, talla: { select: { valor: true } } } },
              },
            },
          },
        },
        pares: {
          select: {
            id: true,
            estado: true,
            calidad: true,
            celulaActual: true,
            subPasoActual: true,
            subPasoInyeccion: true,
            tallaId: true,
            productoConfiguradoId: true,
            reponeAParId: true,
          },
        },
      },
    });
    return {
      estaciones: estaciones.filter((e) => e.activa),
      ordenes: ofs.map((of: any) => {
        const programa = programaDeOf(of, estaciones);
        return {
          id: of.id,
          consecutivo: of.consecutivo,
          estado: of.estado,
          fecha: of.fecha,
          op: of.op?.consecutivo ?? null,
          oc: of.op?.oc?.consecutivo ?? null,
          cliente: of.op?.oc?.cliente?.nombre ?? null,
          linea: of.op?.linea?.nombre ?? null,
          productos: [...new Set(programa.map((p) => p.producto))],
          programado: programa.reduce((a, p) => a + p.programado, 0),
          nacidos: programa.reduce((a, p) => a + p.nacidos, 0),
          terminados: programa.reduce((a, p) => a + p.terminados, 0),
          segundas: programa.reduce((a, p) => a + p.segundas, 0),
          porEstacion: paresPorEstacion(
            paresVivos(of.pares).map((p: any) => ({
              estado: p.estado,
              celula: p.celulaActual,
              subPaso: p.subPasoActual,
              subPasoInyeccion: p.subPasoInyeccion,
            })),
            estaciones,
          ),
          programa,
        };
      }),
    };
  }
}

/** Número mágico de la planta: lo que mueve cada proceso por día (Mauricio Sierra). */
export const META_DIARIA_DEFAULT = 1206;
/** Divisor de la meta mensual cuando nadie configuró el calendario (trabajan sábados). */
const HABILES_POR_DEFECTO = 24;
const CELULAS_META: string[] = ['CORTE', 'GUARNICION', 'ALMACEN', 'INYECCION', 'PT'];

/**
 * Los pares que ocupan un cupo del programado HOY: cada par dado de baja o marcado
 * de segunda que ya tiene reposición cede su cupo a la reposición (la cadena
 * par → -R1 → -R2 es UN cupo). Sin esto, la reposición no contaba y una orden con
 * una baja se quedaba en 19/20 para siempre.
 */
function paresVivos(pares: readonly any[]): any[] {
  const reemplazados = new Set(pares.filter((p) => p.reponeAParId != null).map((p) => p.reponeAParId));
  return pares.filter((p) => !reemplazados.has(p.id));
}

/** Programado vs nacidos vs terminados por producto × talla, a partir de la OF cargada con OP y pares. */
function programaDeOf(
  of: any,
  estaciones: readonly EstacionDef[] = [],
): {
  productoConfiguradoId: number;
  producto: string;
  productoCodigo: string;
  tallaId: number;
  talla: string;
  programado: number;
  nacidos: number;
  /** Etiquetas impresas por adelantado que todavía no nacen (no son pares). */
  reservados: number;
  /** Primeras terminadas: las que completan el pedido. */
  terminados: number;
  /** Segundas terminadas: se venden aparte y su cupo lo completa la reposición. */
  segundas: number;
  /** Avance acumulado por estación, igual que la cabecera de la orden. */
  porEstacion: Record<string, number>;
}[] {
  const pares: any[] = of.pares ?? [];
  const vivos = paresVivos(pares);
  const deLinea = (lista: any[], pcId: number, tallaId: number) =>
    lista.filter((p) => p.productoConfiguradoId === pcId && p.tallaId === tallaId);
  const out: ReturnType<typeof programaDeOf> = [];
  for (const l of (of.op?.lineas ?? []) as any[]) {
    for (const t of (l.tallas ?? []) as any[]) {
      if (!(t.cantAProducir > 0)) continue;
      // Nacidos = cupos abiertos (los originales; una reposición no abre cupo nuevo).
      const originales = deLinea(pares, l.productoConfiguradoId, t.tallaId).filter((p) => !p.reponeAParId);
      // Avance = el par que hoy ocupa cada cupo (el original o su última reposición).
      const suyos = deLinea(vivos, l.productoConfiguradoId, t.tallaId);
      out.push({
        productoConfiguradoId: l.productoConfiguradoId,
        producto: l.productoConfigurado?.nombreComercial ?? '',
        productoCodigo: l.productoConfigurado?.codigo ?? '',
        tallaId: t.tallaId,
        talla: String(t.talla?.valor ?? t.tallaId),
        programado: t.cantAProducir,
        nacidos: originales.filter((p) => p.estado !== 'CANCELADO').length,
        reservados: ((of.etiquetasReservadas ?? []) as any[]).filter(
          (r) => r.productoConfiguradoId === l.productoConfiguradoId && r.tallaId === t.tallaId,
        ).length,
        terminados: suyos.filter((p) => p.estado === 'TERMINADO' && p.calidad !== 'SEGUNDA').length,
        segundas: deLinea(pares, l.productoConfiguradoId, t.tallaId)
          .filter((p) => p.estado === 'TERMINADO' && p.calidad === 'SEGUNDA').length,
        porEstacion: paresPorEstacion(
          suyos.map((p) => ({
            estado: p.estado,
            celula: p.celulaActual,
            subPaso: p.subPasoActual,
            subPasoInyeccion: p.subPasoInyeccion,
          })),
          estaciones,
        ),
      });
    }
  }
  return out;
}

/** Lo que trae una etiqueta reservada para imprimirse (mismos datos que la del par). */
const SELECT_ETIQUETA_RESERVADA = {
  id: true,
  codigo: true,
  talla: { select: { valor: true } },
  productoConfigurado: {
    select: {
      codigo: true,
      nombreComercial: true,
      referencia: { select: { codigo: true } },
      marca: { select: { nombre: true, linea: { select: { codigo: true, nombre: true } } } },
    },
  },
} as const;

/** Los datos de la etiqueta de la lengua de un par recién nacido. */
function datosEtiqueta(n: any, consecutivoOF: number) {
  return {
    id: n.id,
    codigo: n.codigo,
    talla: String(n.talla.valor),
    producto: n.productoConfigurado?.nombreComercial ?? '',
    productoCodigo: n.productoConfigurado?.codigo ?? '',
    referencia: n.productoConfigurado?.referencia?.codigo ?? '',
    marca: n.productoConfigurado?.marca?.nombre ?? '',
    linea: n.linea?.nombre ?? '',
    of: consecutivoOF,
  };
}

/** Igual que la de un par, pero la línea sale del pedido (el par aún no existe). */
function datosEtiquetaReservada(r: any, consecutivoOF: number, op: any) {
  return datosEtiqueta(
    { ...r, linea: op?.linea ?? r.productoConfigurado?.marca?.linea ?? null },
    consecutivoOF,
  );
}
