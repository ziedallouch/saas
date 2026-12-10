import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { DocumentTypeView } from '../../workflow.models';

export interface NewWorkflow { name: string; documentType: string }

/** Name and document type of a new workflow; the page copies the type's Default into it. */
@Component({
    selector: 'app-new-workflow-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, ButtonModule, DialogModule, InputTextModule, SelectModule],
    template: `
        <p-dialog [(visible)]="visible" [style]="{ width: '450px' }" [breakpoints]="{ '640px': '95vw' }" header="New workflow" [modal]="true">
            <ng-template #content>
                <div class="flex flex-col gap-6">
                    <div>
                        <label for="wf-new-name" class="block font-bold mb-3">Name</label>
                        <input pInputText id="wf-new-name" [(ngModel)]="form.name" maxlength="100" required autofocus fluid placeholder="e.g. Standard 2 levels" />
                    </div>
                    <div>
                        <label for="wf-new-type" class="block font-bold mb-3">Document</label>
                        <p-select inputId="wf-new-type" [options]="types()" optionLabel="name" optionValue="code" [(ngModel)]="form.documentType" fluid appendTo="body" />
                    </div>
                    <small class="text-muted-color">It starts as a copy of the Default workflow of this document.</small>
                </div>
            </ng-template>
            <ng-template #footer>
                <p-button label="Cancel" icon="pi pi-times" text (onClick)="visible.set(false)" />
                <p-button label="Create" icon="pi pi-check" [disabled]="busy() || !form.name.trim() || !form.documentType" (onClick)="save.emit(form)" />
            </ng-template>
        </p-dialog>
    `
})
export class NewWorkflowDialog {
    private cdr = inject(ChangeDetectorRef);
    types = input.required<DocumentTypeView[]>();
    busy = input(false);
    visible = model(false);
    save = output<NewWorkflow>();

    form: NewWorkflow = { name: '', documentType: '' };

    open() {
        this.form = { name: '', documentType: this.types()[0]?.code ?? '' };
        this.visible.set(true);
        this.cdr.markForCheck();
    }
}
