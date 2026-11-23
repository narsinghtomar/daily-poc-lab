#!/usr/bin/env node
'use strict';

const { loadConfig } = require('./src/config');
const { loadDocs } = require('./src/loadDocs');

async function list() {
  const config = loadConfig();
  const { docs, skipped } = await loadDocs(config.docsDir, config);
  for (const d of docs) console.log(`${d.id.padEnd(36)} ${String(d.bytes).padStart(6)} B  ${d.hash}  ${d.title}`);
  for (const s of skipped) console.warn(`skipped ${s.id}: ${s.reason}`);
  console.log(`\n${docs.length} doc(s) loaded from ${config.docsDir}`);
}

const commands = { list };
const [cmd] = process.argv.slice(2);
if (!commands[cmd]) {
  console.log('Usage: rag-docs list');
  process.exit(cmd ? 1 : 0);
}
commands[cmd]().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
