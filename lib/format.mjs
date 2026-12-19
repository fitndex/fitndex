// format.mjs - a set in words: the reps as a table, a rough view's warning, and the question about which lift it was.

import { createInterface } from 'node:readline/promises';
import { LIFT_NAME } from './client.mjs';

const num = (x, unit) => (typeof x === 'number' ? `${x.toFixed(2)} ${unit}` : '–');
const pad = (s, n) => s + ' '.repeat(Math.max(1, n - s.length));

/** The plate line: the default, or the height the user measured and sent. */
export const plateWords = (mm) => (mm == null ? 'plate: default' : `plate: ${mm} mm, measured`);

/** The table the README shows: one line about the set, then rep, velocity, travel and time. */
export function table(s) {
  const k = s.reps?.length ?? 0;
  const out = [`${s.lift}, ${k} rep${k === 1 ? '' : 's'}, ${plateWords(s.plate_mm)}`, '', pad('rep', 6) + pad('velocity', 12) + pad('travel', 10) + 'time'];
  (s.reps ?? []).forEach((r, i) => out.push(pad(String(i + 1), 6) + pad(num(r.mean_m_s, 'm/s'), 12) + pad(num(r.travel_m, 'm'), 10) + num(r.time_s, 's')));
  if (s.warning) out.push('', s.warning.message, ...(s.tips ?? []).map((t) => `  - ${t}`));
  return out.join('\n');
}

/** A set that couldn't be measured: its message, then what to film better. */
export function refusal(s) {
  return [s.error?.message ?? 'The set could not be measured.', ...(s.tips ?? []).map((t) => `  - ${t}`)].join('\n');
}

/** The lifts to offer, ours first and theirs last, with what each one is. */
export function choiceLines(q) {
  return q.choices.map((c, i) => `  ${i + 1}  ${LIFT_NAME[c] ?? c}${c === q.we_think ? ' (our read)' : c === q.picked ? ' (your pick)' : ''}`);
}

/** Asks in the terminal which lift it was. Returns the lift, or null after three answers it can't read. */
export async function pickLift(q, input, output) {
  output.write([q.message, ...choiceLines(q)].join('\n') + '\n');
  const rl = createInterface({ input, output, terminal: false });
  try {
    for (let i = 0; i < 3; i++) {
      const a = (await rl.question(`Which lift was it? [1-${q.choices.length}]: `)).trim().toLowerCase();
      const byNumber = q.choices[Number(a) - 1];
      const byName = q.choices.find((c) => c === a || (LIFT_NAME[c] ?? '').toLowerCase() === a);
      if (byNumber || byName) return byNumber ?? byName;
    }
    return null;
  } catch { return null; } finally { rl.close(); }
}
