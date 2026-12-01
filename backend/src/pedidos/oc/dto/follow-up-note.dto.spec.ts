import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { FollowUpNoteDto } from './follow-up-note.dto';

// El ValidationPipe global corre con whitelist: un campo sin decorador se descarta callado.
const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validar = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: FollowUpNoteDto }) as Promise<FollowUpNoteDto>;

describe('FollowUpNoteDto', () => {
  it('deja pasar el texto (no lo descarta el whitelist)', async () => {
    await expect(validar({ note: 'Esperando suela' })).resolves.toEqual(expect.objectContaining({ note: 'Esperando suela' }));
  });

  it('acepta null, vacío y sin campo (borrar)', async () => {
    await expect(validar({ note: null })).resolves.toBeDefined();
    await expect(validar({ note: '' })).resolves.toBeDefined();
    await expect(validar({})).resolves.toBeDefined();
  });

  it('rechaza más de 500 caracteres y lo que no es texto', async () => {
    await expect(validar({ note: 'x'.repeat(501) })).rejects.toBeDefined();
    await expect(validar({ note: 123 })).rejects.toBeDefined();
  });
});
