import type { Llm } from './llm.ts';

/** What the sorter knows about a file. */
export interface FileInfo {
  id: string;
  title: string;
  /** A few pieces from different places in the file. */
  excerpt: string;
  /** Like "PDF, 240 pages" or "note, 90 words". */
  size: string;
  /** Like "Biology: cell division", once the model has worked it out. */
  topic?: string;
}

export interface Choice {
  name: string;
  /** Helps the model understand the name. */
  about?: string;
}

export const KINDS: Choice[] = [
  { name: 'Question banks', about: 'mostly questions, exercises, quizzes or old exam papers' },
  { name: 'Short notes', about: 'brief notes, summaries, formulas or lists of key points, made for quick revision' },
  { name: 'Study material', about: 'textbooks, chapters, articles and lectures that explain things in full' },
  { name: 'Other', about: 'not for studying, such as plans, letters, receipts or personal notes' },
];

const MAX_SUBJECTS = 8;

const describe = (f: FileInfo) => `Title: ${f.title}\n${f.topic ? `Topic: ${f.topic}\n` : ''}Size: ${f.size}\nPieces of the text:\n${f.excerpt || '(not available)'}`;

/** Which of the choices fits this file? Gives undefined when none does. */
export async function chooseFor(llm: Llm, file: FileInfo, choices: Choice[], signal?: AbortSignal): Promise<string | undefined> {
  const list = choices.map((c) => `- ${c.name}${c.about ? `: ${c.about}` : ''}`).join('\n');
  // It answers with the name. When asked for a number, it put history books under "1. Physics".
  const reply = await llm.write({
    system: `You sort files into categories. Reply with only the name of the category that fits the file best, or "none" if none fits.\n\nCategories:\n${list}`,
    user: `${describe(file)}\n\nCategory:`,
    maxTokens: 24,
    exact: true,
    signal,
  });
  const said = reply.toLowerCase();
  // The longest match, so that "Maths 2" is not taken for "Maths".
  return choices.map((c) => c.name).filter((name) => said.includes(name.toLowerCase())).sort((a, b) => b.length - a.length)[0];
}

/**
 * Makes up subject names for a library. The model first names the topic of each file, and then
 * merges those into a few subjects. Asking file by file gives ten names for the same subject.
 * Also fills in the `topic` of each file, which helps when choosing its category.
 */
export async function findSubjects(llm: Llm, files: FileInfo[], signal?: AbortSignal, onFile = () => {}): Promise<string[]> {
  for (const file of files) {
    const reply = await llm.write({
      system: 'Say what a file is about. Reply with its subject, named like a course, and its topic on one line. Examples: "Biology: cell division", "Cooking: bread". No other words.',
      user: describe(file),
      maxTokens: 24,
      exact: true,
      signal,
    });
    file.topic = reply.trim().split('\n')[0].slice(0, 80);
    onFile();
  }
  // Without a limit, the model hands back nearly every topic as a folder of its own.
  const limit = Math.min(MAX_SUBJECTS, Math.max(Math.min(files.length, 3), Math.ceil(files.length / 2.5)));
  const subjects = [...new Set(files.map((f) => f.topic!.split(':')[0].trim()))].slice(0, 150);
  const reply = await llm.write({
    system: `Merge a list of subjects into at most ${limit} broader ones, so that related subjects become one.
Every subject on the list must fit one of the new names. Don't add names for anything that is not on the list.
Reply with the new names only, one per line, 1 to 3 words each.
For example, the list "Sonnets, Violin, English grammar, Music theory" becomes "English" and "Music".`,
    user: subjects.join('\n'),
    maxTokens: 80,
    exact: true,
    signal,
  });
  const names = new Map<string, string>();
  for (const line of reply.split('\n')) {
    const name = cleanName(line);
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()].slice(0, MAX_SUBJECTS);
}

/** Models like to add numbers, bullets and quotes. */
const cleanName = (line: string) => line.replace(/^[\s\d.)*•"'-]+/, '').replace(/["'*:.\s]+$/, '').slice(0, 60).trim();
