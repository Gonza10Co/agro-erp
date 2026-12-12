import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, MaxLength, MinLength } from 'class-validator';

export class PairCorrectionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsString({ each: true })
  codes!: string[];

  @IsInt()
  productoConfiguradoId!: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
