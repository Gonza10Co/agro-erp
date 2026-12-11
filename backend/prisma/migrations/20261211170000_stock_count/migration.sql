-- Conteo de la bodega de producto terminado con sticker por par (JP, 2026-12-11).
-- "Par"."ofId" queda opcional: los pares de bodega marcados en un conteo no tienen OF.
CREATE SEQUENCE IF NOT EXISTS "stock_count_number_seq";

-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('OPEN', 'APPLIED', 'CANCELLED');

-- DropForeignKey
ALTER TABLE "Par" DROP CONSTRAINT "Par_ofId_fkey";

-- AlterTable
ALTER TABLE "Par" ADD COLUMN     "missingSince" TIMESTAMP(3),
ALTER COLUMN "ofId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "StockCount" (
    "id" SERIAL NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'OPEN',
    "warehouseId" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openedById" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" INTEGER,
    "adjustmentRef" TEXT,

    CONSTRAINT "StockCount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockCountProduct" (
    "countId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,

    CONSTRAINT "StockCountProduct_pkey" PRIMARY KEY ("countId","productId")
);

-- CreateTable
CREATE TABLE "StockLabel" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "countId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "sizeId" INTEGER NOT NULL,
    "quality" "CalidadPT" NOT NULL DEFAULT 'PRIMERA',
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "parId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockLabel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockCountScan" (
    "id" SERIAL NOT NULL,
    "countId" INTEGER NOT NULL,
    "parId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockCountScan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StockCount_number_key" ON "StockCount"("number");

-- CreateIndex
CREATE INDEX "StockCount_status_idx" ON "StockCount"("status");

-- CreateIndex
CREATE UNIQUE INDEX "StockLabel_code_key" ON "StockLabel"("code");

-- CreateIndex
CREATE UNIQUE INDEX "StockLabel_parId_key" ON "StockLabel"("parId");

-- CreateIndex
CREATE INDEX "StockLabel_countId_productId_sizeId_idx" ON "StockLabel"("countId", "productId", "sizeId");

-- CreateIndex
CREATE INDEX "StockCountScan_parId_idx" ON "StockCountScan"("parId");

-- CreateIndex
CREATE UNIQUE INDEX "StockCountScan_countId_parId_key" ON "StockCountScan"("countId", "parId");

-- AddForeignKey
ALTER TABLE "Par" ADD CONSTRAINT "Par_ofId_fkey" FOREIGN KEY ("ofId") REFERENCES "OrdenFabricacion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Bodega"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountProduct" ADD CONSTRAINT "StockCountProduct_countId_fkey" FOREIGN KEY ("countId") REFERENCES "StockCount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountProduct" ADD CONSTRAINT "StockCountProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLabel" ADD CONSTRAINT "StockLabel_countId_fkey" FOREIGN KEY ("countId") REFERENCES "StockCount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLabel" ADD CONSTRAINT "StockLabel_productId_fkey" FOREIGN KEY ("productId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLabel" ADD CONSTRAINT "StockLabel_sizeId_fkey" FOREIGN KEY ("sizeId") REFERENCES "Talla"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLabel" ADD CONSTRAINT "StockLabel_parId_fkey" FOREIGN KEY ("parId") REFERENCES "Par"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountScan" ADD CONSTRAINT "StockCountScan_countId_fkey" FOREIGN KEY ("countId") REFERENCES "StockCount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountScan" ADD CONSTRAINT "StockCountScan_parId_fkey" FOREIGN KEY ("parId") REFERENCES "Par"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockCountScan" ADD CONSTRAINT "StockCountScan_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
