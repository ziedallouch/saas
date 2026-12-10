import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CheckboxModule } from 'primeng/checkbox';
import { MessageModule } from 'primeng/message';
import { MultiSelectModule } from 'primeng/multiselect';
import { Directory, Source, SOURCES } from '../../workflow.models';

/** The five approver-source checkboxes, with the role and employee pickers; used by a level and by the fallback setting. */
@Component({
    selector: 'app-source-picker',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, CheckboxModule, MessageModule, MultiSelectModule],
    template: `
        <div class="flex flex-col gap-3">
            @for (k of kinds; track k.kind) {
                <div class="flex flex-wrap items-center gap-2">
                    <p-checkbox [inputId]="idPrefix() + '-' + k.kind" [binary]="true" [ngModel]="on().has(k.kind)" (ngModelChange)="toggle(k.kind, $event)" />
                    <label [for]="idPrefix() + '-' + k.kind">{{ k.label }}</label>
                    @if (k.kind === 'roles' && on().has('roles')) {
                        <p-multiselect [options]="directory().roles" optionLabel="name" optionValue="id" [ngModel]="roleIds()" (ngModelChange)="setIds('roles', $event)"
                            [filter]="true" display="chip" placeholder="Pick roles" ariaLabel="Roles" class="w-full md:w-96" appendTo="body" />
                    }
                    @if (k.kind === 'employees' && on().has('employees')) {
                        <p-multiselect [options]="directory().employees" optionLabel="name" optionValue="id" [ngModel]="employeeIds()" (ngModelChange)="setIds('employees', $event)"
                            [filter]="true" display="chip" placeholder="Pick employees" ariaLabel="Employees" class="w-full md:w-96" appendTo="body" />
                    }
                </div>
                @if (k.kind === 'roles' && on().has('roles')) {
                    @for (r of withoutApprove(); track r.id) {
                        <p-message severity="warn" size="small" variant="simple">{{ r.name }}: This role does not hold {{ approvePermission() }}; its members cannot approve.</p-message>
                    }
                }
            }
        </div>
    `
})
export class SourcePicker {
    sources = model.required<Source[]>();
    directory = input.required<Directory>();
    /** Keeps checkbox ids unique when several pickers are on the page. */
    idPrefix = input.required<string>();
    /** The document type's approve permission: a ticked role without it names nobody (roles count only covering holders). */
    approvePermission = input('');

    kinds = SOURCES;
    on = computed(() => new Set(this.sources().map((s) => s.kind)));
    roleIds = computed(() => this.sources().flatMap((s) => (s.kind === 'roles' ? s.roleIds : [])));
    employeeIds = computed(() => this.sources().flatMap((s) => (s.kind === 'employees' ? s.employeeIds : [])));
    withoutApprove = computed(() => {
        const p = this.approvePermission();
        return p ? this.directory().roles.filter((r) => this.roleIds().includes(r.id) && !r.permissions.includes(p)) : [];
    });

    toggle(kind: Source['kind'], checked: boolean) {
        const rest = this.sources().filter((s) => s.kind !== kind);
        if (!checked) return this.sources.set(rest);
        const added: Source = kind === 'roles' ? { kind, roleIds: [] } : kind === 'employees' ? { kind, employeeIds: [] } : { kind };
        this.sources.set([...rest, added]);
    }

    setIds(kind: 'roles' | 'employees', ids: string[]) {
        this.sources.set(this.sources().map((s) => (s.kind !== kind ? s : kind === 'roles' ? { kind, roleIds: ids } : { kind, employeeIds: ids })));
    }
}
