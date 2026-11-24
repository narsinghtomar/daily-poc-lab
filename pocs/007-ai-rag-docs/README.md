# 007 · RAG over markdown docs with citations

**Stack:** AI / LLM · **Week:** 5 · **Status:** in progress

## Problem
Teams keep answers in markdown (handbooks, runbooks, ADRs) but search returns whole pages and chatbots
make things up. This POC answers questions from a docs folder, cites the exact chunk each claim came from,
and refuses when the docs do not cover the question.

## What this POC shows
- A sample corpus in `docs/`: a fictional "Harbor" deployment handbook (8 short, fact-dense pages across nested folders) so retrieval quality is easy to judge by eye
- A doc loader (`src/loadDocs.js`) that walks the folder, gives each file a stable POSIX id (the future citation source), extracts the title, normalises line endings, hashes content and skips empty or oversized files with a reason
- A heading-aware chunker (`src/chunkMarkdown.js`) that cuts each doc into one chunk per heading section, keeps fenced code blocks whole (headings inside fences are ignored), and splits oversized sections on paragraph then word boundaries up to `RAG_CHUNK_MAX_CHARS`
- Chunk metadata built for citations: stable id (`operations/rollbacks.md#how-to-roll-back`, `~n` suffix when a section is split), heading path breadcrumb, 1-based source line range, char count, rough token estimate and content hash
- `embeddingText(chunk)` prefixes the breadcrumb (`Rollbacks > How to roll back`) so short chunks still carry their topic into the embedding
- Env-driven config with validation (`src/config.js`, see `.env.example`)
- Zero runtime dependencies; tests use the built-in `node:test` runner

## Run
```bash
cd pocs/007-ai-rag-docs
yarn test          # unit tests (node:test)
yarn docs:list     # list loaded docs with size, content hash and title
yarn docs:chunks   # list chunks with id, source lines, size and heading path

# optional: smaller chunks
RAG_CHUNK_MAX_CHARS=300 yarn docs:chunks

# optional: point at another folder
RAG_DOCS_DIR=/path/to/markdown yarn docs:list
```

Requires Node 20+. No install step yet (no dependencies).

## What I'd do in production
- Use the content hash to re-embed only changed docs instead of the whole corpus
- Load docs from the source of truth (git repo or CMS webhook) rather than a local folder
- Count real tokens with the embedding model's tokenizer instead of the chars/4 estimate, and add a small overlap between split parts of one section
- Merge tiny adjacent sections under the same parent so a two-line section is not a weak retrieval unit on its own
- Enforce per-doc access control so retrieval never cites a page the caller cannot read

## Interview talking points
- Citation ids are relative paths, so they stay stable across machines and map straight back to a file
- Chunking on headings follows the author's own topic boundaries, so a retrieved chunk answers one thing and its heading path doubles as a human-readable citation
- Line ranges let an answer link to the exact lines it came from, not just the page
- Hashing content up front makes incremental re-indexing cheap later in the week

## Daily plan
- [x] Mon: Project setup, sample docs folder
- [x] Tue: Markdown chunker (heading aware) + chunk metadata
- [ ] Wed: Embeddings + in-memory cosine search (or sqlite-vec)
- [ ] Thu: Answer endpoint that cites chunk sources, refuses if no match
- [ ] Fri: Eval set of 10 Q&A pairs, report hit rate
- [ ] Sat: README on chunk size, top-k and hallucination guardrails
- [ ] Sun: weekly review in DEVLOG.md
