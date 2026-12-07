import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { siguienteConsecutivo } from '../prisma/consecutivo';
import { liberarReservasDeOp } from '../compras/reserva-insumos';
import { DespacharDto } from './dto/despachar.dto';
import { construirLineasDespacho } from './despacho-lineas';
import { DispatchError, planDispatch, TallaDespachable } from './dispatch-plan';
import { pendingOf, undispatchedOf } from '../pedidos/op/op-need';
import { normalizarCodigoPar } from '../fabricacion/fabricacion-core';
import { PtReassignmentService } from '../pedidos/reassignment/pt-reassignment.service';
import { EscaneoError, ParEscaneado, planEscaneo, PlanEscaneo, TallaDelPedido } from './despacho-escaneo-core';

const CAMBIO_EN_CURSO = 'El pedido cambió mientras se despachaba, vuelve a intentar';

/** "DSP-8 (pedido OC-44, WAL DOTACIONES)": dónde salió un par, para el aviso de repetido. */
function dondeSalio(dp: any): string | undefined {
  const d = dp?.despacho;
  if (!d?.consecutivo) return undefined;
  const oc = d.op?.oc;
  return `DSP-${d.consecutivo}` + (oc ? ` (pedido OC-${oc.consecutivo}, ${oc.cliente?.nombre ?? 'sin cliente'})` : '');
}

interface Usuario {
  sub: number;
  role: string;
}

@Injectable()
export class DespachoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reasignacion: PtReassignmentService,
  ) {}

  private readonly opInclude = {
    oc: { include: { cliente: true } },
    lineas: {
      include: {
        tallas: {
          include: { reservas: { include: { inventarioPT: { include: { bodega: true } } } } },
        },
      },
    },
  } as const;

  /** Las tallas de la OP con lo que tienen reservado en bodega, listas para planear el despacho. */
  private tallasDespachables(op: any): TallaDespachable[] {
    return op.lineas.flatMap((l: any) =>
      l.tallas.map((t: any) => ({
        opLineaTallaId: t.id,
        productoConfiguradoId: l.productoConfiguradoId,
        tallaId: t.tallaId,
        cantAmarrada: t.cantAmarrada,
        cantAProducir: t.cantAProducir,
        reassignedOut: t.reassignedOut,
        dispatched: t.dispatched,
        reservas: (t.reservas ?? []).map((r: any) => ({
          reservaId: r.id,
          inventarioPTId: r.inventarioPTId,
          bodegaId: r.inventarioPT.bodegaId,
          prioridad: r.inventarioPT.bodega?.prioridad ?? 100,
          // El grado sale del saldo del que se reservó, no de la línea: es lo
          // que físicamente sale de bodega.
          calidad: r.inventarioPT.calidad ?? 'PRIMERA',
          cantidad: r.cantidad,
        })),
      })),
    );
  }

  /**
   * Despacho con escaneo: valida los códigos contra la OP y devuelve lo que sale por talla
   * y lo que hay que traer de otros pedidos (lo escaneado que este pedido no tenía reservado).
   */
  private async planearEscaneo(op: any, codigos: string[], sinCodigo: { opLineaTallaId: number; quantity: number }[]): Promise<{ pares: any[]; plan: PlanEscaneo }> {
    const pares = await this.prisma.par.findMany({
      where: { codigo: { in: codigos } },
      select: {
        id: true, codigo: true, productoConfiguradoId: true, tallaId: true, calidad: true,
        estado: true, celulaActual: true,
        despachoPar: {
          select: {
            id: true,
            despacho: { select: { consecutivo: true, op: { select: { oc: { select: { consecutivo: true, cliente: { select: { nombre: true } } } } } } } },
          },
        },
      },
    });
    const faltan = codigos.filter((c) => !pares.some((p: any) => p.codigo === c));
    if (faltan.length)
      throw new BadRequestException(faltan.length > 1 ? `No existen los pares ${faltan.join(', ')}` : `No existe el par ${faltan[0]}`);
    const escaneados: ParEscaneado[] = pares.map((p: any) => ({
      parId: p.id, codigo: p.codigo, productoConfiguradoId: p.productoConfiguradoId, tallaId: p.tallaId,
      calidad: p.calidad, estado: p.estado, celulaActual: p.celulaActual, yaDespachado: !!p.despachoPar, despachadoEn: dondeSalio(p.despachoPar),
    }));
    const tallas: TallaDelPedido[] = op.lineas.flatMap((l: any) =>
      l.tallas.map((t: any) => ({
        opLineaTallaId: t.id, productoConfiguradoId: l.productoConfiguradoId, tallaId: t.tallaId,
        calidad: l.calidad ?? 'PRIMERA', cantAmarrada: t.cantAmarrada, cantAProducir: t.cantAProducir,
        reassignedOut: t.reassignedOut, dispatched: t.dispatched,
        reservado: (t.reservas ?? []).reduce((a: number, r: any) => a + r.cantidad, 0),
      })),
    );
    try {
      return { pares, plan: planEscaneo(escaneados, tallas, sinCodigo) };
    } catch (e) {
      if (e instanceof EscaneoError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /**
   * Trae para `op` los pares que se cargaron y que otro pedido tenía reservados: primero de
   * los pedidos de stock, después de los más nuevos. Es el traslado que gerencia hacía a
   * mano (pasar pares), con su registro y su motivo.
   */
  private async traerDeOtrosPedidos(tx: any, op: any, f: PlanEscaneo['faltantes'][number], consecutivoDespacho: number, userId: number) {
    const reservas = await tx.reservaInventarioPT.findMany({
      where: {
        inventarioPT: { productoConfiguradoId: f.productoConfiguradoId, tallaId: f.tallaId, calidad: f.calidad },
        opLineaTalla: { opLinea: { opId: { not: op.id }, op: { estado: { in: ['CREADA', 'AMARRADA', 'EN_PRODUCCION'] } } } },
      },
      include: { opLineaTalla: { include: { opLinea: { include: { op: { include: { oc: true } } } } } } },
    });
    const porOp = new Map<number, { op: any; cantidad: number }>();
    for (const r of reservas) {
      const o = r.opLineaTalla.opLinea.op;
      const prev = porOp.get(o.id);
      if (prev) prev.cantidad += r.cantidad;
      else porOp.set(o.id, { op: o, cantidad: r.cantidad });
    }
    const donantes = [...porOp.values()].sort(
      (a, b) => Number(b.op.oc.paraStock) - Number(a.op.oc.paraStock) || b.op.id - a.op.id,
    );
    // Primero lo que está libre en bodega (sin reserva de nadie): no se le quita a ningún pedido.
    let resto = f.faltan;
    resto -= await this.reasignacion.takeFreeEnTx(tx, op.id, {
      productoConfiguradoId: f.productoConfiguradoId, tallaId: f.tallaId, calidad: f.calidad, quantity: resto,
    });
    for (const d of donantes) {
      if (resto <= 0) break;
      const c = Math.min(resto, d.cantidad);
      await this.reasignacion.moveEnTx(
        tx,
        d.op.id,
        op.id,
        { productoConfiguradoId: f.productoConfiguradoId, tallaId: f.tallaId, calidad: f.calidad, quantity: c, reason: '' },
        userId,
        `Traslado automático al despachar DSP-${consecutivoDespacho} (pares escaneados al cargar)`,
      );
      resto -= c;
    }
    if (resto > 0)
      throw new BadRequestException(
        `Se escanearon ${f.faltan} pares que el pedido no tenía reservados, y no hay pares libres en bodega ni otros pedidos con pares reservados de esa talla para completarlos (faltan ${resto})`,
      );
  }

  async despachar(dto: DespacharDto, user: Usuario) {
    const op = await this.prisma.ordenProduccion.findUnique({
      where: { id: dto.opId },
      include: this.opInclude,
    });
    if (!op) throw new NotFoundException(`OP ${dto.opId} no existe`);
    if (op.estado === 'DESPACHADA') throw new BadRequestException('La OP ya fue despachada');
    // AMARRADA = salió toda de bodega; EN_PRODUCCION = se fabrica y su estado no
    // cambia al terminar: lo que manda es lo que ya está reservado en PT (abajo).
    if (op.estado !== 'AMARRADA' && op.estado !== 'EN_PRODUCCION')
      throw new BadRequestException('Solo se puede despachar una OP amarrada o en producción');

    // Despacho con escaneo: los códigos definen qué sale (y de qué talla), como un parcial.
    // Los pares sin etiqueta (inventario inicial) salen en el mismo despacho por cantidad (`lines`).
    // La pistola teclea según el idioma del teclado: el guion puede llegar como `'`.
    const codigos = [...new Set((dto.parCodes ?? []).map((c) => normalizarCodigoPar(c)).filter(Boolean))];
    let escaneo: { pares: any[]; plan: PlanEscaneo } | null = null;
    if (dto.parCodes) {
      if (codigos.length !== dto.parCodes.length) throw new BadRequestException('Hay códigos de par repetidos en el despacho');
      escaneo = await this.planearEscaneo(op, codigos, dto.lines ?? []);
    }
    const lineasPedidas = escaneo ? escaneo.plan.lines : (dto.lines ?? null);

    const parcial = lineasPedidas != null;
    if (!parcial) {
      // El despacho de siempre (sin `lines`): sale todo y el pedido tiene que estar
      // completo. Producción pendiente = lo que el pedido necesita (amarrado de bodega +
      // programado a fabricar − lo cedido a otro pedido) menos lo que ya tiene
      // reservado y lo que ya salió en despachos parciales. `cantAProducir` no baja al
      // producir: es lo programado, y así lo leen el corte y los tableros.
      const faltan = op.lineas.reduce(
        (acc: number, l: any) => acc + l.tallas.reduce((a: number, t: any) => a + pendingOf(t), 0),
        0,
      );
      if (faltan > 0)
        throw new BadRequestException(
          `OP con producción pendiente: faltan ${faltan} pares por terminar; no se puede despachar completa (despacha una parte)`,
        );
    }

    const tallas = this.tallasDespachables(op);
    // Con faltantes (se cargó lo que otro pedido tenía reservado) el plan real se arma adentro
    // de la transacción, después del traslado; acá solo se valida el resto.
    const hayTraslado = (escaneo?.plan.faltantes.length ?? 0) > 0;
    let plan!: ReturnType<typeof planDispatch>;
    const planear = (ts: TallaDespachable[]) => {
      try {
        return planDispatch(ts, lineasPedidas);
      } catch (e) {
        if (e instanceof DispatchError) throw new BadRequestException(e.message);
        throw e;
      }
    };
    if (!hayTraslado) plan = planear(tallas);

    // La regla de cartera aplica igual a cada despacho, parcial o total.
    const estado = op.oc.cliente.estadoCartera;
    const bloqueada = estado === 'VENCIDO' || estado === 'BLOQUEADO';
    if (bloqueada) {
      if (!dto.autorizar)
        throw new ConflictException(
          `Cliente con cartera ${estado} — requiere autorización del gerente`,
        );
      if (user.role !== 'GERENTE' && user.role !== 'ADMIN')
        throw new ForbiddenException(
          'Solo un gerente puede autorizar el despacho',
        );
    }

    const tallaIds: number[] = tallas.map((t) => t.opLineaTallaId).filter((id) => id != null);

    return this.prisma.$transaction(async (tx) => {
      // La OP primero (mismo orden que la reasignación de pares): dos despachos de la
      // misma OP, o un despacho y una reasignación, no se cruzan.
      await tx.$queryRaw`SELECT id FROM "OrdenProduccion" WHERE id = ${op.id} FOR UPDATE`;
      const vigente = await tx.ordenProduccion.findUnique({ where: { id: op.id }, select: { estado: true } });
      if (vigente?.estado !== 'AMARRADA' && vigente?.estado !== 'EN_PRODUCCION')
        throw new ConflictException(CAMBIO_EN_CURSO);

      const consecutivo = await siguienteConsecutivo(tx, 'despacho');

      if (hayTraslado) {
        for (const f of escaneo!.plan.faltantes) await this.traerDeOtrosPedidos(tx, op, f, consecutivo, user.sub);
        const fresca = await tx.ordenProduccion.findUnique({ where: { id: op.id }, include: this.opInclude });
        plan = planear(this.tallasDespachables(fresca));
      }
      const lineas = construirLineasDespacho(plan.takes);

      for (const r of plan.takes) {
        const res = await tx.inventarioPT.updateMany({
          where: {
            id: r.inventarioPTId,
            cantDisponible: { gte: r.cantidad },
            cantReservada: { gte: r.cantidad },
          },
          data: {
            cantDisponible: { decrement: r.cantidad },
            cantReservada: { decrement: r.cantidad },
          },
        });
        if (res.count === 0)
          throw new ConflictException(
            `Inventario insuficiente al despachar (producto ${r.productoConfiguradoId}, talla ${r.tallaId}, bodega ${r.bodegaId}) — reintentá o revisá reservas`,
          );
        // Las reservas se leyeron fuera de la transacción: si una reasignación de pares
        // (o la entrada de un par a PT) la cambió en el medio, no se despacha con datos
        // viejos. Si sale entera se borra; si sale una parte, baja.
        const tocada =
          r.cantidad === r.reservaCantidad
            ? await tx.reservaInventarioPT.deleteMany({ where: { id: r.reservaId, cantidad: r.reservaCantidad } })
            : await tx.reservaInventarioPT.updateMany({
                where: { id: r.reservaId, cantidad: r.reservaCantidad },
                data: { cantidad: { decrement: r.cantidad } },
              });
        if (tocada.count === 0) throw new ConflictException(CAMBIO_EN_CURSO);
      }
      // Lo despachado sube lo mismo que bajó la reserva: deja de contar como pendiente.
      for (const [id, c] of plan.perTalla)
        await tx.ordenProduccionLineaTalla.update({ where: { id }, data: { dispatched: { increment: c } } });

      // El despacho total sale con TODO lo reservado: si le llegó una reserva nueva
      // (recibió pares) en el medio, quedaría colgando de una OP cerrada.
      if (!parcial && tallaIds.length > 0) {
        const quedan = await tx.reservaInventarioPT.count({ where: { opLineaTallaId: { in: tallaIds } } });
        if (quedan > 0) throw new ConflictException(CAMBIO_EN_CURSO);
      }

      // Kardex: una SALIDA por reserva despachada, trazable al despacho.
      // La línea de la OP se sella en el movimiento (kardex PT por línea).
      await tx.movimientoInventario.createMany({
        data: plan.takes.map((r) => ({
          tipo: 'SALIDA' as const,
          motivo: 'DESPACHO' as const,
          inventarioPTId: r.inventarioPTId,
          cantidad: r.cantidad,
          referencia: `DSP-${consecutivo}`,
          usuarioId: user.sub,
          lineaId: op.lineaId ?? null,
        })),
      });

      // ¿Ya salió todo? Se decide con lo despachado leído DESPUÉS del lock (un despacho
      // parcial anterior pudo terminar entre la lectura de afuera y el lock).
      const actuales = await tx.ordenProduccionLineaTalla.findMany({
        where: { opLinea: { opId: op.id } },
        select: { id: true, cantAmarrada: true, cantAProducir: true, reassignedOut: true, dispatched: true },
      });
      const cierra = actuales.every((t: any) => undispatchedOf(t) === 0);

      // Número de entrega dentro de la OP: la OP está bloqueada (FOR UPDATE arriba), así
      // que dos despachos simultáneos no sacan el mismo número; el @@unique(opId,
      // deliveryNumber) lo respalda. No es un consecutivo global: es el ordinal del pedido.
      const previas = await tx.despacho.aggregate({ where: { opId: op.id }, _max: { deliveryNumber: true } });
      const deliveryNumber = (previas._max.deliveryNumber ?? 0) + 1;

      const despacho = await tx.despacho.create({
        data: {
          consecutivo,
          opId: op.id,
          // Destino sellado en el remito. La OC ya congeló su dirección al crearse
          // (de la sede elegida o de la principal), así que acá solo se copia.
          direccionEntrega: op.oc.direccionDespacho ?? null,
          autorizadoPorId: bloqueada ? user.sub : null,
          motivoAutorizacion: bloqueada ? (dto.motivo ?? null) : null,
          deliveryNumber,
          isFinal: cierra,
          lineas: { create: lineas },
        },
      });

      // Los pares escaneados quedan atados a este despacho (y ya no pueden salir otra vez).
      if (escaneo) {
        try {
          await tx.despachoPar.createMany({ data: escaneo.pares.map((p: any) => ({ despachoId: despacho.id, parId: p.id })) });
        } catch (e: any) {
          if (e?.code === 'P2002') throw new ConflictException('Uno de los pares ya salió en otro despacho, vuelve a escanear');
          throw e;
        }
      }

      if (!cierra) return { ...despacho, opClosed: false };

      // Si al cerrar queda algo reservado (más de lo que el pedido necesitaba), se
      // suelta en bodega: una OP despachada no puede seguir ocupando stock.
      const sobrantes = await tx.reservaInventarioPT.findMany({
        where: { opLineaTallaId: { in: actuales.map((t: any) => t.id) } },
        orderBy: [{ inventarioPTId: 'asc' }, { id: 'asc' }],
      });
      for (const r of sobrantes) {
        await tx.reservaInventarioPT.delete({ where: { id: r.id } });
        await tx.inventarioPT.update({
          where: { id: r.inventarioPTId },
          data: { cantReservada: { decrement: r.cantidad } },
        });
      }

      await tx.ordenProduccion.update({
        where: { id: op.id },
        data: { estado: 'DESPACHADA' },
      });
      // La producción terminó: el amarre de insumos de esta OP ya cumplió y se
      // libera (el consumo real por OF es de Fase B).
      await liberarReservasDeOp(tx, op.id);
      await tx.ordenCompra.update({
        where: { id: op.ocId },
        data: { estado: 'CERRADA' },
      });
      return { ...despacho, opClosed: true };
    });
  }

  listar() {
    return this.prisma.despacho.findMany({
      orderBy: { consecutivo: 'desc' },
      select: {
        id: true,
        consecutivo: true,
        fecha: true,
        direccionEntrega: true,
        autorizadoPorId: true,
        deliveryNumber: true,
        isFinal: true,
        factura: { select: { id: true, consecutivo: true } },
        // Para la lista: cuántos pares salieron y si es parte de un despacho parcial
        // (la OP sigue abierta o salió en más de un despacho).
        lineas: { select: { cantidad: true } },
        op: {
          select: {
            consecutivo: true,
            estado: true,
            _count: { select: { despachos: true } },
            oc: { select: { cliente: { select: { nombre: true } } } },
          },
        },
      },
    });
  }

  async obtener(id: number) {
    const d = await this.prisma.despacho.findUnique({
      where: { id },
      include: {
        op: { select: { consecutivo: true, oc: { select: { cliente: { select: { nombre: true } } } } } },
        autorizadoPor: { select: { username: true } },
        lineas: {
          include: { productoConfigurado: true, talla: true, bodega: true },
        },
        // Los pares que se escanearon al cargar (los sin código no tienen registro por par).
        pares: {
          orderBy: { id: 'asc' },
          select: { par: { select: { codigo: true, tallaId: true, productoConfiguradoId: true } } },
        },
      },
    });
    if (!d) throw new NotFoundException(`Despacho ${id} no existe`);
    return d;
  }
}
