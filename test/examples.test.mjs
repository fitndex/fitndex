// The three examples (curl, Node, Python) against the stand-in API, and what goes into the npm package.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { standIn, KEY, SET } from './stand-in.mjs';

const run = promisify(execFile);
const HERE = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'fitndex-ex-'));
const MOV = join(dir, 'set.mov');
const BYTES = Buffer.concat([Buffer.from('\0\0\0\x14ftypqt  ', 'latin1'), Buffer.alloc(40_000, 3)]);
let api;
before(async () => { api = await standIn(); writeFileSync(MOV, BYTES); });
after(async () => { await api.close(); rmSync(dir, { recursive: true, force: true }); });
const env = () => ({ PATH: process.env.PATH, FITNDEX_API_URL: api.url, FITNDEX_API_KEY: KEY, FITNDEX_POLL_MS: '10', FITNDEX_POLL_S: '0.01', FITNDEX_RETRY_MS: '10', FITNDEX_RETRY_S: '0.01' });

for (const [name, cmd, args] of [['Node', process.execPath, ['examples/measure.mjs']], ['Python', 'python3', ['-I', 'examples/measure.py']]]) {
  test(`${name} example: the velocity of each rep, the tries, and the question`, async () => {
    api.reset('ok', ['break', 'ok']);
    let r = await run(cmd, [...args, MOV, 'squat'], { cwd: HERE, env: env() });
    assert.equal(r.stdout, 'rep 1: 0.23 m/s\nrep 2: 0.208 m/s\nrep 3: – m/s\n');
    assert.equal(api.uploads().length, 2);
    assert.equal(api.uploads()[1].n, BYTES.length);
    api.reset('asks');
    r = await run(cmd, [...args, MOV, 'squat'], { cwd: HERE, env: env() });
    assert.match(r.stdout, new RegExp(`Which lift was it\\? \\(deadlift or squat\\)\\nAnswer: POST ${api.url}/v1/sets/${SET}/lift \\{"lift": "deadlift"\\}\\n$`));
  });
}

test('curl example: the set as JSON', async () => {
  api.reset();
  const r = await run('bash', ['examples/curl.sh', MOV, 'squat'], { cwd: HERE, env: env() });
  const s = JSON.parse(r.stdout);
  assert.equal(s.status, 'done'); assert.equal(s.reps.length, 3);
  assert.equal(api.uploads()[0].n, BYTES.length); assert.equal(api.uploads()[0].h.authorization, undefined);
  assert.equal(api.uploads()[0].h['content-type'], 'video/quicktime');
});

test('the npm package holds the tool, the examples, the README and the license, and no key or home folder', async () => {
  const { stdout } = await run('npm', ['pack', '--dry-run', '--json'], { cwd: HERE, env: { ...process.env, npm_config_loglevel: 'silent' } });
  const files = JSON.parse(stdout)[0].files.map((f) => f.path).sort();
  assert.deepEqual(files, ['LICENSE', 'README.md', 'bin/fitndex.mjs', 'examples/curl.sh', 'examples/measure.mjs', 'examples/measure.py',
    'lib/cli.mjs', 'lib/client.mjs', 'lib/format.mjs', 'lib/key.mjs', 'lib/mcp.mjs', 'package.json']);
  for (const f of files) {
    const t = readFileSync(join(HERE, f), 'utf8');
    for (const bad of [/fx_live_[A-Za-z0-9]{32}/, /sk_(live|test)_|rk_(live|test)_|whsec_|eyJhbGci/, /\/Users\/|\/home\/|[A-Z]:\\/]) {
      assert.ok(!bad.test(t), `${f} has ${bad}`);
    }
  }
  const readme = readFileSync(join(HERE, 'README.md'), 'utf8');
  assert.ok(!/\bspeeds?\b/i.test(readme), 'the README says velocity');
});
