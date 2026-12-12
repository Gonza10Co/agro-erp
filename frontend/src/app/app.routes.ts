import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';
import { moduloGuard } from './core/auth/modulo.guard';
import { programarCorteGuard } from './core/auth/programar-corte.guard';
import { commercialReportGuard } from './core/auth/commercial-report.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./features/login/login.component').then(m => m.LoginComponent),
  },
  // La TV de planta va FUERA del shell: pantalla completa, sin menú, para el
  // televisor de la célula. Mismos guards que las rutas hijas.
  {
    path: 'tv',
    canActivate: [authGuard, moduloGuard],
    data: { modulo: 'fabricacion', seccion: 'piloto' },
    loadComponent: () => import('./features/fabricacion/tv.component').then(m => m.TvPlantaComponent),
  },
  {
    path: '',
    canActivate: [authGuard],
    canActivateChild: [moduloGuard],
    loadComponent: () => import('./layout/shell/shell.component').then(m => m.ShellComponent),
    children: [
      { path: 'inicio', data: { modulo: 'inicio' }, loadComponent: () => import('./features/dashboard/dashboard.component').then(m => m.DashboardComponent) },
      { path: 'pedidos/oc', data: { modulo: 'pedidos' }, loadComponent: () => import('./features/pedidos/oc/oc-list.component').then(m => m.OcListComponent) },
      { path: 'pedidos/oc/nueva', data: { modulo: 'pedidos' }, loadComponent: () => import('./features/pedidos/oc/oc-crear.component').then(m => m.OcCrearComponent) },
      { path: 'pedidos/proyeccion', data: { modulo: 'pedidos', seccion: 'proyeccion-pedidos' }, loadComponent: () => import('./features/pedidos/proyeccion/proyeccion.component').then(m => m.ProyeccionComponent) },
      { path: 'pedidos/op', data: { modulo: 'pedidos' }, loadComponent: () => import('./features/pedidos/op/op-list.component').then(m => m.OpListComponent) },
      { path: 'pedidos/op/:id', data: { modulo: 'pedidos' }, loadComponent: () => import('./features/pedidos/op/op-detalle.component').then(m => m.OpDetalleComponent) },
      { path: 'clientes', data: { modulo: 'clientes' }, loadComponent: () => import('./features/clientes/clientes-list.component').then(m => m.ClientesListComponent) },
      { path: 'proveedores', data: { modulo: 'proveedores' }, loadComponent: () => import('./features/proveedores/proveedores-list.component').then(m => m.ProveedoresListComponent) },
      { path: 'catalog/configurador', data: { modulo: 'catalogo' }, loadComponent: () => import('./features/catalog/configurador/configurador.component').then(m => m.ConfiguradorComponent) },
      { path: 'catalog/bom/:referenciaId/editar', data: { modulo: 'catalogo' }, loadComponent: () => import('./features/catalog/bom-editor/bom-editor.component').then(m => m.BomEditorComponent) },
      { path: 'catalog/marcas', data: { modulo: 'maestros' }, loadComponent: () => import('./features/catalog/marcas/marcas-list.component').then(m => m.MarcasListComponent) },
      { path: 'catalog/piezas', data: { modulo: 'maestros' }, loadComponent: () => import('./features/catalog/piezas/piezas-list.component').then(m => m.PiezasListComponent) },
      { path: 'catalog/lineas', data: { modulo: 'maestros' }, loadComponent: () => import('./features/catalog/lineas/lineas-list.component').then(m => m.LineasListComponent) },
      { path: 'catalog/materiales', data: { modulo: 'maestros' }, loadComponent: () => import('./features/catalog/materiales/materiales-list.component').then(m => m.MaterialesListComponent) },
      { path: 'catalog/referencias', data: { modulo: 'maestros' }, loadComponent: () => import('./features/catalog/referencias/referencias-list.component').then(m => m.ReferenciasListComponent) },
      { path: 'catalog/grupos-opcion', data: { modulo: 'maestros' }, loadComponent: () => import('./features/catalog/grupos-opcion/grupos-opcion-list.component').then(m => m.GruposOpcionListComponent) },
      { path: 'despachos', data: { modulo: 'despachos' }, loadComponent: () => import('./features/despachos/despachos-list.component').then(m => m.DespachosListComponent) },
      { path: 'facturas', data: { modulo: 'facturas' }, loadComponent: () => import('./features/facturas/facturas-list.component').then(m => m.FacturasListComponent) },
      { path: 'facturas/servicio/nueva', data: { modulo: 'facturas', seccion: 'factura-servicio' }, loadComponent: () => import('./features/facturas/factura-servicio-crear.component').then(m => m.FacturaServicioCrearComponent) },
      { path: 'cartera', data: { modulo: 'cartera' }, loadComponent: () => import('./features/cartera/cartera-list.component').then(m => m.CarteraListComponent) },
      { path: 'compras/requerimiento/:id', data: { modulo: 'compras' }, loadComponent: () => import('./features/compras/requerimiento.component').then(m => m.RequerimientoComponent) },
      { path: 'compras/ordenes', data: { modulo: 'compras' }, loadComponent: () => import('./features/compras/ocp-list.component').then(m => m.OcpListComponent) },
      { path: 'compras/ordenes/nueva', data: { modulo: 'compras', seccion: 'ocp-manual' }, loadComponent: () => import('./features/compras/ocp-crear.component').then(m => m.OcpCrearComponent) },
      { path: 'compras/ordenes/:id', data: { modulo: 'compras' }, loadComponent: () => import('./features/compras/ocp-detalle.component').then(m => m.OcpDetalleComponent) },
      { path: 'inventario', data: { modulo: 'inventario' }, loadComponent: () => import('./features/inventario/inventario-consolidado.component').then(m => m.InventarioConsolidadoComponent) },
      { path: 'inventario/ajuste-pt', data: { modulo: 'inventario', seccion: 'ajuste-pt' }, loadComponent: () => import('./features/inventario/ajuste-pt.component').then(m => m.AjustePtComponent) },
      { path: 'inventory/pair-correction', data: { modulo: 'inventario', seccion: 'pair-correction' }, loadComponent: () => import('./features/inventory/pair-correction/pair-correction.component').then(m => m.PairCorrectionComponent) },
      { path: 'inventory/count', data: { modulo: 'inventario', seccion: 'stock-count' }, loadComponent: () => import('./features/inventory/stock-count/stock-count.component').then(m => m.StockCountComponent) },
      { path: 'inventario/ajuste-mp', data: { modulo: 'inventario', seccion: 'ajuste-mp' }, loadComponent: () => import('./features/inventario/ajuste-mp.component').then(m => m.AjusteMpComponent) },
      { path: 'fabricacion', data: { modulo: 'fabricacion' }, loadComponent: () => import('./features/fabricacion/of-list.component').then(m => m.OfListComponent) },
      { path: 'fabricacion/operario', data: { modulo: 'fabricacion' }, loadComponent: () => import('./features/fabricacion/pantalla-operario.component').then(m => m.PantallaOperarioComponent) },
      { path: 'fabricacion/tablero', data: { modulo: 'fabricacion' }, loadComponent: () => import('./features/fabricacion/tablero.component').then(m => m.FabricacionTableroComponent) },
      { path: 'fabricacion/guarnicion', data: { modulo: 'fabricacion' }, loadComponent: () => import('./features/fabricacion/guarnicion-subtablero.component').then(m => m.GuarnicionSubtableroComponent) },
      { path: 'fabricacion/par/:codigo', data: { modulo: 'fabricacion' }, loadComponent: () => import('./features/fabricacion/par-detalle.component').then(m => m.ParDetalleComponent) },
      { path: 'fabricacion/of/:id/consumo', data: { modulo: 'fabricacion' }, loadComponent: () => import('./features/fabricacion/of-consumo.component').then(m => m.OfConsumoComponent) },
      // Piloto de planta (2026-09-09): el dispositivo amarrado a una estación y el
      // tablero por órdenes. `seccion` en data: el guard bloquea la URL tecleada.
      { path: 'fabricacion/estacion', data: { modulo: 'fabricacion', seccion: 'piloto' }, loadComponent: () => import('./features/fabricacion/estacion.component').then(m => m.EstacionComponent) },
      { path: 'fabricacion/ordenes', data: { modulo: 'fabricacion', seccion: 'piloto' }, loadComponent: () => import('./features/fabricacion/tablero-ordenes.component').then(m => m.TableroOrdenesComponent) },
      { path: 'fabricacion/production-by-day', data: { modulo: 'fabricacion', seccion: 'production-by-day' }, loadComponent: () => import('./features/fabricacion/production-by-day.component').then(m => m.ProductionByDayComponent) },
      // Quincena 1 del rediseño lote↔par: el tramo previo a que el par exista.
      // La sección va en data para que modulo.guard bloquee la URL tecleada.
      { path: 'corte', data: { modulo: 'corte', seccion: 'programacion-corte' }, loadComponent: () => import('./features/corte/corte-tablero.component').then(m => m.CorteTableroComponent) },
      // Nueva orden de corte (2026-10-05): antes de `:id`, o "nueva" se lee como id.
      { path: 'corte/ordenes/nueva', canActivate: [programarCorteGuard], data: { modulo: 'corte', seccion: 'programacion-corte' }, loadComponent: () => import('./features/corte/corte-orden-crear.component').then(m => m.CorteOrdenCrearComponent) },
      { path: 'corte/ordenes/:id', data: { modulo: 'corte', seccion: 'programacion-corte' }, loadComponent: () => import('./features/corte/corte-orden-detalle.component').then(m => m.CorteOrdenDetalleComponent) },
      { path: 'calidad', data: { modulo: 'calidad' }, loadComponent: () => import('./features/calidad/dashboard-calidad.component').then(m => m.DashboardCalidadComponent) },
      { path: 'indicadores', data: { modulo: 'indicadores' }, loadComponent: () => import('./features/indicadores/dashboard-indicadores.component').then(m => m.DashboardIndicadoresComponent) },
      { path: 'reportes/diario', data: { modulo: 'reportes' }, loadComponent: () => import('./features/reportes/reporte-diario.component').then(m => m.ReporteDiarioComponent) },
      // Reporte comercial (2026-11-21): solo gerencia y comercial; la sección lo gatea por nivel.
      { path: 'reports/commercial', canActivate: [commercialReportGuard], data: { modulo: 'reportes', seccion: 'commercial-report' }, loadComponent: () => import('./features/reports/commercial/commercial-report.component').then(m => m.CommercialReportComponent) },
      // Administración. El `data.modulo` no es decorativo: sin él el cliente
      // entraría tecleando la URL aunque el menú esté oculto — el backend no
      // gatea por nivel de liberación (pasó con /compras/ordenes/nueva).
      { path: 'administracion/usuarios', data: { modulo: 'administracion' }, loadComponent: () => import('./features/administracion/usuarios-list.component').then(m => m.UsuariosListComponent) },
      { path: 'administracion/operarios', data: { modulo: 'administracion' }, loadComponent: () => import('./features/administracion/operarios-list.component').then(m => m.OperariosListComponent) },
      { path: '', pathMatch: 'full', redirectTo: 'inicio' },
    ],
  },
  { path: '**', redirectTo: '' },
];
