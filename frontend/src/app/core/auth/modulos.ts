/**
 * Visibilidad de módulos por rol, con NIVELES DE LIBERACIÓN. Permite compartir un
 * mismo despliegue mostrando a cada perfil solo lo que le corresponde:
 *
 *   ENTREGADO  → lo aprobado por el cliente (demos ya entregadas)
 *   EN_STAGE   → la próxima entrega: se muestra al perfil STAGE en la demo,
 *                aún oculto al cliente. "Merge a cliente" = subir el módulo a
 *                ENTREGADO (una línea en NIVEL_MODULO).
 *   INTERNO    → adelantado; solo roles internos (ADMIN/GERENTE/…).
 *
 * Cada rol ve hasta su alcance: CLIENTE→ENTREGADO, STAGE→EN_STAGE, interno→INTERNO.
 * El gating es de interfaz: oculta menús y bloquea rutas; no reemplaza la
 * autorización del backend.
 */
export type Modulo =
  | 'inicio'
  | 'pedidos'
  | 'clientes'
  | 'proveedores'
  | 'catalogo'
  | 'maestros'
  | 'despachos'
  | 'facturas'
  | 'cartera'
  | 'compras'
  | 'inventario'
  | 'fabricacion'
  // Control de corte (orden de corte del día). Módulo propio desde el 2026-10-05
  // para poder darle al jefe de corte SOLO esto, sin el resto de fabricación.
  | 'corte'
  | 'calidad'
  | 'indicadores'
  | 'reportes'
  | 'administracion';

/** Nivel de madurez de un módulo o sección (menor = más liberado al cliente). */
export type NivelLiberacion = 'ENTREGADO' | 'EN_STAGE' | 'INTERNO';

/** Escala de comparación: un rol ve algo si su alcance ≥ el nivel de lo que mira. */
const RANK: Record<NivelLiberacion, number> = { ENTREGADO: 0, EN_STAGE: 1, INTERNO: 2 };

/**
 * Nivel de liberación de cada módulo. Este mapa ES el tablero de la demo:
 * subir un módulo de EN_STAGE a ENTREGADO lo "mergea a cliente" tras aprobar la demo.
 *
 * El 2026-08-12 el mapa quedó TODO en ENTREGADO — el cliente ve el sistema completo.
 * Del 2026-08-13 al 2026-09-11 `administracion` vivió en EN_STAGE; desde el
 * 2026-09-11 vuelve a estar TODO en ENTREGADO (módulos y secciones): el cliente
 * ya usa el sistema en planta y no hay razón para esconderle el avance.
 */
export const NIVEL_MODULO: Record<Modulo, NivelLiberacion> = {
  // ENTREGADO — visible al cliente (demos 1-2: pedidos + clientes + catálogo/BOM).
  clientes: 'ENTREGADO',
  pedidos: 'ENTREGADO',
  catalogo: 'ENTREGADO',
  // El cliente empieza a cargar sus datos maestros (referencias, materiales, marcas,
  // líneas, grupos de opción). Ninguna de esas pantallas muestra costos.
  maestros: 'ENTREGADO',
  // Entregado en la demo de la Entrega 2 (2026-07-17): compras de insumos con
  // costo, recepciones parciales y devoluciones a proveedor.
  compras: 'ENTREGADO',
  // Liberados al cliente el 2026-08-08, tras demostrarse las Entregas 5 y 6.
  // `facturas` es la puerta de la factura de servicio (maquila Feroz); `fabricacion`
  // guarda la pantalla del almacenista (consumo real de MP) y los sub-pasos de
  // inyección; `reportes`, la meta diaria contra días hábiles y las metas por célula.
  // Ninguno enlaza hacia módulos que sigan INTERNO, así que no deja botones muertos.
  facturas: 'ENTREGADO',
  fabricacion: 'ENTREGADO',
  // Las pantallas de corte vivían bajo `fabricacion`; se separaron el 2026-10-05
  // (rol JEFE_CORTE) con el mismo nivel que ya tenían. El nivel fino sigue en la
  // sección `programacion-corte`.
  corte: 'ENTREGADO',
  reportes: 'ENTREGADO',
  // Liberados al cliente el 2026-08-12: el sistema entero queda a la vista. La razón
  // no fue que estuvieran "listos" (lo estaban hace demos), sino que mantenerlos
  // INTERNOS ya le abría huecos a lo que SÍ tenía: veía la factura sin el despacho
  // que la origina, pedía segundas sin poder consultar el saldo, y la regla de
  // cartera le bloqueaba un despacho que no podía ir a mirar. Ocultar la mitad de un
  // ciclo cerrado confunde más que mostrarlo completo.
  despachos: 'ENTREGADO',
  cartera: 'ENTREGADO',
  inventario: 'ENTREGADO',
  proveedores: 'ENTREGADO',
  calidad: 'ENTREGADO',
  indicadores: 'ENTREGADO',
  inicio: 'ENTREGADO',
  // Liberado el 2026-09-11 (decisión de Gonza: "a esta altura no hay necesidad de
  // seguir escondiendo el avance"): usuarios (accesos) y operarios (gente de
  // planta). El cliente necesita cargar sus operarios reales para el piloto.
  // ⚠️ El backend sigue mandando: crear usuarios es solo ADMIN y operarios
  // ADMIN/GERENTE; el rol CLIENTE ve las pantallas pero sus escrituras dan 403.
  administracion: 'ENTREGADO',
};

/**
 * Secciones gateadas DENTRO de un módulo ya visible. Existen porque el nivel de
 * módulo no alcanza: lo nuevo aterriza en módulos que el cliente ya tiene
 * (pedidos, compras) y quedaría a la vista apenas se despliega.
 */
export type Seccion =
  // PDF de la factura (2026-11-21): imprimir/descargar la factura con su entrega.
  | 'factura-pdf'
  // Proyección de pedidos contra la capacidad de la planta (2026-11-12).
  | 'proyeccion-pedidos'
  // Fecha de entrega sugerida al crear la OC, según la carga de planta (2026-11-21).
  | 'fecha-entrega-sugerida'
  // Quincena de calidad en planta (2026-09-11): "algo pasó con este par" desde
  // la pantalla de estación (segunda / baja / reproceso) y la inspección en PT.
  | 'calidad-en-planta'
  // Materiales propios de la marca (2026-09-28): reemplazos marca → todas las referencias.
  | 'materiales-marca'
  // Carga y ajuste del inventario de producto terminado por plantilla (2026-09-28).
  | 'ajuste-pt'
  // Carga y ajuste del inventario de materia prima por plantilla (2026-09-28).
  | 'ajuste-mp'
  // Conteo de la bodega par por par, con sticker y pistola (2026-12-11).
  | 'stock-count'
  // Corregir la marca de pares con el sticker de otro producto de la misma referencia (2026-12-12).
  | 'pair-correction'
  // Entrega 2 — ya liberadas al cliente (se dejan acá como tablero histórico).
  | 'costo-utilidad-oc'
  | 'proforma-oc'
  // Entrega 3 — línea de producción por pedido.
  | 'linea-pedido'
  // Entrega 4 — amarre de insumos y secundarios de compras.
  | 'amarre-insumos'
  | 'recalcular-requerimiento'
  | 'operar-produccion'
  | 'ocp-manual'
  | 'ocp-anular'
  | 'costo-ocp'
  // Entrega 5 — facturación de servicios (maquila Feroz) y venta de segundas.
  | 'factura-servicio'
  | 'venta-segundas'
  | 'reasignar-pares'
  // Devolver a borrador una OC confirmada con un error, si nada arrancó en planta (2026-11-21).
  | 'devolver-borrador-oc'
  // Quincena 1 del rediseño lote↔par — programación y control de corte.
  | 'programacion-corte'
  // Piloto de planta (2026-09-09): estaciones, nacimiento del par, TV y tablero por órdenes.
  | 'piloto'
  // Producción por día y estación, con días pasados (2026-11-25).
  | 'production-by-day'
  // Exportar los inventarios a Excel (reunión del 2026-11-21).
  | 'exportar-inventario'
  // Reporte comercial (reunión del 2026-11-21): pedidos por cliente y mes, tabla dinámica.
  | 'commercial-report';

/**
 * ESTE MAPA ES EL TABLERO DE LA DEMO. El día que se muestra una entrega, sus
 * secciones pasan de EN_STAGE a ENTREGADO acá — una línea por sección, sin
 * perseguir gates dispersos por los componentes.
 */
export const NIVEL_SECCION: Record<Seccion, NivelLiberacion> = {
  // PDF de la factura (2026-11-21): solo lectura, imprime lo que ya se ve en pantalla
  // (incluida la entrega y el despacho parcial que pidió JP el 20-nov). Liberado de una.
  'factura-pdf': 'ENTREGADO',
  // Proyección de pedidos (2026-11-12): lo que Gabriel le pide a JP, hasta cuándo hay
  // trabajo, qué pedido no llega y desde cuándo hay cupo para vender. Solo lectura.
  // Liberada de una: el cliente ya opera en real y JP la pidió para programar.
  'proyeccion-pedidos': 'ENTREGADO',
  // Fecha de entrega sugerida (2026-11-21): al crear la OC se propone la fecha con la
  // misma proyección (el pedido nuevo de último en la cola). Promesa a JP; liberada de
  // una, como todo desde el 2026-09-11 (Gonza: no se sigue escondiendo el avance).
  'fecha-entrega-sugerida': 'ENTREGADO',
  // Quincena de calidad en planta (2026-09-11): la puerta desde la pantalla de
  // estación para marcar un par como segunda, darlo de baja o registrar un
  // reproceso sin salir de la línea. Liberada el mismo día que se construyó:
  // sin ella un par malo entra a bodega como bueno, y el cliente ya usa el
  // piloto. Ver docs/specs/2026-09-11-quincena-calidad-en-planta.md
  'calidad-en-planta': 'ENTREGADO',
  // Materiales propios de la marca (2026-09-28): la marquilla (y a veces la malla)
  // cambia según la marca en TODAS las referencias; se define una vez por marca en vez
  // de ~760 reglas referencia × marca. Liberada de una: sin esto el BOM de un pedido
  // ABRUZZO pide MARQUILLA AGRO. Agregar/quitar exige GERENTE/ADMIN en el backend.
  'materiales-marca': 'ENTREGADO',
  // Carga y ajuste de inventario de botas por plantilla CSV (2026-09-28). Es con lo
  // que arranca la implementación en planta (Valentina): sin el saldo real de PT
  // el amarre de cada OP reserva contra cero. Fijar saldos exige GERENTE/ADMIN en
  // el backend; el cliente puede bajar la plantilla y revisar, no aplicar.
  'ajuste-pt': 'ENTREGADO',
  // Carga y ajuste de materiales por plantilla CSV (2026-09-28: arranque real, los
  // inventarios quedaron en cero tras limpiar el demo). Sin el saldo real de materia
  // prima el amarre de insumos pide comprar todo. Aplicar exige GERENTE/ADMIN en el backend.
  'ajuste-mp': 'ENTREGADO',
  // Conteo de bodega con sticker por par (2026-12-11): lo pidió JP para arrancar enero con
  // toda la bodega marcada. Aplicarlo o cancelarlo exige GERENTE/ADMIN en el backend.
  'stock-count': 'ENTREGADO',
  // JP, 2026-12-12: stickers de FORTIA pegados en botas PASTORE. Solo GERENTE/ADMIN en el backend.
  'pair-correction': 'ENTREGADO',
  // Quincena 1 del rediseño lote↔par (2026-08-20). Controla la orden de corte del
  // día — programado vs. cortado, piezas repuestas y consumo real. Liberada el
  // 2026-09-11 junto con todo lo demás. ⚠️ Sigue siendo un control aparte: el
  // puente lote↔par (`Par.ordenCorteId`) no está conectado y el consumo real no
  // descuenta inventario. Ver docs/specs/2026-08-20-trazabilidad-lote-par-design.md
  'programacion-corte': 'ENTREGADO',
  // Piloto de planta — liberado en la demo del 2026-09-11. La pantalla de estación
  // (nacimiento del par + pistolazo), la TV de planta y el tablero por órdenes.
  // Ver agro/visita-2026-09-09/HALLAZGOS-VISITA-2026-09-09.md
  'piloto': 'ENTREGADO',
  // Producción por día (2026-11-25): la pidieron Valen y Jefferson para ver cuántos pares
  // se registraron en cada estación, también en días pasados. Solo lectura, liberada de
  // una. La tablet (ESTACION) también la ve: Jefferson trabaja con esos usuarios.
  'production-by-day': 'ENTREGADO',
  // Liberadas en la demo de la Entrega 2 (2026-07-17).
  'costo-utilidad-oc': 'ENTREGADO',
  'proforma-oc': 'ENTREGADO',
  // Entrega 3 — liberada en la demo del 2026-07-31. El cliente elige la línea de
  // producción al crear la OC. Requiere al menos una `Linea` con activo=true en la
  // base, o el wizard le bloquea el paso 1 (la línea es obligatoria para quien la ve).
  'linea-pedido': 'ENTREGADO',
  // Entrega 4 — liberada al cliente el 2026-07-25, sin esperar a la demo: el amarre
  // de insumos ya le corría al generar la OP (el backend reserva su stock), así que
  // ocultarle el resultado le escondía por qué se movía su bodega.
  'amarre-insumos': 'ENTREGADO',
  'recalcular-requerimiento': 'ENTREGADO',
  'ocp-manual': 'ENTREGADO',
  'ocp-anular': 'ENTREGADO',
  'costo-ocp': 'ENTREGADO',
  // Piso de planta — liberada el 2026-08-12, el día que se liberó `despachos` (era
  // justo la condición que la retenía: "Despachar" escribe hacia allá y antes dejaba
  // un botón que no llevaba a ninguna parte). ⚠️ Deja de ser consulta: el cliente
  // genera OFs y despacha de verdad. El gate era solo de UI — el backend nunca
  // bloqueó estos endpoints, así que lo que cambia es quién ve el botón, no qué
  // permite el servidor.
  'operar-produccion': 'ENTREGADO',
  // Entrega 5 — liberada al cliente el 2026-08-08, junto con su módulo `facturas`
  // (el módulo manda sobre la sección: había que bajar ambos, no solo uno).
  'factura-servicio': 'ENTREGADO',
  // Entrega 5 — liberada en la demo del 2026-07-31. Cae dentro de `pedidos`, que el
  // cliente ya tiene. Desde el 2026-08-12 ya puede consultar el saldo de segundas
  // antes de pedirlas (`inventario` se liberó); la nota del wizard sigue avisando
  // que lo que no alcance no se fabrica — las segundas salen de un defecto, no de
  // una orden.
  'venta-segundas': 'ENTREGADO',
  // Pasar pares reservados de un pedido a otro (JP, 2026-11-19): lo pidió el cliente.
  'reasignar-pares': 'ENTREGADO',
  // Exportar inventarios a Excel (PT, materia prima y en proceso): lo pidieron JP,
  // Valentina y Juan José en la reunión del 2026-11-21. Solo lectura.
  'exportar-inventario': 'ENTREGADO',
  // Reporte comercial para Alejandra y gerencia (reunión del 2026-11-21): pedidos por
  // cliente y mes con gráfico y tabla dinámica. Liberado de una: lo pidió el cliente y
  // desde el 2026-09-11 no se le esconde el avance. Solo lectura; el rol lo acota
  // `ROLES_COMMERCIAL_REPORT` (abajo), no el nivel.
  'commercial-report': 'ENTREGADO',
  // Devolver a borrador una OC confirmada (2026-11-21): lo pidió el cliente y desde el
  // 2026-09-11 no se esconde el avance. Mismo permiso que confirmar el pedido.
  'devolver-borrador-oc': 'ENTREGADO',
};

/**
 * Alcance de cada rol. Los roles no listados (ADMIN, GERENTE, OPERARIO, nulo o
 * desconocido) caen en INTERNO por defecto → ven todo (defensivo: no rompe a
 * usuarios internos).
 */
const ALCANCE_ROL: Record<string, NivelLiberacion> = {
  CLIENTE: 'ENTREGADO',
  STAGE: 'EN_STAGE',
  JEFE_CORTE: 'ENTREGADO',
  ESTACION: 'ENTREGADO',
  CONSULTA: 'ENTREGADO',
};

function alcanceRol(rol: string | null | undefined): NivelLiberacion {
  return ALCANCE_ROL[rol ?? ''] ?? 'INTERNO';
}

/**
 * Roles ACOTADOS (perfiles de planta): además del nivel, una lista blanca de lo
 * que pueden abrir. Lo que no esté acá no lo ven, aunque esté ENTREGADO. Los roles
 * que no aparecen no tienen lista y siguen viendo según su nivel.
 *
 * Es el espejo de `backend/src/common/guards/acceso-por-rol.ts`, que es el que de
 * verdad manda (403 fuera de la lista): si se amplía una, se amplía la otra.
 */
interface AccesoRol {
  modulos: readonly Modulo[];
  secciones: readonly Seccion[];
  /**
   * Pantallas permitidas dentro de esos módulos, por URL. Hace falta cuando el rol
   * solo debe ver UNA PARTE de un módulo (la tablet ve la estación y los tableros
   * de fabricación, no las OF ni el consumo). Sin lista, vale todo el módulo.
   */
  rutas?: readonly RegExp[];
  /**
   * Pantallas NEGADAS aunque su módulo esté permitido: las que solo sirven para
   * escribir (crear un pedido, pistolear en la estación). Las usa el rol de solo consulta.
   */
  rutasNegadas?: readonly RegExp[];
  /** A dónde aterriza el rol (y a dónde lo devuelve el guard). */
  rutaInicial: string;
}

/**
 * Secciones que son SOLO acciones de escritura (botones o pantallas de alta). El rol de
 * solo consulta no las ve. Las de lectura (costos, proforma, PDF, proyección, piloto,
 * corte, reasignaciones como historial…) sí.
 */
const SECCIONES_DE_ESCRITURA: readonly Seccion[] = [
  'calidad-en-planta',
  'ajuste-pt',
  'ajuste-mp',
  'stock-count',
  'pair-correction',
  'recalcular-requerimiento',
  'operar-produccion',
  'ocp-manual',
  'ocp-anular',
  'factura-servicio',
  'venta-segundas',
  'devolver-borrador-oc',
];

const ACCESO_ROL: Record<string, AccesoRol> = {
  // Jefe de corte (2026-10-05): la orden de corte del día y sus avances. Nada de
  // precios, cartera, clientes, facturas, compras ni el resto de fabricación.
  JEFE_CORTE: { modulos: ['corte'], secciones: ['programacion-corte'], rutaInicial: '/corte' },
  // Tablet de estación (2026-11-04): el usuario con el que queda logueada cada tablet
  // de planta. La estación (con "algo pasó con este par"), los tableros, el detalle
  // del par y la TV. Nada de OF, consumo, pantalla del operario vieja ni guarnición.
  // Espejo de la lista ESTACION en `acceso-por-rol.ts`.
  ESTACION: {
    modulos: ['fabricacion'],
    secciones: ['piloto', 'calidad-en-planta', 'production-by-day'],
    rutas: [/^\/fabricacion\/estacion$/, /^\/fabricacion\/ordenes$/, /^\/fabricacion\/tablero$/, /^\/fabricacion\/production-by-day$/, /^\/fabricacion\/par\/[^/]+$/, /^\/tv$/],
    rutaInicial: '/fabricacion/estacion',
  },
  // Solo consulta (2026-11-28): un asesor externo y, luego, "consulta de inventario".
  // Ve lo ENTREGADO, como la gerencia, menos administración (usuarios y operarios).
  // Las secciones que solo son botones de escritura quedan fuera (así se esconden
  // solas). Espejo de la lista CONSULTA en `acceso-por-rol.ts`: el backend le da 403
  // a toda escritura de todos modos.
  CONSULTA: {
    modulos: (Object.keys(NIVEL_MODULO) as Modulo[]).filter((m) => m !== 'administracion'),
    secciones: (Object.keys(NIVEL_SECCION) as Seccion[]).filter((s) => !SECCIONES_DE_ESCRITURA.includes(s)),
    rutasNegadas: [
      /^\/pedidos\/oc\/nueva$/,
      /^\/catalog\/bom\/[^/]+\/editar$/,
      /^\/fabricacion\/(estacion|operario|guarnicion)$/,
      /^\/fabricacion\/of\/[^/]+\/consumo$/,
    ],
    rutaInicial: '/inicio',
  },
};

function accesoRol(rol: string | null | undefined): AccesoRol | undefined {
  return Object.prototype.hasOwnProperty.call(ACCESO_ROL, rol ?? '') ? ACCESO_ROL[rol as string] : undefined;
}

/**
 * ¿El rol alcanza a ver contenido marcado con este nivel? Úsese para gatear
 * SECCIONES dentro de un módulo ya visible (p. ej. el bloque costo/utilidad
 * dentro de "pedidos", que el cliente no debe ver hasta liberarlo).
 */
export function puedeVerNivel(rol: string | null | undefined, nivel: NivelLiberacion): boolean {
  return RANK[alcanceRol(rol)] >= RANK[nivel];
}

/**
 * ¿El rol alcanza a ver esta sección? Es el gate que deben usar las secciones
 * nuevas: el nivel vive en NIVEL_SECCION, no regado por los componentes.
 */
export function puedeVerSeccion(rol: string | null | undefined, seccion: Seccion): boolean {
  const acceso = accesoRol(rol);
  if (acceso && !acceso.secciones.includes(seccion)) return false;
  return puedeVerNivel(rol, NIVEL_SECCION[seccion]);
}

/** ¿El rol puede ver el módulo completo? (menú + guard de ruta). */
export function puedeVerModulo(rol: string | null | undefined, modulo: Modulo): boolean {
  const acceso = accesoRol(rol);
  if (acceso && !acceso.modulos.includes(modulo)) return false;
  return puedeVerNivel(rol, NIVEL_MODULO[modulo]);
}

/**
 * ¿El rol puede abrir esta URL? Solo filtra a los roles acotados con lista de rutas;
 * para el resto manda el módulo y la sección. La URL se compara sin query string.
 */
export function puedeVerRuta(rol: string | null | undefined, url: string | null | undefined): boolean {
  const acceso = accesoRol(rol);
  if (!acceso || !url) return true;
  const limpia = url.split('?')[0].split('#')[0];
  if (acceso.rutasNegadas?.some((r) => r.test(limpia))) return false;
  return !acceso.rutas || acceso.rutas.some((r) => r.test(limpia));
}

/**
 * Roles de solo lectura. Espejo de `ROLES_SOLO_CONSULTA` en
 * `backend/src/common/guards/acceso-por-rol.ts`, que es el que de verdad manda (403).
 */
export const ROLES_SOLO_CONSULTA: readonly string[] = ['CONSULTA'];

/** Mensaje para el 403 de un usuario de solo consulta. */
export const MENSAJE_SOLO_CONSULTA = 'Tu usuario es de solo consulta: no puede hacer cambios.';

export function esSoloConsulta(rol: string | null | undefined): boolean {
  return !!rol && ROLES_SOLO_CONSULTA.includes(rol);
}

/**
 * ¿El rol puede escribir? Gate central de los botones de acción (crear, confirmar,
 * anular, generar, despachar, facturar, pagar…). Solo esconde: el backend manda.
 */
export function puedeEditar(rol: string | null | undefined): boolean {
  return !esSoloConsulta(rol);
}

/** Ruta de aterrizaje según el rol (a dónde enviar si cae en una ruta no permitida). */
export function rutaInicial(rol: string | null | undefined): string {
  // Los roles acotados aterrizan en su única pantalla (JEFE_CORTE → /corte).
  const acceso = accesoRol(rol);
  if (acceso) return acceso.rutaInicial;
  // Desde el 2026-08-12 `inicio` es ENTREGADO, así que TODOS aterrizan en el panel.
  // Antes cliente y stage caían en la capa comercial (/pedidos/oc) porque el
  // dashboard enlazaba a módulos que no podían abrir; ya no queda ninguno.
  return puedeVerModulo(rol, 'inicio') ? '/inicio' : '/pedidos/oc';
}

/**
 * Quién carga la orden de corte del día: la gerencia y el jefe de corte. Espejo de
 * `ROLES_PROGRAMAN_CORTE` en `backend/src/corte/corte.controller.ts`, que es el que
 * de verdad manda (403 al resto).
 */
export const ROLES_PROGRAMAN_CORTE: readonly string[] = ['ADMIN', 'GERENTE', 'JEFE_CORTE'];

export function puedeProgramarCorte(rol: string | null | undefined): boolean {
  return !!rol && ROLES_PROGRAMAN_CORTE.includes(rol);
}

/**
 * Quién mueve o cierra pares en lote desde el tablero. Espejo del `@Roles` de
 * `pares/mover-lote` y `pares/cerrar-lote`, que es el que de verdad manda.
 */
export const ROLES_OPERAN_LOTE: readonly string[] = ['ADMIN', 'GERENTE'];

export function puedeOperarLote(rol: string | null | undefined): boolean {
  return !!rol && ROLES_OPERAN_LOTE.includes(rol);
}

/**
 * Quién pasa o libera pares reservados en PT entre pedidos. Espejo de
 * `ROLES_REASIGNAN_PARES` en `backend/src/pedidos/reassignment/pt-reassignment.service.ts`,
 * que es el que de verdad manda (403 al resto).
 */
export const ROLES_REASIGNAN_PARES: readonly string[] = ['ADMIN', 'GERENTE'];

export function puedeReasignarPares(rol: string | null | undefined): boolean {
  return !!rol && ROLES_REASIGNAN_PARES.includes(rol) && puedeVerSeccion(rol, 'reasignar-pares');
}

/**
 * Quién ve el reporte comercial: gerencia, comercial (usuarios de la fábrica) y la demo.
 * Espejo de `ROLES_COMMERCIAL_REPORT` en `backend/src/reportes/commercial-report.service.ts`,
 * que es el que de verdad manda (403 al resto).
 */
export const ROLES_COMMERCIAL_REPORT: readonly string[] = ['ADMIN', 'GERENTE', 'CLIENTE', 'STAGE', 'CONSULTA'];

export function canSeeCommercialReport(rol: string | null | undefined): boolean {
  return !!rol && ROLES_COMMERCIAL_REPORT.includes(rol) && puedeVerSeccion(rol, 'commercial-report');
}
