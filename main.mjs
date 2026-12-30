import { run } from './job.mjs';

const input = name => process.env['INPUT_' + name.toUpperCase()]?.trim();
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => controller.abort(new Error('Job cancelled')));
}
try {
  process.exitCode = await run({
    key: input('api-key'), command: input('run'), size: input('size'),
    minutes: Number(input('timeout-minutes')), allow: input('allow'),
    workspace: process.env.GITHUB_WORKSPACE, signal: controller.signal,
    state: process.env.GITHUB_STATE, output: process.env.GITHUB_OUTPUT,
  });
} catch (e) {
  // Diagnostics can contain guest text. Keep runner commands out of errors too.
  console.error('guplet:', String(e.message).replace(/[\r\n]+/g, ' ').replaceAll('##[', '# ['));
  process.exitCode = 1;
}
