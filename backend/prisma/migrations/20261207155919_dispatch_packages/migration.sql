-- CreateEnum
CREATE TYPE "PackageType" AS ENUM ('BAG', 'BOX');

-- AlterTable
ALTER TABLE "DespachoPar" ADD COLUMN     "packageId" INTEGER;

-- CreateTable
CREATE TABLE "DispatchPackage" (
    "id" SERIAL NOT NULL,
    "despachoId" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "type" "PackageType" NOT NULL DEFAULT 'BAG',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DispatchPackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchPackageLine" (
    "id" SERIAL NOT NULL,
    "packageId" INTEGER NOT NULL,
    "productoConfiguradoId" INTEGER NOT NULL,
    "tallaId" INTEGER NOT NULL,
    "calidad" "CalidadPT" NOT NULL DEFAULT 'PRIMERA',
    "cantidad" INTEGER NOT NULL,

    CONSTRAINT "DispatchPackageLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DispatchPackage_despachoId_number_key" ON "DispatchPackage"("despachoId", "number");

-- CreateIndex
CREATE INDEX "DispatchPackageLine_packageId_idx" ON "DispatchPackageLine"("packageId");

-- CreateIndex
CREATE INDEX "DespachoPar_packageId_idx" ON "DespachoPar"("packageId");

-- AddForeignKey
ALTER TABLE "DespachoPar" ADD CONSTRAINT "DespachoPar_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "DispatchPackage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchPackage" ADD CONSTRAINT "DispatchPackage_despachoId_fkey" FOREIGN KEY ("despachoId") REFERENCES "Despacho"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchPackageLine" ADD CONSTRAINT "DispatchPackageLine_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "DispatchPackage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchPackageLine" ADD CONSTRAINT "DispatchPackageLine_productoConfiguradoId_fkey" FOREIGN KEY ("productoConfiguradoId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchPackageLine" ADD CONSTRAINT "DispatchPackageLine_tallaId_fkey" FOREIGN KEY ("tallaId") REFERENCES "Talla"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
