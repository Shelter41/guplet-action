import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, stream } from './job.mjs';
import config from './config.json' with {type: 'json'};

function setup(t, respond) {
  const workspace = mkdtempSync(join(tmpdir(), 'action-test-'));
  t.after(() => rmSync(workspace, {recursive: true, force: true}));
  const git = (...args) => execFileSync('git', args, {cwd: workspace});
  git('init', '-q');
  writeFileSync(join(workspace, 'app.txt'), 'committed');
  git('add', 'app.txt');
  git('-c', 'user.name=CI', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'test');
  writeFileSync(join(workspace, '.env'), 'untracked secret');
  const calls = [];
  const key = 'fake-runner-key';
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.ok(url.startsWith(config.api));
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer ' + key);
    const path = url.slice(config.api.length);
    calls.push([opts.method, path]);
    return respond(opts.method, path, opts.body, opts.signal);
  });
  const job = {workspace, key, state: join(workspace, 'state'), output: join(workspace, 'out'),
    size: 's', minutes: 5, command: "printf '%s' ok", signal: new AbortController().signal};
  return {job, calls};
}
const id = 'abcde1234567';
const ready = {phase: 'Running', id};

test('runs committed files only, preserves the exit code, and cleans up', async t => {
  const {job, calls} = setup(t, async (method, path, body) => {
    if (!path) {
      assert.deepEqual(JSON.parse(body), {os: 'toolbox', size: 's', ttlSeconds: 300,
        lifetimeSeconds: 300, idleTimeoutSeconds: 0, autoResume: false});
      return Response.json({...ready, phase: 'Provisioning'});
    }
    if (method === 'GET') return Response.json(ready);
    if (method === 'PUT') {
      const files = execFileSync('tar', ['-tzf', '-'], {input: Buffer.from(await body.arrayBuffer())}).toString();
      assert.equal(files, 'app.txt\n');
      return Response.json({bytesWritten: body.size});
    }
    if (method === 'POST') {
      assert.ok(!body.includes(job.key));
      assert.match(JSON.parse(body).cmd, /bash -eo pipefail/);
      return new Response('{"t":"start"}\n{"t":"stdout","d":"done"}\n{"t":"exit","code":7}\n');
    }
    return new Response(null, {status: 204});
  });
  assert.equal(await run(job), 7);
  assert.deepEqual(calls.map(c => c[0]), ['POST','GET','PUT','POST','DELETE']);
  assert.deepEqual(calls.at(-1), ['DELETE','/' + id]);
  assert.equal(readFileSync(job.state, 'utf8'), 'gup=' + id + '\ndeleted=true\n');
  assert.equal(readFileSync(job.output, 'utf8'), 'gup-id=' + id + '\n');
});

for (const scenario of ['failure', 'upload', 'lost stream', 'cancel']) {
  test('cleans up after ' + scenario, async t => {
    const abort = new AbortController();
    const {job, calls} = setup(t, (method, path, body, signal) => {
      if (!path) return Response.json(scenario === 'failure' ? {id, phase:'Failed', message:'no_capacity'} : ready);
      if (method === 'DELETE') {
        assert.equal(signal.aborted, false);
        return new Response(null, {status: 404});
      }
      if (scenario === 'cancel') { abort.abort(); signal.throwIfAborted(); }
      if (scenario === 'upload') return Response.json({error:{code:'denied'}}, {status:403});
      if (method === 'PUT') return Response.json({bytesWritten:body.size});
      return new Response('{"t":"ping"}\n');
    });
    await assert.rejects(run({...job, signal:abort.signal}), /no_capacity|denied|without an exit|aborted/i);
    assert.deepEqual(calls.at(-1), ['DELETE','/' + id]);
  });
}

test('no credentials, bad parameters, or refusal cannot start a job', async t => {
  const {job, calls} = setup(t, () => Response.json({error:{code:'key_budget'}}, {status:402}));
  for (const change of [{key:''},{minutes:0},{minutes:61},{size:'invalid'},{command:''}]) {
    await assert.rejects(run({...job, ...change}));
  }
  assert.equal(calls.length, 0);
  await assert.rejects(run(job), /402 key_budget/);
  assert.equal(calls.length, 1);
});

test('split frames and remote errors', async () => {
  const body = new ReadableStream({start(c) {
    for (const s of ['{"t":"ex','it","code":0}\n']) c.enqueue(new TextEncoder().encode(s));
    c.close();
  }});
  assert.equal(await stream(body), 0);
  await assert.rejects(stream(new Response('{"t":"error","message":"expired"}\n').body), /expired/);
});

test('reassembles a multi-part checkout and runs the submitted script in the extracted tree', async t => {
  const originalSize = config.partBytes;
  config.partBytes = 64;
  t.after(() => { config.partBytes = originalSize; });
  const guest = mkdtempSync(join(tmpdir(), 'guest-'));
  t.after(() => rmSync(guest, {recursive: true, force: true}));
  const {job,calls} = setup(t, async (method,path,body) => {
    if (!path) {
      assert.deepEqual(JSON.parse(body).egress, {allow:['registry.npmjs.org']});
      return Response.json(ready);
    }
    if (method === 'PUT') {
      const file = new URL(config.api + path).searchParams.get('path');
      assert.match(file, /^\/tmp\/guplet-src\.tar\.gz\.\d+$/);
      writeFileSync(file.replace('/tmp/', guest + '/'), Buffer.from(await body.arrayBuffer()));
      return Response.json({bytesWritten:body.size});
    }
    if (method === 'POST') {
      const {cmd} = JSON.parse(body);
      const stdout = execFileSync('/bin/sh', ['-c', cmd.replaceAll('/tmp/', guest + '/')], {
        cwd: guest, env: {PATH: process.env.PATH},
      }).toString();
      assert.equal(stdout, "committed:it's CI");
      return new Response('{"t":"exit","code":0}\n');
    }
    return new Response(null, {status:204});
  });
  const command = `test "$CI" = true
test ! -e .git
test ! -e .env
printf "%s:it's CI" "$(cat app.txt)"`;
  assert.equal(await run({...job,command,allow:'registry.npmjs.org'}),0);
  assert.ok(calls.filter(([m]) => m === 'PUT').length > 1);
});
