import type { FeatureRef } from '@erp/contracts';

// Packs are versioned per the Q1 assumption: edits happen on a draft, publishing freezes it, and a
// subscription pins the version it bought, so no pack write reaches an existing tenant.

/** A commercial rule refused the change; the application answers it with 409 CONFLICT. */
export class CommerceConflict extends Error {}

export interface PackVersion {
  id: string;
  version: number;
  price: string | null; // decimal string: money never goes through a float
  currency: string | null;
  billingCycle: 'monthly' | 'yearly';
  publishedAt: string | null;
  features: string[]; // codes, in catalog order
}
export interface Pack { id: string; code: string; name: string; versions: PackVersion[] }

// Every list below follows the catalog's order (CatalogApi.features() and each `requires` are
// ordered by code in the database), never a JS sort: en_US collation orders punctuation differently.
export const codesOf = (features: FeatureRef[], keep: (f: FeatureRef) => boolean) => features.filter(keep).map((f) => f.code);

type Stage = { version: number; publishedAt: string | null };

/** The DB triggers refuse it too; this gives the caller a 409 instead of a 500. */
export function assertDraft(v: Stage) {
  if (v.publishedAt) throw new CommerceConflict(`version ${v.version} is published and frozen; create a new draft`);
}

/** One draft per pack at a time: a new one needs the latest version published. */
export function assertNoDraft(latest: Stage) {
  if (!latest.publishedAt) throw new CommerceConflict(`version ${latest.version} is still a draft`);
}

/** Only the latest published version of a pack is sold; older ones stay with their subscribers. */
export const isSellable = (v: Stage, latestPublished: number | null) => !!v.publishedAt && v.version === latestPublished;

/** Only active catalog features can be sold: the requested codes that are not, once each, in request order. */
export function unknownOrDeprecated(codes: string[], features: FeatureRef[]): string[] {
  const active = new Set(codesOf(features, (f) => f.status === 'active'));
  return [...new Set(codes)].filter((c) => !active.has(c));
}

/**
 * Documentation §7: composition is validated against feature prerequisites at configuration
 * time, so an invalid pack is rejected when built, not found when a client subscribes. Direct
 * prerequisites suffice: if every included feature's direct ones are included, the whole chain is.
 * Ordered by feature, then prerequisite.
 */
export function unmetPrerequisites(codes: string[], features: FeatureRef[]): string[] {
  const included = new Set(codes);
  return features
    .filter((f) => included.has(f.code))
    .flatMap((f) => f.requires.filter((r) => !included.has(r)).map((r) => `${f.code} requires ${r}`));
}

/**
 * §11b: removal is a higher privilege than addition. Versions keep existing subscribers whole, but
 * dropping a feature the pack sells today changes what new clients get. Dropping a deprecated one is
 * housekeeping (publishing requires it). Returns the removals refused.
 */
export function removalDenied(sold: string[], wanted: string[], features: FeatureRef[], superAdmin: boolean): string[] {
  if (superAdmin) return [];
  return codesOf(features, (f) => f.status === 'active' && sold.includes(f.code) && !wanted.includes(f.code));
}

/**
 * Making a version sellable. Checked again at publish: the draft may be a copy of an older version,
 * or a manifest may have changed prerequisites or deprecated a feature since it was composed.
 */
export function assertPublishable(v: { price: string | null; features: string[] }, features: FeatureRef[]) {
  if (v.price === null) throw new CommerceConflict('a version needs a price before it is published');
  if (!v.features.length) throw new CommerceConflict('a version needs at least one feature before it is published');
  const stale = codesOf(features, (f) => f.status === 'deprecated' && v.features.includes(f.code));
  if (stale.length) throw new CommerceConflict(`deprecated features cannot be sold: ${stale.join(', ')}`);
  const broken = unmetPrerequisites(v.features, features);
  if (broken.length) throw new CommerceConflict(`missing prerequisites: ${broken.join(', ')}`);
}
