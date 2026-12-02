import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import * as fs from 'fs';
import * as path from 'path';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { RolesGuard } from './roles.guard';
import { rolPuedeLlamar } from './acceso-por-rol';

/**
 * Barrido de TODOS los controladores reales: ninguna escritura queda abierta para el
 * rol de solo consulta salvo las lecturas revisadas a mano. Si alguien agrega un POST
 * nuevo, queda cerrado solo; si alguien abre uno en la lista blanca, este test avisa.
 */
interface Endpoint {
  metodo: string;
  ruta: string;
  roles?: string[];
  conRolesGuard: boolean;
}

function archivosController(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosController(p);
    return e.name.endsWith('.controller.ts') ? [p] : [];
  });
}

function unir(...partes: string[]): string {
  const r = '/' + partes.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
  return r;
}

function endpoints(): Endpoint[] {
  const raiz = path.resolve(__dirname, '../..');
  const out: Endpoint[] = [];
  for (const archivo of archivosController(raiz)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require(archivo);
    for (const clase of Object.values(mod) as any[]) {
      if (typeof clase !== 'function') continue;
      const base = Reflect.getMetadata(PATH_METADATA, clase);
      if (base === undefined) continue;
      const guardsClase: unknown[] = Reflect.getMetadata(GUARDS_METADATA, clase) ?? [];
      const rolesClase: string[] | undefined = Reflect.getMetadata(ROLES_KEY, clase);
      for (const nombre of Object.getOwnPropertyNames(clase.prototype)) {
        const handler = clase.prototype[nombre];
        if (typeof handler !== 'function' || nombre === 'constructor') continue;
        const sub = Reflect.getMetadata(PATH_METADATA, handler);
        const metodo = Reflect.getMetadata(METHOD_METADATA, handler);
        if (sub === undefined || metodo === undefined) continue;
        const guards: unknown[] = [...guardsClase, ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? [])];
        const subs: string[] = Array.isArray(sub) ? sub : [sub];
        for (const s of subs) {
          out.push({
            metodo: RequestMethod[metodo],
            ruta: unir(String(base), s),
            roles: Reflect.getMetadata(ROLES_KEY, handler) ?? rolesClase,
            conRolesGuard: guards.includes(RolesGuard),
          });
        }
      }
    }
  }
  return out;
}

describe('CONSULTA contra los controladores reales', () => {
  const todos = endpoints();

  it('encuentra los controladores (el barrido no está vacío)', () => {
    expect(todos.length).toBeGreaterThan(100);
    expect(todos.some((e) => e.ruta === '/pedidos/oc' && e.metodo === 'POST')).toBe(true);
  });

  it('solo las escrituras revisadas quedan abiertas', () => {
    const abiertas = todos
      .filter((e) => e.metodo !== 'GET' && rolPuedeLlamar('CONSULTA', e.metodo, e.ruta))
      .map((e) => `${e.metodo} ${e.ruta}`)
      .sort();
    expect(abiertas).toEqual([
      // Cambiar la clave propia (exige la actual): no toca datos del negocio.
      'POST /auth/change-password',
      'POST /auth/login',
      'POST /auth/refresh',
      'POST /inventario/material/ajuste/previsualizar',
      'POST /inventario/pt/ajuste/previsualizar',
      'POST /orders/delivery-estimate',
    ]);
  });

  it('la novedad del pedido es escritura: CONSULTA, JEFE_CORTE y ESTACION quedan afuera', () => {
    const ruta = '/pedidos/oc/:id/follow-up-note';
    expect(todos.some((e) => e.metodo === 'PATCH' && e.ruta === ruta)).toBe(true);
    for (const rol of ['CONSULTA', 'JEFE_CORTE', 'ESTACION']) {
      expect(rolPuedeLlamar(rol, 'PATCH', '/pedidos/oc/7/follow-up-note')).toBe(false);
    }
    // Gerencia y demás roles sin lista blanca sí pasan (los mismos que confirman pedidos).
    for (const rol of ['ADMIN', 'GERENTE']) {
      expect(rolPuedeLlamar(rol, 'PATCH', '/pedidos/oc/7/follow-up-note')).toBe(true);
    }
  });

  it('todos los GET pasan la lista blanca menos los de usuarios', () => {
    const cerrados = todos
      .filter((e) => e.metodo === 'GET' && !rolPuedeLlamar('CONSULTA', e.metodo, e.ruta))
      .map((e) => e.ruta)
      .sort();
    expect(cerrados).toEqual(['/usuarios', '/usuarios/roles']);
  });

  it('no se le abre nada que hoy restrinja un @Roles (y esos @Roles sí tienen su guard)', () => {
    const restringidos = todos.filter((e) => e.roles?.length);
    for (const e of restringidos) {
      // Única excepción, a propósito (Gonza, 28-nov): el reporte comercial es lectura.
      if (!(e.metodo === 'GET' && e.ruta.includes('commercial'))) expect(e.roles).not.toContain('CONSULTA');
      // Un @Roles sin RolesGuard sería decorativo: el rol pasaría por la lista blanca.
      if (e.metodo === 'GET') expect({ ruta: e.ruta, conRolesGuard: e.conRolesGuard }).toEqual({ ruta: e.ruta, conRolesGuard: true });
    }
  });
});
