import { appendFileSync } from 'node:fs';
import { remove, run } from './job.mjs';
import { provision, registration } from './runner.mjs';

const input = name => process.env['INPUT_' + name.toUpperCase()]?.trim();
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => controller.abort(new Error('Job cancelled')));
}
const key = input('api-key');
const state = process.env.GITHUB_STATE;
const output = process.env.GITHUB_OUTPUT;
const minutes = Number(input('timeout-minutes'));
const allow = input('allow');
const mode = input('mode') || 'run';
try {
  if (mode === 'runner') {
    if (process.env.GITHUB_EVENT_NAME?.startsWith('pull_request')) throw new Error('Use a trusted push or manual dispatch');
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) throw new Error('Invalid timeout');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(minutes * 60000)]);
    const github = registration(process.env.GITHUB_REPOSITORY, input('github-token'), signal);
    const runner = await provision({key, github, minutes, allow, signal, save({id,runnerID}) {
      if (id) appendFileSync(state, 'gup=' + id + '\n');
      if (runnerID) appendFileSync(state, 'runner=' + runnerID + '\n');
    }});
    appendFileSync(output, 'gup-id=' + runner.id + '\nrunner-name=' + runner.name + '\n');
    // The test runs in a different job. Its cleanup job now owns this gup.
    appendFileSync(state, 'handoff=true\n');
    console.log('Online:', runner.name);
  } else if (mode === 'cleanup') {
    await remove(key, input('gup-id'));
  } else if (mode === 'run') {
    process.exitCode = await run({
      key, command: input('run'), size: input('size'), minutes, allow,
      workspace: process.env.GITHUB_WORKSPACE, signal: controller.signal, state, output,
    });
  } else {
    throw new Error('Unknown guplet mode');
  }
} catch (e) {
  console.error('guplet:', String(e.message).replace(/[\r\n]+/g, ' ').replaceAll('##[', '# ['));
  process.exitCode = 1;
}
