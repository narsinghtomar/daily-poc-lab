'use strict';
const seed = require('./seed');

/** In-memory ticket store. Returns copies, so callers cannot change stored data. */
function createTicketStore({ tickets = seed, now = () => new Date() } = {}) {
  const byId = new Map(tickets.map((t) => [t.id, { ...t }]));
  let lastNumber = Math.max(0, ...tickets.map((t) => Number(t.id.slice(2))));

  return {
    /** Newest first. Every word in `q` must appear in the title or description. */
    search({ q = '', status, limit }) {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const matches = [...byId.values()].reverse().filter((t) => {
        const text = `${t.title} ${t.description}`.toLowerCase();
        return (!status || t.status === status) && words.every((w) => text.includes(w));
      });
      return { total: matches.length, items: matches.slice(0, limit).map((t) => ({ ...t })) };
    },

    get(id) {
      const ticket = byId.get(id);
      return ticket ? { ...ticket } : null;
    },

    create({ title, description, priority }) {
      lastNumber += 1;
      const ticket = {
        id: `T-${lastNumber}`,
        title,
        description,
        status: 'open',
        priority,
        createdAt: now().toISOString(),
      };
      byId.set(ticket.id, ticket);
      return { ...ticket };
    },
  };
}

module.exports = { createTicketStore };
