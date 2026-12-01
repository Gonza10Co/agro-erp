-- Hasta 3 teléfonos por cliente (pedido de David, 01-dic-2026).
-- Columnas nuevas y nullable: los clientes existentes quedan con NULL y conservan su `telefono`.
-- AlterTable
ALTER TABLE "Cliente" ADD COLUMN     "telefono2" TEXT,
ADD COLUMN     "telefono3" TEXT;
