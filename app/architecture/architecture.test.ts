import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise as depcruise } from 'dependency-cruiser';
import extractDepcruiseOptions from 'dependency-cruiser/config-utl/extract-depcruise-options';
import { describe, expect, it } from 'vitest';
import { ALLOW, LEGACY, scanForSql } from './no-sql';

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

// Spec §4: the only module allowed to define each platform table.
const OWNERS: Record<string, string[]> = {
  tenancy: ['tenant', 'admin_access_log', 'retained_record'],
  catalog: ['module', 'feature', 'feature_prerequisite', 'permission', 'navigation_item', 'system_role'],
  commerce: ['pack', 'pack_version', 'pack_feature', 'pack_change_audit', 'subscription', 'subscription_change'],
  access: ['role', 'role_permission', 'user_role', 'security_event'],
};

function tableOwnershipViolations(base = APP): string[] {
  const dir = join(base, 'services/platform-core/src/modules');
  if (!existsSync(dir)) return [];
  const definedBy = new Map<string, string>();
  const out: string[] = [];
  for (const mod of readdirSync(dir)) {
    const file = join(dir, mod, 'infrastructure/schema.ts');
    if (!existsSync(file)) continue;
    for (const [, table] of readFileSync(file, 'utf8').matchAll(/\.table\('([a-z_]+)'/g)) {
      if (definedBy.has(table)) out.push(`${table}: defined by ${definedBy.get(table)} and ${mod}`);
      else definedBy.set(table, mod);
      if (!OWNERS[mod]?.includes(table)) out.push(`${table}: defined by ${mod}, which does not own it`);
    }
  }
  return out;
}

const FIXTURES: Record<string, string> = Object.fromEntries(
  [...DEP_RULES, 'no-sql', 'table-ownership'].map((rule) => [rule, `architecture/fixtures/${rule}`]),
);

async function violations(rule: string, fixture: string): Promise<unknown[]> {
  if (!existsSync(join(APP, fixture))) throw new Error(`missing fixture ${fixture}`);
  if (rule === 'no-sql') return scanForSql([fixture], []);
  if (rule === 'table-ownership') return tableOwnershipViolations(join(APP, fixture));
  return (await cruise([fixture])).filter((v) => v.rule === rule);
}

describe('architecture', () => {
  it('dependency rules hold', async () => expect(await cruise(['services', 'packages'])).toEqual([]));
  it('no raw SQL outside the allowlist', () => expect(scanForSql(['services', 'packages'], [...ALLOW, ...LEGACY])).toEqual([]));
  it('the legacy list is empty', () => expect(LEGACY).toEqual([]));
  it('each platform table is defined once, by its owner', () => expect(tableOwnershipViolations()).toEqual([]));
  it.each(Object.keys(FIXTURES))('rule %s fires on its fixture', async (rule) => expect(await violations(rule, FIXTURES[rule])).not.toEqual([]));
});
