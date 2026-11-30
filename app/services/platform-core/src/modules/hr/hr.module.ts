import { Global, Module } from '@nestjs/common';
import { PEOPLE_DIRECTORY } from '@erp/contracts';
import { CACHE_BUSTER } from '../../shared/cache-buster';
import { TENANT_TX } from '../../shared/tenant-tx';
import { DEPARTMENTS, departments, EMPLOYEES, employees, peopleDirectory } from './application/hr';
import { HR_REPOSITORY } from './application/hr.repository';
import { DrizzleHrRepository } from './infrastructure/hr.repository.drizzle';
import { DepartmentController, EmployeeController } from './presentation/hr.controller';

// Human resources, slice 1: feature hr.employee (departments, employees, contracts, reporting lines).
// Global so that PEOPLE_DIRECTORY reaches access, which may not import this folder: access fills
// the caller's employeeId/departmentId from it, and works without it when HR is not composed.
@Global()
@Module({
  controllers: [DepartmentController, EmployeeController],
  providers: [
    { provide: HR_REPOSITORY, useValue: new DrizzleHrRepository() },
    { provide: DEPARTMENTS, useFactory: departments, inject: [TENANT_TX, HR_REPOSITORY] },
    { provide: EMPLOYEES, useFactory: employees, inject: [TENANT_TX, HR_REPOSITORY, CACHE_BUSTER] },
    { provide: PEOPLE_DIRECTORY, useFactory: peopleDirectory, inject: [HR_REPOSITORY] },
  ],
  exports: [PEOPLE_DIRECTORY],
})
export class HrModule {}
