import { HttpContextToken, HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ToastService } from '../notificaciones/toast.service';
import { AuthService } from '../auth/auth.service';
import { MENSAJE_SOLO_CONSULTA, esSoloConsulta } from '../auth/modulos';

/**
 * Muestra un toast de error para cualquier respuesta HTTP fallida.
 * Excluye 401 (lo maneja authErrorInterceptor con logout+redirect) y el
 * login (que muestra su error inline) para no duplicar feedback.
 */
/** La petición muestra su propio aviso (p. ej. el pistolazo): no se toastea dos veces. */
export const SIN_TOAST_ERROR = new HttpContextToken<boolean>(() => false);

export const errorToastInterceptor: HttpInterceptorFn = (req, next) => {
  const toast = inject(ToastService);
  const auth = inject(AuthService);
  return next(req).pipe(
    catchError((err: HttpErrorResponse) => {
      const esLogin = req.url.endsWith('/auth/login');
      if (err.status !== 401 && !esLogin && !req.context.get(SIN_TOAST_ERROR) && !esRafagaSinRed(err)) {
        // Un usuario de solo consulta que llega a una escritura (botón que no se alcanzó
        // a esconder): mensaje claro en vez del "Forbidden resource" crudo.
        // Un GET negado (p. ej. una pantalla con @Roles) no es "hacer cambios": mensaje normal.
        const soloConsulta = err.status === 403 && req.method !== 'GET' && esSoloConsulta(auth.rol());
        toast.error(soloConsulta ? MENSAJE_SOLO_CONSULTA : mensajeDeError(err));
      }
      return throwError(() => err);
    }),
  );
};

/**
 * Sin red, todas las lecturas de la pantalla fallan a la vez: un solo aviso
 * "Sin conexión" cada tanto basta (la tablet de planta muestra su propio aviso).
 */
export const PAUSA_AVISO_SIN_RED_MS = 15_000;
let ultimoAvisoSinRed = -Infinity;
function esRafagaSinRed(err: HttpErrorResponse): boolean {
  if (err.status !== 0) return false;
  const ahora = Date.now();
  if (ahora - ultimoAvisoSinRed < PAUSA_AVISO_SIN_RED_MS) return true;
  ultimoAvisoSinRed = ahora;
  return false;
}
/** Solo para pruebas. */
export function reiniciarAvisoSinRed(): void {
  ultimoAvisoSinRed = -Infinity;
}

/** Extrae un mensaje legible del error: prioriza el del backend NestJS. */
function mensajeDeError(err: HttpErrorResponse): string {
  if (err.status === 0) {
    return 'Sin conexión con el servidor.';
  }
  const m = err.error?.message;
  if (Array.isArray(m)) {
    return m.join(' · ');
  }
  if (typeof m === 'string' && m.trim()) {
    return m;
  }
  if (err.status >= 500) {
    return 'Error del servidor. Intentá de nuevo.';
  }
  return `Error ${err.status}.`;
}
