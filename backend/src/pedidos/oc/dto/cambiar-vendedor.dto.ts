import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CambiarVendedorDto {
  // Texto libre; vacío o null lo borra.
  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'El vendedor no puede pasar de 80 caracteres' })
  vendedor?: string | null;
}
