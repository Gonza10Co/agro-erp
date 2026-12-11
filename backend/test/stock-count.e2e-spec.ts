import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

jest.setTimeout(60000);

// Conteo de bodega: imprimir y leer no mueven el saldo; aplicar lo fija en lo leído.
describe('Conteo de bodega (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;
  let productId = 0;
  let sizeId = 0;
  let warehouseId = 0;
  let countId = 0;
  let codes: string[] = [];
  const COD = 'E2E-STOCK-COUNT';
  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const post = (path: string, body: object = {}) => http().post(path).set(auth()).send(body);
  const detail = async () => (await http().get(`/stock-counts/${countId}`).set(auth()).expect(200)).body;
  const balance = async () => (await prisma.inventarioPT.findFirstOrThrow({ where: { productoConfiguradoId: productId, tallaId: sizeId } })).cantDisponible;

  async function clean() {
    const prod = await prisma.productoConfigurado.findUnique({ where: { codigo: COD } });
    if (!prod) return;
    const counts = { some: { productId: prod.id } };
    const ids = (await prisma.stockCount.findMany({ where: { products: counts } })).map((c) => c.id);
    await prisma.stockCountScan.deleteMany({ where: { countId: { in: ids } } });
    await prisma.stockLabel.deleteMany({ where: { countId: { in: ids } } });
    await prisma.stockCountProduct.deleteMany({ where: { countId: { in: ids } } });
    await prisma.stockCount.deleteMany({ where: { id: { in: ids } } });
    await prisma.par.deleteMany({ where: { productoConfiguradoId: prod.id } });
    await prisma.movimientoInventario.deleteMany({ where: { inventarioPT: { productoConfiguradoId: prod.id } } });
    await prisma.inventarioPT.deleteMany({ where: { productoConfiguradoId: prod.id } });
    await prisma.productoConfigurado.delete({ where: { id: prod.id } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    prisma = app.get(PrismaService);
    const login = await http().post('/auth/login').send({ username: 'admin', password: 'admin123' });
    token = login.body.accessToken;
    await clean();
    const ref = await prisma.referencia.findFirstOrThrow({ where: { activo: true } });
    const brand = await prisma.marca.findFirstOrThrow({ where: { activo: true } });
    sizeId = ref.tallaMinId;
    productId = (await prisma.productoConfigurado.create({ data: { codigo: COD, nombreComercial: 'BOTA CONTEO E2E', referenciaId: ref.id, marcaId: brand.id } })).id;
    warehouseId = (await prisma.bodega.findFirstOrThrow({ where: { tipo: 'PROPIA', activo: true }, orderBy: { prioridad: 'asc' } })).id;
    await prisma.inventarioPT.create({ data: { productoConfiguradoId: productId, tallaId: sizeId, bodegaId: warehouseId, cantDisponible: 10, cantReservada: 2 } });
    // Un par con código que el sistema cree en bodega y nadie va a leer.
    await prisma.par.create({ data: { codigo: 'OF999901-0001', ofId: null, productoConfiguradoId: productId, tallaId: sizeId, estado: 'TERMINADO', celulaActual: 'PT' } });
  });
  afterAll(async () => { await clean(); await app.close(); });

  it('abre un solo conteo a la vez', async () => {
    countId = (await post('/stock-counts', { productIds: [productId] }).expect(201)).body.id;
    await post('/stock-counts', { productIds: [productId] }).expect(409);
  });

  it('imprime códigos INV seguidos sin tocar el saldo', async () => {
    const a = (await post(`/stock-counts/${countId}/labels`, { productId, sizeId, quantity: 3 }).expect(201)).body;
    const b = (await post(`/stock-counts/${countId}/labels`, { productId, sizeId, quantity: 2 }).expect(201)).body;
    codes = [...a.codes, ...b.codes];
    expect(codes.map((c) => c.split('-')[1])).toEqual(['0001', '0002', '0003', '0004', '0005']);
    expect(await balance()).toBe(10);
    await post(`/stock-counts/${countId}/labels`, { productId, sizeId, quantity: 201 }).expect(400);
  });

  it('leer hace nacer el par una sola vez y no toca el saldo', async () => {
    const first = (await post(`/stock-counts/${countId}/scans`, { code: codes[0].replace('-', "'").toLowerCase() }).expect(201)).body;
    expect(first).toMatchObject({ result: 'COUNTED', code: codes[0], scanned: 1 });
    expect((await post(`/stock-counts/${countId}/scans`, { code: codes[0] }).expect(201)).body).toMatchObject({ result: 'REPEATED', scanned: 1 });
    // Dos lecturas del mismo sticker a la vez (reintento): un solo par.
    const par = await Promise.all([1, 2].map(() => post(`/stock-counts/${countId}/scans`, { code: codes[1] })));
    expect(par.map((r) => r.body.result).sort()).toEqual(['COUNTED', 'REPEATED']);
    expect(await balance()).toBe(10);
    const born = await prisma.par.findUniqueOrThrow({ where: { codigo: codes[0] }, include: { eventos: true } });
    expect(born).toMatchObject({ ofId: null, estado: 'TERMINADO', celulaActual: 'PT', eventos: [] });
    await http().get(`/fabricacion/par/${codes[0]}`).set(auth()).expect(200);
    await post(`/stock-counts/${countId}/scans`, { code: 'INV999-0001' }).expect(404);
  });

  it('anula un sticker sin leer, no uno ya leído', async () => {
    await post(`/stock-counts/${countId}/labels/void`, { code: codes[4] }).expect(201);
    await post(`/stock-counts/${countId}/labels/void`, { code: codes[0] }).expect(409);
    await post(`/stock-counts/${countId}/scans`, { code: codes[4] }).expect(409);
  });

  it('resume diferencias, stickers sin leer y pares que no aparecieron', async () => {
    const { summary } = await detail();
    expect(summary.rows).toEqual([expect.objectContaining({ system: 10, reserved: 2, printed: 4, scanned: 2, counted: 2, difference: -8, error: null })]);
    expect(summary.unreadLabels).toEqual([codes[2], codes[3]]);
    expect(summary.missingPairs).toEqual(['OF999901-0001']);
  });

  it('no aplica si lo revisado ya cambió; aplicado, el saldo queda en lo leído', async () => {
    await post(`/stock-counts/${countId}/apply`, { counted: 1, system: 10 }).expect(409);
    const res = (await post(`/stock-counts/${countId}/apply`, { counted: 2, system: 10 }).expect(201)).body;
    expect(res.reference).toMatch(/^AJ-\d+$/);
    expect(await balance()).toBe(2);
    const mov = await prisma.movimientoInventario.findMany({ where: { referencia: res.reference } });
    expect(mov.map((m) => [m.tipo, Number(m.cantidad)])).toEqual([['SALIDA', 8]]);
    expect((await prisma.par.findUniqueOrThrow({ where: { codigo: 'OF999901-0001' } })).missingSince).not.toBeNull();
    await post(`/stock-counts/${countId}/scans`, { code: codes[2] }).expect(409);
    expect((await detail()).status).toBe('APPLIED');
  });
});
