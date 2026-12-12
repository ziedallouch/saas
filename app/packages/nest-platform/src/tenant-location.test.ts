import { describe, expect, it } from 'vitest';
import { databaseUrl, dbNameFor } from './tenant-location';

describe('tenant location helpers', () => {
  it('names the database after the tenant uuid without dashes', () => {
    expect(dbNameFor('8f0e2a1c-0000-4000-8000-000000000001')).toBe('erp_t_8f0e2a1c000040008000000000000001');
  });
  it('swaps the database in the url and keeps the rest', () => {
    expect(databaseUrl('postgres://erp_app:pw@127.0.0.1:55432/erp?sslmode=disable', 'erp_t_ab'))
      .toBe('postgres://erp_app:pw@127.0.0.1:55432/erp_t_ab?sslmode=disable');
  });
});
