import { Module } from '@nestjs/common';
import { DespachoController } from './despacho.controller';
import { DespachoService } from './despacho.service';
import { PtReassignmentModule } from '../pedidos/reassignment/pt-reassignment.module';

@Module({
  imports: [PtReassignmentModule],
  controllers: [DespachoController],
  providers: [DespachoService],
})
export class DespachoModule {}
