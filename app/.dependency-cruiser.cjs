// Spec §8.1: the layer rules for platform-core modules. Run by architecture/architecture.test.ts,
// where each rule also has a fixture that must break it. Paths are not anchored, so a fixture
// that mirrors services/platform-core/src/modules/... is checked by the same rule.
const M = 'services/platform-core/src/modules/([^/]+)/';
const CONTRACTS = '^packages/contracts/';
const SHARED_KERNEL = 'services/platform-core/src/shared/[^/]+[.]ts$';

module.exports = {
  forbidden: [
    {
      name: 'domain-pure',
      comment: 'domain imports only its own domain/ and @erp/contracts (its tests may import vitest)',
      severity: 'error',
      from: { path: `${M}domain/`, pathNot: '[.]test[.]ts$' },
      to: { pathNot: ['services/platform-core/src/modules/$1/domain/', CONTRACTS] },
    },
    {
      name: 'domain-contracts-type-only',
      comment: 'domain takes only types from @erp/contracts, no zod schemas or tokens',
      severity: 'error',
      from: { path: `${M}domain/` },
      to: { path: CONTRACTS, dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'application-inward',
      comment: 'application imports its own domain/application, @erp/contracts and shared/*.ts, never shared/infrastructure',
      severity: 'error',
      from: { path: `${M}application/` },
      to: { pathNot: ['services/platform-core/src/modules/$1/(domain|application)/', CONTRACTS, SHARED_KERNEL] },
    },
    {
      name: 'presentation-no-infra',
      severity: 'error',
      from: { path: `${M}presentation/` },
      to: { path: '/infrastructure/' },
    },
    {
      name: 'no-cross-module',
      comment: 'modules talk through @erp/contracts interfaces, never each other\'s folders',
      severity: 'error',
      from: { path: M },
      to: { path: 'services/platform-core/src/modules/(?!$1/)[^/]+/' },
    },
    {
      name: 'orm-in-infra',
      comment: 'drizzle-orm and pg only in infrastructure/ (legacy folders are exempt until they are deleted)',
      severity: 'error',
      from: { path: 'services/platform-core/src/(modules|shared)/', pathNot: ['/infrastructure/', '[.]test[.]ts$'] },
      to: { path: ['(^|/)node_modules/(@types/)?(drizzle-orm|pg)/', '^(drizzle-orm|pg)(/|$)'] },
    },
    {
      name: 'no-circular',
      comment: 'type-only cycles are erased at compile time, so they do not count',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
  },
};
