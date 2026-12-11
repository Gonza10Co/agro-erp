-- AlterTable
ALTER TABLE "DespachoLinea" ADD COLUMN     "orderedProductId" INTEGER;

-- CreateTable
CREATE TABLE "DispatchSubstitution" (
    "id" SERIAL NOT NULL,
    "despachoId" INTEGER NOT NULL,
    "opLineaTallaId" INTEGER NOT NULL,
    "orderedProductId" INTEGER NOT NULL,
    "shippedProductId" INTEGER NOT NULL,
    "sizeId" INTEGER NOT NULL,
    "quality" "CalidadPT" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "authorizedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DispatchSubstitution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DispatchSubstitution_despachoId_idx" ON "DispatchSubstitution"("despachoId");

-- AddForeignKey
ALTER TABLE "DispatchSubstitution" ADD CONSTRAINT "DispatchSubstitution_despachoId_fkey" FOREIGN KEY ("despachoId") REFERENCES "Despacho"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchSubstitution" ADD CONSTRAINT "DispatchSubstitution_orderedProductId_fkey" FOREIGN KEY ("orderedProductId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchSubstitution" ADD CONSTRAINT "DispatchSubstitution_shippedProductId_fkey" FOREIGN KEY ("shippedProductId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DispatchSubstitution" ADD CONSTRAINT "DispatchSubstitution_authorizedById_fkey" FOREIGN KEY ("authorizedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
