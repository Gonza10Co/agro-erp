import { Type } from 'class-transformer';
import { ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class OpenCountDto {
  @IsArray() @ArrayMinSize(1) @ArrayUnique() @Type(() => Number) @IsInt({ each: true }) productIds!: number[];
}

export class AddProductDto {
  @Type(() => Number) @IsInt() productId!: number;
}

export class PrintLabelsDto {
  @Type(() => Number) @IsInt() productId!: number;
  @Type(() => Number) @IsInt() sizeId!: number;
  @IsOptional() @IsIn(['PRIMERA', 'SEGUNDA']) quality?: 'PRIMERA' | 'SEGUNDA';
  // Tope por tanda: un cero de más no debe gastar un rollo.
  @Type(() => Number) @IsInt() @Min(1) @Max(200) quantity!: number;
}

export class ScanDto {
  @IsString() @IsNotEmpty() @MaxLength(60) code!: string;
}

export class ApplyCountDto {
  // Lo que vio la persona en la revisión: si cambió, se vuelve a revisar antes de aplicar.
  @Type(() => Number) @IsInt() @Min(0) counted!: number;
  @Type(() => Number) @IsInt() @Min(0) system!: number;
}
