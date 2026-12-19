// `fitndex mcp`, the Claude Code connector, against the stand-in API: its two tools, progress, the question, refusals.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { standIn, KEY, SET } from './stand-in.mjs';

const BIN = new URL('../bin/fitndex.mjs', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'fitndex-mcp-'));
const MOV = join(dir, 'set.mov');
let api;
before(async () => { api = await standIn(); writeFileSync(MOV, Buffer.concat([Buffer.from('\0\0\0\x14ftypqt  ', 'latin1'), Buffer.alloc(50_000, 1)])); });
after(async () => { await api.close(); rmSync(dir, { recursive: true, force: true }); });

function connector(key = KEY) {
  const p = spawn(process.execPath, [BIN, 'mcp'], { env: { PATH: process.env.PATH, HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'cfg'), FITNDEX_API_URL: api.url, FITNDEX_POLL_MS: '10', ...(key ? { FITNDEX_API_KEY: key } : {}) } });
  const wait = new Map(), notes = []; let id = 0;
  createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); m.id === undefined ? notes.push(m) : wait.get(m.id)(m); });
  const ask = (method, params) => new Promise((r) => { wait.set(++id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const tool = async (name, args, meta) => (await ask('tools/call', { name, arguments: args, _meta: meta })).result;
  const closed = new Promise((r) => p.on('close', r));
  return { ask, tool, notes, end: () => { p.stdin.end(); return closed; } };
}

test('it says who it is and lists its two tools', async () => {
  const c = connector();
  const init = await c.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'fitndex');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  const list = await c.ask('tools/list', {});
  assert.deepEqual(list.result.tools.map((t) => t.name), ['measure_bar_speed', 'choose_lift']);
  assert.ok(!/\bspeeds?\b/i.test(list.result.tools.map((t) => t.description).join(' ')), 'the descriptions say velocity');
  assert.equal((await c.ask('resources/list', {})).error.code, -32601);
  assert.equal(await c.end(), 0, 'it ends when Claude Code closes it');
});

test('measure_bar_speed: each rep\'s velocity, with progress on the way', async () => {
  api.reset();
  const c = connector();
  const r = await c.tool('measure_bar_speed', { video: MOV, lift: 'squat' }, { progressToken: 'p1' });
  assert.equal(r.isError, undefined);
  assert.equal(r.content[0].text, [`squat, 3 reps, plate: default (${SET})`,
    'Rep 1: velocity 0.230 m/s, travel 0.546 m, time 2.369 s', 'Rep 2: velocity 0.208 m/s, travel 0.549 m, time 2.636 s',
    'Rep 3: velocity not measured, travel not measured, time not measured'].join('\n'));
  assert.deepEqual([...new Set(c.notes.map((n) => n.params.message))], ['Sending the video', 'Waiting in line', 'Measuring']);
  await c.end();
});

test('the question goes to Claude, and choose_lift answers it', async () => {
  api.reset('asks');
  const c = connector();
  const r = await c.tool('measure_bar_speed', { video: MOV, lift: 'squat' });
  assert.equal(r.isError, undefined, 'a question is not an error');
  assert.equal(r.content[0].text, `You picked squat. The bar starts on the floor, like a deadlift. Which lift was it? (choices: deadlift, squat; set ${SET})`);
  const a = await c.tool('choose_lift', { set: SET, lift: 'deadlift' });
  assert.match(a.content[0].text, /^deadlift, 1 rep, plate: default .*\nRep 1: velocity 0\.410 m\/s/);
  const again = await c.tool('choose_lift', { set: SET, lift: 'squat' });
  assert.equal(again.isError, true); assert.equal(again.content[0].text, 'This set has no open question about its lift.');
  await c.end();
});

test('a video that can\'t be measured is an error with its tips; no key says how to get one', async () => {
  api.reset('nobar');
  let c = connector();
  const r = await c.tool('measure_bar_speed', { video: MOV, lift: 'squat' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /^No barbell was found .* No credits have been consumed\. Film what a coach/);
  await c.end();
  c = connector('');
  const k = await c.tool('measure_bar_speed', { video: MOV, lift: 'squat' });
  assert.equal(k.isError, true); assert.equal(k.content[0].text, 'There is no API key. Run `fitndex login`, or set FITNDEX_API_KEY.');
  await c.end();
});
