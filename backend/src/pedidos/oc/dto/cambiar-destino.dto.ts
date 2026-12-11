import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/**
 * Corrige a dónde va un pedido ya confirmado o cerrado (JP, 11-dic: rótulo incompleto).
 * Sede elegida > dirección a mano > sede principal del cliente (mismo orden que al crear).
 */
export class CambiarDestinoDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  sedeEntregaId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'La dirección no puede pasar de 300 caracteres' })
  direccionDespacho?: string;
}
