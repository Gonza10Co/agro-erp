import { NIVEL_SECCION, Seccion, canSeeCommercialReport, esSoloConsulta, puedeEditar, puedeVerModulo, puedeVerNivel, puedeOperarLote, puedeReasignarPares, puedeProgramarCorte, puedeVerRuta, puedeVerSeccion, rutaInicial } from './modulos';

describe('puedeVerModulo', () => {
  it('CLIENTE ve clientes, pedidos, catálogo y sus datos maestros', () => {
    expect(puedeVerModulo('CLIENTE', 'clientes')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'pedidos')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'catalogo')).toBeTrue();
    // Liberado el 2026-07-09: el cliente crea sus marcas, referencias y materiales.
    expect(puedeVerModulo('CLIENTE', 'maestros')).toBeTrue();
    // Liberado el 2026-07-17 (demo Entrega 2): compras de insumos con costo.
    expect(puedeVerModulo('CLIENTE', 'compras')).toBeTrue();
  });

  it('CLIENTE ve lo liberado el 2026-08-08 (Entregas 5 y 6, ya demostradas)', () => {
    // Facturación, con la factura de servicio de la maquila Feroz adentro.
    expect(puedeVerModulo('CLIENTE', 'facturas')).toBeTrue();
    // Piso de planta en modo consulta: ve el avance, pero no opera (ver
    // `operar-produccion`, que se queda en EN_STAGE mientras despachos sea INTERNO).
    expect(puedeVerModulo('CLIENTE', 'fabricacion')).toBeTrue();
    // Reporte diario gerencial: meta diaria contra días hábiles y metas por célula.
    expect(puedeVerModulo('CLIENTE', 'reportes')).toBeTrue();
  });

  it('CLIENTE ve administracion desde el 2026-09-11 (carga sus operarios reales)', () => {
    // Vivió en EN_STAGE del 2026-08-13 al 2026-09-11. El gate es de UI: crear
    // usuarios sigue siendo solo ADMIN y operarios ADMIN/GERENTE en el backend.
    expect(puedeVerModulo('CLIENTE', 'administracion')).toBeTrue();
    expect(puedeVerModulo('STAGE', 'administracion')).toBeTrue();
    expect(puedeVerModulo('ADMIN', 'administracion')).toBeTrue();
  });

  it('CLIENTE ve el resto del sistema, liberado el 2026-08-12', () => {
    // Cierra el ciclo: el despacho que origina la factura, la cartera que lo
    // bloquea y el inventario que descarga. Tenerlos INTERNOS le abría huecos en
    // los módulos que sí tenía, no le ocultaba una demo futura.
    expect(puedeVerModulo('CLIENTE', 'despachos')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'cartera')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'inventario')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'proveedores')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'calidad')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'indicadores')).toBeTrue();
    expect(puedeVerModulo('CLIENTE', 'inicio')).toBeTrue();
  });

  it('ADMIN y GERENTE ven todo', () => {
    expect(puedeVerModulo('ADMIN', 'facturas')).toBeTrue();
    expect(puedeVerModulo('ADMIN', 'reportes')).toBeTrue();
    expect(puedeVerModulo('ADMIN', 'compras')).toBeTrue();
    expect(puedeVerModulo('GERENTE', 'indicadores')).toBeTrue();
  });

  it('rol nulo o desconocido ve todo (defensivo, no rompe a usuarios internos)', () => {
    expect(puedeVerModulo(null, 'facturas')).toBeTrue();
    expect(puedeVerModulo(undefined, 'facturas')).toBeTrue();
  });

  describe('perfil STAGE (próxima entrega)', () => {
    it('ve todo lo del cliente (ENTREGADO)', () => {
      expect(puedeVerModulo('STAGE', 'clientes')).toBeTrue();
      expect(puedeVerModulo('STAGE', 'pedidos')).toBeTrue();
      expect(puedeVerModulo('STAGE', 'catalogo')).toBeTrue();
      expect(puedeVerModulo('STAGE', 'maestros')).toBeTrue();
    });

    it('ve compras, ya liberada al cliente en la Entrega 2', () => {
      expect(puedeVerModulo('STAGE', 'compras')).toBeTrue();
    });

    it('lo que STAGE ve de más es de sección y de módulo', () => {
      expect(puedeVerNivel('STAGE', 'EN_STAGE')).toBeTrue();
      expect(puedeVerNivel('CLIENTE', 'EN_STAGE')).toBeFalse();
    });

    // Entregas 5 y 6 — liberadas al cliente el 2026-08-08. STAGE las sigue viendo,
    // ahora por herencia: su alcance incluye todo lo ENTREGADO. Se dejan asertadas
    // para que una regresión que las devuelva a INTERNO no pase inadvertida.
    it('ve facturas, fabricacion y reportes, ya liberados al cliente', () => {
      expect(puedeVerModulo('STAGE', 'facturas')).toBeTrue();
      expect(puedeVerSeccion('STAGE', 'factura-servicio')).toBeTrue();
      expect(puedeVerModulo('STAGE', 'fabricacion')).toBeTrue();
      expect(puedeVerModulo('STAGE', 'reportes')).toBeTrue();
    });

    // Ya no queda ningún módulo INTERNO (2026-08-12): STAGE los ve todos, ahora por
    // herencia de ENTREGADO. Lo que se asserta es que el ESCALAFÓN sigue vivo, para
    // que la próxima entrega pueda volver a nacer oculta al cliente.
    it('sigue alcanzando EN_STAGE, que es lo que lo distingue del cliente', () => {
      expect(puedeVerNivel('STAGE', 'EN_STAGE')).toBeTrue();
      expect(puedeVerNivel('STAGE', 'INTERNO')).toBeFalse();
      expect(puedeVerModulo('STAGE', 'inicio')).toBeTrue();
      expect(puedeVerModulo('STAGE', 'despachos')).toBeTrue();
      // Y eso es exactamente lo que le dejará ver la próxima entrega en la demo
      // (hoy no hay ninguna oculta: todo está ENTREGADO desde el 2026-09-11).
      expect(puedeVerModulo('STAGE', 'administracion')).toBeTrue();
    });
  });
});

describe('puedeVerNivel (gate de secciones dentro de un módulo)', () => {
  it('CLIENTE solo alcanza lo ENTREGADO', () => {
    expect(puedeVerNivel('CLIENTE', 'ENTREGADO')).toBeTrue();
    expect(puedeVerNivel('CLIENTE', 'EN_STAGE')).toBeFalse();
    expect(puedeVerNivel('CLIENTE', 'INTERNO')).toBeFalse();
  });

  it('STAGE alcanza ENTREGADO y EN_STAGE, pero no INTERNO', () => {
    expect(puedeVerNivel('STAGE', 'ENTREGADO')).toBeTrue();
    expect(puedeVerNivel('STAGE', 'EN_STAGE')).toBeTrue();
    expect(puedeVerNivel('STAGE', 'INTERNO')).toBeFalse();
  });

  it('roles internos y desconocidos alcanzan todo', () => {
    expect(puedeVerNivel('ADMIN', 'INTERNO')).toBeTrue();
    expect(puedeVerNivel(null, 'INTERNO')).toBeTrue();
  });
});

describe('puedeVerSeccion (tablero de la demo)', () => {
  it('el CLIENTE ya OPERA producción, liberado el 2026-08-12', () => {
    // "Generar OF" y "Despachar" escriben hacia `despachos`, que se liberó el mismo
    // día: era la condición que retenía esta sección. Ojo: el gate siempre fue de
    // UI (el POST corría igual), así que lo que cambia es que ahora ve el botón.
    expect(puedeVerSeccion('CLIENTE', 'operar-produccion')).toBeTrue();
  });

  it('las únicas secciones ocultas al cliente son las de la próxima entrega', () => {
    // Centinela: cuando algo nuevo nazca en EN_STAGE hay que sumarlo acá a
    // conciencia. El 2026-08-12 la lista quedó vacía (se liberó todo); el
    // 2026-08-20 entra `programacion-corte`, la Quincena 1 del rediseño lote↔par.
    // El 2026-09-09 entra `piloto` (estaciones, TV y tablero por órdenes); se
    // liberó el 2026-09-11 y ese mismo día entró y SALIÓ `calidad-en-planta`.
    // El 2026-09-11 Gonza decidió liberar todo ("no hay necesidad de seguir
    // escondiendo el avance"): la lista vuelve a quedar vacía.
    const RESERVADAS: Seccion[] = [];

    const secciones = Object.keys(NIVEL_SECCION) as Seccion[];
    for (const s of secciones) {
      const visible = !RESERVADAS.includes(s);
      expect(puedeVerSeccion('CLIENTE', s)).withContext(s).toBe(visible);
    }
  });

  it('el control de corte y la calidad en planta ya los ve el CLIENTE (2026-09-11)', () => {
    expect(puedeVerSeccion('STAGE', 'programacion-corte')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'programacion-corte')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'calidad-en-planta')).toBeTrue();
  });

  it('el CLIENTE ve la factura de servicio, liberada el 2026-08-08', () => {
    // Entrega 5, la maquila de Feroz. Subió junto con su módulo `facturas`: el
    // módulo manda sobre la sección, así que había que bajar ambos.
    expect(puedeVerSeccion('CLIENTE', 'factura-servicio')).toBeTrue();
  });

  it('el CLIENTE ve lo liberado en la demo de la Entrega 5 (2026-07-31)', () => {
    // Línea de producción por pedido: era el titular de la Entrega 3.
    expect(puedeVerSeccion('CLIENTE', 'linea-pedido')).toBeTrue();
    // Selector de calidad PRIMERA/SEGUNDA en el wizard de la OC.
    expect(puedeVerSeccion('CLIENTE', 'venta-segundas')).toBeTrue();
  });

  it('el CLIENTE sí ve la Entrega 4, liberada el 2026-07-25', () => {
    // El amarre ya le corría al generar la OP (le reservaba stock de su bodega):
    // ocultarle el resultado era peor que mostrárselo.
    expect(puedeVerSeccion('CLIENTE', 'amarre-insumos')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'recalcular-requerimiento')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'ocp-manual')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'ocp-anular')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'costo-ocp')).toBeTrue();
  });

  it('el perfil STAGE ve todas las secciones (es el perfil de la demo)', () => {
    const secciones = Object.keys(NIVEL_SECCION) as Seccion[];
    for (const s of secciones) {
      expect(puedeVerSeccion('STAGE', s)).withContext(s).toBeTrue();
    }
  });

  it('las secciones de la Entrega 2 siguen liberadas', () => {
    expect(puedeVerSeccion('CLIENTE', 'costo-utilidad-oc')).toBeTrue();
    expect(puedeVerSeccion('CLIENTE', 'proforma-oc')).toBeTrue();
  });

  it('los roles internos ven todo', () => {
    expect(puedeVerSeccion('ADMIN', 'operar-produccion')).toBeTrue();
    expect(puedeVerSeccion(null, 'linea-pedido')).toBeTrue();
  });
});

describe('rutaInicial', () => {
  // Desde el 2026-08-12 `inicio` es ENTREGADO ⇒ todos aterrizan en el panel. Antes
  // cliente y stage caían en /pedidos/oc porque el dashboard enlazaba a módulos que
  // no podían abrir; ya no queda ninguno.
  it('CLIENTE y STAGE aterrizan en el panel de inicio', () => {
    expect(rutaInicial('CLIENTE')).toBe('/inicio');
    expect(rutaInicial('STAGE')).toBe('/inicio');
  });
  it('los roles internos aterrizan en /inicio', () => {
    expect(rutaInicial('ADMIN')).toBe('/inicio');
    expect(rutaInicial(null)).toBe('/inicio');
  });
});

describe('rol acotado JEFE_CORTE (lista blanca)', () => {
  it('solo ve el módulo de corte', () => {
    expect(puedeVerModulo('JEFE_CORTE', 'corte')).toBeTrue();
    const otros = [
      'inicio', 'pedidos', 'clientes', 'proveedores', 'catalogo', 'maestros', 'despachos',
      'facturas', 'cartera', 'compras', 'inventario', 'fabricacion', 'calidad', 'indicadores',
      'reportes', 'administracion',
    ] as const;
    for (const m of otros) {
      expect(puedeVerModulo('JEFE_CORTE', m)).withContext(m).toBeFalse();
    }
  });

  it('solo ve la sección de programación de corte', () => {
    expect(puedeVerSeccion('JEFE_CORTE', 'programacion-corte')).toBeTrue();
    for (const s of Object.keys(NIVEL_SECCION) as Seccion[]) {
      if (s === 'programacion-corte') continue;
      expect(puedeVerSeccion('JEFE_CORTE', s)).withContext(s).toBeFalse();
    }
  });

  it('aterriza directo en el control de corte', () => {
    expect(rutaInicial('JEFE_CORTE')).toBe('/corte');
  });

  it('el módulo corte sigue visible para los demás roles', () => {
    for (const rol of ['ADMIN', 'GERENTE', 'CLIENTE', 'STAGE', 'CALIDAD', null]) {
      expect(puedeVerModulo(rol, 'corte')).withContext(String(rol)).toBeTrue();
      expect(puedeVerSeccion(rol, 'programacion-corte')).withContext(String(rol)).toBeTrue();
      expect(puedeVerModulo(rol, 'fabricacion')).withContext(String(rol)).toBeTrue();
    }
  });
});

describe('rol acotado ESTACION (la tablet de planta)', () => {
  it('solo ve el módulo de fabricación', () => {
    expect(puedeVerModulo('ESTACION', 'fabricacion')).toBeTrue();
    for (const m of ['inicio', 'pedidos', 'clientes', 'corte', 'calidad', 'compras', 'inventario', 'reportes', 'administracion'] as const) {
      expect(puedeVerModulo('ESTACION', m)).withContext(m).toBeFalse();
    }
  });

  it('ve la estación, los tableros, el par y la TV; no las OF, el consumo ni la pantalla vieja', () => {
    for (const url of ['/fabricacion/estacion', '/fabricacion/ordenes', '/fabricacion/tablero', '/fabricacion/production-by-day', '/fabricacion/par/OF19-0001', '/tv', '/tv?x=1']) {
      expect(puedeVerRuta('ESTACION', url)).withContext(url).toBeTrue();
    }
    for (const url of ['/fabricacion', '/fabricacion/operario', '/fabricacion/guarnicion', '/fabricacion/of/3/consumo', '/pedidos/oc']) {
      expect(puedeVerRuta('ESTACION', url)).withContext(url).toBeFalse();
    }
  });

  it('tiene la sección del piloto y la de calidad en planta ("algo pasó con este par")', () => {
    expect(puedeVerSeccion('ESTACION', 'piloto')).toBeTrue();
    expect(puedeVerSeccion('ESTACION', 'calidad-en-planta')).toBeTrue();
    expect(puedeVerSeccion('ESTACION', 'programacion-corte')).toBeFalse();
    expect(puedeVerSeccion('ESTACION', 'production-by-day')).toBeTrue();
  });

  it('los roles de oficina sí ven la producción por día; el jefe de corte no', () => {
    for (const rol of ['ADMIN', 'GERENTE', 'CLIENTE', 'STAGE', 'CALIDAD', 'OPERARIO']) {
      expect(puedeVerSeccion(rol, 'production-by-day')).withContext(rol).toBeTrue();
    }
    expect(puedeVerSeccion('JEFE_CORTE', 'production-by-day')).toBeFalse();
  });

  it('aterriza en la estación', () => {
    expect(rutaInicial('ESTACION')).toBe('/fabricacion/estacion');
  });

  it('los roles sin lista de rutas abren cualquier URL de su módulo', () => {
    for (const rol of ['ADMIN', 'GERENTE', 'CLIENTE', 'STAGE', 'JEFE_CORTE', null, undefined]) {
      expect(puedeVerRuta(rol, '/fabricacion')).withContext(String(rol)).toBeTrue();
    }
  });
});

describe('puedeProgramarCorte', () => {
  it('la gerencia y el jefe de corte cargan la orden del día', () => {
    for (const rol of ['ADMIN', 'GERENTE', 'JEFE_CORTE']) {
      expect(puedeProgramarCorte(rol)).withContext(rol).toBeTrue();
    }
  });

  it('el resto ve el tablero pero no programa', () => {
    for (const rol of ['CLIENTE', 'STAGE', 'OPERARIO', 'CALIDAD', null, undefined]) {
      expect(puedeProgramarCorte(rol)).withContext(String(rol)).toBeFalse();
    }
  });
});

describe('puedeOperarLote', () => {
  it('solo la gerencia mueve o cierra pares en lote', () => {
    for (const rol of ['ADMIN', 'GERENTE']) expect(puedeOperarLote(rol)).withContext(rol).toBeTrue();
    for (const rol of ['ESTACION', 'STAGE', 'CLIENTE', 'OPERARIO', 'CALIDAD', 'JEFE_CORTE', null, undefined]) {
      expect(puedeOperarLote(rol)).withContext(String(rol)).toBeFalse();
    }
  });
});

describe('puedeReasignarPares (pasar pares reservados entre pedidos)', () => {
  it('solo gerencia y admin', () => {
    expect(puedeReasignarPares('GERENTE')).toBeTrue();
    expect(puedeReasignarPares('ADMIN')).toBeTrue();
    for (const r of ['CLIENTE', 'STAGE', 'OPERARIO', 'CALIDAD', 'JEFE_CORTE', 'ESTACION', null, undefined])
      expect(puedeReasignarPares(r)).withContext(String(r)).toBeFalse();
  });

  it('la sección nace ENTREGADA: la pidió el cliente', () => {
    expect(NIVEL_SECCION['reasignar-pares']).toBe('ENTREGADO');
  });
});

describe('CONSULTA (solo lectura)', () => {
  const MODULOS = [
    'inicio', 'pedidos', 'clientes', 'proveedores', 'catalogo', 'maestros', 'despachos', 'facturas',
    'cartera', 'compras', 'inventario', 'fabricacion', 'corte', 'calidad', 'indicadores', 'reportes',
  ] as const;

  it('ve todos los módulos entregados menos administración', () => {
    for (const m of MODULOS) expect(puedeVerModulo('CONSULTA', m)).withContext(m).toBeTrue();
    expect(puedeVerModulo('CONSULTA', 'administracion')).toBeFalse();
  });

  it('ve las secciones de lectura (costos, proforma, PDF, proyección, piloto, corte, exportar)', () => {
    for (const s of [
      'costo-utilidad-oc', 'proforma-oc', 'factura-pdf', 'proyeccion-pedidos', 'linea-pedido', 'amarre-insumos',
      'costo-ocp', 'piloto', 'production-by-day', 'programacion-corte', 'exportar-inventario', 'materiales-marca',
      'reasignar-pares',
    ] as const) {
      expect(puedeVerSeccion('CONSULTA', s)).withContext(s).toBeTrue();
    }
  });

  it('no ve las secciones que solo son botones de escritura', () => {
    for (const s of [
      'calidad-en-planta', 'ajuste-pt', 'ajuste-mp', 'stock-count', 'pair-correction', 'recalcular-requerimiento', 'operar-produccion',
      'ocp-manual', 'ocp-anular', 'factura-servicio', 'venta-segundas', 'devolver-borrador-oc',
    ] as const) {
      expect(puedeVerSeccion('CONSULTA', s)).withContext(s).toBeFalse();
    }
  });

  it('no opera lotes, no reasigna pares, no programa corte (los @Roles mandan); sí ve el reporte comercial', () => {
    expect(puedeOperarLote('CONSULTA')).toBeFalse();
    expect(puedeReasignarPares('CONSULTA')).toBeFalse();
    expect(puedeProgramarCorte('CONSULTA')).toBeFalse();
    expect(canSeeCommercialReport('CONSULTA')).toBeTrue(); // pedido de Gonza, 28-nov
  });

  it('las pantallas que solo escriben quedan negadas; las de lectura no', () => {
    for (const url of [
      '/pedidos/oc/nueva', '/catalog/bom/3/editar', '/fabricacion/estacion', '/fabricacion/operario',
      '/fabricacion/guarnicion', '/fabricacion/of/7/consumo',
    ]) {
      expect(puedeVerRuta('CONSULTA', url)).withContext(url).toBeFalse();
    }
    for (const url of [
      '/inicio', '/pedidos/oc', '/pedidos/oc?estado=BORRADOR', '/pedidos/op/4', '/fabricacion', '/fabricacion/tablero',
      '/fabricacion/ordenes', '/fabricacion/par/OF19-0001', '/inventario', '/reportes/diario', '/cartera', '/tv',
    ]) {
      expect(puedeVerRuta('CONSULTA', url)).withContext(url).toBeTrue();
    }
  });

  it('aterriza en el panel de inicio', () => {
    expect(rutaInicial('CONSULTA')).toBe('/inicio');
  });
});

describe('puedeEditar / esSoloConsulta', () => {
  it('solo CONSULTA es de solo lectura', () => {
    expect(esSoloConsulta('CONSULTA')).toBeTrue();
    expect(puedeEditar('CONSULTA')).toBeFalse();
    for (const rol of ['ADMIN', 'GERENTE', 'CLIENTE', 'STAGE', 'JEFE_CORTE', 'ESTACION', 'OPERARIO', null, undefined]) {
      expect(esSoloConsulta(rol)).toBeFalse();
      expect(puedeEditar(rol)).toBeTrue();
    }
  });

  it('los demás roles acotados siguen con su lista de rutas', () => {
    expect(puedeVerRuta('ESTACION', '/fabricacion/estacion')).toBeTrue();
    expect(puedeVerRuta('ESTACION', '/pedidos/oc')).toBeFalse();
    expect(puedeVerRuta('ADMIN', '/pedidos/oc/nueva')).toBeTrue();
  });
});
