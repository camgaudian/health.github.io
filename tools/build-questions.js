// Usage: node tools/build-questions.js <input.md> <output.js>
const fs = require('fs');
const [, , inPath, outPath] = process.argv;
const lines = fs.readFileSync(inPath, 'utf8').split(/\r?\n/);

const stripNote = s => s.replace(/\s*\*\((?:[^)]*)\)\*\s*/g, ' ').trim();
const clean = s => stripNote(s).replace(/\*\*/g, '').replace(/\*/g, '').replace(/✅/g, '').trim();

const qs = [];
let cur = null;
for (const raw of lines) {
  const line = raw.trim();
  const h = line.match(/^\*\*Question (\d+)\*\*/);
  if (h) { cur = { n: +h[1], prompt: [], choices: [], answer: -1 }; qs.push(cur); continue; }
  if (!cur || !line || line === '---') continue;
  if (line.startsWith('- ')) {
    const text = line.slice(2);
    if (text.includes('✅')) cur.answer = cur.choices.length;
    cur.choices.push(clean(text));
  } else if (cur.choices.length === 0) {
    cur.prompt.push(line);
  }
}

const out = [];
for (const q of qs) {
  if (q.n === 47) continue; // exact duplicate of Q30
  let prompt = clean(q.prompt.join(' '));
  if (q.n === 2) prompt = 'Which of the following statements about warm-ups is FALSE?';
  if (q.answer < 0 || q.choices.length < 2) throw new Error('Bad question ' + q.n);
  const tf = q.choices.length === 2 && q.choices[0] === 'True' && q.choices[1] === 'False';
  const fixed = tf || q.choices.some(c => /^(all|none) of these\.?$/i.test(c));
  out.push({ id: q.n, type: tf ? 'tf' : 'mc', prompt, choices: q.choices, answer: q.answer, ...(fixed ? { fixedOrder: true } : {}) });
}

fs.writeFileSync(outPath,
  '// Generated from health_and_wellness_quiz_flashcards.md. Q47 removed (duplicate of Q30).\n' +
  'window.QUESTIONS = ' + JSON.stringify(out, null, 1) + ';\n');
console.log(out.length, 'questions;', out.filter(q => q.type === 'tf').length, 'true/false;', out.filter(q => q.fixedOrder && q.type === 'mc').length, 'fixed-order MC');
