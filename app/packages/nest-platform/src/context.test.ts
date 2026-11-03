import type { ErpContext } from '@erp/contracts';
import { expect, it } from 'vitest';
import { signContext, verifyContext } from './context';

const [current, previous, other] = ['c', 'p', 'o'].map((c) => c.repeat(32));
const ctx: ErpContext = {
  v: 1, requestId: 'r', issuedAt: 1000, expiresAt: 31_000,
  subject: { userId: 'u', username: 'u' },
  platform: { roles: ['support'] },
};

it('accepts the current and the previous secret, nothing else', () => {
  expect(verifyContext(signContext(ctx, current), [current, previous], 2000)).toEqual(ctx);
  expect(verifyContext(signContext(ctx, previous), [current, previous], 2000)).toEqual(ctx);
  expect(verifyContext(signContext(ctx, other), [current, previous], 2000)).toBeNull();
});

it('rejects a payload changed after signing', () => {
  const h = signContext(ctx, current);
  const forged = Buffer.from(JSON.stringify({ ...ctx, platform: { roles: ['super-admin'] } })).toString('base64url');
  expect(verifyContext({ ...h, 'x-erp-ctx': forged }, [current], 2000)).toBeNull();
});

it('rejects an envelope that breaks the schema even when signed', () => {
  const both = { ...ctx, tenant: { tenantId: '00000000-0000-4000-8000-000000000000', isolationMode: 'shared', status: 'active', features: [], permissions: [], scopes: {} } };
  expect(verifyContext(signContext(both as ErpContext, current), [current], 2000)).toBeNull();
});
