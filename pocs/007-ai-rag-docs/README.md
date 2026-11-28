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
- Split sections (`#anchor~2`) count as their parent section when scoring, so smaller chunk sizes are compared fairly
- A settings sweep (`yarn eval:sweep`) that runs the eval for every combination of chunk size, top-k and min score through the real `ask()`, plus a guardrail check over `eval/unanswerable.json` (6 questions the docs do not answer) that counts how many were blocked by the min-score cutoff and how many were answered anyway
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

# sweep chunk size x top-k x min score, with false answers on unanswerable questions
yarn eval:sweep
yarn eval:sweep --chars 200,1200 --k 3,5 --min 0.05,0.1,0.15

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

## Tuning: chunk size, top-k and hallucination guardrails
Numbers below come from `yarn eval:sweep` (hash embedder, extractive generator, 10 answerable and 6
unanswerable questions). The corpus is small, so treat them as directions, not benchmarks; the point is
that every knob is measured against the same questions before it changes.

### Chunk size (`RAG_CHUNK_MAX_CHARS`, default 1200)
The chunker cuts on headings first, and `RAG_CHUNK_MAX_CHARS` is only a ceiling for oversized sections.
Every section in the sample docs is under 400 characters, so 400 and 1200 produce the same 22 chunks.

| max chars | chunks | hit@5 | answer accuracy |
|---:|---:|---:|---:|
| 100 | 50 | 70% | 50% |
| 150 | 39 | 80% | 70% |
| 200 | 29 | 80% | 60% |
| 400 | 22 | 80% | 70% |
| 1200 | 22 | 80% | 70% |

(top 5, min score 0.1)

- Too small: a fact gets separated from its subject. At 100 chars the paging-rules section splits so
  the part that matches "does not acknowledge" is retrieved first, but "secondary" and "engineering
  manager" sit in the next part, and the answer cites the right section without stating the facts.
  Accuracy drops before hit rate does.
- Too large: one chunk covers several topics, its vector is an average of all of them, and the
  generator gets more unrelated text to quote or misread. It also costs prompt tokens per source.
- Rule of thumb: let headings decide, and set the ceiling a little above the typical section (here
  ~300 chars; for real docs and a semantic embedder, 800-1500 chars or 200-400 tokens is a common start).
  Re-run the sweep when the docs or the embedder change, because the right size depends on both.
- The heading breadcrumb is prepended to every chunk before embedding, so a short section like
  "Compensation" still carries "On-call" into its vector; that is what keeps small chunks usable.

### Top-k (`RAG_TOP_K`, default 5)

| top-k | hit@k | hit@1 | MRR |
|---:|---:|---:|---:|
| 1 | 70% | 70% | 0.700 |
| 3 | 80% | 70% | 0.750 |
| 5 | 80% | 70% | 0.750 |

(1200 chars, min score 0.1)

- Recall is flat after k=3 here: the answers the embedder can find, it ranks near the top. The two
  misses are paraphrases that no k fixes; they need a semantic embedder or hybrid search.
- A bigger k raises recall but gives the generator more distractors and more chances to cite a loosely
  related chunk. With an LLM it also costs tokens and latency on every request.
- Default 5 keeps headroom for paraphrased questions at a small cost. With a reranker, retrieve ~20 and
  pass the top 3-5 to the generator.
- Watch hit@1 and MRR, not only hit@k: the extractive generator, and most LLMs, lean on the first source.

### Hallucination guardrails
The pipeline has four layers; each one is cheap and each one fails differently.

1. **Min-score cutoff** (`RAG_MIN_SCORE`, default 0.1): if no chunk clears it, the answer is `no_match`
   and the generator is never called. Nothing to cite means nothing to make up.
2. **Grounded generation**: the LLM prompt allows only the numbered sources, asks for a citation on every
   sentence and a literal `NO_ANSWER` when unsure, at temperature 0. The extractive generator can only
   quote sentences that cover at least 30% of the question terms.
3. **Citation verification**: after generation, an answer with no `[n]` or with a number that was not
   in the sources becomes an `uncited` refusal. The model's citations are checked, never trusted.
4. **Measured refusals**: every refusal carries a reason (`no_match`, `not_in_sources`, `uncited`) and
   `eval/unanswerable.json` counts false answers on every sweep.

The min score is a precision/recall trade-off, and the sweep shows it directly:

| min score | hit@5 | answered (answerable) | blocked (of 6 unanswerable) | false answers |
|---:|---:|---:|---:|---:|
| 0 | 90% | 90% | 0 | 3 |
| 0.1 | 80% | 80% | 4 | 2 |
| 0.2 | 60% | 60% | 5 | 1 |

(1200 chars, top 5)

- 0.1 blocks 4 of 6 off-topic questions before generation while losing one answerable question.
  0.2 blocks one more but drops a fifth of the real answers. Pick the threshold from this curve, per
  embedder: cosine scores from a hash embedder and from a semantic model are not on the same scale.
- The two false answers at 0.1 are the hard case: questions that are close to the docs but not covered.
  "On-call rotation for the design team" gets the general rotation, and "Windows containers" gets the
  CLI's Windows 11 support. Retrieval and citations are both valid; the answer just does not address
  the question. A score cutoff cannot catch that. It needs a support check (does the cited sentence
  entail an answer to the question?), an LLM told to reply `NO_ANSWER`, or a second-pass judge.
- Prefer refusing to guessing: a refusal is a 200 with a reason, and a cluster of `no_match` reasons is
  a list of docs to write. A confident wrong answer is the failure that costs trust.

## What I'd do in production
- Use a semantic embedding model: the hash embedder is lexical, so "how long does a rollback take" misses a chunk that says "completes in about 90 seconds"
- Persist vectors (sqlite-vec or pgvector) and switch to an ANN index (HNSW) once the corpus outgrows a linear scan; keep the content-hash cache so only changed chunks are re-embedded
- Version the index by embedding model and refuse to mix vectors from different models
- Combine vector scores with BM25 (hybrid search) and add a reranker over the top 20
- Load docs from the source of truth (git repo or CMS webhook) rather than a local folder
- Count real tokens with the embedding model's tokenizer instead of the chars/4 estimate, and add a small overlap between split parts of one section
- Merge tiny adjacent sections under the same parent so a two-line section is not a weak retrieval unit on its own
- Check that each cited sentence is actually supported by its source and answers the question (an NLI check or a judge model), not just that the citation number is valid; this is what the two remaining false answers need
- Calibrate `RAG_MIN_SCORE` per embedding model from a sweep over real answerable and unanswerable traffic, and alert when the false-answer count rises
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
- Chunk size is a ceiling, not a target: heading-aware chunking means the ceiling only matters for long sections, and too small a ceiling separates a fact from its subject
- Top-k trades recall for distractors and tokens; past the point where recall flattens, more chunks only add noise
- The min score is tuned on a curve of answered vs false answers, not picked by feel, and it has to be re-tuned when the embedder changes
- Guardrails are layered (cutoff, grounded prompt, citation check) because each misses something: a near-topic question passes all three, which is why the unanswerable set exists
- The extractive generator is a useful baseline: it cannot hallucinate, so any wrong answer it gives is a retrieval problem, which isolates retrieval quality before adding an LLM

## Daily plan
- [x] Mon: Project setup, sample docs folder
- [x] Tue: Markdown chunker (heading aware) + chunk metadata
- [x] Wed: Embeddings + in-memory cosine search (or sqlite-vec)
- [x] Thu: Answer endpoint that cites chunk sources, refuses if no match
- [x] Fri: Eval set of 10 Q&A pairs, report hit rate
- [x] Sat: README on chunk size, top-k and hallucination guardrails
- [ ] Sun: weekly review in DEVLOG.md
