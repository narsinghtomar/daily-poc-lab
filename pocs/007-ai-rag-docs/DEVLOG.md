# Devlog · 007

- 2026-11-23 (W5 Mon): Set up RAG docs POC with sample handbook corpus and markdown loader
- 2026-11-24 (W5 Tue): Add heading-aware markdown chunker with citation metadata
- 2026-11-25 (W5 Wed): Add pluggable embeddings and in-memory cosine search with a content-hash cache
- 2026-11-26 (W5 Thu): Add cited answer endpoint that refuses when the docs have no match
- 2026-11-27 (W5 Fri): Add 10-question eval set and report retrieval hit rate
- 2026-11-28 (W5 Sat): Document chunk size, top-k and guardrail trade-offs with a settings sweep and unanswerable set

## Weekly review

### What worked
- Deciding on Monday that a citation is a relative POSIX path plus a heading anchor (`operations/rollbacks.md#how-to-roll-back`) kept every later layer simple: chunk ids, vector cache keys, eval expectations and API citations all use the same stable string.
- Heading-aware chunking did most of the retrieval work. Sections are one topic each, the breadcrumb prefixed before embedding keeps short sections on-topic, and the chunk size ceiling barely mattered until it was set below the typical section.
- Keeping embedders and generators behind tiny interfaces (`embed(texts)`, `generate(question, sources)`) meant the whole pipeline, eval and sweep run offline and deterministically, while a hosted model is one env change away.
- The extractive generator as a baseline: it cannot invent text, so every wrong answer pointed at retrieval, not generation. That made the two paraphrase misses easy to diagnose.
- Verifying citations after generation instead of trusting them. Refusals with a reason (`no_match`, `not_in_sources`, `uncited`) turned "the bot said nothing" into something a client can render and a team can count.
- Building the eval on the same `ask()` the server uses, and scoring retrieval separately from answers. The sweep then made chunk size, top-k and min score measurable trade-offs instead of guesses.

### What I would change
- The hash embedder is lexical and caps hit rate at 80% on this set: "how long does a rollback take" and "maximum number of replicas" miss chunks that use different words. I would add BM25 plus a semantic embedder (hybrid search) earlier, since the eval harness was ready to measure it.
- `login-token-expiry` retrieves the right chunk at rank 2 but the answer quotes rank 1 and misses "12 hours". A reranker, or letting the extractive generator score sentences across all sources rather than favouring the first, would fix that class of error.
- Two unanswerable questions still get confident answers (design-team rotation, Windows containers). A score cutoff cannot catch near-topic questions; the next guardrail is a support check that the cited sentence actually answers the question.
- Ten answerable and six unanswerable questions are enough to show direction, not to tune a threshold. I would grow the set from real queries before trusting the min-score curve.
- The index is rebuilt in memory on every start. Persisting vectors (sqlite-vec or pgvector) keyed by model and chunk hash would make startup cost proportional to what changed.
- Tokens are estimated as chars/4. With an LLM generator in the loop, prompt budgets should use the model's tokenizer.

### Interview talking points
- RAG pipeline shape: load, chunk on headings, embed with a breadcrumb, retrieve top-k with a min score, generate from numbered sources, verify citations, refuse with a reason.
- Why chunk on headings: the author's sections are topic boundaries, and the heading path doubles as a readable citation; the size ceiling only splits oversized sections.
- Normalised vectors turn cosine into a dot product; brute-force search is exact and fine for thousands of chunks, ANN (HNSW) trades a little recall for speed at scale.
- Layered hallucination guardrails (score cutoff, grounded prompt with `NO_ANSWER`, citation verification, measured refusals) and the case none of them catch: a near-topic question with valid citations.
- Evaluating RAG: hit@k and MRR for retrieval, answer accuracy as right source plus required facts, an unanswerable set for false answers, and a sweep that picks settings from a curve.
- A refusal is a 200 with a reason, not an error; clustered `no_match` reasons are a backlog of docs to write.
- 2026-11-29 (W5 Sun): Add weekly review for RAG docs POC
