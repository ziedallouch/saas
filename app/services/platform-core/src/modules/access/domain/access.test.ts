import type { NavigationItemDef } from '@erp/contracts';
import { describe, expect, it } from 'vitest';
import { composeMenu } from './navigation';
import { effectiveScopes, holdsRoles } from './permissions';
import { isChangeable, ungrantable } from './role';

const item = (module: string, feature: string, permission: string, code = permission): NavigationItemDef =>
  ({ module, moduleLabel: module.toUpperCase(), code, label: code, route: `/${code}`, permission, feature });

describe('composeMenu', () => {
  it('omits items without permission and locks items without entitlement', () => {
    expect(composeMenu([item('hr', 'hr.employee', 'hr.employee.read')], [], ['hr.employee.read']).modules[0].status).toBe('locked');
    expect(composeMenu([item('hr', 'hr.employee', 'hr.employee.read')], ['hr.employee'], []).modules).toEqual([]);
  });

  it('a module is available as soon as one of its items is, and modules keep their order', () => {
    const items = [item('crm', 'crm.lead', 'crm.lead.read'), item('hr', 'hr.employee', 'hr.employee.read'), item('hr', 'hr.payroll', 'hr.payroll.read')];
    expect(composeMenu(items, ['hr.employee'], ['crm.lead.read', 'hr.employee.read', 'hr.payroll.read'])).toEqual({
      modules: [
        { code: 'crm', label: 'CRM', status: 'locked', items: [{ code: 'crm.lead.read', label: 'crm.lead.read', route: '/crm.lead.read', status: 'locked' }] },
        { code: 'hr', label: 'HR', status: 'available', items: [
          { code: 'hr.employee.read', label: 'hr.employee.read', route: '/hr.employee.read', status: 'available' },
          { code: 'hr.payroll.read', label: 'hr.payroll.read', route: '/hr.payroll.read', status: 'locked' },
        ] },
      ],
    });
  });
});

describe('effectiveScopes', () => {
  it('keeps the widest scope per permission', () =>
    expect(effectiveScopes([{ permission: 'p.a.b', scope: 'self' }, { permission: 'p.a.b', scope: 'tenant' }]).scopes['p.a.b']).toBe('tenant'));

  it('never narrows, and lists each permission once in row order', () =>
    expect(effectiveScopes([
      { permission: 'p.a.a', scope: 'department' }, { permission: 'p.a.a', scope: 'self' }, { permission: 'p.a.b', scope: 'self' },
    ])).toEqual({ permissions: ['p.a.a', 'p.a.b'], scopes: { 'p.a.a': 'department', 'p.a.b': 'self' } }));

  it('only a Keycloak user id can hold roles', () => {
    expect(holdsRoles('7d2c6c1e-8f4b-4a7e-9c1d-2b3a4c5d6e7f')).toBe(true);
    expect(holdsRoles('system:job:x')).toBe(false);
  });
});

describe('roles', () => {
  it('system roles are frozen; custom ones are not', () => {
    expect(isChangeable({ isSystem: true })).toBe(false);
    expect(isChangeable({ isSystem: false })).toBe(true);
  });

  it('only active declared permissions may be granted', () =>
    expect(ungrantable(['a.b.c', 'a.b.d'], ['a.b.c'])).toEqual(['a.b.d']));
});
