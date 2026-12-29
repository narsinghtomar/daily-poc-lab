# 012 · Tool-calling agent over a small REST API

**Stack:** AI / LLM · **Week:** 10 · **Status:** in progress

## Problem
Letting a language model call an API is easy to demo and hard to make safe: it can send bad arguments, loop, spend too much, or change data nobody asked it to change. This POC builds a small agent for a support ticket API and adds the guardrails one at a time. So far it has the API, three tools and an agent loop that stops after a fixed number of steps. Checks on tool arguments and human approval for writes come next.

## What this POC shows

**The agent** (`src/agent`)
- Three tools, `search_tickets`, `get_ticket` and `create_ticket`, each with a description and a JSON Schema (`tools.js`)
- A plain loop with no framework (`loop.js`): ask the model, run the tools it picks, send the results back, repeat
- A max-steps guard. One step is one model call, 6 by default. Tools asked for on the last step are not run, because the model would never see the results
- Mistakes such as an unknown tool, broken JSON or a refused value go back to the model as an error it can act on. A model endpoint that fails ends the run
- Every run ends as `done`, `max_steps` or `incomplete` (cut off, blocked or empty), so a half-finished reply is never shown as an answer
- A small client for any chat-completions endpoint with tool support (`model.js`), so the model can be swapped by changing settings

**The API** (`src/api`)
- A small support ticket API (Express 5, in memory) with the three operations the agent gets as tools: search, get and create
- Two read operations and one write, so later steps can treat them differently
- Strict input checks (`src/api/validate.js`): unknown fields, repeated params and out-of-range values are refused, never ignored or corrected without saying so
- Errors with one shape, `{ error: { code, message, details } }`. `details` names every bad field and says what is allowed, so the caller can fix the whole request in one go
- Search results are capped at 20 (5 by default) and come with a `total`, so the caller knows when there is more than it can see
- Fixed seed tickets and a clock that tests can replace, so results are the same on every run

| Route | Does | Notes |
|---|---|---|
| `GET /tickets?q=&status=&limit=` | Search, newest first | Every word in `q` must appear in the title or description. `status` is `open` or `closed` |
| `GET /tickets/:id` | Get one ticket | 404 `not_found` for an unknown id |
| `POST /tickets` | Create a ticket | `title` is required; `description` and `priority` (`low`, `medium`, `high`) are optional |

## Run
```bash
yarn install
yarn test     # 23 tests: the real API on a free port, the model is scripted, no key needed
yarn api      # http://127.0.0.1:4012, set PORT to change it

curl '127.0.0.1:4012/tickets?q=mobile&status=open'
curl 127.0.0.1:4012/tickets/T-2
curl 127.0.0.1:4012/tickets -H 'content-type: application/json' -d '{"title":"Export to CSV is empty"}'

# the agent, with yarn api running in another terminal
export AGENT_MODEL_URL=https://your-endpoint/v1/chat/completions
export AGENT_MODEL_NAME=your-model
export AGENT_MODEL_KEY=...            # keep it in your shell, never in git
yarn agent "Is there an open ticket about mobile checkout?"
AGENT_MAX_STEPS=3 yarn agent "Summarise the open tickets"
```

All settings are listed in `.env.example`. The agent exits with code 1 when it stops without an answer.

Limits for now:
- `create_ticket` runs as soon as the model asks for it; there is no approval step yet
- The tool schemas guide the model but are not checked before a call. The API is the only check
- The guard limits model calls, not how many tools the model asks for in one step
- Tickets live in memory, so created ones are gone after a restart

## What I'd do in production
- Add authentication and let the agent act with the permissions of the user it works for, not with an admin key
- Accept an idempotency key on create, so a retried call does not make a second ticket
- Use a database with full-text search, and page through results with a cursor
- Rate limit per caller
- Retry model calls on 429 and 5xx with backoff, and add a time limit and a token budget for each task next to the step limit

## Interview talking points
- Why the loop needs a hard limit: the model decides when it is finished, so without one a confused model can call tools forever. Each step also resends the whole conversation, so late steps cost the most
- Why tools asked for on the last step are skipped: a write would change data and nobody would be told
- Why tool errors go to the model but model errors end the run: the model can fix a bad argument, but it cannot fix its own endpoint being down
- Why a failed create says "may or may not have been saved": a timeout does not mean nothing happened, and a blind retry can make a duplicate
- Why the API validates even though the agent will too: the API is the trust boundary, and the agent is only one of its callers
- Why unknown fields are refused: if a caller sends `state=open` instead of `status=open` and the API ignores it, the result looks right and is wrong. An error gets corrected
- Why error messages list the allowed values: the model reads the error as text, so a precise message can save another failed call
- Why results are capped: every ticket returned becomes input tokens, and those are sent again on each later step

## Daily plan
- [x] Mon: Mock REST API (search, get, create) with express
- [x] Tue: Tool definitions + agent loop with max-steps guard
- [ ] Wed: Input validation on tool args, human confirm for write tools
- [ ] Thu: Trace log of each step (tokens, latency, tool calls)
- [ ] Fri: Scripted scenarios with mocked model responses
- [ ] Sat: README on guardrails and cost control
- [ ] Sun: weekly review in DEVLOG.md
