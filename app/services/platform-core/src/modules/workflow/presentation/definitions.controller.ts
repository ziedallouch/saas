import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import type { Graph } from '@erp/contracts';
import { currentContext } from '@erp/nest-platform';
import { z } from 'zod';
import { parse } from '../../../shared/errors';
import { DEFINITIONS, type Definitions } from '../application/definitions';
import { ENGINE, type Engine, requireTenantAdmin } from '../application/engine';

const Id = z.string().uuid();
const Key = z.string().regex(/^[a-z0-9_]{1,32}$/);
const Name = z.string().trim().min(1).max(100);
const Code = z.string().min(1).max(64);
const Comment = z.string().trim().min(1).max(2000);
const Ids = z.array(Id).max(100);
const Source = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('direct_manager') }).strict(),
  z.object({ kind: z.literal('department_manager') }).strict(),
  z.object({ kind: z.literal('approve_permission') }).strict(),
  z.object({ kind: z.literal('roles'), roleIds: Ids }).strict(),
  z.object({ kind: z.literal('employees'), employeeIds: Ids }).strict(),
]);
const Destination = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('level'), level: Key }).strict(),
  z.object({ kind: z.literal('requester') }).strict(),
  z.object({ kind: z.literal('approved') }).strict(),
  z.object({ kind: z.literal('refused') }).strict(),
]);
/** Structure only; whether the graph can run (reachability, exits) is validateGraph's, at publish. */
const GraphBody: z.ZodType<Graph> = z.object({
  levels: z.array(z.object({
    key: Key, name: Name, sources: z.array(Source).max(10),
    states: z.array(z.object({
      key: Key, name: Name, fires: z.enum(['any', 'all']), comment: z.enum(['required', 'optional']), to: Destination,
    }).strict()).max(10),
  }).strict()).max(20),
  settings: z.object({
    selfOnly: z.enum(['escalate', 'skip', 'block']), fallback: z.array(Source).max(10).nullable(),
    resubmit: z.enum(['first', 'sender']), withdraw: z.enum(['before_first_decision', 'until_final', 'never']),
  }).strict(),
}).strict();
const NewDefinition = z.object({ documentType: Code, name: Name, graph: GraphBody }).strict();
const Draft = z.object({ graph: GraphBody }).strict();
const Assignment = z.object({ documentType: Code, departmentId: Id.nullable(), definitionId: Id.nullable() }).strict();
const WithComment = z.object({ comment: Comment }).strict();
const Move = z.object({ level: Key, comment: Comment }).strict();

/** The caller, once known to be tenant-admin: checked before any parsing, so a non-admin hears 403 whatever the body. */
const admin = () => { const ctx = currentContext(); requireTenantAdmin(ctx); return ctx; };

/** The tenant admin's workflow editor and stuck-request recovery; every route is tenant-admin only. */
@Controller('workflow/admin')
export class DefinitionsController {
  constructor(
    @Inject(DEFINITIONS) private readonly defs: Definitions,
    @Inject(ENGINE) private readonly engine: Engine,
  ) {}

  @Get('types')
  types() {
    return this.defs.types(admin());
  }

  @Get('directory')
  directory() {
    return this.defs.directory(admin());
  }

  @Get('definitions')
  list(@Query('type') type: unknown) {
    return this.defs.list(admin(), parse(Code.optional(), type));
  }

  @Post('definitions')
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.defs.create(admin(), parse(NewDefinition, body));
  }

  @Put('definitions/:id/draft')
  saveDraft(@Param('id') id: string, @Body() body: unknown) {
    return this.defs.saveDraft(admin(), parse(Id, id), parse(Draft, body).graph);
  }

  @Post('definitions/:id/publish')
  @HttpCode(200)
  publish(@Param('id') id: string) {
    return this.defs.publish(admin(), parse(Id, id));
  }

  @Get('assignments')
  assignments(@Query('type') type: unknown) {
    return this.defs.assignments(admin(), parse(Code, type));
  }

  @Put('assignments')
  assign(@Body() body: unknown) {
    return this.defs.assign(admin(), parse(Assignment, body));
  }

  /** Only the stuck list exists for now: `stuck=true` is required. */
  @Get('requests')
  stuck(@Query('stuck') stuck: unknown) {
    const ctx = admin();
    parse(z.literal('true'), stuck);
    return this.engine.stuck(ctx);
  }

  @Post('requests/:id/return')
  @HttpCode(200)
  return(@Param('id') id: string, @Body() body: unknown) {
    return this.engine.recover(admin(), parse(Id, id), { action: 'return', ...parse(WithComment, body) });
  }

  @Post('requests/:id/move')
  @HttpCode(200)
  move(@Param('id') id: string, @Body() body: unknown) {
    return this.engine.recover(admin(), parse(Id, id), { action: 'move', ...parse(Move, body) });
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown) {
    return this.engine.recover(admin(), parse(Id, id), { action: 'cancel', ...parse(WithComment, body) });
  }
}
