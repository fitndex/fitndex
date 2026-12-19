// cli.mjs - the `fitndex` command. Exit codes: 0 measured, 1 not measured or an error, 2 a command it can't read,
// 3 the set asks which lift it was and nobody was there to answer.

import { readFileSync } from 'node:fs';
import { client, LIFTS, Said } from './client.mjs';
import { choiceLines, pickLift, refusal, table } from './format.mjs';
import { forgetKey, KEY_FORM, readKey, saveKey } from './key.mjs';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const HELP = `fitndex ${VERSION}: bar velocity from a phone video.

  fitndex login                                   save your API key (from api.fitndex.com/key)
  fitndex measure <video> --lift <lift>           measure one set: squat, bench or deadlift
          --plate-mm <mm>                         only when the biggest plate isn't full size: its height, measured
          --json                                  the API's own answer
  fitndex answer <set> <lift>                     say which lift it was, when a set asks
  fitndex show <set>                              a set as it is now
  fitndex mcp                                     FITNDEX for Claude Code: claude mcp add fitndex -- npx -y fitndex mcp
  fitndex logout                                  forget the saved key

Docs: https://api.fitndex.com/docs`;

/** --name value, --name=value and --flag; the rest in order. */
function parse(args) {
  const opt = {}, rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i], m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (!m) { rest.push(a); continue; }
    if (m[1] === 'json' || m[1] === 'help') opt[m[1]] = true;
    else opt[m[1]] = m[2] ?? args[++i];
  }
  return { opt, rest };
}

export async function main(argv, io = { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr, env: process.env }) {
  const { stdin, stdout, stderr, env } = io;
  const out = (t) => stdout.write(t + '\n'), err = (t) => stderr.write(t + '\n');
  const [cmd, ...more] = argv;
  const { opt, rest } = parse(more);
  const interactive = !!(stdin.isTTY && stdout.isTTY);

  /** Says what a set came to, asks which lift it was when it can, and gives the exit code. */
  async function report(s, api) {
    if (opt.json) { out(JSON.stringify(s, null, 2)); return s.lift_check ? 3 : s.status === 'done' || s.status === 'queued' || s.status === 'running' ? 0 : 1; }
    if (s.lift_check) {
      if (s.status === 'done') out(table(s) + '\n');
      if (interactive) {
        const lift = await pickLift(s.lift_check, stdin, stdout);
        if (lift) return report(await api.answer(s.id, lift), api);
      } else out([s.lift_check.message, ...choiceLines(s.lift_check)].join('\n'));
      out(`Answer with: fitndex answer ${s.id} <${s.lift_check.choices.join('|')}>`);
      return 3;
    }
    if (s.status === 'done') { out(table(s)); return 0; }
    if (s.status === 'queued' || s.status === 'running') { out(`Set ${s.id} is ${s.status}. See it later with: fitndex show ${s.id}`); return 0; }
    err(refusal(s)); return 1;
  }

  try {
    switch (cmd) {
      case 'measure': {
        if (opt.help || rest.length !== 1 || !LIFTS.includes(opt.lift)) { err('Like this: fitndex measure squat.mov --lift squat'); return 2; }
        const plate = opt['plate-mm'] === undefined ? undefined : Number(opt['plate-mm']);
        const api = client({ key: readKey(env), env });
        const s = await api.measure({ video: rest[0], lift: opt.lift, plate_mm: plate }, (t) => stderr.isTTY && err(t + '…'));
        return await report(s, api);
      }
      case 'answer': {
        if (rest.length !== 2 || !LIFTS.includes(rest[1])) { err('Like this: fitndex answer set_... deadlift'); return 2; }
        const api = client({ key: readKey(env), env });
        return await report(await api.answer(rest[0], rest[1]), api);
      }
      case 'show': {
        if (rest.length !== 1) { err('Like this: fitndex show set_...'); return 2; }
        const api = client({ key: readKey(env), env });
        return await report(await api.show(rest[0]), api);
      }
      case 'login': return await login();
      case 'logout': out(forgetKey(env) ? 'The saved key is gone from this computer.' : 'There was no saved key.'); return 0;
      case 'mcp': { const { serve } = await import('./mcp.mjs'); serve({ env, version: VERSION }); return new Promise(() => {}); }
      case '-v': case '--version': case 'version': out(VERSION); return 0;
      case undefined: case 'help': case '-h': case '--help': out(HELP); return 0;
      default: err(`fitndex doesn't know "${cmd}".\n\n${HELP}`); return 2;
    }
  } catch (e) {
    if (e instanceof Said) {
      err(e.message);
      if (e.code === 'still_waiting') return 0;
      return 1;
    }
    err('fitndex hit a problem: ' + (e?.message ?? e)); return 1;
  }

  async function login() {
    const key = interactive ? await hidden('Your API key (it won\'t show as you type): ') : (await whole(stdin)).split(/\r?\n/)[0].trim();
    if (!KEY_FORM.test(key)) { err('That isn\'t a FITNDEX API key: it starts fx_live_. Make one at https://api.fitndex.com/key'); return 1; }
    let checked = true;
    try { await client({ key, env }).show('set_' + '0'.repeat(20)); }
    catch (e) {
      if (e.code === 'bad_key') { err('api.fitndex.com doesn\'t know this key. Copy it again, or make a new one at https://api.fitndex.com/key'); return 1; }
      if (e.code !== 'no_set') checked = false;
    }
    const f = saveKey(key, env);
    out(`Saved${checked ? '' : ' (api.fitndex.com could not be reached to check it, so check it with your first set)'}. ` +
      `fitndex and Claude Code use it from ${f}, a file only you can read.`);
    if (env.FITNDEX_API_KEY) out('FITNDEX_API_KEY is set in this shell, and it wins over the saved key.');
    return 0;
  }

  /** A line typed with nothing shown. */
  function hidden(prompt) {
    return new Promise((done, fail) => {
      stdout.write(prompt);
      let got = '';
      stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
      const on = (chunk) => {
        for (const c of chunk) {
          if (c === '\r' || c === '\n') { end(); stdout.write('\n'); return done(got.trim()); }
          if (c === '\u0003') { end(); stdout.write('\n'); return fail(new Said('Stopped. No key was saved.')); }
          if (c === '\u007f' || c === '\b') got = got.slice(0, -1); else got += c;
        }
      };
      const end = () => { stdin.off('data', on); stdin.setRawMode(false); stdin.pause(); };
      stdin.on('data', on);
    });
  }
}

function whole(stream) {
  return new Promise((done) => { let s = ''; stream.setEncoding('utf8'); stream.on('data', (c) => { s += c; }).on('end', () => done(s)); });
}

