-- CreateTable
CREATE TABLE "PairProductChange" (
    "id" SERIAL NOT NULL,
    "parId" INTEGER NOT NULL,
    "fromProductId" INTEGER NOT NULL,
    "toProductId" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PairProductChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PairProductChange_parId_idx" ON "PairProductChange"("parId");

-- AddForeignKey
ALTER TABLE "PairProductChange" ADD CONSTRAINT "PairProductChange_parId_fkey" FOREIGN KEY ("parId") REFERENCES "Par"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PairProductChange" ADD CONSTRAINT "PairProductChange_fromProductId_fkey" FOREIGN KEY ("fromProductId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PairProductChange" ADD CONSTRAINT "PairProductChange_toProductId_fkey" FOREIGN KEY ("toProductId") REFERENCES "ProductoConfigurado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PairProductChange" ADD CONSTRAINT "PairProductChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
