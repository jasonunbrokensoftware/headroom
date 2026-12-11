import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {replayGrid} from './grid-ledger.mjs';
import {scenario} from './scenario.mjs';
import {forecastUsage} from '../../src/Headroom/wwwroot/usage-history.js';
import {recommendUsage} from '../../src/Headroom/wwwroot/usage-priority.js';

// These are feasible lower bounds, not assertions of a globally optimal schedule.
// No expensive oracle run or generated .test-data files are needed to reproduce them.
const witnesses = JSON.parse(await readFile(new URL('./witnesses.json', import.meta.url), 'utf8'));
let passed = 0, failed = 0;
for (const witness of witnesses) {
  replayGrid(witness.input, {path: witness.referencePath, end: witness.referenceDays * 4});
  const {accounts, histories, now} = scenario(witness.input);
  const forecast = forecastUsage(accounts, histories, now);
  const recommendation = recommendUsage(accounts, now, forecast.rate, forecast);
  assert.ok(Math.abs(forecast.rate - 1) < 1e-9, 'one allowance per day');
  assert.equal(recommendation.next?.id, forecast.first?.id, 'shared first account');
  assert.equal(recommendation.next?.action, forecast.first?.action, 'shared first action');
  try {
    assert.ok(forecast.days + 1e-6 >= witness.referenceDays,
      `forecast ${forecast.days} days; independently feasible ${witness.referenceDays}; limited=${forecast.limitedSearch}`);
    passed++; console.log(`PASS Q${witness.case} meets the independently feasible lower bound`);
  } catch (error) {
    failed++; console.log(`FAIL Q${witness.case} ${error.message}`);
  }
}
console.log(JSON.stringify({passed, failed}));
process.exitCode = failed ? 1 : 0;
