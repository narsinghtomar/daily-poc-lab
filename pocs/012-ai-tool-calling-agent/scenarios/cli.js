'use strict';
const scenarios = require('./scenarios');
const { runScenario } = require('./runner');

async function main() {
  const name = process.argv[2];
  const picked = name ? scenarios.filter((s) => s.name === name) : scenarios;
  if (!picked.length) throw new Error(`No such scenario. Available: ${scenarios.map((s) => s.name).join(', ')}`);

  let failed = 0;
  for (const scenario of picked) {
    console.log(`\n${scenario.name}: ${scenario.shows}`);
    try {
      await runScenario(scenario, { log: console.log });
    } catch (err) {
      failed += 1;
      console.error(`  FAILED   ${err.message}`);
    }
  }
  console.log(`\n${picked.length - failed} of ${picked.length} scenario(s) went as scripted`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
