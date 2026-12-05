import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { PasswordModule } from 'primeng/password';
import { NewStaff, PLATFORM_ROLES, PlatformRole, StaffUser } from '../../admin.models';

/** New staff user, or the roles of an existing one. Validates and emits; the page saves and closes it. */
@Component({
    selector: 'app-staff-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, CheckboxModule, DialogModule, InputTextModule, PasswordModule],
    templateUrl: './staff-dialog.html'
})
export class StaffDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    create = output<NewStaff>();
    saveRoles = output<{ user: StaffUser; roles: PlatformRole[] }>();
    roleOptions = PLATFORM_ROLES;

    user: StaffUser | null = null;
    submitted = false;
    form: NewStaff = blank();

    open(user?: StaffUser) {
        this.user = user ?? null;
        this.form = user ? { ...blank(), roles: [...user.roles] } : blank();
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        if (!f.roles.length) return;
        if (this.user) return this.saveRoles.emit({ user: this.user, roles: f.roles });
        if (!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || f.password.length < 8) return;
        this.create.emit({ email: f.email.trim(), firstName: f.firstName.trim(), lastName: f.lastName.trim(), password: f.password, roles: f.roles });
    }
}

const blank = (): NewStaff => ({ email: '', firstName: '', lastName: '', password: '', roles: [] });
