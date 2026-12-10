import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { defaultGraph } from '../domain/graph';

it("the backfill's graph literal is defaultGraph()", () => {
  const sql = readFileSync(join(__dirname, '../../../../../../migrations/workflow/0002_leave_backfill.sql'), 'utf8');
  const block = sql.split('-- graph:begin')[1].split('-- graph:end')[0];
  expect(JSON.parse(block.slice(block.indexOf('{'), block.lastIndexOf('}') + 1))).toEqual(defaultGraph());
});
