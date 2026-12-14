import { createHash } from 'node:crypto';

const LINE = /^- \[([a-z0-9-]+)\] (.+)$/;
// A bullet may carry a block (for example a code sample): the lines right after it that start with two spaces belong to it.
// A blank line ends the block, so a block must not contain blank lines.
const CONTINUATION = /^ {2}/;

export function parseSkill(source: string): { header: string[]; lines: SkillLineWithIndex[] } {
  const header: string[] = [];
  const lines: SkillLineWithIndex[] = [];
  let current: SkillLineWithIndex | undefined;
  source.split('\n').forEach((raw, index) => {
    const m = LINE.exec(raw);
    if (m) {
      current = { id: m[1]!, text: m[2]!, index };
      lines.push(current);
    } else if (current && CONTINUATION.test(raw)) {
      current.text += `\n${raw.slice(2)}`;
    } else {
      current = undefined;
      header.push(raw);
    }
  });
  return { header, lines };
}

export interface SkillLineWithIndex {
  id: string;
  text: string;
  index: number;
}

export function renderSkill(source: string, omit?: string): string {
  const out: string[] = [];
  let skipping = false;
  for (const raw of source.split('\n')) {
    const m = LINE.exec(raw);
    if (m) {
      skipping = omit !== undefined && omit.split(',').includes(m[1]!);
      if (!skipping) out.push(`- ${m[2]}`);
    } else if (CONTINUATION.test(raw)) {
      if (!skipping) out.push(raw);
    } else {
      skipping = false;
      out.push(raw);
    }
  }
  return out.join('\n');
}

export function annotate(clean: string, ids: Record<string, string>): string {
  const byText = new Map(Object.entries(ids).map(([id, text]) => [text, id]));
  const seen = new Set<string>();
  const lines = clean.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^- (.+)$/.exec(lines[i]!);
    if (!m) {
      out.push(lines[i]!);
      continue;
    }
    let text = m[1]!;
    const block: string[] = [];
    while (i + 1 < lines.length && CONTINUATION.test(lines[i + 1]!)) {
      block.push(lines[i + 1]!);
      text += `\n${lines[i + 1]!.slice(2)}`;
      i++;
    }
    const id = byText.get(text);
    if (!id) throw new Error(`no id for skill line: ${m[1]}`);
    seen.add(id);
    out.push(`- [${id}] ${m[1]}`, ...block);
  }
  for (const id of Object.keys(ids)) if (!seen.has(id)) throw new Error(`id ${id} not found in skill`);
  return out.join('\n');
}

export const hashSkill = (source: string) => createHash('sha256').update(source).digest('hex').slice(0, 12);
