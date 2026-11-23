'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MARKDOWN_EXT = new Set(['.md', '.markdown']);

/** Recursively lists markdown files under `dir`, sorted for stable output. */
async function listMarkdownFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listMarkdownFiles(full)));
    else if (entry.isFile() && MARKDOWN_EXT.has(path.extname(entry.name).toLowerCase())) files.push(full);
  }
  return files.sort();
}

/** First level-1 heading outside fenced code, else the file name without extension. */
function extractTitle(markdown, filePath) {
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const match = line.match(/^#\s+(.+?)\s*#*\s*$/);
    if (match) return match[1];
  }
  return path.basename(filePath, path.extname(filePath));
}

/**
 * Loads every markdown doc under `docsDir`.
 * Each doc gets a stable id (its POSIX-style relative path), which later
 * becomes the citation source for chunks cut from it.
 */
async function loadDocs(docsDir, { maxFileBytes = 256 * 1024 } = {}) {
  const files = await listMarkdownFiles(docsDir);
  const docs = [];
  const skipped = [];
  for (const file of files) {
    const id = path.relative(docsDir, file).split(path.sep).join('/');
    const { size } = await fs.stat(file);
    if (size > maxFileBytes) {
      skipped.push({ id, reason: `larger than ${maxFileBytes} bytes` });
      continue;
    }
    const content = (await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    if (!content.trim()) {
      skipped.push({ id, reason: 'empty file' });
      continue;
    }
    docs.push({
      id,
      title: extractTitle(content, file),
      content,
      bytes: Buffer.byteLength(content),
      hash: crypto.createHash('sha256').update(content).digest('hex').slice(0, 12),
    });
  }
  return { docs, skipped };
}

module.exports = { loadDocs, listMarkdownFiles, extractTitle };
