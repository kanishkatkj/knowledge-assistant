/**
 * Does the app sort a library the way a person would? Uses four made-up student libraries.
 *   npm run eval:sorting              used to write the instructions for the AI
 *   npm run eval:sorting -- --second  also used for that, and so was --third
 *   npm run eval:sorting -- --check   only used for checking, so don't change the app to fit it
 */
import { fileURLToPath } from 'node:url';
import { localLlm } from '../src/llm.ts';
import { chooseFor, findSubjects, KINDS, type FileInfo } from '../src/organise.ts';

type Row = [title: string, size: string, excerpt: string, subject: string, kind: string];
const [Q, S, M, O] = KINDS.map((k) => k.name);

const first: Row[] = [
  ['DBMS unit 2', 'note, 60 words', '1NF: no repeating groups. 2NF: no partial dependency. 3NF: no transitive dependency. BCNF: every determinant is a key. Remember: lossless join!', 'Databases', S],
  ['Database System Concepts ch 14', 'PDF, 48 pages', 'Transactions. A transaction is a unit of program execution that accesses and possibly updates various data items. In this chapter we describe the properties that a database must keep.\n...\nConsider two schedules in which the order of the write operations differs. We say that they are conflict equivalent if', 'Databases', M],
  ['dbms end sem 2023', 'PDF, 4 pages', 'Answer any five questions. Q1. (a) Explain the ACID properties with an example. [6] (b) What is a serializable schedule? [4]\n...\nQ4. Write SQL queries for the following schema. [10]', 'Databases', Q],
  ['SQL practice set', 'PDF, 12 pages', '1. Write a query to find the second highest salary. 2. List all customers who have never placed an order. 3. What does GROUP BY do?', 'Databases', Q],
  ['Signals and Systems lecture 5', 'PDF, 30 pages', 'The Fourier transform represents a signal as a sum of sinusoids. We begin by deriving it from the Fourier series and letting the period grow.\n...\nThis explains why a narrow pulse has a wide spectrum. To see this, take', 'Electronics', M],
  ['opamp formulas', 'note, 40 words', 'Inverting gain = -Rf/Rin. Non inverting = 1 + Rf/Rin. Ideal: infinite input impedance, zero output impedance. CMRR = Ad/Acm', 'Electronics', S],
  ['Analog circuits question bank', 'PDF, 22 pages', 'Unit 1. 1. Define slew rate. 2. Draw the small signal model of a BJT. 3. Calculate the gain of the amplifier shown.', 'Electronics', Q],
  ['Japanese N4 grammar', 'note, 80 words', '〜てもいい = may, permission. 〜なければならない = must. 〜たことがある = have done before. Watch the particle: に vs で.', 'Japanese', S],
  ['Genki II Lesson 13', 'PDF, 26 pages', 'Potential verbs. In this lesson we learn to say that someone has the ability to do something. The potential form of ru-verbs is made by replacing\n...\nMary: 漢字が読めますか。 This dialogue shows how the form is used at work.', 'Japanese', M],
  ['kanji test 3', 'PDF, 2 pages', 'Write the reading of each kanji. 1. 病院 2. 図書館 3. 旅行. Choose the correct particle. 11. 学校( )行きます。', 'Japanese', Q],
  ['Deep Learning Book part II', 'PDF, 310 pages', 'Backpropagation computes the gradient of the loss with respect to the weights. We first describe computational graphs and then generalize\n...\nDropout can be thought of as training an ensemble of networks that share parameters.', 'Machine learning', M],
  ['ML cheat sheet', 'note, 70 words', 'Precision = TP/(TP+FP). Recall = TP/(TP+FN). L1 -> sparse, L2 -> small weights. High bias = underfit, high variance = overfit.', 'Machine learning', S],
  ['Machine learning quiz 2', 'PDF, 3 pages', 'Q1. Which of these reduces overfitting? (a) dropout (b) more layers (c) larger learning rate. Q2. True or false: k-means always finds the best clusters.', 'Machine learning', Q],
];

const second: Row[] = [
  ['Unit 4 pathology', 'PDF, 64 pages', 'Inflammation is the response of living tissue to injury. This chapter explains the vascular changes first and then the behaviour of white blood cells.\n...\nChronic inflammation differs in that lymphocytes and macrophages dominate, for reasons we now discuss.', 'Medicine', M],
  ['pharma quick list', 'note, 55 words', 'ACE inhibitors: -pril, cough. ARBs: -sartan. Beta blockers: -olol, avoid in asthma. Loop diuretics: low potassium!', 'Medicine', S],
  ['Anatomy viva questions', 'PDF, 15 pages', '1. Name the branches of the brachial plexus. 2. What passes through the carpal tunnel? 3. Which nerve is injured in wrist drop?', 'Medicine', Q],
  ['heart notes', 'note, 45 words', 'Preload = volume, afterload = pressure. S1 = AV valves close. S2 = semilunar. CO = SV x HR', 'Medicine', S],
  ['Constitutional law reader', 'PDF, 180 pages', 'Judicial review is the power of courts to examine the acts of the legislature. The doctrine grew slowly, and to understand it we must begin with\n...\nThe court held that the basic structure may not be amended. The reasoning deserves a closer look.', 'Law', M],
  ['contracts revision', 'note, 65 words', 'Offer + acceptance + consideration + intention. Minor: void. Misrepresentation: voidable. Key case: Carlill.', 'Law', S],
  ['law of torts past paper', 'PDF, 3 pages', 'Time: 3 hours. Answer all questions in Part A. 1. Distinguish nuisance from trespass. (5 marks) 2. Discuss the rule in Rylands v Fletcher. (15 marks)', 'Law', Q],
  ['Macro week 3', 'PDF, 40 pages', 'Why do prices rise? This lecture looks at the quantity theory of money and then at its critics.\n...\nWhen the central bank raises interest rates, borrowing falls. The mechanism works through three channels, which we take in turn.', 'Economics', M],
  ['elasticity', 'note, 30 words', 'PED = %change Q / %change P. >1 elastic. <1 inelastic. Luxuries elastic, salt inelastic.', 'Economics', S],
  ['Microeconomics MCQ', 'PDF, 9 pages', '1. A price ceiling below equilibrium causes: (a) surplus (b) shortage. 2. Marginal cost cuts average cost at its: (a) maximum (b) minimum', 'Economics', Q],
  ['numericals GDP', 'PDF, 6 pages', 'Q1. Given consumption of 500 and investment of 200, find GDP. Q2. Calculate the GDP deflator for 2020. Q3. Find real GDP.', 'Economics', Q],
  ['hostel packing list', 'note, 25 words', 'Bedsheets, bucket, extension cord, medicines, two locks, ID card photocopies, warm jacket.', 'Personal', O],
  ['electricity bill march', 'PDF, 1 pages', 'Consumer number 4471. Units used 212. Amount payable 1,480. Due date 14 March.', 'Personal', O],
];

const third: Row[] = [
  ['Mechanics chapter 6', 'PDF, 35 pages', 'Work and energy. When a constant force moves a body, we say that the force does work. We shall now see why this idea is so useful.\n...\nThe loss in potential energy equals the gain in kinetic energy, provided there is no friction. Imagine a ball', 'Physics', M],
  ['optics formula sheet', 'note, 50 words', '1/f = 1/v - 1/u. n = sin i / sin r. Fringe width = lambda D / d. Critical angle: sin C = 1/n', 'Physics', S],
  ['JEE physics mock 7', 'PDF, 14 pages', '1. A block slides down a rough incline of angle 30. Its acceleration is (A) 2.5 (B) 5. 2. Two charges are placed 1 m apart. Find the force.', 'Physics', Q],
  ['Organic chem reactions', 'note, 75 words', 'SN1: tertiary, carbocation, racemic. SN2: primary, inversion. Markovnikov: H goes to the C with more H. Aldol needs alpha H.', 'Chemistry', S],
  ['Chemistry textbook part 1', 'PDF, 290 pages', 'Atoms combine because the combination has lower energy. In this unit you will study why some bonds are stronger than others.\n...\nThe periodic trend in ionisation energy can be understood from the nuclear charge. Going across a period', 'Chemistry', M],
  ['mole concept problems', 'PDF, 8 pages', '1. How many moles are there in 36 g of water? 2. Find the empirical formula of a compound with 40% carbon. 3. Calculate the molarity.', 'Chemistry', Q],
  ['World history: the French Revolution', 'PDF, 52 pages', 'By 1789 the French state was close to bankruptcy. To understand how this came about we need to look at the wars of the previous decades.\n...\nHistorians still disagree about whether the Terror was a result of circumstances or of ideas.', 'History', M],
  ['history dates', 'note, 40 words', '1789 Bastille. 1815 Waterloo. 1857 revolt. 1914-18 WW1. 1919 Versailles, Jallianwala Bagh. 1947 independence.', 'History', S],
  ['History board exam 2022', 'PDF, 5 pages', 'Section A. 1. Name the treaty that ended the First World War. [1] Section C. 14. Examine the causes of the revolt of 1857. [8]', 'History', Q],
  ['German A2 Kapitel 4', 'PDF, 18 pages', 'Das Perfekt. We use this tense to talk about the past in conversation. It is formed with haben or sein, and in this chapter we look at how to choose.\n...\nLesen Sie den Text. Anna ist nach Berlin gefahren.', 'German', M],
  ['der die das', 'note, 35 words', '-ung, -heit, -keit = die. -chen, -lein = das. -er (persons) = der. Dative: dem, der, dem, den.', 'German', S],
  ['flat rent agreement', 'PDF, 3 pages', 'This agreement is made between the owner and the tenant. The monthly rent is 14,000, payable by the fifth. The deposit is refundable.', 'Personal', O],
];

const fourth: Row[] = [
  ['Eukaryotic cells', 'PDF, 28 pages', 'The nucleus stores the genetic material of the cell. In this chapter we follow a protein from the gene to the place where it is used.\n...\nMitochondria have their own DNA, which suggests that they were once free-living. Let us look at the evidence.', 'Biology', M],
  ['plant kingdom summary', 'note, 60 words', 'Algae: no true roots. Bryophytes: need water to reproduce. Gymnosperms: naked seeds. Angiosperms: flowers, double fertilisation.', 'Biology', S],
  ['NEET biology 2021 questions', 'PDF, 20 pages', '1. Which hormone lowers blood sugar? (1) insulin (2) glucagon. 2. The powerhouse of the cell is the (1) ribosome (2) mitochondrion.', 'Biology', Q],
  ['Calculus made clear', 'PDF, 200 pages', 'A derivative tells us how fast something changes. We start with a moving car and ask how fast it goes at one moment.\n...\nIntegration undoes differentiation. The proof of this remarkable fact is easier than you might expect.', 'Maths', M],
  ['trig identities', 'note, 45 words', 'sin2x = 2 sinx cosx. cos2x = 1 - 2sin^2 x. 1 + tan^2 = sec^2. Sine rule: a/sinA = b/sinB', 'Maths', S],
  ['probability worksheet', 'PDF, 5 pages', '1. Two dice are thrown. Find the probability that the sum is 9. 2. A bag has 4 red and 6 blue balls. Two are drawn. Find P(both red).', 'Maths', Q],
  ['Linear algebra assignment 3', 'PDF, 2 pages', 'Submit by Friday. 1. Find the eigenvalues of the matrix below. 2. Prove that the null space is a subspace. 3. Diagonalise A.', 'Maths', Q],
  ['Operating Systems: processes', 'PDF, 44 pages', 'A process is a program in execution. The operating system must decide which process runs next, and this chapter compares ways to decide.\n...\nRound robin is fair, but the choice of the time slice matters. If it is too short, then', 'Computing', M],
  ['OS viva points', 'note, 50 words', 'Semaphore: counting or binary. Deadlock: mutual exclusion, hold and wait, no preemption, circular wait. Thrashing = too much paging.', 'Computing', S],
  ['computer networks 100 questions', 'PDF, 17 pages', '1. What are the seven layers of the OSI model? 2. Differentiate between TCP and UDP. 3. What is the use of ARP?', 'Computing', Q],
  ['Understanding Shakespeare: Macbeth', 'PDF, 70 pages', 'Macbeth is a play about ambition. This guide goes through it scene by scene and explains the language.\n...\nLady Macbeth calls on the spirits to unsex her. Critics have read these lines in several ways.', 'English literature', M],
  ['poetry terms', 'note, 40 words', 'Metaphor = says it is. Simile = like/as. Iamb = da-DUM. Sonnet = 14 lines. Enjambment = runs on to the next line.', 'English literature', S],
  ['gym plan', 'note, 30 words', 'Mon chest and triceps. Wed back and biceps. Fri legs. Protein 120 g. Sleep by 11. Rest on Sunday.', 'Personal', O],
  ['bike insurance', 'PDF, 2 pages', 'Policy number 88-2041. Insured vehicle: two wheeler. Valid until 2 August. Premium paid: 1,120.', 'Personal', O],
];

const rows = process.argv.includes('--check') ? fourth : process.argv.includes('--third') ? third : process.argv.includes('--second') ? second : first;
const files: FileInfo[] = rows.map(([title, size, excerpt], i) => ({ id: String(i), title, size, excerpt }));
const llm = localLlm(process.env.LLM_FILE ?? fileURLToPath(new URL('../../data/models/Qwen3-4B-Q4_K_M.gguf', import.meta.url)));
if (!llm) throw new Error('Download the AI model first. See the README.');
await llm.write({ system: 'Say hi.', user: 'hi', maxTokens: 2 });

let started = Date.now();
let right = 0;
for (const [i, file] of files.entries()) {
  const got = (await chooseFor(llm, file, KINDS)) ?? 'Other';
  if (got === rows[i][4]) right++;
  else console.log(`by type: "${file.title}" went to ${got}, not ${rows[i][4]}`);
}
console.log(`by type: ${right} of ${files.length} right, ${((Date.now() - started) / files.length).toFixed(0)} ms per file\n`);

started = Date.now();
const names = await findSubjects(llm, files);
const groups = new Map<string, number[]>();
for (const [i, file] of files.entries()) {
  const name = (await chooseFor(llm, file, names.map((n) => ({ name: n })))) ?? '(none)';
  groups.set(name, [...(groups.get(name) ?? []), i]);
}
// Each real subject is matched with one category, so splitting a subject or mixing two costs points.
const pairs = [...groups].flatMap(([name, ids]) =>
  [...new Set(rows.map((r) => r[3]))].map((subject) => ({ name, subject, n: ids.filter((i) => rows[i][3] === subject).length })));
pairs.sort((a, b) => b.n - a.n);
const used = new Set<string>();
right = 0;
for (const { name, subject, n } of pairs) {
  if (used.has(`c${name}`) || used.has(`s${subject}`)) continue;
  used.add(`c${name}`).add(`s${subject}`);
  right += n;
}
for (const [name, ids] of groups) console.log(`${name}: ${ids.map((i) => rows[i][0]).join(' | ')}`);
console.log(`by subject: ${right} of ${files.length} right, ${((Date.now() - started) / files.length).toFixed(0)} ms per file. Names: ${names.join(', ')}`);
process.exit(0);
