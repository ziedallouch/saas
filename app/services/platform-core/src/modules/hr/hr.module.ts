import { Global, Module } from '@nestjs/common';
import { PEOPLE_DIRECTORY, TENANCY_API, WORKFLOW_API } from '@erp/contracts';
import { CACHE_BUSTER } from '../../shared/cache-buster';
import { TENANT_TX } from '../../shared/tenant-tx';
import { ATTENDANCE, attendance } from './application/attendance';
import { ATTENDANCE_REPOSITORY } from './application/attendance.repository';
import { DEPARTMENTS, departments, EMPLOYEES, employees, peopleDirectory } from './application/hr';
import { HR_REPOSITORY } from './application/hr.repository';
import { PLANNING, planning } from './application/planning';
import { PLANNING_REPOSITORY } from './application/planning.repository';
import { LEAVE, leave } from './application/leave';
import { REPORT, report } from './application/report';
import { LEAVE_REPOSITORY } from './application/leave.repository';
import { MISSIONS, missions } from './application/mission';
import { MISSION_REPOSITORY } from './application/mission.repository';
import { DrizzleAttendanceRepository } from './infrastructure/attendance.repository.drizzle';
import { DrizzleHrRepository } from './infrastructure/hr.repository.drizzle';
import { DrizzlePlanningRepository } from './infrastructure/planning.repository.drizzle';
import { DrizzleLeaveRepository } from './infrastructure/leave.repository.drizzle';
import { DrizzleMissionRepository } from './infrastructure/mission.repository.drizzle';
import { AttendanceController } from './presentation/attendance.controller';
import { DepartmentController, EmployeeController } from './presentation/hr.controller';
import { PlanningController } from './presentation/planning.controller';
import { LeaveController } from './presentation/leave.controller';
import { MissionController } from './presentation/mission.controller';
import { ReportController } from './presentation/report.controller';

// Human resources. Slice 1: feature hr.employee (departments, employees, contracts, reporting lines).
// Slice 2: feature hr.leave (leave types, requests, decisions, balances); then hr.mission (mission orders).
// Slice 3: feature hr.attendance (settings, clock in/out, corrections) and hr.planning (patterns, overrides, weeks, holidays),
// then the report comparing them (both features).
// Global so that PEOPLE_DIRECTORY reaches access, which may not import this folder: access fills
// the caller's employeeId/departmentId from it, and works without it when HR is not composed.
@Global()
@Module({
  controllers: [DepartmentController, EmployeeController, LeaveController, MissionController, AttendanceController, PlanningController, ReportController],
  providers: [
    { provide: HR_REPOSITORY, useValue: new DrizzleHrRepository() },
    { provide: DEPARTMENTS, useFactory: departments, inject: [TENANT_TX, HR_REPOSITORY] },
    { provide: EMPLOYEES, useFactory: employees, inject: [TENANT_TX, HR_REPOSITORY, CACHE_BUSTER, TENANCY_API] },
    { provide: LEAVE_REPOSITORY, useValue: new DrizzleLeaveRepository() },
    { provide: LEAVE, useFactory: leave, inject: [TENANT_TX, HR_REPOSITORY, LEAVE_REPOSITORY, WORKFLOW_API] },
    { provide: MISSION_REPOSITORY, useValue: new DrizzleMissionRepository() },
    { provide: MISSIONS, useFactory: missions, inject: [TENANT_TX, HR_REPOSITORY, MISSION_REPOSITORY, WORKFLOW_API] },
    { provide: ATTENDANCE_REPOSITORY, useValue: new DrizzleAttendanceRepository() },
    { provide: ATTENDANCE, useFactory: attendance, inject: [TENANT_TX, HR_REPOSITORY, ATTENDANCE_REPOSITORY] },
    { provide: PLANNING_REPOSITORY, useValue: new DrizzlePlanningRepository() },
    { provide: PLANNING, useFactory: planning, inject: [TENANT_TX, HR_REPOSITORY, ATTENDANCE_REPOSITORY, PLANNING_REPOSITORY, LEAVE_REPOSITORY] },
    { provide: REPORT, useFactory: report, inject: [TENANT_TX, HR_REPOSITORY, ATTENDANCE_REPOSITORY, PLANNING_REPOSITORY, LEAVE_REPOSITORY] },
    { provide: PEOPLE_DIRECTORY, useFactory: peopleDirectory, inject: [HR_REPOSITORY] },
  ],
  exports: [PEOPLE_DIRECTORY],
})
export class HrModule {}
