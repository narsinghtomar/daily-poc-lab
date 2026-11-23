# 007 · RAG over markdown docs with citations

**Stack:** AI / LLM · **Week:** 5 · **Status:** in progress

## Problem
Teams keep answers in markdown (handbooks, runbooks, ADRs) but search returns whole pages and chatbots
make things up. This POC answers questions from a docs folder, cites the exact chunk each claim came from,
and refuses when the docs do not cover the question.

## What this POC shows
- A sample corpus in `docs/`: a fictional "Harbor" deployment handbook (8 short, fact-dense pages across nested folders) so retrieval quality is easy to judge by eye
- A doc loader (`src/loadDocs.js`) that walks the folder, gives each file a stable POSIX id (the future citation source), extracts the title, normalises line endings, hashes content and skips empty or oversized files with a reason
- Env-driven config with validation (`src/config.js`, see `.env.example`)
- Zero runtime dependencies; tests use the built-in `node:test` runner

## Run
```bash
cd pocs/007-ai-rag-docs
yarn test          # unit tests (node:test)
yarn docs:list     # list loaded docs with size, content hash and title

# optional: point at another folder
RAG_DOCS_DIR=/path/to/markdown yarn docs:list
```

Requires Node 20+. No install step yet (no dependencies).

## What I'd do in production
- Use the content hash to re-embed only changed docs instead of the whole corpus
- Load docs from the source of truth (git repo or CMS webhook) rather than a local folder
- Enforce per-doc access control so retrieval never cites a page the caller cannot read

## Interview talking points
- Citation ids are relative paths, so they stay stable across machines and map straight back to a file
- Hashing content up front makes incremental re-indexing cheap later in the week

## Daily plan
- [x] Mon: Project setup, sample docs folder
- [ ] Tue: Markdown chunker (heading aware) + chunk metadata
- [ ] Wed: Embeddings + in-memory cosine search (or sqlite-vec)
- [ ] Thu: Answer endpoint that cites chunk sources, refuses if no match
- [ ] Fri: Eval set of 10 Q&A pairs, report hit rate
- [ ] Sat: README on chunk size, top-k and hallucination guardrails
- [ ] Sun: weekly review in DEVLOG.md
