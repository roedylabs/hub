// Writes the hub's icons and web manifest into static/_hub (run: pnpm --filter @roedy/hub-web icons).
import { mkdirSync, writeFileSync } from 'node:fs';
import { hubFiles } from './hub-icons.ts';

const target = new URL('../static/_hub/', import.meta.url);
mkdirSync(target, { recursive: true });
for (const [name, content] of hubFiles()) {
  writeFileSync(new URL(name, target), content);
  console.log(`written: ${new URL(name, target).pathname}`);
}
