import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

/** Cuántos pares de una talla de la OP salen en este despacho (despacho parcial). */
export class DispatchLineDto {
  @IsInt()
  opLineaTallaId!: number;

  @IsInt()
  @Min(0)
  quantity!: number;
}

export class DespacharDto {
  @IsInt()
  opId!: number;

  @IsOptional()
  @IsBoolean()
  autorizar?: boolean;

  @IsOptional()
  @IsString()
  motivo?: string;

  /**
   * Sin `lines` sale todo lo reservado y el pedido tiene que estar completo (el
   * despacho de siempre). Con `lines` sale solo lo indicado por talla, hasta lo
   * reservado en bodega, y la OP queda abierta si no cubre todo lo pedido.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DispatchLineDto)
  lines?: DispatchLineDto[];

  /**
   * Despacho con escaneo: los códigos de los pares que de verdad se cargan. Definen qué
   * sale (por talla); lo que el pedido no tenía reservado se trae de otro pedido. Con
   * `lines` a la vez, esas cantidades son pares SIN código que salen en el mismo despacho.
   * `parCodes: []` con `lines` = todo el despacho va sin código (igual se traen de otro pedido
   * los pares que a este le falten en bodega).
   */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  parCodes?: string[];
}
