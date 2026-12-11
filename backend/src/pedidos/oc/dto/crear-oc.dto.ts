import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsBoolean,
  IsDateString,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CrearOCTallaDto {
  @Type(() => Number) @IsInt() tallaId!: number;
  @Type(() => Number) @IsInt() @Min(1) cantidad!: number;
}

const CALIDADES = ['PRIMERA', 'SEGUNDA'] as const;

export class CrearOCLineaDto {
  @Type(() => Number) @IsInt() productoConfiguradoId!: number;
  // Grado pedido. Sin declararlo acá el ValidationPipe lo descartaba en silencio
  // y toda línea llegaba como PRIMERA al service.
  @IsOptional() @IsIn(CALIDADES) calidad?: (typeof CALIDADES)[number];
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) precioUnitario?: number;
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CrearOCTallaDto)
  tallas!: CrearOCTallaDto[];
}

export class CrearOCDto {
  @Type(() => Number) @IsInt() clienteId!: number;
  @IsOptional() @IsString() ocCliente?: string;
  // Quién vendió el pedido (texto libre). Declararlo o el ValidationPipe lo bota.
  @IsOptional() @IsString() @MaxLength(80) vendedor?: string;
  @IsOptional() @IsString() observaciones?: string;
  // Sede de entrega del cliente. Si se omite, se usa su sede principal.
  @IsOptional() @Type(() => Number) @IsInt() sedeEntregaId?: number;
  // Entrega puntual escrita a mano (una obra, un evento). Gana sobre la sede principal.
  @IsOptional() @IsString() @MaxLength(240) direccionDespacho?: string;
  // Línea de producción del pedido (el mapeo marca→línea no es fijo: se decide acá).
  @IsOptional() @Type(() => Number) @IsInt() lineaId?: number;
  // Pedido para stock (mínimos): su OP no amarra bodega. Declararlo o el ValidationPipe lo bota.
  @IsOptional() @IsBoolean() paraStock?: boolean;
  // Fecha prometida al cliente, 'YYYY-MM-DD'.
  @IsOptional() @IsDateString() fechaEntrega?: string;
  // Día en que el cliente puso el pedido, 'YYYY-MM-DD' (no futura).
  // Obligatoria salvo en pedidos de mínimos: lo valida OcService.crear.
  @IsOptional() @IsDateString() fechaPedidoCliente?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CrearOCLineaDto)
  lineas!: CrearOCLineaDto[];
}
