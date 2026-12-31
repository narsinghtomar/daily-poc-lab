# 012 · Tool-calling agent over a small REST API

**Stack:** AI / LLM · **Week:** 10 · **Status:** in progress

## Problem
Letting a language model call an API is easy to demo and hard to make safe: it can send bad arguments, loop, spend too much, or change data nobody asked it to change. This POC builds a small agent for a support ticket API and adds the guardrails one at a time. So far it has the API, three tools, an agent loop that stops after a fixed number of steps, checks on every tool argument, human approval before anything is changed, and a trace of what each step did and cost.

## What this POC shows

**The agent** (`src/agent`)
- Three tools, `search_tickets`, `get_ticket` and `create_ticket`, each with a description and a JSON Schema (`tools.js`)
- A plain loop with no framework (`loop.js`): ask the model, run the tools it picks, send the results back, repeat
- A max-steps guard. One step is one model call, 6 by default. Tools asked for on the last step are not run, because the model would never see the results
- Arguments are checked against the tool's schema before anything runs (`argsCheck.js`). The model gets every bad field in one reply, in the same shape as the API's errors
- The check covers only the schema rules the tools use. A schema with any other rule is refused at the start, so no rule is skipped without anyone noticing
- Writes need approval from a person (`confirm.js`). The loop asks after the arguments are checked and shows exactly what will be sent. Only `y` or `yes` runs it
- The safe choice is the default: a tool not marked `readOnly` counts as a write, and with no terminal to ask in, writes are refused
- Control and invisible characters in the arguments are shown escaped, so text copied from a ticket cannot hide part of what is being approved
- Mistakes such as an unknown tool, broken JSON or a refused value go back to the model as an error it can act on. A model endpoint that fails ends the run
- Every run ends as `done`, `max_steps` or `incomplete` (cut off, blocked or empty), so a half-finished reply is never shown as an answer
- A trace of every run (`trace.js`): one line of JSON per step with token counts, model latency, and each tool call with its result and latency. A one-line total goes to stderr at the end
- Failed steps are traced too, and calls that were skipped show up as `not_run`
- The trace has argument names but never their values, the task, tool results or the answer, because those can hold customer data
- Time spent waiting for approval is kept apart from tool time. Token counts the endpoint did not send are `null`, never 0
- A trace file that cannot be opened stops the agent before the first model call. If writing fails later, it warns once and the run goes on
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
yarn test     # 40 tests: the real API on a free port, the model is scripted, no key needed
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
yarn agent "Create a ticket: export to CSV is empty"   # asks before it saves

tail -n 3 agent-trace.log              # the trace, set AGENT_TRACE_FILE to move it
```

One step in the trace looks like this (one line in the file):
```json
{
  "time": "2026-12-31T04:21:37.993Z",
  "run": "0020eca9-3ae4-4b92-89dc-ddb5dc16cb4a",
  "step": 1,
  "outcome": "tools",
  "model": { "latencyMs": 26, "inputTokens": 400, "outputTokens": 20, "finishReason": "tool_calls" },
  "tools": [{ "name": "search_tickets", "args": ["q"], "result": "ok", "approvalMs": null, "latencyMs": 6 }]
}
```

All settings are listed in `.env.example`. The agent exits with code 1 when it stops without an answer. Ctrl-C or Ctrl-D at the approval question ends the run without making that change.

Limits for now:
- Approval is per call. There is no "yes to all", and a refused call can be asked for again until the step limit is reached
- Approval works only in the terminal. The trace shows the result and the wait, not who approved
- The trace file is never rotated, and tool and argument names are logged as the model wrote them, even made-up ones
- The guard limits model calls, not how many tools the model asks for in one step
- Tickets live in memory, so created ones are gone after a restart

## What I'd do in production
- Add authentication and let the agent act with the permissions of the user it works for, not with an admin key
- Accept an idempotency key on create, so a retried call does not make a second ticket
- Use a database with full-text search, and page through results with a cursor
- Send approvals to a queue or chat, and record who approved which arguments and when
- Rate limit per caller
- Send the trace to the tracing system the team already uses (one span per step and per tool call) and pass the run id to the API, so both sides can be matched
- Turn token counts into cost per task and alert when it jumps
- Retry model calls on 429 and 5xx with backoff, and add a time limit and a token budget for each task next to the step limit

## Interview talking points
- Why the loop needs a hard limit: the model decides when it is finished, so without one a confused model can call tools forever. Each step also resends the whole conversation, so late steps cost the most
- Why tools asked for on the last step are skipped: a write would change data and nobody would be told
- Why tool errors go to the model but model errors end the run: the model can fix a bad argument, but it cannot fix its own endpoint being down
- Why a failed create says "may or may not have been saved": a timeout does not mean nothing happened, and a blind retry can make a duplicate
- Why approval is in the loop and not in the prompt: a prompt is a request the model can ignore or be talked out of by text in a ticket. Code that sits before the call cannot be
- Why arguments are checked before asking for approval: people should only be asked about calls that can run. Too many questions teach them to press yes without reading
- Why tools are writes unless marked otherwise: forgetting the mark then costs one extra question, not an unapproved change
- Why the trace has no argument values: logs are read by more people and kept longer than the tickets. Names, results and timings are enough to see where a run went wrong
- Why missing token counts are `null`: a zero would make the run look cheaper than it was
- Why a failing trace does not stop the run: a ticket may already be saved, and the user has to hear about it
- Why the API validates even though the agent does too: the API is the trust boundary, and the agent is only one of its callers
- Why unknown fields are refused: if a caller sends `state=open` instead of `status=open` and the API ignores it, the result looks right and is wrong. An error gets corrected
- Why error messages list the allowed values: the model reads the error as text, so a precise message can save another failed call
- Why results are capped: every ticket returned becomes input tokens, and those are sent again on each later step

## Daily plan
- [x] Mon: Mock REST API (search, get, create) with express
- [x] Tue: Tool definitions + agent loop with max-steps guard
- [x] Wed: Input validation on tool args, human confirm for write tools
- [x] Thu: Trace log of each step (tokens, latency, tool calls)
- [ ] Fri: Scripted scenarios with mocked model responses
- [ ] Sat: README on guardrails and cost control
- [ ] Sun: weekly review in DEVLOG.md
