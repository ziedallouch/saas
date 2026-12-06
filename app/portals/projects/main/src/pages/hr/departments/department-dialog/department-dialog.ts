import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { DepartmentRow } from '../../hr.models';

/** managerId is sent only when it changed: naming a manager needs tenant scope, renaming does not. */
export interface DepartmentForm { id?: string; name: string; parentId: string | null; managerId?: string | null }

/** New or edit department. Emits the trimmed body; the page saves it and closes the dialog on success. */
@Component({
    selector: 'app-department-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule],
    templateUrl: './department-dialog.html'
})
export class DepartmentDialog {
    private cdr = inject(ChangeDetectorRef);
    rows = input<DepartmentRow[]>([]);
    /** Active employees who can be named manager; empty without hr.employee.read (the field is then hidden). */
    people = input<{ id: string; name: string }[]>([]);
    busy = input(false);
    visible = model(false);
    save = output<DepartmentForm>();

    submitted = false;
    form: DepartmentForm = { name: '', parentId: null, managerId: null };
    private managerBefore: string | null = null;
    parents: DepartmentRow[] = [];

    open(d: DepartmentRow | null) {
        this.form = d ? { id: d.id, name: d.name, parentId: d.parentId, managerId: d.managerId } : { name: '', parentId: null, managerId: null };
        this.managerBefore = d?.managerId ?? null;
        // A department cannot move under itself or its subtree; the backend refuses it too (409).
        this.parents = d ? this.rows().filter((r) => !this.inSubtree(r.id, d.id)) : this.rows();
        this.submitted = false;
        this.visible.set(true);
        this.cdr.markForCheck();
    }

    submit() {
        this.submitted = true;
        const name = this.form.name.trim();
        if (!name) return;
        const managerId = this.form.managerId ?? null;
        this.save.emit({ id: this.form.id, name, parentId: this.form.parentId ?? null, ...(managerId !== this.managerBefore ? { managerId } : {}) });
    }

    private inSubtree(id: string, root: string) {
        const byId = new Map(this.rows().map((d) => [d.id, d]));
        const seen = new Set<string>();
        for (let c = byId.get(id); c && !seen.has(c.id); c = c.parentId ? byId.get(c.parentId) : undefined) {
            if (c.id === root) return true;
            seen.add(c.id);
        }
        return false;
    }
}
