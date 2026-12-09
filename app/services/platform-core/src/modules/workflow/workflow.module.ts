import { Global, Module } from '@nestjs/common';
import { ACCESS_API, PEOPLE_DIRECTORY, WORKFLOW_API } from '@erp/contracts';
import { TENANT_TX } from '../../shared/tenant-tx';
import { ENGINE, engine } from './application/engine';
import { WORKFLOW_REPOSITORY } from './application/workflow.repository';
import { DrizzleWorkflowRepository } from './infrastructure/workflow.repository.drizzle';
import { WorkflowController } from './presentation/workflow.controller';

// Tenant-configurable approval workflows. Global so that WORKFLOW_API reaches the modules owning document
// types (hr), which may not import this folder; they register their types and call it in their transactions.
@Global()
@Module({
  controllers: [WorkflowController],
  providers: [
    { provide: WORKFLOW_REPOSITORY, useValue: new DrizzleWorkflowRepository() },
    { provide: ENGINE, useFactory: engine, inject: [TENANT_TX, WORKFLOW_REPOSITORY, PEOPLE_DIRECTORY, ACCESS_API] },
    { provide: WORKFLOW_API, useExisting: ENGINE },
  ],
  exports: [WORKFLOW_API],
})
export class WorkflowModule {}
