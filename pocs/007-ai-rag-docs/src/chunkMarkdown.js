'use strict';

const crypto = require('node:crypto');

const FENCE = /^\s{0,3}(```|~~~)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

/** GitHub-style anchor: lowercase, punctuation stripped, spaces to dashes. */
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

/**
 * Splits markdown into sections, one per heading. Headings inside fenced code
 * are treated as text. Each section remembers its heading path and line range.
 */
function splitSections(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  const stack = []; // [{ level, title }]
  let current = { level: 0, headingPath: [], startLine: 1, lines: [] };
  let inFence = false;

  lines.forEach((line, i) => {
    if (FENCE.test(line)) inFence = !inFence;
    const match = !inFence && line.match(HEADING);
    if (!match) {
      current.lines.push({ text: line, lineNo: i + 1 });
      return;
    }
    sections.push(current);
    const level = match[1].length;
    const title = match[2];
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    stack.push({ level, title });
    current = { level, title, headingPath: stack.map((h) => h.title), startLine: i + 1, lines: [] };
  });
  sections.push(current);
  return sections;
}

/** Groups section lines into paragraphs (blank-line separated, fences kept whole). */
function paragraphs(lines) {
  const out = [];
  let buf = [];
  let inFence = false;
  const flush = () => {
    if (buf.length) out.push(buf);
    buf = [];
  };
  for (const l of lines) {
    if (FENCE.test(l.text)) inFence = !inFence;
    if (!inFence && !l.text.trim()) flush();
    else buf.push(l);
  }
  flush();
  return out.map((p) => ({
    text: p.map((l) => l.text).join('\n'),
    startLine: p[0].lineNo,
    endLine: p[p.length - 1].lineNo,
  }));
}

/** Hard-splits a single oversized paragraph on word boundaries. */
function splitLong(para, maxChars) {
  const words = para.text.split(/(\s+)/);
  const parts = [];
  let buf = '';
  for (const w of words) {
    if (buf && (buf + w).length > maxChars && w.trim()) {
      parts.push(buf.trim());
      buf = '';
    }
    buf += w;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.map((text) => ({ text, startLine: para.startLine, endLine: para.endLine }));
}

/** Packs paragraphs greedily into pieces no longer than maxChars. */
function pack(paras, maxChars) {
  const pieces = [];
  let cur = null;
  for (const p of paras.flatMap((x) => (x.text.length > maxChars ? splitLong(x, maxChars) : [x]))) {
    if (cur && cur.text.length + 2 + p.text.length <= maxChars) {
      cur.text += `\n\n${p.text}`;
      cur.endLine = p.endLine;
    } else {
      if (cur) pieces.push(cur);
      cur = { ...p };
    }
  }
  if (cur) pieces.push(cur);
  return pieces;
}

/**
 * Cuts one loaded doc into heading-aware chunks.
 *
 * Every chunk keeps the metadata needed to cite it later: a stable id
 * (`<docId>#<anchor>` plus `~n` when a section had to be split), the heading
 * path, and the 1-based source line range. Heading-only sections are dropped.
 */
function chunkMarkdown(doc, { maxChars = 1200 } = {}) {
  if (!Number.isInteger(maxChars) || maxChars < 100) throw new Error('maxChars must be an integer >= 100');
  const seenAnchors = new Map();
  const chunks = [];

  for (const section of splitSections(doc.content)) {
    const paras = paragraphs(section.lines);
    if (!paras.length) continue;

    let anchor = section.title ? slugify(section.title) || 'section' : 'intro';
    const seen = seenAnchors.get(anchor) || 0;
    seenAnchors.set(anchor, seen + 1);
    if (seen) anchor = `${anchor}-${seen}`;

    const pieces = pack(paras, maxChars);
    pieces.forEach((piece, i) => {
      chunks.push({
        id: `${doc.id}#${anchor}${pieces.length > 1 ? `~${i + 1}` : ''}`,
        docId: doc.id,
        docTitle: doc.title,
        anchor,
        headingPath: section.headingPath,
        level: section.level,
        part: i + 1,
        parts: pieces.length,
        startLine: i === 0 && section.title ? section.startLine : piece.startLine,
        endLine: piece.endLine,
        text: piece.text,
        chars: piece.text.length,
        approxTokens: Math.ceil(piece.text.length / 4),
        hash: crypto.createHash('sha256').update(piece.text).digest('hex').slice(0, 12),
      });
    });
  }
  return chunks;
}

/** Text to embed: breadcrumb context first so short chunks still carry their topic. */
function embeddingText(chunk) {
  const crumbs = [...chunk.headingPath];
  if (crumbs[0] !== chunk.docTitle) crumbs.unshift(chunk.docTitle);
  return `${crumbs.join(' > ')}\n\n${chunk.text}`;
}

function chunkDocs(docs, options) {
  return docs.flatMap((d) => chunkMarkdown(d, options));
}

module.exports = { chunkMarkdown, chunkDocs, embeddingText, splitSections, slugify };
