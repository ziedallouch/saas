import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Spec §8.2: raw SQL lives only where §7 allows it; everything else goes through Drizzle.

const APP = fileURLToPath(new URL('..', import.meta.url));
// Case-insensitive, but each form needs its SQL partner word, so English prose ("select a pack") passes.
const SQL = /\b(select\b[\s\S]*?\bfrom|insert\s+into|update\s+\w+(\.\w+)?\s+set|delete\s+from)\b/i;

/** Spec §7: where raw SQL is allowed for good. Paths are relative to app/. */
export const ALLOW = [
  'packages/nest-platform/src/{tenant-connection,tenant-export,tenant-hard-delete,tenant-tables}.ts',
  '**/*.test.ts',
  '**/*.e2e.test.ts',
  'packages/testing/**',
  'migrations/**',
  'scripts/migrate.mjs',
  'architecture/fixtures/**',
  'packages/nest-platform/src/scope.ts', // allowlisted whole: the recursive department walk is a sql template
  'services/platform-core/src/modules/hr/infrastructure/department-chain.ts', // the recursive department walk is a sql template
  'scripts/hard-delete-tenant.ts', // an operator script as erp_migrator, outside the app: deletes across every tenant table
  'scripts/sync-manifests.ts', // the deploy step as erp_migrator: only BEGIN/COMMIT/ROLLBACK and set_config around the Drizzle sync
  'scripts/{provision-tenant-dbs.ts,lib/provision-db.ts}', // the provisioning command as erp_migrator: creates and fills a tenant's database, outside the app
];

/** Code that still has raw SQL today. Each module task deletes its entries; this ends empty. */
export const LEGACY: string[] = [];

/** Glob to RegExp for the forms used above: **, *, {a,b}. */
const globRe = (g: string) => {
  const re = g
    .replace(/[.+^$()|[\]\\]/g, '\\$&')
    .replace(/\{([^}]*)\}/g, (_, alts: string) => `(${alts.split(',').join('|')})`)
    .replace(/\*\*\/|\*\*|\*/g, (m) => (m === '**/' ? '(.*/)?' : m === '**' ? '.*' : '[^/]*'));
  return new RegExp(`^${re}$`);
};

export function* tsFiles(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* tsFiles(p);
    else if (e.name.endsWith('.ts')) yield p;
  }
}

/** Every `.query(` call and every string or template literal that reads as SQL, outside `allow`. */
export function scanForSql(roots: string[], allow: string[]): { file: string; line: number; text: string }[] {
  const allowed = allow.map(globRe);
  const hits: { file: string; line: number; text: string }[] = [];
  for (const root of roots) {
    for (const path of tsFiles(join(APP, root))) {
      const file = relative(APP, path).replace(/\\/g, '/');
      if (allowed.some((re) => re.test(file))) continue;
      const src = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
      const lines = src.text.split('\n');
      const visit = (n: ts.Node): void => {
        const isQuery = ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'query';
        const literal = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text
          // A substitution reads as an identifier, so `UPDATE ${t} SET` is still caught.
          : ts.isTemplateExpression(n) ? [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join('x0')
            : undefined;
        if (isQuery || (literal !== undefined && SQL.test(literal))) {
          const line = src.getLineAndCharacterOfPosition(n.getStart(src)).line;
          hits.push({ file, line: line + 1, text: lines[line].trim() });
        }
        ts.forEachChild(n, visit);
      };
      visit(src);
    }
  }
  return hits;
}
