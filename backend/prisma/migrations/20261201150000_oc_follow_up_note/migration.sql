-- Novedad del pedido: comentario de seguimiento con quién y cuándo lo escribió.
-- Columnas nuevas y nullable: no tocan los pedidos existentes.
ALTER TABLE "OrdenCompra" ADD COLUMN "followUpNote" VARCHAR(500),
ADD COLUMN "followUpNoteAt" TIMESTAMP(3),
ADD COLUMN "followUpNoteById" INTEGER;

-- AddForeignKey
ALTER TABLE "OrdenCompra" ADD CONSTRAINT "OrdenCompra_followUpNoteById_fkey" FOREIGN KEY ("followUpNoteById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
