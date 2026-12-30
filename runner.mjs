import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { client, remove, stream } from './job.mjs';
import runner from './runner.json' with {type:'json'};
import config from './config.json' with {type:'json'};

const script = name => readFileSync(new URL(name, import.meta.url), 'utf8');

// Only a one-job config reaches the VM. Registration is done by the trusted
// caller. Failures after allocation must clean up both remote resources.
export async function provision({key, github, minutes, allow, signal, save = () => {}}) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > config.maxMinutes) throw new Error('Invalid timeout');
  const hosts = [...new Set([...runner.allow, ...(allow || '').split(',').map(s=>s.trim()).filter(Boolean)])];
  const seconds = minutes * 60;
  const api = client(key,signal);
  let gup = await api('POST','',{os:config.image,size:runner.size,ttlSeconds:seconds,lifetimeSeconds:seconds,
    autoResume:false,idleTimeoutSeconds:0,egress:{allow:hosts}});
  const id = gup.id;
  if (!/^[0-9a-f]{12}$/.test(id)) throw new Error('Invalid CI gup ID');
  const path = '/' + id;
  let runnerID;
  try {
    save({id});
    while (gup.phase !== 'Running') {
      if (['Failed','Paused','Stopped','Deleting'].includes(gup.phase)) throw new Error(gup.message || gup.phase);
      await delay(1000,null,{signal});
      gup = await api('GET',path);
    }
    const exec = async (cmd,timeoutSeconds) => {
      const body = await api('POST',path+'/exec',{cmd:'bash -se <<\'GUPLET_END\'\n'+cmd+'\nGUPLET_END', timeoutSeconds});
      if (await stream(body)!==0) throw new Error('GitHub runner setup failed');
    };
    await exec("set -- '"+runner.url+"' '"+runner.sha256+"'\n"+script('install-runner.sh'),180);
    const name = 'guplet-' + id;
    const jit = await github('POST','/generate-jitconfig',{name,runner_group_id:1,labels:[runner.label],work_folder:'_work'});
    if (!Number.isSafeInteger(jit.runner?.id) || jit.runner.id < 1) throw new Error('Invalid runner ID');
    runnerID = jit.runner.id;
    save({runnerID});
    if (!jit.encoded_jit_config) throw new Error('Missing JIT configuration');
    const blob = new Blob([jit.encoded_jit_config]);
    const sent = await api('PUT',path+'/files?path=%2Ftmp%2Fguplet-jit&mode=0600',blob,true);
    if (sent.bytesWritten!==blob.size) throw new Error('Incomplete JIT file');
    await exec(script('start-runner.sh'),30);
    for (let i=0;i<30;i++) {
      const state = await github('GET','/'+runnerID);
      if (state.name === name && state.status === 'online') return {id,runnerID,name};
      await delay(2000,null,{signal});
    }
    throw new Error('GitHub did not report the runner online');
  } catch (err) {
    try { await remove(key,id); } finally { if (runnerID) await github('DELETE','/'+runnerID); }
    throw err;
  }
}

// Limit the repository token to the GitHub runner endpoints. In particular,
// never follow a redirect or include a raw GitHub response in a workflow log.
export function registration(repo, token, signal) {
  if (!token || !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repo) || /\/\.{1,2}$/.test(repo)) {
    throw new Error('Provide a repository and a GitHub runner registration token');
  }
  return async (method, route, data) => {
    const res = await fetch(config.github + '/repos/' + repo + '/actions/runners' + route, {
      method, redirect: 'error', body: JSON.stringify(data),
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      signal: method === 'DELETE' ? AbortSignal.timeout(15000) : signal,
    });
    if (method === 'DELETE' && res.status === 404) return;
    if (!res.ok) throw new Error('GitHub runner registration HTTP ' + res.status + '. Check repository Administration write permission.');
    if (method !== 'DELETE') return res.json();
  };
}
