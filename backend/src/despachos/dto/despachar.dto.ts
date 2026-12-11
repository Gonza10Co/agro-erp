import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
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

/** Un bulto (bolsa o caja) del despacho: lo que se escaneó y lo que se anotó sin código en él. */
export class DispatchPackageDto {
  @IsOptional()
  @IsIn(['BAG', 'BOX'])
  type?: 'BAG' | 'BOX';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  parCodes?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DispatchLineDto)
  lines?: DispatchLineDto[];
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
   * Gerencia autoriza que salgan pares de otra marca (u otro color) de la misma referencia,
   * talla y calidad en lugar de lo pedido (JP, 2026-12-11). Sin esto, esos pares se rechazan.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  substitutionReason?: string;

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

  /**
   * Despacho armado por bultos (JP, 2026-12-04): cada bulto trae sus pares escaneados y sus
   * cantidades sin código. Reemplaza a `parCodes` y `lines` (lo que sale es la suma de los
   * bultos) y deja guardado qué va en cada bolsa o caja, para la lista de embarque y los rótulos.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DispatchPackageDto)
  packages?: DispatchPackageDto[];
}
