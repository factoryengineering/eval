// Checks that .devin/skills/<skill>/SKILL.md and <skill>/evals/skill-lines.json carry the same rule text (the sidecar is the source the evals annotate with)
// and prints the shipped hash. Needs `npx tsc` first. Exit code 1 on a mismatch.
// Usage: node scripts/check-skill-sync.mjs <skill>   (for example idempotent-writes)
import fs from 'fs';
import { annotate, hashSkill, parseSkill } from '../dist/src/skill.js';

const skill = process.argv[2];
if (!skill) throw new Error('usage: check-skill-sync.mjs <skill>');
const source = fs.readFileSync(`.devin/skills/${skill}/SKILL.md`, 'utf8');
const ids = JSON.parse(fs.readFileSync(`${skill}/evals/skill-lines.json`, 'utf8'));
let problems = 0;
try {
  const annotated = parseSkill(annotate(source, ids));
  for (const l of annotated.lines) if (ids[l.id] !== l.text) { console.log(`differs: ${l.id}`); problems++; }
} catch (e) {
  console.log(e.message.slice(0, 300));
  const byText = new Set(Object.values(ids));
  const bullets = source.split('\n').filter((l) => l.startsWith('- '));
  console.log(`SKILL.md has ${bullets.length} bullets, the sidecar ${byText.size} lines`);
  problems++;
}
console.log(`${skill}: shipped hash ${hashSkill(source)}${problems ? `, ${problems} problem(s): the two copies disagree` : ', in sync'}`);
process.exit(problems ? 1 : 0);
