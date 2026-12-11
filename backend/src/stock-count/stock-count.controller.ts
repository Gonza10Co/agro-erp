import { Body, Controller, Get, Param, ParseIntPipe, Post, Req, UseGuards } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AddProductDto, ApplyCountDto, OpenCountDto, PrintLabelsDto, ScanDto } from './dto/stock-count.dto';
import { StockCountService } from './stock-count.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('stock-counts')
export class StockCountController {
  constructor(private readonly counts: StockCountService) {}

  @Get() list() { return this.counts.list(); }
  @Get(':id') detail(@Param('id', ParseIntPipe) id: number) { return this.counts.detail(id); }
  @Post() open(@Body() dto: OpenCountDto, @Req() req: any) { return this.counts.open(dto, req.user.sub); }
  @Post(':id/products') addProduct(@Param('id', ParseIntPipe) id: number, @Body() dto: AddProductDto) {
    return this.counts.addProduct(id, dto.productId);
  }
  @Post(':id/labels') printLabels(@Param('id', ParseIntPipe) id: number, @Body() dto: PrintLabelsDto) {
    return this.counts.printLabels(id, dto);
  }
  @Post(':id/labels/void') voidLabel(@Param('id', ParseIntPipe) id: number, @Body() dto: ScanDto) {
    return this.counts.voidLabel(id, dto.code);
  }
  @Post(':id/scans') scan(@Param('id', ParseIntPipe) id: number, @Body() dto: ScanDto, @Req() req: any) {
    return this.counts.scan(id, dto.code, req.user.sub);
  }

  // Cambian o descartan el resultado del conteo: solo gerencia o administración.
  @Roles('ADMIN', 'GERENTE')
  @Post(':id/apply') apply(@Param('id', ParseIntPipe) id: number, @Body() dto: ApplyCountDto, @Req() req: any) {
    return this.counts.apply(id, dto, req.user.sub);
  }
  @Roles('ADMIN', 'GERENTE')
  @Post(':id/cancel') cancel(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.counts.cancel(id, req.user.sub);
  }
}
