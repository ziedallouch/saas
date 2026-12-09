import { Global, Module } from '@nestjs/common';
import { ACCESS_API, PEOPLE_DIRECTORY, WORKFLOW_API } from '@erp/contracts';
import { TENANT_TX } from '../../shared/tenant-tx';
import { DEFINITIONS, definitions } from './application/definitions';
import { ENGINE, engine } from './application/engine';
import { WORKFLOW_REPOSITORY } from './application/workflow.repository';
import { DrizzleWorkflowRepository } from './infrastructure/workflow.repository.drizzle';
import { DefinitionsController } from './presentation/definitions.controller';
import { WorkflowController } from './presentation/workflow.controller';

// Tenant-configurable approval workflows. Global so that WORKFLOW_API reaches the modules owning document
// types (hr), which may not import this folder; they register their types and call it in their transactions.
@Global()
@Module({
  controllers: [WorkflowController, DefinitionsController],
  providers: [
    { provide: WORKFLOW_REPOSITORY, useValue: new DrizzleWorkflowRepository() },
    { provide: ENGINE, useFactory: engine, inject: [TENANT_TX, WORKFLOW_REPOSITORY, PEOPLE_DIRECTORY, ACCESS_API] },
    { provide: WORKFLOW_API, useExisting: ENGINE },
    { provide: DEFINITIONS, useFactory: definitions, inject: [TENANT_TX, WORKFLOW_REPOSITORY, ENGINE, PEOPLE_DIRECTORY, ACCESS_API] },
  ],
  exports: [WORKFLOW_API],
})
export class WorkflowModule {}
