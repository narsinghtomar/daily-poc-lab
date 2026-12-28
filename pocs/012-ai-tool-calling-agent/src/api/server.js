'use strict';
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 4012;
// The API has no auth, so it only listens on this machine.
const host = '127.0.0.1';

const server = createApp().listen(port, host, (err) => {
  if (err) {
    console.error(`Could not start: ${err.message}`);
    process.exit(1);
  }
  console.log(`Ticket API on http://${host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
