-- Pedido de Valen (2026-12-02): dos motivos más por los que un par pasa como segunda.
-- Idempotente: si ya existen (cargados a mano) no hace nada.
INSERT INTO "TipoDano" ("codigo", "nombre", "celulaCausante", "clase", "activo")
VALUES
  ('SUELA-DEFECTUOSA', 'Suela defectuosa', 'INYECCION', 'SEGUNDA', true),
  ('RAYADO', 'Rayado', 'INYECCION', 'SEGUNDA', true)
ON CONFLICT ("codigo") DO NOTHING;
