import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors, HttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ToastService } from '../notificaciones/toast.service';
import { errorToastInterceptor, reiniciarAvisoSinRed } from './error-toast.interceptor';
import { MENSAJE_SOLO_CONSULTA } from '../auth/modulos';

describe('errorToastInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let toast: jasmine.SpyObj<ToastService>;

  beforeEach(() => {
    toast = jasmine.createSpyObj('ToastService', ['error']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([errorToastInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastService, useValue: toast },
      ],
    });
    http = TestBed.inject(HttpClient);
    reiniciarAvisoSinRed();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.removeItem('accessToken');
  });

  const sesion = (role: string) =>
    localStorage.setItem('accessToken', `x.${btoa(JSON.stringify({ sub: 9, username: 'u', role }))}.y`);

  it('en 403 de un usuario de solo consulta muestra el aviso claro, no el error crudo', () => {
    sesion('CONSULTA');
    http.post('http://localhost:3001/pedidos/oc/3/confirmar', {}).subscribe({ next: () => {}, error: () => {} });
    httpMock
      .expectOne('http://localhost:3001/pedidos/oc/3/confirmar')
      .flush({ message: 'Forbidden resource' }, { status: 403, statusText: 'Forbidden' });
    expect(toast.error).toHaveBeenCalledWith(MENSAJE_SOLO_CONSULTA);
  });

  it('en 403 de una LECTURA del usuario de solo consulta no dice que intentó cambiar algo', () => {
    sesion('CONSULTA');
    http.get('http://localhost:3001/reports/commercial').subscribe({ next: () => {}, error: () => {} });
    httpMock
      .expectOne('http://localhost:3001/reports/commercial')
      .flush({ message: 'Forbidden resource' }, { status: 403, statusText: 'Forbidden' });
    expect(toast.error).not.toHaveBeenCalledWith(MENSAJE_SOLO_CONSULTA);
  });

  it('en 403 de otro rol muestra el mensaje del backend', () => {
    sesion('CLIENTE');
    http.post('http://localhost:3001/usuarios', {}).subscribe({ next: () => {}, error: () => {} });
    httpMock
      .expectOne('http://localhost:3001/usuarios')
      .flush({ message: 'Forbidden resource' }, { status: 403, statusText: 'Forbidden' });
    expect(toast.error).toHaveBeenCalledWith('Forbidden resource');
  });

  it('en 500 toastea con el mensaje del backend', () => {
    http.get('http://localhost:3001/pedidos/oc').subscribe({ next: () => {}, error: () => {} });
    httpMock
      .expectOne('http://localhost:3001/pedidos/oc')
      .flush({ message: 'Explotó el server' }, { status: 500, statusText: 'Server Error' });
    expect(toast.error).toHaveBeenCalledWith('Explotó el server');
  });

  it('en 400 con array de mensajes (class-validator) los une', () => {
    http.post('http://localhost:3001/clientes', {}).subscribe({ next: () => {}, error: () => {} });
    httpMock
      .expectOne('http://localhost:3001/clientes')
      .flush({ message: ['nombre requerido', 'nit inválido'] }, { status: 400, statusText: 'Bad Request' });
    expect(toast.error).toHaveBeenCalledWith('nombre requerido · nit inválido');
  });

  it('en 401 NO toastea (lo maneja authError con logout+redirect)', () => {
    http.get('http://localhost:3001/pedidos/oc').subscribe({ next: () => {}, error: () => {} });
    httpMock.expectOne('http://localhost:3001/pedidos/oc').flush('no', { status: 401, statusText: 'Unauthorized' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('en /auth/login NO toastea (el login muestra error inline)', () => {
    http.post('http://localhost:3001/auth/login', {}).subscribe({ next: () => {}, error: () => {} });
    httpMock.expectOne('http://localhost:3001/auth/login').flush('bad', { status: 400, statusText: 'Bad Request' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('en status 0 (sin red) muestra mensaje de conexión', () => {
    http.get('http://localhost:3001/x').subscribe({ next: () => {}, error: () => {} });
    httpMock
      .expectOne('http://localhost:3001/x')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    expect(toast.error).toHaveBeenCalledWith('Sin conexión con el servidor.');
  });

  it('sin red, una ráfaga de lecturas fallidas da UN solo aviso', () => {
    for (const u of ['estaciones', 'operarios', 'maquinas', 'hoy']) {
      http.get(`http://localhost:3001/fabricacion/${u}`).subscribe({ next: () => {}, error: () => {} });
      httpMock.expectOne(`http://localhost:3001/fabricacion/${u}`).error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    }
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('Sin conexión con el servidor.');
  });
});
