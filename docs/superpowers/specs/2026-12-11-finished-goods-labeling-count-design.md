# Marcar y contar la bodega de producto terminado

Diseño, 2026-12-11. Estado: **aprobado por Gonza**. Servidor y pantalla (`/inventory/count`, con lectura sin señal) construidos y ensayados con copia de producción el 11-dic: conteo completo de Alpaca y despacho con pares `INV`. Faltan desplegar y la guía de JP.
Origen: audio de JP del 11-dic, 10:19. En diciembre se lleva la impresora a la bodega, cuenta, pega un
sticker con código a cada par y al final lee todo para confirmar que quedó bien cargado.

## Cómo está hoy (producción, 11-dic, solo lectura)

| Producto | Saldo | Con código en PT | Sin código |
|---|---|---|---|
| Fortia (107-112) | 5.879 | 827 | 5.052 |
| Alpaca con puntera (102-10) | 3.689 | 2.029 | 1.676 |
| Los otros 6 | 2.082 | 2.082 | 0 |
| **Total** | **11.650** | **4.938** | **6.728** |

- Lo que falta por marcar son unos **6.700 pares, de solo dos productos** según el sistema. Vienen del
  conteo del 11-nov (7.913 pares cargados con la plantilla). En la bodega puede haber más cosas.
- En Alpaca talla 43 hay **16 pares con código más que el saldo**. Lo más probable es que salieran pares
  con sticker anotados como "sin código". Por eso la suma da 16 más. El conteo lo corrige.
- Todo par exige una orden de fabricación (`Par.ofId`), así que la bodega vieja no puede tener código.

## Flujo

```
 1. ABRIR            2. MARCAR                   3. LEER                  4. CERRAR
 conteo de los   ->  producto + talla +      ->  pistola, par por par ->  diferencias
 productos que       cantidad -> imprime         (viejos y nuevos)        -> gerencia aplica
 se van a contar     stickers INV
                          |                           |                        |
                     NO toca el saldo            NO toca el saldo         FIJA el saldo
                                                 (el par nace aquí)       en lo leído
```

La regla que evita contar doble: **imprimir y leer nunca suman al inventario**. El saldo cambia una sola
vez, al aplicar el cierre, y queda en lo que se leyó. No se suma a lo que había.

### Pantalla `/inventory/count`

1. **Abrir.** Se escogen los productos (puede ser solo Fortia). Lo que no se escoge no se toca.
2. **Marcar.** Producto, talla, primera o segunda y cuántos pares. Imprime el sticker de caja de 60 x 30 mm
   que ya se usa en PT, sin fecha de empaque porque no se conoce. Si el producto no existe se arma ahí
   mismo, igual que en el pedido. Un sticker dañado se anula y se imprime otro.
3. **Leer.** Campo siempre listo para la pistola, último par en grande, sonido distinto si hay error, y
   avance por talla: impresos, leídos, faltan.
   - Ya leído: avisa y no lo cuenta dos veces.
   - Es de otro producto, ya se despachó o sigue en producción: lo dice y no lo cuenta.
   - Sin señal: las lecturas quedan guardadas y suben solas al volver.
4. **Cerrar.** Tabla por producto y talla: saldo del sistema, leídos, diferencia. Y dos listas: stickers
   impresos que nadie leyó, y pares con código que el sistema creía en bodega y no aparecieron.
   Aplicar es solo de gerencia o administración.

## Casos que hay que cuidar

| Caso | Qué hace |
|---|---|
| Entra producción durante el conteo | El par que llegó a PT después de abrir cuenta como presente, aunque no se lea |
| Sale un despacho durante el conteo | El par escaneado deja de contar. Mientras el conteo esté abierto, esos productos **no se despachan sin código** |
| Se leyó menos de lo reservado | No deja aplicar esa talla: muestra qué pedidos la tienen reservada para liberarla primero |
| Par con código que no apareció | Queda marcado como no encontrado, no se borra. Si aparece después, se lee y vuelve |
| Cambia el saldo entre revisar y aplicar | Se rechaza y se vuelve a calcular (misma protección del ajuste actual) |

## Modelo

- `StockCount`: consecutivo, estado (`OPEN`, `APPLIED`, `CANCELLED`), productos incluidos, quién y cuándo
  abrió y aplicó, referencia del ajuste `AJ-n`. Un solo conteo abierto a la vez.
- `StockLabel`: `code` único (`INV1-0001`: número del conteo y secuencia), producto, talla, calidad,
  anulada, `parId`. Sigue el patrón de `EtiquetaReservada`.
- `StockCountScan`: conteo, par, hora, usuario, `clientScanId`. Único por conteo y par.
- `Par.ofId` pasa a **opcional**. Al leer un `INV` por primera vez nace el par en `PT`, `TERMINADO`, sin OF
  y **sin evento de producción**, para que no infle el reporte del día ni las metas.
- `Par.missingSince`: no encontrado en un conteo.

Alternativas descartadas: una OF falsa para la bodega (exige un pedido falso y ensucia reportes) y
despachar stickers sin crear el par (obliga a duplicar toda la lógica del despacho).

## Qué se toca de lo existente

- `normalizarCodigoPar` (back y front) y `CODIGO_PAR` en `detector-pistola.ts`: aceptar `INV`.
- Todo lo que lee `par.of`: calidad, detalle del par, tablero, indicadores. Al volverlo opcional el
  compilador señala la mayoría; las consultas sueltas se revisan a mano.
- `despacho.service.ts`: un par `INV` sale igual que los demás. Se suma el bloqueo de "sin código".
- El cierre reutiliza la lógica de `ajuste-pt-core.ts` y deja el kardex como `AJUSTE_MANUAL` con `AJ-n`.

## Orden de construcción

1. Modelo, códigos `INV` y `ofId` opcional, con pruebas de que producción y despacho siguen igual.
2. Abrir, marcar e imprimir.
3. Leer, con y sin señal.
4. Cerrar, revisar y aplicar.
5. Ensayo en local con copia de producción: el conteo completo y después un despacho con pares `INV`.
6. Guía para JP.

Estimado: 4 a 5 días de trabajo. Antes de aplicar en producción se saca un respaldo.

## Por definir

- **JP:** fecha de inicio, cuántos pares hay de verdad, si hay otros productos fuera de Fortia y Alpaca, y
  si el sticker va en la caja o en la bota (si hay pares sin caja, sirve el de la lengua, 30 x 20 mm).
- **JP:** rollos. Se necesitan unas 6.700 etiquetas más las dañadas.
- **Gonza:** con qué usuario entra JP y quién aplica el cierre.
- **Juan José:** está al tanto de que esto se adelanta a diciembre (él lo tenía para enero).
