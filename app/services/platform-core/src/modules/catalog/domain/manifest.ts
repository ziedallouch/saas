// Manifest validation (Documentation §7b): prerequisites must exist, be active, and form no
// cycle — fail at deploy, not at subscription. Plain TypeScript; the use case loads the graph.

export class ManifestError extends Error {}

export type FeatureStatus = 'active' | 'deprecated';
/** feature code → the codes it requires */
export type PrerequisiteGraph = Record<string, string[]>;

/**
 * `graph` is the manifest's own edges, `others` the stored edges of every other module, and
 * `status` every feature after this sync. Another module may depend on what this manifest just
 * deprecated, or close a cycle through it, so the last two checks run on the whole graph.
 */
export function checkPrerequisites(graph: PrerequisiteGraph, status: Record<string, FeatureStatus>, others: PrerequisiteGraph = {}): void {
  const missing = new Set(Object.values(graph).flat().filter((r) => status[r] !== 'active'));
  if (missing.size) throw new ManifestError(`prerequisites missing or deprecated: ${[...missing].join(', ')}`);

  const orphaned = Object.entries(others).flatMap(([code, requires]) =>
    status[code] === 'active' ? requires.filter((r) => status[r] === 'deprecated').map((r) => `${code} → ${r}`) : []);
  if (orphaned.length) throw new ManifestError(`still required: ${orphaned.join(', ')}`);

  const all: PrerequisiteGraph = { ...others, ...graph };
  const onCycle = Object.keys(all).filter((start) => reaches(all, start, start)).sort();
  if (onCycle.length) throw new ManifestError(`prerequisite cycle through: ${onCycle.join(', ')}`);
}

/** Depth-first: can `from` reach `to` along one or more edges? */
function reaches(graph: PrerequisiteGraph, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [...(graph[from] ?? [])];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === to) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    stack.push(...(graph[cur] ?? []));
  }
  return false;
}
