import type { Llm } from './llm.ts';

export interface Asked {
  question: string;
  /** The right answer. */
  answer: string;
}

/** What gets compared by meaning. The answer matters: "How many bits?" can be about anything. */
export const meaningOf = ({ question, answer }: Asked) => `${question} ${answer}`;

/** Questions closer than this are worth asking the AI about. */
export const CLOSE = 0.87;

const SAME_RULES = `Two questions may end up in the same quiz. Decide whether they repeat each other. Reply yes or no.
yes: they ask for the same fact, even in other words. Whoever can answer one can answer the other.
no: they ask for different facts, even if both are about the same subject.`;

export async function repeats(llm: Llm, a: Asked, b: Asked, signal?: AbortSignal): Promise<boolean> {
  const show = (n: number, q: Asked) => `Question ${n}: ${q.question}\nAnswer ${n}: ${q.answer}`;
  const reply = await llm.write({ system: SAME_RULES, user: `${show(1, a)}\n\n${show(2, b)}\n\nyes or no:`, maxTokens: 4, exact: true, signal });
  return /yes/i.test(reply);
}
