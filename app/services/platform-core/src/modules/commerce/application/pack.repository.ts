import type { PackVersion } from '../domain/pack';

/** A pool transaction on the global pack tables, never a tenant TxHandle: the brands keep the two apart. */
export type PackTx = { readonly __packTx: unique symbol };

/** A pack as stored: its versions (ordered by version) hold feature ids, which only the catalog can name. */
export interface PackRow {
  id: string; code: string; name: string;
  versions: (Omit<PackVersion, 'features'> & { featureIds: string[] })[];
}

/**
 * Packs are global tables on the erp_app pool, not tenant data. `write` runs one transaction on one
 * pool connection and hands it out as the PackTx every write method takes.
 */
export interface PackRepository {
  list(): Promise<PackRow[]>; // ordered by code
  write<T>(fn: (tx: PackTx) => Promise<T>): Promise<T>;
  get(tx: PackTx, packId: string): Promise<PackRow>;
  /** Locks a version row for this transaction; undefined when it does not exist. */
  lockVersion(tx: PackTx, id: string): Promise<{ packId: string; version: number; publishedAt: string | null } | undefined>;
  /** Locks a pack row for this transaction; false when it does not exist. */
  lockPack(tx: PackTx, id: string): Promise<boolean>;
  /** null when the code is taken. */
  insertPack(tx: PackTx, code: string, name: string): Promise<string | null>;
  insertVersion(tx: PackTx, v: { packId: string; version: number; price: string | null; currency: string | null; billingCycle: string }): Promise<string>;
  setFeatures(tx: PackTx, versionId: string, featureIds: string[]): Promise<void>;
  setPrice(tx: PackTx, versionId: string, price: string, currency: string): Promise<void>;
  publish(tx: PackTx, versionId: string): Promise<void>;
  audit(tx: PackTx, entry: { actorId: string; packId: string; versionId: string; action: string; before: unknown; after: unknown }): Promise<void>;
  /** Features in at least one published version. */
  publishedFeatureIds(): Promise<string[]>;
}
export const PACK_REPOSITORY = Symbol('PACK_REPOSITORY');
