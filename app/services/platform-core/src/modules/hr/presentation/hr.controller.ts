import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { currentContext, RequireFeature, RequirePermission } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { isTimeZone } from '../domain/attendance';
import { DEPARTMENTS, type Departments, EMPLOYEES, type Employees } from '../application/hr';

export const Id = z.string().uuid();
export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)// Round trip, not Date.parse alone: V8 accepts 2025-02-30 and rolls it into March.
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d, 'invalid date');
export const Name = z.string().trim().min(1).max(200);
export const atLeastOne = (o: object) => Object.keys(o).length > 0;
export const TimeZone = z.string().trim().min(1).max(64).refine(isTimeZone, 'unknown time zone (an IANA name such as Africa/Tunis)');

const NewDepartment = z.object({ name: Name, parentId: Id.nullable().default(null), managerId: Id.nullable().optional() }).strict();
const DepartmentChanges = z.object({ name: Name, parentId: Id.nullable(), managerId: Id.nullable() }).partial().strict().refine(atLeastOne, 'nothing to change');

const EmployeeFields = z.object({
  userId: Id.nullable(),
  firstName: Name,
  lastName: Name,
  email: z.string().trim().email().max(320),
  jobTitle: Name.nullable(),
  departmentId: Id,
  managerId: Id.nullable(),
  hireDate: Day,
  timezone: TimeZone.nullable(),
});
const NewEmployee = EmployeeFields.extend({
  userId: Id.nullable().default(null), jobTitle: Name.nullable().default(null), managerId: Id.nullable().default(null),
  timezone: TimeZone.nullable().default(null),
}).strict();
const EmployeeChanges = EmployeeFields.extend({ status: z.enum(['active', 'left']), leftOn: Day.nullable() })
  .partial().strict().refine(atLeastOne, 'nothing to change');

const NewContract = z.object({
  type: z.enum(['permanent', 'fixed_term', 'internship', 'freelance']),
  startDate: Day,
  endDate: Day.nullable().default(null),
}).strict();

// Feature hr.employee covers the directory, contracts, departments and reporting lines (Q4).
// The permission is checked per route; GET /hr/me needs none (self-access, MODULE_CONTRACT).

@Controller('hr/departments')
@RequireFeature('hr.employee')
export class DepartmentController {
  constructor(@Inject(DEPARTMENTS) private readonly departments: Departments) {}

  /** The tree as a flat list, each with its parentId, limited to the caller's read scope. */
  @Get()
  @RequirePermission('hr.department.read')
  list() {
    return this.departments.list(currentContext());
  }

  @Post()
  @HttpCode(201)
  @RequirePermission('hr.department.write')
  create(@Body() body: unknown) {
    return this.departments.create(currentContext(), parse(NewDepartment, body));
  }

  @Patch(':id')
  @RequirePermission('hr.department.write')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.departments.update(currentContext(), parse(Id, id), parse(DepartmentChanges, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('hr.department.write')
  remove(@Param('id') id: string) {
    return this.departments.remove(currentContext(), parse(Id, id));
  }
}

@Controller('hr')
@RequireFeature('hr.employee')
export class EmployeeController {
  constructor(@Inject(EMPLOYEES) private readonly employees: Employees) {}

  /** The caller's own record, found by their login: 404 when no employee is linked to it. */
  @Get('me')
  me() {
    return this.employees.me(currentContext());
  }

  /** Sign-in accounts to link an employee to: whoever may write employees, not only the tenant-admin. */
  @Get('logins')
  @RequirePermission('hr.employee.write')
  logins() {
    return this.employees.logins(currentContext());
  }

  @Get('employees')
  @RequirePermission('hr.employee.read')
  list() {
    return this.employees.list(currentContext());
  }

  @Get('employees/:id')
  @RequirePermission('hr.employee.read')
  get(@Param('id') id: string) {
    return this.employees.get(currentContext(), parse(Id, id));
  }

  @Post('employees')
  @HttpCode(201)
  @RequirePermission('hr.employee.write')
  create(@Body() body: unknown) {
    return this.employees.create(currentContext(), parse(NewEmployee, body));
  }

  @Patch('employees/:id')
  @RequirePermission('hr.employee.write')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.employees.update(currentContext(), parse(Id, id), parse(EmployeeChanges, body));
  }

  @Get('employees/:id/contracts')
  @RequirePermission('hr.employee.read')
  contracts(@Param('id') id: string) {
    return this.employees.contracts(currentContext(), parse(Id, id));
  }

  @Post('employees/:id/contracts')
  @HttpCode(201)
  @RequirePermission('hr.employee.write')
  addContract(@Param('id') id: string, @Body() body: unknown) {
    return this.employees.addContract(currentContext(), parse(Id, id), parse(NewContract, body));
  }
}
