import { ModuleManifest } from '@erp/contracts';
import type { ClientBase } from 'pg';

// The manifest migration step (Documentation §7b): syncs one module's manifest into the
// catalog at deploy, like a database migration. Run inside the caller's transaction, as
// erp_migrator (scripts/sync-manifests.ts), so a failed check leaves the catalog untouched.
//
//   - new features are registered and entitled to nobody: no pack is touched, ever
//   - a feature or permission missing from the manifest is deprecated, never deleted
//   - a deprecated one that reappears is reactivated
//   - prerequisites must exist, be active, and form no cycle — fail at deploy, not at subscription
//   - idempotent: the same manifest twice changes nothing

export class ManifestError extends Error {}

export interface SyncReport { module: string; added: string[]; deprecated: string[]; reactivated: string[] }

export async function syncManifest(db: ClientBase, input: unknown): Promise<SyncReport> {
  const parsed = ModuleManifest.safeParse(input);
  if (!parsed.success) throw new ManifestError(parsed.error.issues.map((i) => i.message).join('; '));
  const m = parsed.data;
  // Two deploys syncing at once would interleave the checks below.
  await db.query("SELECT pg_advisory_xact_lock(hashtext('erp:catalog-sync'))");

  const moduleId = (await db.query(
    `INSERT INTO platform.module (code, name) VALUES ($1, $2)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [m.module, m.name],
  )).rows[0].id;

  // Features and permissions follow the same rules; one statement each way per table.
  const sync = async (table: 'feature' | 'permission', items: { code: string; name?: string }[]) => {
    const codes = items.map((i) => i.code);
    const before = new Map<string, string>((await db.query(
      `SELECT code, status FROM platform.${table} WHERE module_id = $1`, [moduleId],
    )).rows.map((r) => [r.code, r.status]));
    if (table === 'feature') {
      await db.query(
        `INSERT INTO platform.feature (module_id, code, name)
         SELECT $1, code, name FROM unnest($2::text[], $3::text[]) AS t(code, name)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, status = 'active'`,
        [moduleId, codes, items.map((i) => i.name)],
      );
    } else {
      await db.query(
        `INSERT INTO platform.permission (module_id, code) SELECT $1, unnest($2::text[])
         ON CONFLICT (code) DO UPDATE SET status = 'active'`,
        [moduleId, codes],
      );
    }
    const gone = (await db.query(
      `UPDATE platform.${table} SET status = 'deprecated'
       WHERE module_id = $1 AND status = 'active' AND NOT (code = ANY($2)) RETURNING code`, [moduleId, codes],
    )).rows.map((r) => r.code);
    return {
      added: codes.filter((c) => !before.has(c)),
      deprecated: gone,
      reactivated: codes.filter((c) => before.get(c) === 'deprecated'),
    };
  };
  const f = await sync('feature', m.features);
  const p = await sync('permission', m.permissions.map((code) => ({ code })));

  // The menu has no history: replace it, in manifest order.
  await db.query('DELETE FROM platform.navigation_item WHERE module_id = $1', [moduleId]);
  const nav = m.navigation;
  await db.query(
    `INSERT INTO platform.navigation_item (module_id, code, label, route, feature_id, permission, position)
     SELECT $1, n.code, n.label, n.route, f.id, n.permission, n.position
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) WITH ORDINALITY
          AS n(code, label, route, feature, permission, position)
     JOIN platform.feature f ON f.code = n.feature`,
    [moduleId, nav.map((n) => n.code), nav.map((n) => n.label), nav.map((n) => n.route), nav.map((n) => n.feature), nav.map((n) => n.permission)],
  );

  // Default role templates: replaced like the menu. Tenants already created keep their copies
  // (shortcut: no propagation to existing tenants — nothing may list them yet, Q12).
  const taken = (await db.query(
    `SELECT s.name, m.code FROM platform.system_role s JOIN platform.module m ON m.id = s.module_id
     WHERE s.module_id <> $1 AND s.name = ANY($2)`, [moduleId, m.roles.map((r) => r.name)],
  )).rows;
  if (taken.length) throw new ManifestError(`role names already declared: ${taken.map((t) => `${t.name} (${t.code})`).join(', ')}`);
  await db.query('DELETE FROM platform.system_role WHERE module_id = $1', [moduleId]);
  for (const [i, r] of m.roles.entries()) {
    await db.query(
      'INSERT INTO platform.system_role (name, module_id, permissions, position) VALUES ($1, $2, $3, $4)',
      [r.name, moduleId, [...new Set(r.permissions)].sort(), i],
    );
  }

  // Prerequisites: this module's edges are replaced by the manifest's.
  await db.query(
    `DELETE FROM platform.feature_prerequisite
     WHERE feature_id IN (SELECT id FROM platform.feature WHERE module_id = $1)`, [moduleId],
  );
  const edges = m.features.flatMap((x) => x.requires.map((r) => [x.code, r]));
  const missing = (await db.query(
    `SELECT e.requires FROM unnest($1::text[], $2::text[]) AS e(code, requires)
     LEFT JOIN platform.feature r ON r.code = e.requires AND r.status = 'active'
     WHERE r.id IS NULL`, [edges.map((e) => e[0]), edges.map((e) => e[1])],
  )).rows.map((r) => r.requires);
  if (missing.length) throw new ManifestError(`prerequisites missing or deprecated: ${[...new Set(missing)].join(', ')}`);
  await db.query(
    `INSERT INTO platform.feature_prerequisite (feature_id, requires_feature_id)
     SELECT f.id, r.id FROM unnest($1::text[], $2::text[]) AS e(code, requires)
     JOIN platform.feature f ON f.code = e.code JOIN platform.feature r ON r.code = e.requires`,
    [edges.map((e) => e[0]), edges.map((e) => e[1])],
  );

  // Whole-graph checks: another module may depend on what this manifest just deprecated,
  // or close a cycle through it. UNION (not ALL) dedupes pairs, so the walk terminates.
  const orphaned = (await db.query(
    `SELECT f.code, r.code AS requires FROM platform.feature_prerequisite fp
     JOIN platform.feature f ON f.id = fp.feature_id JOIN platform.feature r ON r.id = fp.requires_feature_id
     WHERE f.status = 'active' AND r.status = 'deprecated'`,
  )).rows;
  if (orphaned.length) {
    throw new ManifestError(`still required: ${orphaned.map((o) => `${o.code} → ${o.requires}`).join(', ')}`);
  }
  const cycle = (await db.query(
    `WITH RECURSIVE walk(start, cur) AS (
       SELECT feature_id, requires_feature_id FROM platform.feature_prerequisite
       UNION
       SELECT w.start, fp.requires_feature_id FROM walk w JOIN platform.feature_prerequisite fp ON fp.feature_id = w.cur)
     SELECT f.code FROM walk w JOIN platform.feature f ON f.id = w.start WHERE w.start = w.cur ORDER BY f.code`,
  )).rows.map((r) => r.code);
  if (cycle.length) throw new ManifestError(`prerequisite cycle through: ${cycle.join(', ')}`);

  return {
    module: m.module,
    added: [...f.added, ...p.added],
    deprecated: [...f.deprecated, ...p.deprecated],
    reactivated: [...f.reactivated, ...p.reactivated],
  };
}
