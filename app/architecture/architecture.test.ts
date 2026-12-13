import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise as depcruise } from 'dependency-cruiser';
import extractDepcruiseOptions from 'dependency-cruiser/config-utl/extract-depcruise-options';
import { describe, expect, it } from 'vitest';
import { ALLOW, LEGACY, scanForSql, tsFiles } from './no-sql';

// Spec §8. Each rule also runs against a fixture that breaks it, so a rule that silently
// matches nothing fails here instead of passing forever.

const APP = fileURLToPath(new URL('..', import.meta.url));
const CONFIG = join(APP, '.dependency-cruiser.cjs');
const DEP_RULES: string[] = createRequire(import.meta.url)(CONFIG).forbidden.map((r: { name: string }) => r.name);

async function cruise(paths: string[]) {
  const options = await extractDepcruiseOptions(CONFIG);
  const { output } = await depcruise(paths, { ...options, baseDir: APP });
  if (typeof output === 'string') throw new Error('expected a JSON cruise result');
  return output.summary.violations.map((v) => ({ rule: v.rule.name, from: v.from, to: v.to }));
}

// Spec §4: the only module allowed to define each table in schema `platform`.
const OWNERS: Record<string, string[]> = {
  tenancy: ['tenant', 'tenant_user', 'admin_access_log', 'retained_record', 'tenant_directory'],
  catalog: ['module', 'feature', 'feature_prerequisite', 'permission', 'navigation_item', 'system_role'],
  commerce: ['pack', 'pack_version', 'pack_feature', 'pack_change_audit', 'subscription', 'subscription_change', 'pack_subscriber'],
  access: ['role', 'role_permission', 'user_role', 'security_event'],
};
/** A module's read-only mirror of another owner's table (a column subset, no writes): exempt from ownership and uniqueness. */
const READ_ONLY_MIRRORS = new Set(['access:platform.tenant_user', 'commerce:platform.tenant_directory']);
/** Any other schema belongs whole to one module: a new module adds `<m>: '<m>'` here (MODULE_CONTRACT §0). */
const SCHEMA_OWNERS: Record<string, string> = { hr: 'hr', workflow: 'workflow' };

// `x.table('t'` with x = pgSchema('s'), `pgSchema('s').table('t'`, or `pgTable('t'` (schema public).
const TABLE = /(?:(\w+)|pgSchema\(\s*['"](\w+)['"]\s*\))\.table\(\s*['"]([a-z_]+)['"]|pgTable\(\s*['"]([a-z_]+)['"]/g;

function tableOwnershipViolations(base = APP, schemaOwners = SCHEMA_OWNERS): string[] {
  const dir = join(base, 'services/platform-core/src/modules');
  if (!existsSync(dir)) return [];
  const definedBy = new Map<string, string>();
  const out: string[] = [];
  for (const mod of readdirSync(dir)) {
    for (const file of tsFiles(join(dir, mod))) {
      if (file.endsWith('.test.ts')) continue;
      const src = readFileSync(file, 'utf8');
      const schemas = new Map([...src.matchAll(/(\w+)\s*=\s*pgSchema\(\s*['"](\w+)['"]\s*\)/g)].map(([, v, s]) => [v, s]));
      for (const [, receiver, inline, table, publicTable] of src.matchAll(TABLE)) {
        const schema = publicTable ? 'public' : inline ?? schemas.get(receiver) ?? `<${receiver}>`;
        const key = `${schema}.${table ?? publicTable}`;
        if (READ_ONLY_MIRRORS.has(`${mod}:${key}`)) continue;
        if (definedBy.has(key)) out.push(`${key}: defined by ${definedBy.get(key)} and ${mod}`);
        else definedBy.set(key, mod);
        const owned = schema === 'platform' ? OWNERS[mod]?.includes(table) : schemaOwners[schema] === mod;
        if (!owned) out.push(`${key}: defined by ${mod}, which does not own it`);
      }
    }
  }
  return out;
}

/** A READ_ONLY_MIRRORS module never passes its mirror's Drizzle symbol to `.insert(`, `.update(` or `.delete(`. */
function mirrorWriteViolations(base = APP): string[] {
  const dir = join(base, 'services/platform-core/src/modules');
  const out: string[] = [];
  for (const mirror of READ_ONLY_MIRRORS) {
    const [mod, key] = mirror.split(':');
    const table = key.split('.')[1];
    const files = existsSync(join(dir, mod)) ? tsFiles(join(dir, mod)).filter((f) => !f.endsWith('.test.ts')) : [];
    const sources = files.map((f) => [f, readFileSync(f, 'utf8')] as const);
    // shortcut: matches by table name only, not schema; enough while a mirror's name is unique in its module.
    const symbols = sources.flatMap(([, src]) =>
      [...src.matchAll(new RegExp(`(\\w+)\\s*=\\s*(?:\\w+|pgSchema\\([^)]*\\))\\.table\\(\\s*['"]${table}['"]`, 'g'))].map((m) => m[1]));
    for (const [file, src] of sources) {
      for (const sym of symbols) {
        if (new RegExp(`\\.(?:insert|update|delete)\\(\\s*${sym}\\b`).test(src)) out.push(`${file.slice(dir.length + 1).replace(/\\/g, '/')}: writes ${key}, a read-only mirror in ${mod}`);
      }
    }
  }
  return out;
}

/**
 * MODULE_CONTRACT §3-§4, for every module that ships a manifest (an ERP module, not the platform):
 * each controller is gated at class level by `@RequireFeature` naming one of its own manifest's features, and
 * data is reached only through the tenant transaction (`dbOf(tx)`): no `pg` import, no pool of its own.
 */
function moduleContractViolations(base = APP): string[] {
  const dir = join(base, 'services/platform-core/src/modules');
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const mod of readdirSync(dir)) {
    const manifest = join(dir, mod, 'manifest.json');
    if (!existsSync(manifest)) continue;
    const features = new Set((JSON.parse(readFileSync(manifest, 'utf8')).features as { code: string }[]).map((f) => f.code));
    for (const file of tsFiles(join(dir, mod))) {
      if (file.endsWith('.test.ts')) continue;
      const src = readFileSync(file, 'utf8');
      const at = file.slice(dir.length + 1).replace(/\\/g, '/');
      if (/from\s+['"]pg['"]|\bdbOfPool\b/.test(src)) out.push(`${at}: opens its own connection; use the tenant transaction`);
      for (const [, decorators] of src.matchAll(/@Controller\([^)]*\)((?:\s*@\w+\([^)]*\))*)\s*export class/g)) {
        const feature = /@RequireFeature\(\s*['"]([^'"]+)['"]/.exec(decorators)?.[1];
        if (!feature) out.push(`${at}: controller without a class-level @RequireFeature`);
        else if (!features.has(feature)) out.push(`${at}: @RequireFeature('${feature}') is not in ${mod}/manifest.json`);
      }
    }
  }
  return out;
}

/** [rule, fixture folder, text one violation must contain: pins the branch the fixture exists for]. */
const FIXTURES: [string, string, string][] = [
  ...DEP_RULES.map((rule): [string, string, string] => [rule, rule, '']),
  ['application-inward', 'application-inward-presentation', 'shared/presentation/'],
  ['no-sql', 'no-sql', 'SELECT id'],
  ['no-sql', 'no-sql-lowercase', 'select * from'],
  ['no-sql', 'no-sql-substitution', 'UPDATE ${'],
  ['table-ownership', 'table-ownership', 'platform.tenant: defined by access, which does not own it'],
  ['table-ownership', 'table-ownership-duplicate', 'platform.role: defined by access and access'],
  ['table-ownership', 'table-ownership-double-quote', 'platform.tenant: defined by access, which does not own it'],
  ['table-ownership', 'table-ownership-pgtable', 'public.employee: defined by hr, which does not own it'],
  ['table-ownership', 'table-ownership-schema', 'hr.role: defined by hr, which does not own it'],
  ['module-contract', 'module-contract-no-feature', 'controller without a class-level @RequireFeature'],
  ['module-contract', 'module-contract-foreign-feature', "@RequireFeature('crm.lead') is not in x/manifest.json"],
  ['module-contract', 'module-contract-pool', 'opens its own connection'],
  ['mirror-write', 'mirror-write', 'writes platform.tenant_user, a read-only mirror in access'],
];

async function violations(rule: string, fixture: string): Promise<unknown[]> {
  if (!existsSync(join(APP, fixture))) throw new Error(`missing fixture ${fixture}`);
  if (rule === 'no-sql') return scanForSql([fixture], []);
  // No schema owners: the fixtures must break the rule whichever modules the app registers.
  if (rule === 'table-ownership') return tableOwnershipViolations(join(APP, fixture), {});
  if (rule === 'module-contract') return moduleContractViolations(join(APP, fixture));
  if (rule === 'mirror-write') return mirrorWriteViolations(join(APP, fixture));
  return (await cruise([fixture])).filter((v) => v.rule === rule);
}

describe('architecture', () => {
  it('dependency rules hold', async () => expect(await cruise(['services', 'packages'])).toEqual([]));
  it('no raw SQL outside the allowlist', () => expect(scanForSql(['services', 'packages', 'scripts'], [...ALLOW, ...LEGACY])).toEqual([]));
  it('the legacy list is empty', () => expect(LEGACY).toEqual([]));
  it('each table is defined once, by its owner', () => expect(tableOwnershipViolations()).toEqual([]));
  it('module controllers are feature-gated and module data goes through the tenant transaction', () =>
    expect(moduleContractViolations()).toEqual([]));
  it("a module never writes its read-only mirror of another module's table", () => expect(mirrorWriteViolations()).toEqual([]));
  it('a table in a module\'s own schema is not taken for the platform table of the same name', () =>
    expect(tableOwnershipViolations(join(APP, 'architecture/fixtures/table-ownership-schema'), { hr: 'hr' })).toEqual([]));
  it.each(FIXTURES)('rule %s fires on fixture %s', async (rule, dir, mark) => {
    const found = await violations(rule, `architecture/fixtures/${dir}`);
    expect(found).not.toEqual([]);
    expect(JSON.stringify(found)).toContain(JSON.stringify(mark).slice(1, -1));
  });
});
