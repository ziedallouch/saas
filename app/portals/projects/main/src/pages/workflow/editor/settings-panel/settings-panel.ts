import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { Directory, RESUBMIT, SELF_ONLY, WITHDRAW, WorkflowSettings } from '../../workflow.models';
import { SourcePicker } from '../source-picker/source-picker';

/** The four per-workflow settings. Fallback null means "Block"; a list means "send to these approvers". */
@Component({
    selector: 'app-settings-panel',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [FormsModule, SelectModule, SelectButtonModule, SourcePicker],
    templateUrl: './settings-panel.html'
})
export class SettingsPanel {
    settings = model.required<WorkflowSettings>();
    directory = input.required<Directory>();
    approvePermission = input('');

    selfOnly = SELF_ONLY;
    resubmit = RESUBMIT;
    withdraw = WITHDRAW;
    fallbackModes = [{ label: 'Block', value: 'block' }, { label: 'Send to fallback approvers', value: 'fallback' }];

    patch(p: Partial<WorkflowSettings>) {
        this.settings.set({ ...this.settings(), ...p });
    }

    setFallbackMode(mode: string) {
        this.patch({ fallback: mode === 'block' ? null : (this.settings().fallback ?? []) });
    }
}
