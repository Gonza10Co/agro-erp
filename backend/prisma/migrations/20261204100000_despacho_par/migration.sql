-- Despacho con escaneo: qué par salió en cada despacho (JP, 2026-12-03).
CREATE TABLE "DespachoPar" (
    "id" SERIAL NOT NULL,
    "despachoId" INTEGER NOT NULL,
    "parId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DespachoPar_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DespachoPar_parId_key" ON "DespachoPar"("parId");
CREATE INDEX "DespachoPar_despachoId_idx" ON "DespachoPar"("despachoId");

ALTER TABLE "DespachoPar" ADD CONSTRAINT "DespachoPar_despachoId_fkey" FOREIGN KEY ("despachoId") REFERENCES "Despacho"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DespachoPar" ADD CONSTRAINT "DespachoPar_parId_fkey" FOREIGN KEY ("parId") REFERENCES "Par"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
