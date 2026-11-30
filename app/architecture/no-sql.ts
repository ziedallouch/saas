import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Spec §8.2: raw SQL lives only where §7 allows it; everything else goes through Drizzle.

const APP = fileURLToPath(new URL('..', import.meta.url));
const SQL = /\b(SELECT|INSERT INTO|UPDATE \w+(\.\w+)? SET|DELETE FROM)\b/;

/** Spec §7: where raw SQL is allowed for good. Paths are relative to app/. */
export const ALLOW = [
  'packages/nest-platform/src/{tenant-connection,tenant-export,tenant-hard-delete,tenant-tables}.ts',
  '**/*.test.ts',
  '**/*.e2e.test.ts',
  'packages/testing/**',
  'migrations/**',
  'scripts/migrate.mjs',
  'architecture/fixtures/**',
];

/** Code that still has raw SQL today. Each module task deletes its entries; this ends empty. */
export const LEGACY = [
  'services/platform-core/src/{tenant,pack,subscription,role,permission}/**',
  'services/platform-core/src/catalog/{navigation,unassigned}.ts',
  'services/platform-core/src/security-audit.ts',
  'packages/nest-platform/src/scope.ts',
];

/** Glob to RegExp for the forms used above: **, *, {a,b}. */
const globRe = (g: string) => {
  const re = g
    .replace(/[.+^$()|[\]\\]/g, '\\$&')
    .replace(/\{([^}]*)\}/g, (_, alts: string) => `(${alts.split(',').join('|')})`)
    .replace(/\*\*\/|\*\*|\*/g, (m) => (m === '**/' ? '(.*/)?' : m === '**' ? '.*' : '[^/]*'));
  return new RegExp(`^${re}$`);
};

function* tsFiles(dir: string): Generator<string> {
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
          : ts.isTemplateExpression(n) ? [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' ')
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
