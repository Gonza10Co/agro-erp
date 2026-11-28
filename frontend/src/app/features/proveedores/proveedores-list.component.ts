import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ProveedoresApi, Proveedor } from '../../core/api/proveedores.api';
import { AuthService } from '../../core/auth/auth.service';
import { puedeEditar } from '../../core/auth/modulos';
import { DrawerComponent } from '../../shared/ui/drawer/drawer.component';
import { ConfirmarAccionComponent } from '../../shared/ui/confirmar-accion/confirmar-accion.component';

@Component({
  selector: 'app-proveedores-list',
  standalone: true,
  imports: [DrawerComponent, FormsModule, ConfirmarAccionComponent],
  template: `
    <div class="page">
      <div class="page-header">
        <div><div class="ph-title">Proveedores</div></div>
        <div class="page-actions">
          <label class="check">
            <input type="checkbox" [checked]="mostrarInactivas()" (change)="alternarInactivas()" />
            <span class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7"/></svg></span>
            Mostrar inactivos
          </label>
          @if (puedeEditar) {
          <button class="btn btn-primary" type="button" (click)="abrirNuevo()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
            Nuevo proveedor
          </button>
          }
        </div>
      </div>

      @if (cargando()) {
        <div class="card"><div class="card-body">Cargando proveedores…</div></div>
      } @else if (proveedores().length === 0) {
        <div class="card"><div class="card-body">
          <div class="empty">
            <span class="e-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/></svg></span>
            <h4>Sin proveedores todavía</h4>
            <p>Crea el primer proveedor para empezar a registrar compras.</p>
          </div>
        </div></div>
      } @else {
        <div class="card">
          <div class="table-scroll">
            <table class="data">
              <thead><tr><th>NIT</th><th>Nombre</th><th>Ciudad</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                @for (p of proveedores(); track p.id) {
                  <tr [class.is-inactive]="!p.activo">
                    <td class="cell-mono">{{ p.nit }}</td>
                    <td>{{ p.nombre }}</td>
                    <td class="cell-sub">{{ p.ciudad || '—' }}</td>
                    <td>
                      @if (p.activo) {
                        <span class="badge badge-ok"><span class="dot"></span>Activo</span>
                      } @else {
                        <span class="badge badge-neutral"><span class="dot"></span>Inactivo</span>
                      }
                    </td>
                    <td class="cell-actions">
                      @if (puedeEditar) {
                      <button class="btn btn-ghost btn-sm" type="button" (click)="abrirEditar(p)">Editar</button>
                      @if (p.activo) {
                        <app-confirmar-accion
                          [abierto]="confirmandoId() === p.id"
                          [pregunta]="'¿Desactivar ' + p.nombre + '?'"
                          (pedir)="confirmandoId.set(p.id)"
                          (cancelar)="confirmandoId.set(null)"
                          (confirmar)="desactivar(p)" />
                      } @else {
                        <button class="btn btn-ghost btn-sm" type="button" (click)="reactivar(p)">Reactivar</button>
                      }
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }
    </div>

    <app-drawer [open]="drawerAbierto()" [title]="editando() ? 'Editar proveedor' : 'Nuevo proveedor'" (closed)="cerrar()">
      <form (ngSubmit)="guardar()">
        <div class="field">
          <label class="label" for="nit">NIT <span class="req">*</span></label>
          <input class="input" id="nit" name="nit" [(ngModel)]="nit" [disabled]="editando()" autocomplete="off" />
        </div>
        <div class="field">
          <label class="label" for="nombre">Nombre <span class="req">*</span></label>
          <input class="input" id="nombre" name="nombre" [(ngModel)]="nombre" autocomplete="off" />
        </div>
        <div class="field">
          <label class="label" for="ciudad">Ciudad</label>
          <input class="input" id="ciudad" name="ciudad" [(ngModel)]="ciudad" autocomplete="off" />
        </div>
        @if (error()) { <p style="color:var(--error);font-size:var(--text-sm);margin-bottom:var(--sp-3)">{{ error() }}</p> }
        <button class="btn btn-primary btn-block" type="submit" [class.is-loading]="loading()" [disabled]="loading()">
          {{ editando() ? 'Guardar cambios' : 'Crear proveedor' }}
        </button>
      </form>
    </app-drawer>
  `,
})
export class ProveedoresListComponent {
  private readonly api = inject(ProveedoresApi);
  /** Solo consulta: sin crear, editar, desactivar ni reactivar. */
  readonly puedeEditar = puedeEditar(inject(AuthService).rol());
  proveedores = signal<Proveedor[]>([]);
  cargando = signal(true);
  drawerAbierto = signal(false);
  /** Casilla "Mostrar inactivos": pide también los desactivados para poder reactivarlos. */
  mostrarInactivas = signal(false);
  /** Fila que está pidiendo "¿Desactivar…?" (una a la vez). */
  confirmandoId = signal<number | null>(null);
  editando = signal(false);

  private editId: number | null = null;
  nit = '';
  nombre = '';
  ciudad = '';
  loading = signal(false);
  error = signal('');

  constructor() {
    this.cargar();
  }

  cargar(): void {
    this.cargando.set(true);
    this.api.listar({ incluirInactivas: this.mostrarInactivas() }).subscribe({
      next: (ps) => { this.proveedores.set(ps); this.cargando.set(false); },
      error: () => this.cargando.set(false),
    });
  }

  abrirNuevo(): void {
    this.editando.set(false);
    this.editId = null;
    this.nit = '';
    this.nombre = '';
    this.ciudad = '';
    this.error.set('');
    this.drawerAbierto.set(true);
  }

  abrirEditar(p: Proveedor): void {
    this.editando.set(true);
    this.editId = p.id;
    this.nit = p.nit;
    this.nombre = p.nombre;
    this.ciudad = p.ciudad ?? '';
    this.error.set('');
    this.drawerAbierto.set(true);
  }

  cerrar(): void { this.drawerAbierto.set(false); }

  guardar(): void {
    if (this.loading()) return;
    if (this.editando()) {
      if (!this.nombre.trim()) { this.error.set('El nombre es obligatorio'); return; }
      this.error.set('');
      this.loading.set(true);
      this.api.actualizar(this.editId!, {
        nombre: this.nombre.trim(),
        ciudad: this.ciudad.trim() || undefined,
      }).subscribe({
        next: () => { this.loading.set(false); this.cerrar(); this.cargar(); },
        error: (e) => { this.loading.set(false); this.error.set(e?.error?.message ?? 'No se pudo actualizar el proveedor'); },
      });
      return;
    }
    if (!this.nit.trim() || !this.nombre.trim()) {
      this.error.set('NIT y Nombre son obligatorios');
      return;
    }
    this.error.set('');
    this.loading.set(true);
    this.api.crear({
      nit: this.nit.trim(),
      nombre: this.nombre.trim(),
      ciudad: this.ciudad.trim() || undefined,
    }).subscribe({
      next: () => { this.loading.set(false); this.cerrar(); this.cargar(); },
      error: (e) => { this.loading.set(false); this.error.set(e?.error?.message ?? 'No se pudo crear el proveedor'); },
    });
  }

  alternarInactivas(): void {
    this.mostrarInactivas.update((v) => !v);
    this.cargar();
  }

  /** Solo se llama desde "Sí, desactivar": el primer clic únicamente abre la confirmación. */
  desactivar(p: Proveedor): void {
    this.confirmandoId.set(null);
    this.api.desactivar(p.id).subscribe({ next: () => this.cargar() });
  }

  reactivar(p: Proveedor): void {
    this.api.reactivar(p.id).subscribe({ next: () => this.cargar() });
  }
}
