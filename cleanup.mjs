import { remove } from './job.mjs';

// The runner starts post even when main was killed before reaching finally.
const id = process.env.STATE_gup;
if (id && !process.env.STATE_deleted) {
  await remove(process.env['INPUT_API-KEY'], id);
}
