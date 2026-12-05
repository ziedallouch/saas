import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { PasswordModule } from 'primeng/password';

export interface NewUser { email: string; firstName: string; lastName: string; password: string }

/** Validates and emits the new user, trimmed; the page creates it and closes the dialog on success. */
@Component({
    selector: 'app-new-user-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, PasswordModule],
    templateUrl: './new-user-dialog.html'
})
export class NewUserDialog {
    private cdr = inject(ChangeDetectorRef);
    busy = input(false);
    visible = model(false);
    save = output<NewUser>();

    submitted = false;
    form: NewUser = { email: '', firstName: '', lastName: '', password: '' };

    open() {
        this.form = { email: '', firstName: '', lastName: '', password: '' };
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        const f = this.form;
        if (!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || f.password.length < 8) return;
        this.save.emit({ email: f.email.trim(), firstName: f.firstName.trim(), lastName: f.lastName.trim(), password: f.password });
    }
}
