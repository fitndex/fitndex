// The `fitndex` command against the stand-in API: measuring, the upload's tries, the lift question, the key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, statSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { standIn, KEY, SET, QUESTION } from './stand-in.mjs';
import { apiBase } from '../lib/client.mjs';
import { pickLift } from '../lib/format.mjs';

const BIN = new URL('../bin/fitndex.mjs', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'fitndex-test-'));
const MOV = join(dir, 'my set.mov'), MP4 = join(dir, 'bench.mp4'), TXT = join(dir, 'notes.txt'), FAKE = join(dir, 'renamed.mov');
const BYTES = Buffer.concat([Buffer.from('\0\0\0\x14ftypqt  ', 'latin1'), Buffer.alloc(300_000, 7)]);
let api;

before(async () => {
  api = await standIn();
  writeFileSync(MOV, BYTES); writeFileSync(MP4, BYTES); writeFileSync(TXT, 'x'); writeFileSync(FAKE, 'not a video at all');
});
after(async () => { await api.close(); rmSync(dir, { recursive: true, force: true }); });

/** Runs fitndex with a home of its own; key: the key in FITNDEX_API_KEY, or none. */
function run(args, { key = KEY, input = '', home = join(dir, 'home') } = {}) {
  return new Promise((done) => {
    const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), FITNDEX_API_URL: api.url, FITNDEX_POLL_MS: '10', FITNDEX_RETRY_MS: '10', ...(key ? { FITNDEX_API_KEY: key } : {}) };
    const p = spawn(process.execPath, [BIN, ...args], { env });
    let out = '', err = '';
    p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { err += c; });
    p.on('close', (code) => done({ code, out, err }));
    p.stdin.end(input);
  });
}

test('measure: the table, the bytes, and the key only where it belongs', async () => {
  api.reset();
  const r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, [
    'squat, 3 reps, plate: default', '',
    'rep   velocity    travel    time',
    '1     0.23 m/s    0.55 m    2.37 s',
    '2     0.21 m/s    0.55 m    2.64 s',
    '3     –           –         –', ''].join('\n'));
  const [put] = api.uploads();
  assert.equal(put.m, 'PUT'); assert.equal(put.n, BYTES.length);
  assert.equal(put.h['content-type'], 'video/quicktime');
  assert.equal(put.h.authorization, undefined, 'the key never goes to the upload link');
  assert.ok(api.calls().every((c) => c.h.authorization === `Bearer ${KEY}`));
  assert.deepEqual(JSON.parse(api.calls().find((c) => c.u === '/v1/sets').body), { video: 'upl_' + 'a'.repeat(20), lift: 'squat' });
});

test('measure --json gives the API\'s own answer; --plate-mm goes along', async () => {
  api.reset();
  const r = await run(['measure', MP4, '--lift=bench', '--plate-mm', '400', '--json']);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).status, 'done');
  assert.deepEqual(JSON.parse(api.calls().find((c) => c.u === '/v1/sets').body), { video: 'upl_' + 'a'.repeat(20), lift: 'bench', plate_mm: 400 });
  assert.equal(api.uploads()[0].h['content-type'], 'video/mp4');
});

test('a rough view prints its warning and tips', async () => {
  api.reset('rough');
  const r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 0);
  assert.match(r.out, /Treat these numbers as rough\.\n  - Film what a coach or judge would see\.\n  - Clip: the whole set/);
});

test('a video that can\'t be measured: its message and tips, exit 1', async () => {
  api.reset('nobar');
  const r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 1);
  assert.match(r.err, /^No barbell was found .* No credits have been consumed\.\n  - Film what/);
  assert.equal(r.out, '');
});

test('which lift was it, with nobody at the terminal: the question, the choices, the command, exit 3', async () => {
  api.reset('asks');
  const r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 3);
  assert.equal(r.out, [QUESTION.message, '  1  Deadlift (our read)', '  2  Squat (your pick)', `Answer with: fitndex answer ${SET} <deadlift|squat>`, ''].join('\n'));
  const a = await run(['answer', SET, 'deadlift']);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /^deadlift, 1 rep, plate: default\n\nrep {3}velocity {4}travel {4}time\n1 {5}0\.41 m\/s/);
  const again = await run(['answer', SET, 'squat']);
  assert.equal(again.code, 1);
  assert.equal(again.err, 'This set has no open question about its lift.\n');
});

test('a measured set that also asks shows its table first', async () => {
  api.reset('asks2');
  const r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 3);
  assert.match(r.out, /^squat, 3 reps[\s\S]*\n\nYou picked squat\. [\s\S]*Answer with: fitndex answer /);
});

test('the terminal question takes a number, a name, or gives up after three', async () => {
  const ask = async (typed) => { const i = new PassThrough(), o = new PassThrough(); i.end(typed); return pickLift(QUESTION, i, o); };
  assert.equal(await ask('2\n'), 'squat');
  assert.equal(await ask('deadlift\n'), 'deadlift');
  assert.equal(await ask('Squat\n'), 'squat');
  assert.equal(await ask('9\nbench\nmaybe\n'), null);
});

test('the upload is tried again after a break or a 5xx, five tries in all', async () => {
  for (const [puts, want] of [[['break', 'ok'], 2], [[503, 503, 'ok'], 3], [['break', 'dup'], 2]]) {
    api.reset('ok', puts);
    const r = await run(['measure', MOV, '--lift', 'squat']);
    assert.equal(r.code, 0, `${puts}: ${r.err}`);
    assert.equal(api.uploads().length, want, String(puts));
  }
  api.reset('ok', ['break', 'break', 'break', 'break', 'break']);
  let r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 1); assert.equal(r.err, 'The video could not be sent. Check your connection and try again.\n');
  assert.equal(api.uploads().length, 5);
  assert.ok(!api.calls().some((c) => c.u === '/v1/sets'), 'no set is started for a video that never arrived');
});

test('the upload link says no: too big, refused, or "already exists" on the first try', async () => {
  api.reset('ok', [413]);
  let r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 1); assert.match(r.err, /^The video is too big: 0\.3 MB\. Send up to 200 MB\./);
  api.reset('ok', [400]);
  r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.err, 'The video could not be sent (400). Try again.\n');
  api.reset('ok', ['dup']);
  r = await run(['measure', MOV, '--lift', 'squat']);
  assert.equal(r.code, 1, 'a first try can\'t find its own file there');
  assert.equal(api.uploads().length, 1);
});

test('only a real mp4 or mov leaves the computer; bad options never reach the API', async () => {
  for (const [args, said] of [[['measure', TXT, '--lift', 'squat'], 'The video must be an mp4 or mov file.'], [['measure', FAKE, '--lift', 'squat'], 'This file could not be read as an mp4 or mov video.'],
    [['measure', join(dir, 'gone.mov'), '--lift', 'squat'], `There is no file at ${join(dir, 'gone.mov')}`], [['measure', 'https://example.com/a.mov', '--lift', 'squat'], 'The video must be a file on this computer, not a web address.'],
    [['measure', MOV, '--lift', 'squat', '--plate-mm', 'abc'], /^plate_mm must be the height of the biggest plate on the bar, measured in millimetres/]]) {
    api.reset();
    const r = await run(args);
    assert.equal(r.code, 1, String(args));
    said instanceof RegExp ? assert.match(r.err, said) : assert.equal(r.err, said + '\n');
    assert.equal(api.seen.length, 0, `nothing was sent for ${args}`);
  }
});

test('no key, or a key the API doesn\'t know', async () => {
  api.reset();
  let r = await run(['measure', MOV, '--lift', 'squat'], { key: '', home: join(dir, 'nokey') });
  assert.equal(r.code, 1); assert.equal(r.err, 'There is no API key. Run `fitndex login`, or set FITNDEX_API_KEY.\n');
  assert.equal(api.seen.length, 0);
  r = await run(['measure', MOV, '--lift', 'squat'], { key: 'fx_live_' + 'W'.repeat(32) });
  assert.equal(r.code, 1); assert.match(r.err, /^This key is not valid\./);
});

test('login keeps the key in a file only you can read, checks it first, and logout forgets it', async () => {
  const home = join(dir, 'login');
  let r = await run(['login'], { key: '', home, input: 'not-a-key\n' });
  assert.equal(r.code, 1); assert.match(r.err, /^That isn't a FITNDEX API key/);
  r = await run(['login'], { key: '', home, input: 'fx_live_' + 'W'.repeat(32) + '\n' });
  assert.equal(r.code, 1); assert.match(r.err, /doesn't know this key/);
  const f = join(home, '.config', 'fitndex', 'key');
  assert.equal(existsSync(f), false);
  r = await run(['login'], { key: '', home, input: KEY + '\n' });
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(f, 'utf8'), KEY + '\n');
  if (process.platform !== 'win32') {
    assert.equal(statSync(f).mode & 0o777, 0o600);
    assert.equal(statSync(join(f, '..')).mode & 0o777, 0o700);
  }
  api.reset();
  r = await run(['measure', MOV, '--lift', 'squat'], { key: '', home });
  assert.equal(r.code, 0, 'the saved key is used');
  r = await run(['logout'], { key: '', home });
  assert.equal(r.out, 'The saved key is gone from this computer.\n'); assert.equal(existsSync(f), false);
});

test('commands it can\'t read, help and version', async () => {
  assert.equal((await run(['measure', MOV])).code, 2);
  assert.equal((await run(['measure', MOV, '--lift', 'curl'])).code, 2);
  assert.equal((await run(['answer', SET])).code, 2);
  assert.equal((await run(['dance'])).code, 2);
  const h = await run(['help']);
  assert.equal(h.code, 0); assert.match(h.out, /fitndex measure <video> --lift <lift>/);
  assert.equal((await run(['--version'])).out, JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version + '\n');
});

test('only a test on this machine can point it away from api.fitndex.com', () => {
  assert.equal(apiBase({}), 'https://api.fitndex.com');
  assert.equal(apiBase({ FITNDEX_API_URL: 'http://evil.example' }), 'https://api.fitndex.com');
  assert.equal(apiBase({ FITNDEX_API_URL: 'https://127.0.0.1.evil.example:1' }), 'https://api.fitndex.com');
  assert.equal(apiBase({ FITNDEX_API_URL: 'http://127.0.0.1:8080' }), 'http://127.0.0.1:8080');
});
