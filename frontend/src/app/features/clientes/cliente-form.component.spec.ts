import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ClienteFormComponent } from './cliente-form.component';
import { ClientesApi } from '../../core/api/clientes.api';

describe('ClienteFormComponent', () => {
  let apiMock: { crear: jasmine.Spy; actualizar: jasmine.Spy; listarSedes: jasmine.Spy };
  function setup() {
    apiMock = {
      crear: jasmine.createSpy('crear'),
      actualizar: jasmine.createSpy('actualizar'),
      listarSedes: jasmine.createSpy('listarSedes').and.returnValue(of([])),
    };
    TestBed.configureTestingModule({
      imports: [ClienteFormComponent],
      providers: [{ provide: ClientesApi, useValue: apiMock }],
    });
    return TestBed.createComponent(ClienteFormComponent);
  }

  it('valida NIT y Nombre obligatorios y NO llama a la API', () => {
    const fixture = setup();
    const cmp = fixture.componentInstance;
    cmp.nit = ''; cmp.nombre = '';
    cmp.guardar();
    expect(cmp.error()).toContain('obligatorios');
    expect(apiMock.crear).not.toHaveBeenCalled();
  });

  it('crea el cliente y emite created en éxito', () => {
    const fixture = setup();
    const cmp = fixture.componentInstance;
    apiMock.crear.and.returnValue(of({ id: 1, nit: '900', nombre: 'ACME' }));
    let emitido: any = null;
    cmp.created.subscribe((c: any) => (emitido = c));
    cmp.nit = '900'; cmp.nombre = 'ACME'; cmp.tipoCredito = 'D30';
    cmp.guardar();
    expect(apiMock.crear).toHaveBeenCalledWith(
      jasmine.objectContaining({ nit: '900', nombre: 'ACME', tipoCredito: 'D30' }),
    );
    expect(emitido).toEqual(jasmine.objectContaining({ id: 1 }));
    expect(cmp.loading()).toBe(false);
  });

  it('muestra error si la API falla', () => {
    const fixture = setup();
    const cmp = fixture.componentInstance;
    apiMock.crear.and.returnValue(throwError(() => ({ error: { message: 'NIT duplicado' } })));
    cmp.nit = '900'; cmp.nombre = 'ACME';
    cmp.guardar();
    expect(cmp.error()).toBe('NIT duplicado');
    expect(cmp.loading()).toBe(false);
  });

  it('tiene los campos Teléfono, Teléfono 2 y Teléfono 3', () => {
    const fixture = setup();
    fixture.detectChanges();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('label.label')).map((l) => l.textContent?.trim());
    expect(labels).toEqual(jasmine.arrayContaining(['Teléfono', 'Teléfono 2', 'Teléfono 3']));
  });

  it('crea con los 3 teléfonos (los vacíos no viajan)', () => {
    const fixture = setup();
    const cmp = fixture.componentInstance;
    apiMock.crear.and.returnValue(of({ id: 1 }));
    cmp.nit = '900'; cmp.nombre = 'ACME'; cmp.telefono = ' 3001 '; cmp.telefono2 = ''; cmp.telefono3 = '6082';
    cmp.guardar();
    const dto = apiMock.crear.calls.mostRecent().args[0];
    expect(dto).toEqual(jasmine.objectContaining({ telefono: '3001', telefono3: '6082' }));
    expect(dto.telefono2).toBeUndefined();
  });

  it('al editar carga los 3 teléfonos y manda vacío para borrar uno', () => {
    const fixture = setup();
    fixture.componentRef.setInput('editar', {
      id: 4, nit: '900', nombre: 'ACME', telefono: '3001', telefono2: '3002', telefono3: '6082',
      tipoCredito: 'CONTADO', estadoCartera: 'AL_DIA', activo: true,
    });
    fixture.detectChanges();
    const cmp = fixture.componentInstance;
    expect([cmp.telefono, cmp.telefono2, cmp.telefono3]).toEqual(['3001', '3002', '6082']);
    apiMock.actualizar.and.returnValue(of({ id: 4 }));
    cmp.telefono2 = '';
    cmp.guardar();
    expect(apiMock.actualizar).toHaveBeenCalledWith(4, jasmine.objectContaining({ telefono: '3001', telefono2: '', telefono3: '6082' }));
  });
});
