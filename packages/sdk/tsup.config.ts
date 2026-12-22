import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const srcDir = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  entry: ['src/index.ts', 'src/tools/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // Bundle mppx so SDK consumers that compile it (such as Eve) never load its viem-based exports.
  noExternal: ['mppx'],
  // mppx's Link identity module imports this only in its server verifier, which the SDK never runs.
  external: ['@stripe/agent-identity'],
  esbuildOptions(options) {
    options.alias = {
      '@': srcDir,
    };
  },
});
