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
- Pluggable embedders (`src/embeddings.js`) behind one `{ model, dims, embed(texts) }` shape, all returning L2-normalised vectors:
  - `hash` (default): offline hashing-trick embedder over word unigrams and bigrams with sublinear TF and corpus IDF (`fit`), deterministic and dependency-free
  - `http`: any embeddings endpoint that takes `{ model, input[] }`, with batching, response-order fixing, size checks and the API key read from the environment
- An in-memory vector store (`src/vectorStore.js`): exact brute-force cosine search (a dot product on normalised vectors), top-k, a min-score cutoff for off-topic queries, and stable tie-breaking
- `buildIndex` caches vectors by `<model>:<chunk hash>`, so a rebuild only re-embeds chunks whose text changed
- `yarn search "<question>"` prints the top chunks with score, `file:lines` citation and heading path
- An answer pipeline (`src/answer.js`): retrieve, generate, then verify. An answer is returned only if it cites at least one source and every `[n]` points at a retrieved chunk; otherwise the caller gets a refusal with a reason:
  - `no_match`: nothing cleared `RAG_MIN_SCORE`, so the generator is never called
  - `not_in_sources`: the generator replied `NO_ANSWER` (the retrieved chunks do not cover the question)
  - `uncited`: the generator produced text with no citation, or cited a source number it was not given
- Pluggable generators behind one `{ name, generate(question, sources) }` shape:
  - `extractive` (default): offline and deterministic; quotes the sentences from retrieved chunks that cover the most question terms and cites each one, so it cannot invent text
  - `http`: any chat-completions endpoint, with a grounded prompt (numbered sources, cite every sentence, reply `NO_ANSWER` when unsure), temperature 0, a request timeout and the key read from the environment
- Answer endpoint (`src/server.js`, `yarn serve`): `POST /answer { "question": "..." }` returns `{ answered, answer, citations[{ n, id, source, headingPath, score }], retrieved, reason? }`; a refusal is still a 200. JSON-only, 16 KB body limit, 500-char question limit, 4xx for bad input, generic 500 with server-side logging for anything unexpected, and `GET /health` with index stats
- `src/engine.js` loads, chunks and indexes the docs once at startup and returns an `ask(question)` shared by the CLI and the server
- An eval set (`eval/qa.json`): 10 hand-written questions, each with the chunk id(s) that hold the answer and the facts a correct answer must state
- An eval runner (`src/evaluate.js`, `yarn eval`) that sends every question through the same `ask()` the server uses and reports:
  - retrieval hit rate@k (an expected chunk is in the top k), hit@1 and MRR
  - answer rate, citation accuracy (the answer cites an expected chunk) and answer accuracy (answered, cited the right chunk and stated every fact)
  - one line per case: `HIT`/`MISS`, rank, and `correct`, `missing facts`, `wrong source` or the refusal reason
  - `--json` for machine-readable output and `RAG_EVAL_MIN_HIT_RATE` to fail the run (exit 1) below a threshold, so it can gate CI
- Current baseline (hash embedder, extractive generator, top 5, min score 0.1): hit rate 80%, hit@1 70%, MRR 0.75, answer accuracy 70%. The two misses are paraphrases ("how long does a rollback take" vs "completes in about 90 seconds", "maximum number of replicas" vs "at most 50 replicas"), which is exactly where a lexical embedder fails
- Env-driven config with validation (`src/config.js`, see `.env.example`)
- Zero runtime dependencies; tests use the built-in `node:test` runner

## Run
```bash
cd pocs/007-ai-rag-docs
yarn test          # unit tests (node:test)
yarn docs:list     # list loaded docs with size, content hash and title
yarn docs:chunks   # list chunks with id, source lines, size and heading path
yarn search "what happens to database migrations on rollback"

# optional: tune retrieval
RAG_TOP_K=3 RAG_MIN_SCORE=0.2 yarn search "who gets paged"

# answer with citations (or a refusal) from the CLI
yarn ask "who gets paged when on-call does not acknowledge"
yarn ask "pizza dough recipe"        # refuses: no_match

# eval: 10 Q&A pairs, prints hit rate, MRR and answer accuracy
yarn eval
yarn eval --json                       # full per-case report as JSON
RAG_EVAL_MIN_HIT_RATE=0.8 yarn eval    # exit 1 if hit rate drops below 80% (CI gate)
RAG_TOP_K=1 yarn eval                  # compare settings against the same questions

# answer endpoint on http://localhost:3007 (RAG_PORT to change)
yarn serve
curl -s -X POST localhost:3007/answer -H 'content-type: application/json' \
  -d '{"question":"what happens to database migrations on rollback"}'
curl -s localhost:3007/health

# optional: generate answers with a hosted chat model instead of extraction
RAG_GEN_PROVIDER=http RAG_GEN_URL=https://your-endpoint/v1/chat/completions \
  RAG_GEN_MODEL=your-model RAG_GEN_API_KEY=... yarn serve

# optional: use a hosted embeddings endpoint (key stays in your shell, never in git)
RAG_EMBED_PROVIDER=http RAG_EMBED_URL=https://your-endpoint/v1/embeddings \
  RAG_EMBED_MODEL=your-model RAG_EMBED_API_KEY=... yarn search "how long does a rollback take"

# optional: smaller chunks
RAG_CHUNK_MAX_CHARS=300 yarn docs:chunks

# optional: point at another folder
RAG_DOCS_DIR=/path/to/markdown yarn docs:list
```

Requires Node 20+. No install step (no dependencies).

## What I'd do in production
- Use a semantic embedding model: the hash embedder is lexical, so "how long does a rollback take" misses a chunk that says "completes in about 90 seconds"
- Persist vectors (sqlite-vec or pgvector) and switch to an ANN index (HNSW) once the corpus outgrows a linear scan; keep the content-hash cache so only changed chunks are re-embedded
- Version the index by embedding model and refuse to mix vectors from different models
- Combine vector scores with BM25 (hybrid search) and add a reranker over the top 20
- Load docs from the source of truth (git repo or CMS webhook) rather than a local folder
- Count real tokens with the embedding model's tokenizer instead of the chars/4 estimate, and add a small overlap between split parts of one section
- Merge tiny adjacent sections under the same parent so a two-line section is not a weak retrieval unit on its own
- Check that each cited sentence is actually supported by its source (an NLI or overlap check), not just that the citation number is valid
- Stream the generated answer and add rate limiting, auth and request ids to the endpoint
- Grow the eval set from real traffic (sampled questions plus a reviewer's expected chunk), add unanswerable questions to measure false answers, and track metrics per release
- Log refusals by reason: a cluster of `no_match` questions is a list of docs that need writing
- Enforce per-doc access control so retrieval never cites a page the caller cannot read

## Interview talking points
- Citation ids are relative paths, so they stay stable across machines and map straight back to a file
- Chunking on headings follows the author's own topic boundaries, so a retrieved chunk answers one thing and its heading path doubles as a human-readable citation
- Line ranges let an answer link to the exact lines it came from, not just the page
- Hashing content up front makes incremental re-indexing cheap: the vector cache is keyed by model plus chunk hash
- Normalising every vector at embed time turns cosine similarity into a dot product, so search is one multiply-add loop per chunk
- Brute-force search is exact and fine for thousands of chunks; ANN indexes trade a little recall for speed at larger scale
- A min-score cutoff is the first hallucination guardrail: if nothing clears it, there is nothing to cite and the answer step refuses without calling the generator
- Citations are verified after generation, not trusted: an uncited answer or one citing a source the model was never given is turned into a refusal
- Refusals carry a machine-readable reason, so the client can show "not covered" differently from an error and the team can track doc gaps
- Refusing is a 200, not a 404 or 500: the request succeeded, the knowledge base just does not cover it
- The eval scores retrieval and answers separately: a retrieval miss and a generation miss need different fixes, so one blended "accuracy" number hides the cause
- Hit rate@k says whether the answer was reachable at all; MRR says how high it ranked, which matters once the prompt only fits the top few chunks
- Expected answers are chunk ids plus required facts rather than exact text, so the eval works for both the extractive and an LLM generator
- The eval runs the same `ask()` as production, so it measures the real pipeline including the min-score cutoff and citation checks
- The extractive generator is a useful baseline: it cannot hallucinate, so any wrong answer it gives is a retrieval problem, which isolates retrieval quality before adding an LLM

## Daily plan
- [x] Mon: Project setup, sample docs folder
- [x] Tue: Markdown chunker (heading aware) + chunk metadata
- [x] Wed: Embeddings + in-memory cosine search (or sqlite-vec)
- [x] Thu: Answer endpoint that cites chunk sources, refuses if no match
- [x] Fri: Eval set of 10 Q&A pairs, report hit rate
- [ ] Sat: README on chunk size, top-k and hallucination guardrails
- [ ] Sun: weekly review in DEVLOG.md
