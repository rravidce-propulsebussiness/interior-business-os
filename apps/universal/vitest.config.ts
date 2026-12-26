import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@business-os/core/operations-command': fileURLToPath(
        new URL(
          '../../packages/core/src/operations-command.ts',
          import.meta.url,
        ),
      ),
      '@business-os/core/operations': fileURLToPath(
        new URL('../../packages/core/src/operations.ts', import.meta.url),
      ),
    },
  },
  test: {
    root: fileURLToPath(new URL('.', import.meta.url)),
    environment: 'node',
    include: ['src/domain/**/*.test.ts', 'src/auth/**/*.test.{ts,mjs}'],
    clearMocks: true,
    restoreMocks: true,
  },
});
