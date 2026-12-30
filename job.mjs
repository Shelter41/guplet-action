import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdtempSync, openAsBlob, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import config from './config.json' with { type: 'json' };

const validID = id => /^[0-9a-f]{12}$/.test(id);
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
const archive = '/tmp/guplet-src.tar.gz';

export function client(key, signal) {
  if (!key) throw new Error('Missing API key. Configure the repository secret before running CI.');
  return async (method, path, data, binary = false) => {
    const headers = {Authorization: 'Bearer ' + key};
    if (data) headers['Content-Type'] = binary ? 'application/octet-stream' : 'application/json';
    const res = await fetch(config.api + path, {
      method, headers, redirect: 'error', signal, body: binary ? data : JSON.stringify(data),
    });
    if (method === 'DELETE' && res.status === 404) return;
    if (!res.ok) {
      const {error} = await res.json().catch(() => ({}));
      throw new Error(`HTTP ${res.status} ${error?.code || ''} ${error?.message || res.statusText}`);
    }
    if (method === 'DELETE') return;
    return path.endsWith('/exec') ? res.body : res.json();
  };
}

export async function remove(key, id) {
  if (!validID(id)) throw new Error('Invalid gup ID');
  await client(key, AbortSignal.timeout(15000))('DELETE', '/' + id);
  console.log('Requested cleanup of gup', id);
}

// Use the same raw file endpoint for each bounded chunk. Reassemble in the
// guest so the key never needs permission to download or list team files.
async function upload(api, path, source) {
  const parts = [];
  for (let i = 0; i < source.size; i += config.partBytes) {
    const name = archive + '.' + parts.length;
    const part = source.slice(i, i + config.partBytes);
    const result = await api('PUT', path + '/files?path=' + encodeURIComponent(name), part, true);
    if (result.bytesWritten !== part.size) throw new Error('Incomplete checkout upload');
    parts.push(name);
  }
  return parts.join(' ');
}

export async function stream(body) {
  // Guest output is untrusted. Do not let it issue runner workflow commands.
  const marker = randomUUID();
  console.log('::stop-commands::' + marker);
  try {
    let pending = '';
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const frame = JSON.parse(line);
        switch (frame.t) {
          case 'stdout': process.stdout.write(frame.d); break;
          case 'stderr': process.stderr.write(frame.d); break;
          case 'error': throw new Error(frame.message || 'Command failed');
          case 'exit':
            if (!Number.isInteger(frame.code) || frame.code < 0 || frame.code > 255) throw new Error('Invalid exit status');
            return frame.code;
        }
      }
    }
    throw new Error('Command stream ended without an exit status');
  } finally {
    console.log('\n::' + marker + '::');
  }
}

export async function run({key, command, size, minutes, allow, workspace, signal, state, output}) {
  if (!command || !config.sizes.includes(size)) throw new Error('Provide a command and a valid gup size');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > config.maxMinutes) throw new Error('Invalid timeout');
  const hosts = (allow || '').split(',').map(s => s.trim()).filter(Boolean);
  const tmp = mkdtempSync(join(tmpdir(), 'guplet-'));
  let id;
  try {
    const file = join(tmp, 'checkout.tar.gz');
    // Only the committed tree. Never package .git, checkout credentials, or
    // untracked runner files, and never run a checkout script on the host.
    execFileSync('git', ['archive', '--format=tar.gz', '--output=' + file, 'HEAD'], {
      cwd: workspace, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    });
    const source = await openAsBlob(file);
    const seconds = minutes * 60;
    const deadline = Date.now() + seconds * 1000;
    const stop = AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]);
    const api = client(key, stop);
    let gup = await api('POST', '', {
      os: config.image, size, ttlSeconds: seconds, lifetimeSeconds: seconds,
      autoResume: false, idleTimeoutSeconds: 0, ...(hosts.length && {egress: {allow: hosts}}),
    });
    if (!validID(gup.id)) throw new Error('Missing or invalid gup ID');
    id = gup.id;
    appendFileSync(state, 'gup=' + id + '\n');
    appendFileSync(output, 'gup-id=' + id + '\n');
    console.log('Created gup', id);
    const path = '/' + id;
    while (gup.phase !== 'Running') {
      if (['Failed', 'Stopped', 'Paused', 'Deleting'].includes(gup.phase)) throw new Error(gup.message || gup.phase);
      await delay(1000, null, {signal: stop});
      gup = await api('GET', path);
    }
    console.log('Uploading committed files');
    const files = await upload(api, path, source);
    const cmd = 'set -eu; mkdir -p /tmp/guplet-work; cd /tmp/guplet-work; cat ' + files +
      ' | tar -xzf -; rm -f ' + files + '; export CI=true; exec bash -eo pipefail -c ' + quote(command);
    const body = await api('POST', path + '/exec', {cmd, timeoutSeconds: Math.max(1, Math.floor((deadline - Date.now()) / 1000))});
    return await stream(body);
  } finally {
    rmSync(tmp, {recursive: true, force: true});
    if (id) {
      await remove(key, id);
      appendFileSync(state, 'deleted=true\n');
    }
  }
}
