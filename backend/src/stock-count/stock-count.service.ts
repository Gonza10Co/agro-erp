import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { siguienteConsecutivo } from '../prisma/consecutivo';
import { normalizarCodigoPar } from '../fabricacion/fabricacion-core';
import { ApplyCountDto, OpenCountDto, PrintLabelsDto } from './dto/stock-count.dto';
import { CountSummary, labelCode, scanRejection, summarizeCount } from './stock-count-core';

type Db = Prisma.TransactionClient;

const PRODUCT_SELECT = {
  id: true,
  codigo: true,
  nombreComercial: true,
  referencia: { select: { codigo: true, nombreInterno: true, tallaMin: { select: { valor: true } }, tallaMax: { select: { valor: true } } } },
  marca: { select: { nombre: true, lineaId: true } },
  opciones: { select: { opcion: { select: { nombre: true, grupoOpcion: { select: { codigo: true } } } } } },
} satisfies Prisma.ProductoConfiguradoSelect;

@Injectable()
export class StockCountService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.stockCount.findMany({
      orderBy: { number: 'desc' },
      take: 20,
      include: { openedBy: { select: { username: true } }, closedBy: { select: { username: true } } },
    });
  }

  async open(dto: OpenCountDto, userId: number) {
    const products = await this.prisma.productoConfigurado.count({ where: { id: { in: dto.productIds }, activo: true } });
    if (products !== dto.productIds.length) throw new BadRequestException('Uno de los productos no existe o está inactivo');
    const warehouse = await this.prisma.bodega.findFirst({ where: { tipo: 'PROPIA', activo: true }, orderBy: { prioridad: 'asc' } });
    if (!warehouse) throw new BadRequestException('No hay bodega PROPIA configurada');
    return this.prisma.$transaction(async (tx) => {
      // Dos personas abriendo a la vez: la segunda espera y encuentra el conteo de la primera.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('stock_count_open'))`;
      const open = await tx.stockCount.findFirst({ where: { status: 'OPEN' }, select: { number: true } });
      if (open) throw new ConflictException(`Ya hay un conteo abierto (el ${open.number}): ciérralo antes de abrir otro`);
      const number = await siguienteConsecutivo(tx, 'stockCount');
      return tx.stockCount.create({
        data: { number, warehouseId: warehouse.id, openedById: userId, products: { create: dto.productIds.map((productId) => ({ productId })) } },
      });
    });
  }

  async addProduct(id: number, productId: number) {
    const product = await this.prisma.productoConfigurado.findFirst({ where: { id: productId, activo: true }, select: { id: true } });
    if (!product) throw new BadRequestException('El producto no existe o está inactivo');
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, id);
      return tx.stockCountProduct.upsert({
        where: { countId_productId: { countId: id, productId } }, update: {}, create: { countId: id, productId },
      });
    });
  }

  async printLabels(id: number, dto: PrintLabelsDto) {
    const [product, size] = await Promise.all([
      this.prisma.productoConfigurado.findUnique({ where: { id: dto.productId }, select: PRODUCT_SELECT }),
      this.prisma.talla.findUnique({ where: { id: dto.sizeId } }),
    ]);
    if (!product || !size) throw new BadRequestException('El producto o la talla no existen');
    const { tallaMin, tallaMax } = product.referencia;
    if (size.valor < tallaMin.valor || size.valor > tallaMax.valor)
      throw new BadRequestException(`La talla ${size.valor} está fuera del rango de la referencia (${tallaMin.valor} a ${tallaMax.valor})`);
    const quality = dto.quality ?? 'PRIMERA';
    const codes = await this.prisma.$transaction(async (tx) => {
      const count = await this.lockOpen(tx, id);
      if (!count.products.some((p) => p.productId === dto.productId)) throw new BadRequestException('Este producto no está en el conteo');
      // Las anuladas no se borran: la secuencia nunca repite un código.
      const used = await tx.stockLabel.count({ where: { countId: id } });
      const nuevos = Array.from({ length: dto.quantity }, (_, i) => labelCode(count.number, used + i + 1));
      await tx.stockLabel.createMany({
        data: nuevos.map((code) => ({ code, countId: id, productId: dto.productId, sizeId: dto.sizeId, quality })),
      });
      return nuevos;
    });
    return { product, size: size.valor, quality, codes };
  }

  /** Sticker dañado o impreso de más. Si ya se leyó, ese par existe y no se anula. */
  async voidLabel(id: number, codeRead: string) {
    const code = normalizarCodigoPar(codeRead);
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, id);
      const label = await tx.stockLabel.findUnique({ where: { code } });
      if (!label || label.countId !== id) throw new NotFoundException(`El sticker ${code} no es de este conteo`);
      const res = await tx.stockLabel.updateMany({ where: { id: label.id, parId: null }, data: { voided: true } });
      if (res.count === 0) throw new ConflictException(`El sticker ${code} ya se leyó: ese par quedó contado`);
      return { code, voided: true };
    });
  }

  /**
   * Cuenta un par. Repetir la misma lectura (doble pistolazo o reintento sin señal) no
   * duplica: responde REPEATED. No toca el saldo.
   */
  async scan(id: number, codeRead: string, userId: number) {
    const code = normalizarCodigoPar(codeRead);
    return this.prisma.$transaction(async (tx) => {
      const count = await this.lockOpen(tx, id);
      const productIds = count.products.map((p) => p.productId);
      let pair = await this.findPair(tx, code);
      if (!pair) {
        const label = await tx.stockLabel.findUnique({ where: { code }, include: { product: { select: { marca: { select: { lineaId: true } } } } } });
        if (!label) throw new NotFoundException(`El código ${code} no existe`);
        if (label.voided) throw new ConflictException(`El sticker ${code} está anulado: imprime otro para este par`);
        if (!productIds.includes(label.productId)) throw new ConflictException('Este producto no está en el conteo');
        // El par nace aquí, ya en bodega. Sin OF y sin evento: no es producción de hoy.
        const born = await tx.par.create({
          data: {
            codigo: code, ofId: null, productoConfiguradoId: label.productId, tallaId: label.sizeId, calidad: label.quality,
            estado: 'TERMINADO', celulaActual: 'PT', lineaId: label.product.marca.lineaId,
          },
        });
        await tx.stockLabel.update({ where: { id: label.id }, data: { parId: born.id } });
        pair = (await this.findPair(tx, code))!;
      }
      const dsp = pair.despachoPar?.despacho.consecutivo;
      const rejection = scanRejection(
        { productId: pair.productoConfiguradoId, status: pair.estado, cell: pair.celulaActual, dispatchedIn: dsp != null ? `DSP-${dsp}` : null },
        productIds,
      );
      if (rejection) throw new ConflictException(`${code}: ${rejection}`);
      const created = await tx.stockCountScan.createMany({ data: [{ countId: id, parId: pair.id, userId }], skipDuplicates: true });
      if (pair.missingSince) await tx.par.update({ where: { id: pair.id }, data: { missingSince: null } });
      const scanned = await tx.stockCountScan.count({
        where: { countId: id, par: { productoConfiguradoId: pair.productoConfiguradoId, tallaId: pair.tallaId, calidad: pair.calidad } },
      });
      return {
        result: created.count === 1 ? ('COUNTED' as const) : ('REPEATED' as const),
        code, productId: pair.productoConfiguradoId, sizeId: pair.tallaId, product: pair.productoConfigurado.nombreComercial, size: pair.talla.valor, quality: pair.calidad,
        /** Pares leídos de este mismo producto, talla y calidad. */
        scanned,
      };
    });
  }

  async detail(id: number) {
    const count = await this.prisma.stockCount.findUnique({
      where: { id },
      include: {
        products: { select: { product: { select: PRODUCT_SELECT } } },
        openedBy: { select: { username: true } }, closedBy: { select: { username: true } },
      },
    });
    if (!count) throw new NotFoundException('El conteo no existe');
    // Cerrado, el resumen ya no dice nada: los saldos siguieron moviéndose.
    const summary = count.status === 'OPEN' ? await this.summary(this.prisma, count) : null;
    const { products, ...rest } = count;
    const reservedBy = summary?.totals.errors ? await this.reservations(count.warehouseId, summary.rows.filter((r) => r.error)) : [];
    return { ...rest, products: products.map((p) => p.product), summary, reservedBy };
  }

  /** Qué pedidos tienen reservadas las tallas que no alcanzan: primero los de stock, que no le quedan mal a nadie. */
  private async reservations(warehouseId: number, rows: { productId: number; sizeId: number; quality: 'PRIMERA' | 'SEGUNDA' }[]) {
    const found = await this.prisma.reservaInventarioPT.findMany({
      where: { cantidad: { gt: 0 }, inventarioPT: { bodegaId: warehouseId, OR: rows.map((r) => ({ productoConfiguradoId: r.productId, tallaId: r.sizeId, calidad: r.quality })) } },
      select: {
        cantidad: true,
        inventarioPT: { select: { productoConfiguradoId: true, tallaId: true, calidad: true } },
        opLineaTalla: { select: { opLinea: { select: { op: { select: { id: true, oc: { select: { consecutivo: true, paraStock: true } } } } } } } },
      },
    });
    return found
      .map((r) => {
        const op = r.opLineaTalla.opLinea.op;
        return {
          productId: r.inventarioPT.productoConfiguradoId, sizeId: r.inventarioPT.tallaId, quality: r.inventarioPT.calidad,
          opId: op.id, order: op.oc.consecutivo, forStock: op.oc.paraStock, quantity: r.cantidad,
        };
      })
      .sort((a, b) => Number(b.forStock) - Number(a.forStock) || b.order - a.order);
  }

  async apply(id: number, dto: ApplyCountDto, userId: number) {
    return this.prisma.$transaction(
      async (tx) => {
        const count = await this.lockOpen(tx, id);
        const productIds = count.products.map((p) => p.productId);
        // Con los saldos bloqueados no entra producción ni sale un despacho mientras se fija.
        await tx.$queryRaw`SELECT id FROM "InventarioPT" WHERE "bodegaId" = ${count.warehouseId} AND "productoConfiguradoId" IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`;
        const summary = await this.summary(tx, count);
        if (summary.totals.counted !== dto.counted || summary.totals.system !== dto.system)
          throw new ConflictException('El inventario cambió mientras revisabas: vuelve a revisar las diferencias antes de aplicar');
        if (summary.totals.counted === 0) throw new BadRequestException('Todavía no se ha leído ningún par: aplicar dejaría la bodega en cero');
        if (summary.totals.errors)
          throw new BadRequestException(`Hay ${summary.totals.errors} tallas con más pares reservados que encontrados: libera esas reservas antes de aplicar`);

        const ref = `AJ-${await siguienteConsecutivo(tx, 'ajustePt')}`;
        for (const row of summary.rows.filter((r) => r.difference !== 0)) {
          const key = { productoConfiguradoId: row.productId, tallaId: row.sizeId, bodegaId: count.warehouseId, calidad: row.quality };
          const inv = await tx.inventarioPT.upsert({
            where: { productoConfiguradoId_tallaId_bodegaId_calidad: key },
            update: { cantDisponible: row.counted },
            create: { ...key, cantDisponible: row.counted },
          });
          await tx.movimientoInventario.create({
            data: {
              tipo: row.difference > 0 ? 'ENTRADA' : 'SALIDA', motivo: 'AJUSTE_MANUAL', inventarioPTId: inv.id,
              cantidad: Math.abs(row.difference), referencia: ref, observaciones: `Conteo de bodega ${count.number}`, usuarioId: userId,
            },
          });
        }
        const now = new Date();
        if (summary.missingPairs.length)
          await tx.par.updateMany({ where: { codigo: { in: summary.missingPairs } }, data: { missingSince: now } });
        await tx.stockCount.update({ where: { id }, data: { status: 'APPLIED', closedAt: now, closedById: userId, adjustmentRef: ref } });
        return { reference: ref, totals: summary.totals, missing: summary.missingPairs.length };
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  /** Cancelar no toca saldos. Los pares ya leídos conservan su código. */
  async cancel(id: number, userId: number) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, id);
      return tx.stockCount.update({ where: { id }, data: { status: 'CANCELLED', closedAt: new Date(), closedById: userId } });
    });
  }

  /** Bloquea el conteo para esta transacción y exige que siga abierto. */
  private async lockOpen(tx: Db, id: number) {
    await tx.$queryRaw`SELECT id FROM "StockCount" WHERE id = ${id} FOR UPDATE`;
    const count = await tx.stockCount.findUnique({ where: { id }, include: { products: { select: { productId: true } } } });
    if (!count) throw new NotFoundException('El conteo no existe');
    if (count.status !== 'OPEN') throw new ConflictException(`El conteo ${count.number} ya está cerrado`);
    return count;
  }

  private findPair(tx: Db, code: string) {
    return tx.par.findUnique({
      where: { codigo: code },
      select: {
        id: true, productoConfiguradoId: true, tallaId: true, calidad: true, estado: true, celulaActual: true, missingSince: true,
        talla: { select: { valor: true } }, productoConfigurado: { select: { nombreComercial: true } },
        despachoPar: { select: { despacho: { select: { consecutivo: true } } } },
      },
    });
  }

  private async summary(db: Db, count: { id: number; warehouseId: number; openedAt: Date }): Promise<CountSummary> {
    const productIds = (await db.stockCountProduct.findMany({ where: { countId: count.id }, select: { productId: true } })).map((p) => p.productId);
    const balances = await db.inventarioPT.findMany({ where: { bodegaId: count.warehouseId, productoConfiguradoId: { in: productIds } } });
    const labels = await db.stockLabel.findMany({
      where: { countId: count.id, voided: false }, select: { code: true, productId: true, sizeId: true, quality: true, parId: true }, orderBy: { id: 'asc' },
    });
    const pairs = await db.par.findMany({
      where: { productoConfiguradoId: { in: productIds }, estado: 'TERMINADO', celulaActual: 'PT', despachoPar: null, missingSince: null },
      select: {
        codigo: true, productoConfiguradoId: true, tallaId: true, calidad: true,
        countScans: { where: { countId: count.id }, select: { id: true } },
      },
      orderBy: { id: 'asc' },
    });
    // La hora de entrada a PT sale del kardex (la pone el servidor), no del pistolazo.
    const arrivals = await db.movimientoInventario.findMany({
      where: { motivo: 'PRODUCCION', createdAt: { gte: count.openedAt }, inventarioPT: { productoConfiguradoId: { in: productIds } } },
      select: { referencia: true },
    });
    const arrived = new Set(arrivals.map((a) => a.referencia));
    return summarizeCount({
      balances: balances.map((b) => ({
        productId: b.productoConfiguradoId, sizeId: b.tallaId, quality: b.calidad, available: b.cantDisponible, reserved: b.cantReservada,
      })),
      labels: labels.map((l) => ({ code: l.code, productId: l.productId, sizeId: l.sizeId, quality: l.quality, read: l.parId != null })),
      pairs: pairs.map((p) => ({
        code: p.codigo, productId: p.productoConfiguradoId, sizeId: p.tallaId, quality: p.calidad,
        scanned: p.countScans.length > 0, arrivedAfterOpening: arrived.has(p.codigo),
      })),
    });
  }
}
