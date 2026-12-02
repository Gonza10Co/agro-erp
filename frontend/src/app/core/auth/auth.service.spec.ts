import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), AuthService] });
    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
    localStorage.clear();
  });

  afterEach(() => httpMock.verify());

  it('guarda el access token tras login', () => {
    service.login('admin', 'admin123').subscribe();
    const req = httpMock.expectOne('http://localhost:3001/auth/login');
    expect(req.request.method).toBe('POST');
    req.flush({ accessToken: 'AT', refreshToken: 'RT' });
    expect(service.accessToken).toBe('AT');
    expect(service.isAuthenticated()).toBe(true);
  });

  it('guarda los tokens nuevos tras cambiar la contraseña', () => {
    service.changePassword('vieja1234', 'nueva1234').subscribe();
    const req = httpMock.expectOne('http://localhost:3001/auth/change-password');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ currentPassword: 'vieja1234', newPassword: 'nueva1234' });
    req.flush({ accessToken: 'AT2', refreshToken: 'RT2' });
    expect(service.accessToken).toBe('AT2');
    expect(localStorage.getItem('refreshToken')).toBe('RT2');
  });

  it('limpia los tokens en logout', () => {
    localStorage.setItem('accessToken', 'AT');
    service.logout();
    expect(service.accessToken).toBeNull();
    expect(service.isAuthenticated()).toBe(false);
  });

  it('renovar: una sola petición aunque la pidan varios a la vez, y guarda el par nuevo', () => {
    localStorage.setItem('refreshToken', 'RT-viejo');
    const recibidos: string[] = [];
    service.renovar().subscribe((t) => recibidos.push(t));
    service.renovar().subscribe((t) => recibidos.push(t));
    const req = httpMock.expectOne('http://localhost:3001/auth/refresh');
    expect(req.request.body).toEqual({ refreshToken: 'RT-viejo' });
    req.flush({ accessToken: 'AT2', refreshToken: 'RT2' });
    expect(recibidos).toEqual(['AT2', 'AT2']);
    expect(service.accessToken).toBe('AT2');
    expect(localStorage.getItem('refreshToken')).toBe('RT2');
  });

  it('renovar sin refresh token falla sin llamar al backend', () => {
    let fallo = false;
    service.renovar().subscribe({ error: () => (fallo = true) });
    expect(fallo).toBe(true);
  });
});

function jwtConRol(role: string): string {
  const payload = btoa(JSON.stringify({ sub: 1, username: 'x', role }));
  return `h.${payload}.s`;
}

describe('AuthService.rol', () => {
  let auth: AuthService;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [AuthService, provideHttpClient(), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService);
    localStorage.clear();
  });
  afterEach(() => localStorage.clear());

  it('devuelve null si no hay token', () => {
    expect(auth.rol()).toBeNull();
  });

  it('decodifica el role del JWT', () => {
    localStorage.setItem('accessToken', jwtConRol('GERENTE'));
    expect(auth.rol()).toBe('GERENTE');
  });

  it('devuelve null si el token es inválido', () => {
    localStorage.setItem('accessToken', 'no-es-un-jwt');
    expect(auth.rol()).toBeNull();
  });
});

describe('AuthService.usuario', () => {
  let service: AuthService;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [AuthService, provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AuthService);
    localStorage.clear();
  });
  afterEach(() => localStorage.clear());

  it('usuario() decodifica username y role del JWT', () => {
    const payload = btoa(JSON.stringify({ sub: 1, username: 'gerente', role: 'GERENTE' }));
    localStorage.setItem('accessToken', `x.${payload}.y`);
    expect(service.usuario()).toEqual({ username: 'gerente', role: 'GERENTE' });
  });

  it('usuario() devuelve null sin token o con token corrupto', () => {
    localStorage.removeItem('accessToken');
    expect(service.usuario()).toBeNull();
    localStorage.setItem('accessToken', 'basura');
    expect(service.usuario()).toBeNull();
  });
});
