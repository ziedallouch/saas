import { describe, expect, it } from 'vitest';
import { checkPrerequisites } from './manifest';

const ACTIVE = { 'a.x': 'active', 'a.y': 'active' } as const;

describe('checkPrerequisites', () => {
  it('rejects a prerequisite cycle', () =>
    expect(() => checkPrerequisites({ 'a.x': ['a.y'], 'a.y': ['a.x'] }, ACTIVE)).toThrow(/cycl/));
  it('rejects a prerequisite on a deprecated feature', () =>
    expect(() => checkPrerequisites({ 'a.x': ['a.old'] }, { 'a.x': 'active', 'a.old': 'deprecated' })).toThrow(/deprecated/));

  it('names a missing prerequisite once', () =>
    expect(() => checkPrerequisites({ 'a.x': ['a.z'], 'a.y': ['a.z'] }, ACTIVE)).toThrow('prerequisites missing or deprecated: a.z'));
  it('refuses to deprecate what another module still requires; a deprecated dependant does not count', () => {
    const status = { 'a.x': 'deprecated', 'b.y': 'active', 'b.old': 'deprecated' } as const;
    expect(() => checkPrerequisites({}, status, { 'b.y': ['a.x'] })).toThrow('still required: b.y → a.x');
    expect(() => checkPrerequisites({}, status, { 'b.old': ['a.x'] })).not.toThrow();
  });
  it('lists only the features on the cycle, sorted, across modules', () => {
    const status = { 'b.y': 'active', 'a.x': 'active', 'c.z': 'active' } as const;
    expect(() => checkPrerequisites({ 'a.x': ['b.y'] }, status, { 'b.y': ['a.x'], 'c.z': ['a.x'] }))
      .toThrow(/^prerequisite cycle through: a\.x, b\.y$/);
  });
  it('accepts a diamond', () =>
    checkPrerequisites({ 'a.x': ['a.y', 'a.z'], 'a.y': ['a.w'], 'a.z': ['a.w'] }, { 'a.x': 'active', 'a.y': 'active', 'a.z': 'active', 'a.w': 'active' }));
});
