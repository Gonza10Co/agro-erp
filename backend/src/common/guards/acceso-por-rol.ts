/**
 * Roles ACOTADOS: perfiles de planta que solo deben tocar su pedazo del sistema.
 * Para ellos la regla es lista blanca (deny by default): lo que no esté acá da 403.
 * Los roles que no aparecen en el mapa (ADMIN, GERENTE, CLIENTE, STAGE, OPERARIO,
 * CALIDAD) no pasan por este filtro; siguen gobernados por `@Roles` donde lo haya.
 *
 * Vive en un solo lugar y se aplica dentro de `JwtAuthGuard`, que TODOS los
 * controladores protegidos ya usan: así un controlador nuevo queda cerrado para
 * el rol acotado sin acordarse de decorar nada.
 */

export interface ReglaAcceso {
  /** Métodos HTTP permitidos, o '*' para todos. */
  metodos: readonly string[] | '*';
  /** Ruta del handler (el patrón de Express, p. ej. `/corte/ordenes/:id`). */
  ruta: RegExp;
}

export const LISTA_BLANCA_ROL: Readonly<Record<string, readonly ReglaAcceso[]>> = {
  // Jefe de corte (2026-10-05): la orden de corte del día y sus avances. Nada de
  // precios, costos, cartera, clientes, facturas ni compras.
  JEFE_CORTE: [
    // Sesión: login (sin token) y `auth/me`.
    { metodos: '*', ruta: /^\/auth(\/|$)/ },
    // Todo el control de corte: tablero, órdenes, avances y cambios de estado.
    { metodos: '*', ruta: /^\/corte(\/|$)/ },
    // El filtro por línea del tablero de corte. Solo el listado, solo lectura.
    { metodos: ['GET'], ruta: /^\/catalog\/lineas\/?$/ },
  ],
  // Tablet de estación (2026-11-04): el usuario con el que queda logueada cada tablet
  // de planta. Pistolea, nace pares en Preparación y mira el tablero y la TV. Nada de
  // crear OF, prender o apagar estaciones, consumo de materiales, inspección en PT,
  // precios, cartera, clientes ni compras.
  ESTACION: [
    // Sesión: login, `auth/me` y la renovación silenciosa (`auth/refresh`).
    { metodos: '*', ruta: /^\/auth(\/|$)/ },
    // El pistolazo y el detalle del par (sticker y reimpresión de la lengua).
    { metodos: ['POST'], ruta: /^\/fabricacion\/par\/[^/]+\/avanzar$/ },
    { metodos: ['GET'], ruta: /^\/fabricacion\/par\/[^/]+$/ },
    // Lo que carga la pantalla de estación: estaciones, operarios y máquinas de su célula.
    { metodos: ['GET'], ruta: /^\/fabricacion\/(estaciones|operarios|maquinas)\/?$/ },
    // Los stickers de caja de lo que viene hacia PT, para imprimir aunque se caiga la señal.
    { metodos: ['GET'], ruta: /^\/fabricacion\/box-labels\/?$/ },
    // TV de planta, tableros (por estación y por órdenes) y producción por día.
    { metodos: ['GET'], ruta: /^\/fabricacion\/(hoy|tablero|tablero-resumen|tablero-ordenes|production-by-day)\/?$/ },
    // Preparación: elige la OF, nace la tanda e imprime etiquetas por adelantado.
    { metodos: ['GET'], ruta: /^\/fabricacion\/of\/?$/ },
    { metodos: ['GET'], ruta: /^\/fabricacion\/of\/[^/]+$/ },
    { metodos: ['POST'], ruta: /^\/fabricacion\/of\/[^/]+\/(nacer|reservar-etiquetas)$/ },
    { metodos: ['GET'], ruta: /^\/fabricacion\/of\/[^/]+\/etiquetas-reservadas$/ },
    // "Algo pasó con este par": el catálogo tipificado de daños.
    { metodos: ['GET'], ruta: /^\/calidad\/tipos-dano\/?$/ },
  ],
  // Solo consulta (2026-11-28): un asesor externo (y luego "consulta de inventario").
  // Ve todo lo entregado y no cambia nada. Ojo: esta lista solo ABRE la puerta del rol
  // acotado; los `@Roles` de cada handler siguen mandando encima (reporte comercial,
  // opciones de reasignación, OF disponibles para corte y `auth/admin-only` le dan 403).
  CONSULTA: [
    // Sesión: login, `auth/me` y la renovación silenciosa (`auth/refresh`). El refresh
    // rota su token de sesión: es la única escritura que el rol hace, y es de sesión.
    { metodos: '*', ruta: /^\/auth(\/|$)/ },
    // Cualquier lectura, MENOS usuarios: además de su `@Roles('ADMIN')`, se cierra acá
    // para que un cambio de decorador no le abra la lista de accesos. Se revisaron los
    // GET de todos los controladores (2026-11-28): ninguno escribe ni gasta consecutivos.
    { metodos: ['GET'], ruta: /^\/(?!usuarios(\/|$))/ },
    // POST que en realidad son lecturas (cálculos con un cuerpo demasiado grande para
    // la URL). Revisados uno por uno: ninguno toca la base más allá de leer.
    //  · Fecha de entrega sugerida: corre la proyección con el borrador de último en
    //    la cola, en memoria (`ProyeccionService.estimarEntrega`).
    { metodos: ['POST'], ruta: /^\/orders\/delivery-estimate\/?$/ },
    //  · Vista previa del ajuste por conteo físico (PT y materia prima): resuelve las
    //    filas contra el catálogo y los saldos y devuelve el resumen. Aplicarlo
    //    (`pt/ajuste`, `material/ajuste`) sigue cerrado.
    { metodos: ['POST'], ruta: /^\/inventario\/(pt|material)\/ajuste\/previsualizar\/?$/ },
    // NO se abren (escriben aunque suenen a lectura): `catalog/productos/obtener-o-crear`
    // (crea el producto configurado si no existe) y `ops/:id/requerimiento` (recalcula
    // y guarda el requerimiento con consecutivo y reservas de MP).
  ],
};

/** Roles de solo lectura: acotados, pero ven los mismos datos que la gerencia. */
export const ROLES_SOLO_CONSULTA: readonly string[] = ['CONSULTA'];

export function esRolSoloConsulta(rol: string | null | undefined): boolean {
  return !!rol && ROLES_SOLO_CONSULTA.includes(rol);
}

/** Mensaje del 403 para el rol de solo consulta (el front lo muestra tal cual). */
export const MENSAJE_SOLO_CONSULTA = 'Tu usuario es de solo consulta: no puede hacer cambios';

/** ¿El rol tiene lista blanca? (o sea, ¿es un rol acotado?) */
export function esRolAcotado(rol: string | null | undefined): boolean {
  return !!rol && Object.prototype.hasOwnProperty.call(LISTA_BLANCA_ROL, rol);
}

/**
 * ¿El rol puede llamar este endpoint? Los roles sin lista blanca siempre pasan.
 * La ruta se compara sin query string y sin distinguir mayúsculas (Express
 * enruta `/CORTE` igual que `/corte`). Una ruta con `..` se niega de plano.
 */
export function rolPuedeLlamar(
  rol: string | null | undefined,
  metodo: string,
  ruta: string,
): boolean {
  if (!esRolAcotado(rol)) return true;
  const limpia = (ruta.split('?')[0] ?? '').toLowerCase();
  if (limpia.includes('..')) return false;
  const m = metodo.toUpperCase();
  return LISTA_BLANCA_ROL[rol as string].some(
    (r) => (r.metodos === '*' || r.metodos.includes(m)) && r.ruta.test(limpia),
  );
}
