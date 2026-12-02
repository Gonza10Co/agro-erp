import { Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/auth/auth.service';
import { ToastService } from '../../core/notificaciones/toast.service';

/** Cada usuario cambia SU contraseña; la actual es obligatoria. */
@Component({
  selector: 'app-change-password',
  standalone: true,
  imports: [FormsModule],
  template: `
    <p class="cell-sub" style="margin-bottom:var(--sp-4)">
      Escribe tu contraseña actual y la nueva (mínimo 8 caracteres). Las demás
      sesiones abiertas con tu usuario se cerrarán.
    </p>

    <label class="label" for="pw-actual">Contraseña actual</label>
    <input id="pw-actual" class="input" type="password" autocomplete="current-password"
      [ngModel]="actual()" (ngModelChange)="actual.set($event)" />

    <label class="label" for="pw-nueva" style="margin-top:var(--sp-4)">Contraseña nueva</label>
    <input id="pw-nueva" class="input" type="password" autocomplete="new-password"
      [ngModel]="nueva()" (ngModelChange)="nueva.set($event)" />

    <label class="label" for="pw-repite" style="margin-top:var(--sp-4)">Repite la nueva</label>
    <input id="pw-repite" class="input" type="password" autocomplete="new-password"
      [ngModel]="repite()" (ngModelChange)="repite.set($event)" (keyup.enter)="guardar()" />

    @if (error()) { <p class="err">{{ error() }}</p> }

    <div class="drawer-foot">
      <button class="btn btn-primary btn-block" type="button" [class.is-loading]="enviando()"
        [disabled]="enviando()" (click)="guardar()">Cambiar contraseña</button>
    </div>
  `,
  styles: [`
    .label{display:block;font-size:var(--text-sm);color:var(--text-muted);margin-bottom:var(--sp-2)}
    .input{width:100%;padding:var(--sp-2) var(--sp-3);border:var(--bw) solid var(--border);border-radius:var(--r-sm);background:var(--surface);color:var(--text)}
    .err{color:var(--error);font-size:var(--text-sm);margin-top:var(--sp-3)}
  `],
})
export class ChangePasswordComponent {
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  done = output<void>();

  actual = signal('');
  nueva = signal('');
  repite = signal('');
  enviando = signal(false);
  error = signal('');

  guardar(): void {
    this.error.set('');
    if (!this.actual()) return this.error.set('Escribe tu contraseña actual');
    if (this.nueva().length < 8) return this.error.set('La nueva debe tener mínimo 8 caracteres');
    if (this.nueva() !== this.repite()) return this.error.set('La nueva y su repetición no coinciden');
    if (this.nueva() === this.actual()) return this.error.set('La nueva debe ser distinta de la actual');

    this.enviando.set(true);
    this.auth.changePassword(this.actual(), this.nueva()).subscribe({
      next: () => {
        this.enviando.set(false);
        this.actual.set(''); this.nueva.set(''); this.repite.set('');
        this.toast.exito('Contraseña cambiada');
        this.done.emit();
      },
      error: (e: HttpErrorResponse) => {
        this.enviando.set(false);
        this.error.set(e.error?.message && typeof e.error.message === 'string'
          ? e.error.message
          : 'No se pudo cambiar la contraseña');
      },
    });
  }
}
