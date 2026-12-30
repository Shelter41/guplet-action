import { remove } from './job.mjs';
import { registration } from './runner.mjs';

// Retry an interrupted setup or direct execution. A handed-off runner must
// remain available until the dependent job runs.
const id = process.env.STATE_gup;
if (id && !process.env.STATE_deleted && !process.env.STATE_handoff) {
  try {
    await remove(process.env['INPUT_API-KEY'], id);
  } finally {
    const runner = process.env.STATE_runner;
    if (runner && /^\d+$/.test(runner)) {
      const github = registration(process.env.GITHUB_REPOSITORY, process.env['INPUT_GITHUB-TOKEN']);
      await github('DELETE', '/' + runner);
    }
  }
}
