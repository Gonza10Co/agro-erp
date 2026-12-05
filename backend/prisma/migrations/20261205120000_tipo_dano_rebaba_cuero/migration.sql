-- Pedido de Valen (2026-12-05): motivo de segunda "Rebaba en cuero".
-- Idempotente: si ya existe (cargado a mano) no hace nada.
INSERT INTO "TipoDano" ("codigo", "nombre", "celulaCausante", "clase", "activo")
VALUES
  ('REBABA-CUERO', 'Rebaba en cuero', 'INYECCION', 'SEGUNDA', true)
ON CONFLICT ("codigo") DO NOTHING;
