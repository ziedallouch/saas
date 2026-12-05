import { ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { CatalogModule, Role } from '../../admin.models';

// No endpoint lists permissions: the pickable ones are those the existing roles carry, and the system
// roles carry every permission a module manifest declares. Grouped by module code, named from /catalog.
@Component({
    selector: 'app-role-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, CheckboxModule, DialogModule, InputTextModule],
    templateUrl: './role-dialog.html'
})
export class RoleDialog {
    private cdr = inject(ChangeDetectorRef);
    roles = input<Role[]>([]);
    modules = input<CatalogModule[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<{ id?: string; name: string; permissions: string[] }>();

    private held = signal<string[]>([]);
    /** Every known permission plus the open role's own (it may hold one since deprecated), by module code. */
    groups = computed(() => {
        const all = new Set([...this.roles().flatMap((r) => r.permissions), ...this.held()]);
        const names = new Map(this.modules().map((m) => [m.code, m.name]));
        const byModule = new Map<string, string[]>();
        for (const p of [...all].sort()) byModule.set(p.split('.')[0], [...(byModule.get(p.split('.')[0]) ?? []), p]);
        return [...byModule].map(([code, permissions]) => ({ code, name: names.get(code) ?? code, permissions }));
    });

    submitted = false;
    readOnly = false;
    id?: string;
    name = '';
    selected: string[] = [];

    open(r?: Role) {
        this.id = r?.id;
        this.name = r?.name ?? '';
        this.selected = [...(r?.permissions ?? [])];
        this.held.set(r?.permissions ?? []);
        this.readOnly = !!r?.isSystem;
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        if (!this.name.trim()) return;
        this.save.emit({ id: this.id, name: this.name.trim(), permissions: this.selected });
    }
}
