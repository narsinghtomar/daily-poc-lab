'use strict';

/**
 * Client for any endpoint that speaks the common chat-completions format with tools.
 * `chat` resolves to the assistant message as received, so it can be sent back unchanged,
 * with the finish reason and the token counts the endpoint reports (null when it reports none).
 */
function createHttpModel({ url, name, apiKey, fetchImpl = fetch, timeoutMs = 60_000 }) {
  if (!url) throw new Error('AGENT_MODEL_URL is required');
  if (!name) throw new Error('AGENT_MODEL_NAME is required');

  return {
    async chat({ messages, tools }) {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
        body: JSON.stringify({
          model: name,
          messages,
          tools: tools.map(({ name: toolName, description, parameters }) => ({
            type: 'function',
            function: { name: toolName, description, parameters },
          })),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`Model request failed with status ${res.status}`);

      const body = await res.json();
      const choice = body?.choices?.[0];
      if (!choice?.message) throw new Error('Model response has no message');
      const { prompt_tokens: input = null, completion_tokens: output = null } = body.usage ?? {};
      return { message: choice.message, finishReason: choice.finish_reason, tokens: { input, output } };
    },
  };
}

module.exports = { createHttpModel };
