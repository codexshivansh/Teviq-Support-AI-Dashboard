import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { selectBuildMode } from './buildMode.mjs';

const mode = selectBuildMode(process.env);
const vite = new URL('../node_modules/vite/bin/vite.js', import.meta.url);
const result = spawnSync(process.execPath, [fileURLToPath(vite), 'build', '--mode', mode], {
  stdio: 'inherit',
  env: process.env
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
