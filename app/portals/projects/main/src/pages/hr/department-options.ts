import { HrApi } from './hr-api';
import { Department } from './hr.models';

export interface DepartmentOption { id: string; path: string }

/**
 * Departments as 'Parent / Child' paths for a picker, and the one to start on (the caller's own).
 * Without hr.department.read the caller still gets their own department, as 'My department'.
 */
export async function departmentOptions(api: HrApi): Promise<{ list: DepartmentOption[]; start: string | null }> {
    await api.ready;
    const [me, departments] = await Promise.all([
        api.me().catch(() => null),
        api.can('hr.department.read') ? api.departments().catch(() => [] as Department[]) : Promise.resolve([] as Department[])
    ]);
    const byId = new Map(departments.map((d) => [d.id, d]));
    const path = (d: Department): string => (d.parentId && byId.has(d.parentId) ? `${path(byId.get(d.parentId)!)} / ${d.name}` : d.name);
    const list = departments.map((d) => ({ id: d.id, path: path(d) })).sort((a, b) => a.path.localeCompare(b.path));
    if (me && !byId.has(me.departmentId)) list.unshift({ id: me.departmentId, path: 'My department' });
    return { list, start: me?.departmentId ?? list[0]?.id ?? null };
}
