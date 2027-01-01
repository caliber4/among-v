import { build } from 'esbuild';

const result = await build({
  entryPoints: [process.argv[2] || 'scripts/deduction-test.mjs'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString('base64')}`);
