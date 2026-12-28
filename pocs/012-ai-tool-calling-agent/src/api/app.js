'use strict';
const express = require('express');
const { createTicketStore } = require('./ticketStore');
const { parseSearch, parseNewTicket } = require('./validate');

const sendError = (res, status, code, message, details) =>
  res.status(status).json({ error: { code, message, ...(details && { details }) } });

const sendInvalid = (res, details) =>
  sendError(res, 400, 'invalid_request', 'One or more fields are invalid', details);

function createApp({ store = createTicketStore() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/tickets', (req, res) => {
    const { value, errors } = parseSearch(req.query);
    if (errors.length) return sendInvalid(res, errors);
    res.json(store.search(value));
  });

  app.get('/tickets/:id', (req, res) => {
    const ticket = store.get(req.params.id);
    if (!ticket) return sendError(res, 404, 'not_found', 'No ticket with this id');
    res.json(ticket);
  });

  app.post('/tickets', (req, res) => {
    const { value, errors } = parseNewTicket(req.body);
    if (errors.length) return sendInvalid(res, errors);
    const ticket = store.create(value);
    res.status(201).location(`/tickets/${ticket.id}`).json(ticket);
  });

  app.use((_req, res) => sendError(res, 404, 'route_not_found', 'No such route'));

  // Express only treats a handler with four arguments as an error handler.
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.parse.failed') return sendError(res, 400, 'invalid_json', 'Body is not valid JSON');
    if (err.type === 'entity.too.large') return sendError(res, 413, 'body_too_large', 'Body is larger than 16 KB');
    if (err.status >= 400 && err.status < 500) return sendError(res, err.status, 'bad_request', 'Request could not be read');
    console.error(err);
    sendError(res, 500, 'internal_error', 'Something went wrong');
  });

  return app;
}

module.exports = { createApp };
