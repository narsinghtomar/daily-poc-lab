'use strict';

/** Calls the ticket API. Always resolves to a plain object the model can read; failures become `{ error }`. */
function createApiCaller({ baseUrl, fetchImpl, timeoutMs }) {
  return async (method, path, body) => {
    try {
      const res = await fetchImpl(new URL(path, baseUrl), {
        method,
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      // API errors already have the shape { error: { code, message, details } }.
      return await res.json();
    } catch {
      // A write may have gone through before the connection failed, so do not invite a blind retry.
      const message = method === 'GET'
        ? 'The ticket API did not give a usable reply'
        : 'The ticket API did not give a usable reply. The change may or may not have been saved: search before trying again';
      return { error: { code: 'api_unavailable', message } };
    }
  };
}

/**
 * The tools the agent can use. `name`, `description` and `parameters` (JSON Schema)
 * go to the model; `readOnly` and `run` stay here. The loop checks the arguments against
 * the schema and asks the user before it runs a tool that is not `readOnly`.
 */
function createTools({ baseUrl, fetchImpl = fetch, timeoutMs = 5000 }) {
  const callApi = createApiCaller({ baseUrl, fetchImpl, timeoutMs });

  return [
    {
      name: 'search_tickets',
      readOnly: true,
      description:
        'Search support tickets, newest first. Returns { total, items }. If total is larger than the number of items, narrow the search or raise the limit.',
      parameters: {
        type: 'object',
        properties: {
          q: {
            type: 'string',
            maxLength: 200,
            description: 'Words to look for in the title and description. Every word must appear, so use one or two keywords.',
          },
          status: { type: 'string', enum: ['open', 'closed'], description: 'Leave out to search both.' },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'How many tickets to return. Default 5.' },
        },
        additionalProperties: false,
      },
      run: (args) => callApi('GET', `/tickets?${new URLSearchParams(args)}`),
    },
    {
      name: 'get_ticket',
      readOnly: true,
      description: 'Get one ticket by its id. Use it when the id is known; otherwise search first.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', pattern: '^T-\\d+$', description: 'Ticket id, for example T-12.' } },
        required: ['id'],
        additionalProperties: false,
      },
      run: ({ id }) => callApi('GET', `/tickets/${encodeURIComponent(id)}`),
    },
    {
      name: 'create_ticket',
      readOnly: false,
      description:
        'Create a new open ticket. This changes data: use it only when the user asks for a new ticket, and search for an existing one first.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', pattern: '\\S', maxLength: 120, description: 'One line that says what is wrong.' },
          description: { type: 'string', maxLength: 2000, description: 'Details the user gave. Do not make any up.' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Default medium.' },
        },
        required: ['title'],
        additionalProperties: false,
      },
      run: (args) => callApi('POST', '/tickets', args),
    },
  ];
}

module.exports = { createTools };
