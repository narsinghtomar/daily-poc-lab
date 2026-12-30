'use strict';
const readline = require('node:readline');

/**
 * The arguments come from the model, which may be repeating text from a ticket. Control and invisible
 * characters are escaped, so they cannot hide or rewrite part of what the user is approving.
 */
const printable = (value) =>
  JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);

/**
 * Asks in the terminal before a write. Only "y" or "yes" approves it.
 * Without a terminal nobody can answer, so the write is refused.
 * Rejects when the user leaves the question (Ctrl-C or Ctrl-D), which ends the run.
 */
function createTerminalConfirm({ input = process.stdin, output = process.stderr } = {}) {
  return async ({ name, args }) => {
    if (!input.isTTY || !output.isTTY) {
      output.write(`Refused ${name}: approval needs a terminal\n`);
      return false;
    }
    const fields = Object.entries(args).map(([key, value]) => `  ${key}: ${printable(value)}\n`);
    output.write(`\nThe agent wants to run ${name}:\n${fields.join('')}`);

    const rl = readline.createInterface({ input, output });
    try {
      const answer = await new Promise((resolve, reject) => {
        rl.once('close', () => reject(new Error(`Cancelled: ${name} was not run`)));
        rl.question('Allow this? [y/N] ', resolve);
      });
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  };
}

module.exports = { createTerminalConfirm };
