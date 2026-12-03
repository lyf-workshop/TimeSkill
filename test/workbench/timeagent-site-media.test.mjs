import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createApplication } from '../../src/server/index.mjs';
import { siteManifest } from '../../src/server/timeagent-site.mjs';

test('the published recording supports media discovery, byte-range seeking and complete downloads', async t => {
  const app = createApplication({mode:'demo', file:':memory:', startJobs:false, env:{AGENT_SEED_DEMO:'false'}});
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(() => app.close());
  const base = 'http://127.0.0.1:' + app.server.address().port + '/';
  const video = 'media/timeagent-demo.mp4';
  const manifest = await siteManifest();
  const path = manifest.get(video);
  assert.equal(path,'src/timeagent-web/'+video,'the release manifest should contain the completed recording');
  const original = await readFile(new URL('../../' + path, import.meta.url));
  assert(original.length > 32);
  const head = await fetch(base + video, {method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-type'),'video/mp4');
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  assert.equal(Number(head.headers.get('content-length')), original.length);
  assert.equal((await head.arrayBuffer()).byteLength,0);

  for (const [range, first, last] of [
    ['bytes=0-31',0,31],
    ['bytes=-17',original.length-17,original.length-1],
    ['bytes='+(original.length-19)+'-',original.length-19,original.length-1],
    ['bytes='+ (original.length-3) +'-'+original.length,original.length-3,original.length-1],
  ]) {
    const res = await fetch(base+video,{headers:{Range:range}});
    assert.equal(res.status,206,range);
    assert.equal(res.headers.get('content-range'),`bytes ${first}-${last}/${original.length}`);
    assert.equal(Number(res.headers.get('content-length')),last-first+1);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),original.subarray(first,last+1));
  }
  const beyond = await fetch(base+video,{headers:{Range:'bytes='+original.length+'-'}});
  assert.equal(beyond.status,416);
  assert.equal(beyond.headers.get('content-range'),'bytes */'+original.length);
  assert.equal((await beyond.arrayBuffer()).byteLength,0);
  const full = await fetch(base+video);
  assert.equal(full.status,200);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()),original);

  for (const [url,type] of [
    ['media/timeagent-demo-poster.jpg','image/jpeg'],
    ['media/timeagent-demo.zh.vtt','text/vtt'],
    ['guide/recording.md','text/plain'],
  ]) {
    const response = await fetch(base+url);
    assert.equal(response.status,200,url);
    assert.equal(response.headers.get('content-type').split(';')[0],type,url);
    const expected = await readFile(new URL('../../'+manifest.get(url),import.meta.url));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected,url);
  }
});
