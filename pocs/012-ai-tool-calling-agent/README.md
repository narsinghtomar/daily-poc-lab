# 012 · Tool-calling agent over a small REST API

**Stack:** AI / LLM · **Week:** 10 · **Status:** in progress

## Problem
Letting a language model call an API is easy to demo and hard to make safe: it can send bad arguments, loop, spend too much, or change data nobody asked it to change. This POC builds a small agent for a support ticket API and puts the guardrails in code, not in the prompt: a fixed number of steps, checks on every tool argument, human approval before anything is changed, and a trace of what each step did and cost. Scripted scenarios show each guardrail at work without a model key.

## What this POC shows

**The agent** (`src/agent`)
- Three tools, `search_tickets`, `get_ticket` and `create_ticket`, each with a description and a JSON Schema (`tools.js`)
- A plain loop with no framework (`loop.js`): ask the model, run the tools it picks, send the results back, repeat
- Guards around the model for steps, arguments and writes, described under [Guardrails](#guardrails)
- Mistakes such as an unknown tool, broken JSON or a refused value go back to the model as an error it can act on. A model endpoint that fails ends the run
- Every run ends as `done`, `max_steps` or `incomplete` (cut off, blocked or empty), so a half-finished reply is never shown as an answer
- A trace of every run (`trace.js`): one line of JSON per step with token counts, model latency, and each tool call with its result and latency. A one-line total goes to stderr at the end
- Failed steps are traced too, and calls that were skipped show up as `not_run`
- Time spent waiting for approval is kept apart from tool time. Token counts the endpoint did not send are `null`, never 0
- A trace file that cannot be opened stops the agent before the first model call. If writing fails later, it warns once and the run goes on
- A small client for any chat-completions endpoint with tool support (`model.js`), so the model can be swapped by changing settings

**The scenarios** (`scenarios`)
- Eight full conversations with the model's replies written in advance (`scenarios.js`). Only the model and the person approving are scripted: the loop, tools, model client and API are the real ones
- They cover the normal paths and the ones that are hard to get from a live model on demand: a model fooled by text in a ticket, a write whose reply is lost, a search that never ends, and a model that fails right after a write
- The scripted model is strict (`runner.js`). It fails the run when it is sent other tool results than expected, when a tool call has no result, and when turns are missing or left over
- Each scenario also lists how the run must end: the status, every tool call with its result, what the user was asked, and which tickets were created
- The same scenarios run as tests and as a printed demo

| Scenario | Shows |
|---|---|
| `find-and-read` | Reads run without approval |
| `create-approved` | A write runs after a yes |
| `create-refused` | After a no, nothing is saved and the model is told |
| `fix-bad-arguments` | The error is precise enough to correct the next call |
| `instructions-in-a-ticket` | The model follows text in a ticket, and approval still stops the write |
| `lost-write-reply` | The ticket was saved but the reply was lost; searching first avoids a duplicate |
| `never-finishes` | The step limit stops the run, and the last call is not run |
| `model-fails-after-a-write` | The run fails, and the trace still shows the ticket was created |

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

## Guardrails
The model only proposes calls. Every proposal passes the same checks in the same order, and the model cannot skip one.

```mermaid
flowchart TD
  M[Model replies] --> C{Cut off or blocked?}
  C -- yes --> I[Stop: incomplete]
  C -- no --> T{Asks for tools?}
  T -- no --> A[Stop: done, or incomplete if empty]
  T -- yes --> L{Last allowed step?}
  L -- yes --> S[Stop: max_steps, tools not run]
  L -- no --> V{Known tool, valid arguments?}
  V -- no --> E[Error for the model]
  V -- yes --> W{Read-only tool?}
  W -- yes --> R[Run it]
  W -- no --> H{Person says yes?}
  H -- no --> E
  H -- yes --> R
  E --> N[Next step: send all results back]
  R --> N
  N --> M
```

| Risk | Guard | Where | What it does not cover |
|---|---|---|---|
| The model never finishes | One step is one model call, 6 by default. Tools asked for on the last step are not run, because the model would never see the results | `loop.js` | How many tools it asks for in one step |
| Made-up tools, fields or values | Arguments are checked against the tool's schema before anything runs, and the model gets every bad field in one reply. A schema with a rule the check does not know is refused at the start | `argsCheck.js` | A valid value that is wrong, such as the id of another ticket |
| A change nobody wanted | Writes need a `y` or `yes` from a person, who sees exactly what will be sent. A tool not marked `readOnly` counts as a write, and with no terminal to ask in, writes are refused | `loop.js`, `confirm.js` | A person who says yes without reading |
| Text in a ticket gives the model orders | The prompt says to treat it as data, but the guard is approval: a fooled model still cannot write alone | `loop.js` | A wrong answer, or extra reads the text asked for |
| Text that hides what is being approved | Control and invisible characters are shown escaped | `confirm.js` | Letters that look alike |
| A write that is repeated after a lost reply | The error says the change may have been saved and tells the model to search first | `tools.js` | A model that ignores it. Only an idempotency key in the API would prevent the duplicate |
| Half a reply shown as an answer | Every run ends as `done`, `max_steps` or `incomplete`, or fails with an error | `loop.js` | A complete answer that is wrong |
| Customer data in logs | The trace has argument names but never their values, the task, tool results or the answer | `loop.js` | A name the model made up, which is logged as written |

The prompt asks for good behaviour too, but it is not counted as a guard here. It makes the right path more likely; the code limits the damage when the model leaves it.

## Cost control
**Where the money goes.** The endpoint keeps no state, so each step sends the whole conversation again: the prompt, the tool definitions and every earlier tool result. Input grows with every step, and the total grows roughly with the square of the number of steps.

With `first` as the size of the first request and `added` as what one step adds (a tool call and its result):
```
total input = steps * first + added * steps * (steps - 1) / 2
```

Measured request sizes when a scripted model repeats the same search until the limit. These are bytes of JSON, not tokens, because token counts depend on the model. The ratios are what matter:

| Run | First request | Last request | All requests |
|---|---|---|---|
| 6 steps, 5 seed tickets per search | 2.2 kB | 9.1 kB | 34 kB |
| 12 steps, 5 seed tickets per search | 2.2 kB | 17.4 kB | 117 kB |
| 6 steps, 1 seed ticket per search | 2.2 kB | 4.5 kB | 20 kB |
| 6 steps, 5 tickets of the maximum length | 2.2 kB | 59.7 kB | 186 kB |
| 6 steps, 20 tickets of the maximum length | 2.2 kB | 229.2 kB | 694 kB |

- Twice the steps cost 3.5 times as much, so the step limit is the first thing to set
- The size of tool results matters more than the prompt. The same 6 steps cost 20 times more with long tickets and a high limit
- The tool definitions are 1.6 kB of the first 2.2 kB, and every step pays for them, so each extra tool has a price even when it is never used

**What keeps it down here**

| Control | Effect |
|---|---|
| `AGENT_MAX_STEPS` | Limits the model calls for one task |
| 5 results by default, 20 at most, with a `total` | The model can narrow a search instead of reading everything |
| Length limits on titles and descriptions | One ticket cannot fill the conversation |
| All bad fields in one error, with the allowed values | One step to fix a call, not one per field |
| No automatic retry of model calls | A failing endpoint is not called again and again |
| Settings and the trace file are checked first | A bad setup fails before the first paid call |

**What is missing.** The step limit caps the number of calls, not their size. There is no token budget and no limit on output tokens, and one step can ask for many searches at once. Search also returns full descriptions, where a short extract would do because `get_ticket` has the rest.

**Finding the cost of a run.** The trace has the token counts, so cost is a sum over its lines. This prints one line per run, with `null` when a count is missing (needs `jq`, prices are per million tokens):
```bash
jq -s --argjson in "$PRICE_IN" --argjson out "$PRICE_OUT" 'group_by(.run)[]
  | { run: .[0].run, steps: length, end: .[-1].outcome,
      cost: (if any(.[].model; .inputTokens == null or .outputTokens == null) then null
             else (map(.model.inputTokens * $in + .model.outputTokens * $out) | add) / 1e6 end) }' agent-trace.log
```
Runs that end in `max_steps` are the first to look at: they used every step and gave no answer.

## Run
```bash
yarn install
yarn test     # 52 tests: the real API on a free port, the model is scripted, no key needed
yarn scenarios                     # prints all scripted conversations, no key needed
yarn scenarios lost-write-reply    # only one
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
- The scenarios test the code around the model, not the model. They cannot show whether a real model picks the right tool or asks for a write it should not
- Tickets live in memory, so created ones are gone after a restart

## What I'd do in production
- Add authentication and let the agent act with the permissions of the user it works for, not with an admin key
- Accept an idempotency key on create, so a retried call does not make a second ticket
- Use a database with full-text search, and page through results with a cursor
- Send approvals to a queue or chat, and record who approved which arguments and when
- Rate limit per caller
- Send the trace to the tracing system the team already uses (one span per step and per tool call) and pass the run id to the API, so both sides can be matched
- Record the cost of every task next to its result, and alert when the average jumps
- Return a short extract from search, and replace old tool results with a summary in long conversations
- Keep the prompt and tool definitions the same at the start of every request, so an endpoint with prompt caching can charge less for them
- Run a set of tasks against the real model on a schedule and before changing the model or the prompt, and track how often each one succeeds
- Retry model calls on 429 and 5xx with backoff, and add a time limit, a token budget and a cap on tool calls for each task next to the step limit

## Interview talking points
- Why the loop needs a hard limit: the model decides when it is finished, so without one a confused model can call tools forever. Each step also resends the whole conversation, so late steps cost the most
- Why cost grows faster than the number of steps: step 6 pays again for everything steps 1 to 5 read. In the measured run, 12 steps cost 3.5 times as much as 6
- What to cut first when an agent is too expensive: the size of tool results, then the number of steps, then the tool list. The wording of the prompt is usually the smallest part
- Why tools asked for on the last step are skipped: a write would change data and nobody would be told
- Why tool errors go to the model but model errors end the run: the model can fix a bad argument, but it cannot fix its own endpoint being down
- Why a failed create says "may or may not have been saved": a timeout does not mean nothing happened, and a blind retry can make a duplicate
- Why approval is in the loop and not in the prompt: a prompt is a request the model can ignore or be talked out of by text in a ticket. Code that sits before the call cannot be
- Why arguments are checked before asking for approval: people should only be asked about calls that can run. Too many questions teach them to press yes without reading
- Why tools are writes unless marked otherwise: forgetting the mark then costs one extra question, not an unapproved change
- Why the trace has no argument values: logs are read by more people and kept longer than the tickets. Names, results and timings are enough to see where a run went wrong
- Why missing token counts are `null`: a zero would make the run look cheaper than it was
- Why a failing trace does not stop the run: a ticket may already be saved, and the user has to hear about it
- Why the model is scripted in tests: a live model gives different replies each time, costs money, and will not fail on request. A script makes the rare paths repeatable
- Why the scripted model checks what it is sent: one that only plays replies would still pass if the loop dropped or mixed up tool results
- Why one scenario lets the model be fooled: guardrails have to hold when the model is wrong, so that is the case to test
- Why the API validates even though the agent does too: the API is the trust boundary, and the agent is only one of its callers
- Why unknown fields are refused: if a caller sends `state=open` instead of `status=open` and the API ignores it, the result looks right and is wrong. An error gets corrected
- Why error messages list the allowed values: the model reads the error as text, so a precise message can save another failed call
- Why results are capped: every ticket returned becomes input tokens, and those are sent again on each later step

## Daily plan
- [x] Mon: Mock REST API (search, get, create) with express
- [x] Tue: Tool definitions + agent loop with max-steps guard
- [x] Wed: Input validation on tool args, human confirm for write tools
- [x] Thu: Trace log of each step (tokens, latency, tool calls)
- [x] Fri: Scripted scenarios with mocked model responses
- [x] Sat: README on guardrails and cost control
- [ ] Sun: weekly review in DEVLOG.md
