import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { fileParallelism: false, // migrate and catalog:sync fan out over every dedicated database, so tests that create one must not overlap
    globalSetup: ['packages/testing/src/teardown.ts'] },
});
