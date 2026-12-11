-- La puntera es obligatoria al armar un producto (JP, 2026-12-11). Siendo opcional, la OC 81
-- creó "ALPACA" a secas y sus pares no entraban en los pedidos de "ALPACA · Con puntera".
-- Solo afecta productos nuevos; los que ya existen no cambian.
UPDATE "GrupoOpcion" SET "obligatorio" = true WHERE "codigo" = 'PUNTERA';

UPDATE "ReferenciaEje" e SET "obligatorio" = true
FROM "GrupoOpcion" g
WHERE g."id" = e."grupoOpcionId" AND g."codigo" = 'PUNTERA';
