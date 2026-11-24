#!/usr/bin/env node
'use strict';

const { loadConfig } = require('./src/config');
const { loadDocs } = require('./src/loadDocs');
const { chunkDocs } = require('./src/chunkMarkdown');

async function list() {
  const config = loadConfig();
  const { docs, skipped } = await loadDocs(config.docsDir, config);
  for (const d of docs) console.log(`${d.id.padEnd(36)} ${String(d.bytes).padStart(6)} B  ${d.hash}  ${d.title}`);
  for (const s of skipped) console.warn(`skipped ${s.id}: ${s.reason}`);
  console.log(`\n${docs.length} doc(s) loaded from ${config.docsDir}`);
}

async function chunks() {
  const config = loadConfig();
  const { docs } = await loadDocs(config.docsDir, config);
  const all = chunkDocs(docs, { maxChars: config.chunkMaxChars });
  for (const c of all) {
    const lines = `L${c.startLine}-${c.endLine}`.padEnd(9);
    console.log(`${c.id.padEnd(52)} ${lines} ${String(c.chars).padStart(5)} ch  ${c.headingPath.join(' > ')}`);
  }
  console.log(`\n${all.length} chunk(s) from ${docs.length} doc(s), max ${config.chunkMaxChars} chars`);
}

const commands = { list, chunks };
const [cmd] = process.argv.slice(2);
if (!commands[cmd]) {
  console.log('Usage: rag-docs <list|chunks>');
  process.exit(cmd ? 1 : 0);
}
commands[cmd]().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
