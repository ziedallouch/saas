import type { TxHandle } from '@erp/contracts';
import type { PackVersion } from '../domain/pack';

/** A pack as stored: its versions (ordered by version) hold feature ids, which only the catalog can name. */
export interface PackRow {
  id: string; code: string; name: string;
  versions: (Omit<PackVersion, 'features'> & { featureIds: string[] })[];
}

/**
 * Packs are global tables on the erp_app pool, not tenant data. `write` runs one transaction on one
 * pool connection and hands it out as the TxHandle every write method takes.
 */
export interface PackRepository {
  list(): Promise<PackRow[]>; // ordered by code
  write<T>(fn: (tx: TxHandle) => Promise<T>): Promise<T>;
  get(tx: TxHandle, packId: string): Promise<PackRow>;
  /** Locks a version row for this transaction; undefined when it does not exist. */
  lockVersion(tx: TxHandle, id: string): Promise<{ packId: string; version: number; publishedAt: string | null } | undefined>;
  /** Locks a pack row for this transaction; false when it does not exist. */
  lockPack(tx: TxHandle, id: string): Promise<boolean>;
  /** null when the code is taken. */
  insertPack(tx: TxHandle, code: string, name: string): Promise<string | null>;
  insertVersion(tx: TxHandle, v: { packId: string; version: number; price: string | null; currency: string | null; billingCycle: string }): Promise<string>;
  setFeatures(tx: TxHandle, versionId: string, featureIds: string[]): Promise<void>;
  setPrice(tx: TxHandle, versionId: string, price: string, currency: string): Promise<void>;
  publish(tx: TxHandle, versionId: string): Promise<void>;
  audit(tx: TxHandle, entry: { actorId: string; packId: string; versionId: string; action: string; before: unknown; after: unknown }): Promise<void>;
  /** Features in at least one published version. */
  publishedFeatureIds(): Promise<string[]>;
}
export const PACK_REPOSITORY = Symbol('PACK_REPOSITORY');
