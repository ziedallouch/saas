declare const db: { execute(q: unknown): unknown }; declare const sql: (s: TemplateStringsArray) => unknown;
export const bad = () => db.execute(sql`select * from platform.role`);
