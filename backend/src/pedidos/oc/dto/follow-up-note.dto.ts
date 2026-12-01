import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Largo máximo de la novedad del pedido (igual que la columna VARCHAR(500)). */
export const FOLLOW_UP_NOTE_MAX = 500;

export class FollowUpNoteDto {
  // Texto libre: "falta material", "esperando suela"… Vacío o null la borra.
  @IsOptional()
  @IsString()
  @MaxLength(FOLLOW_UP_NOTE_MAX, { message: `La novedad no puede pasar de ${FOLLOW_UP_NOTE_MAX} caracteres` })
  note?: string | null;
}
