import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { startComparer } from './compare.ts';
import { migrate, openDb } from './db.ts';
import { localEmbedder } from './embed.ts';
import { localHandwriting } from './handwriting.ts';
import { prepareSamples, removeOldDemos } from './demo.ts';
import { logError } from './log.ts';
import { smtpMailer, terminalMailer } from './mail.ts';
import { startIndexer } from './indexer.ts';
import { localLlm } from './llm.ts';
import { diskStorage, s3Storage } from './storage.ts';
import { takeTurns } from './turns.ts';

const env = process.env;
const production = env.NODE_ENV === 'production';
const root = fileURLToPath(new URL('../../', import.meta.url));

function required(name: string) {
  const value = env[name];
  if (!value) throw new Error(`Set the ${name} environment variable.`);
  return value;
}

// Hosting services usually wipe local files on each deploy, so production must not use them.
const db = await openDb(production ? required('DATABASE_URL') : env.DATABASE_URL, `${root}data/db`);
const storage =
  production || env.S3_BUCKET
    ? s3Storage({
        bucket: required('S3_BUCKET'),
        region: required('S3_REGION'),
        endpoint: env.S3_ENDPOINT,
        accessKeyId: required('S3_ACCESS_KEY_ID'),
        secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
      })
    : diskStorage(`${root}data/files`);

await migrate(db);
const demo = env.DEMO !== 'off';
if (demo) await prepareSamples(db, storage, `${root}server/samples`);
// Hourly, so a demo is gone within a day even when nobody else starts one. This also retries failed deletions.
const tidyUp = () => removeOldDemos(db, storage).catch((err) => logError('Old demos could not be deleted:', err));
await tidyUp();
const tidying = setInterval(tidyUp, 60 * 60 * 1000);

const mailer = env.SMTP_URL ? smtpMailer(env.SMTP_URL, required('MAIL_FROM')) : production ? undefined : terminalMailer;
if (!mailer) console.log('No email service is set, so forgotten passwords cannot be replaced. See the README.');
const storageMb = Number(env.STORAGE_LIMIT_MB ?? (production ? 500 : 0)); // your own computer has no limit
const modelDir = env.MODEL_DIR ?? `${root}data/models`;
const embedder = localEmbedder(modelDir);
const llm = localLlm(env.LLM_FILE ?? `${root}data/models/Qwen3-4B-Q4_K_M.gguf`);
if (!llm) console.log('No AI model found, so asking questions is off. See the README.');
const handwriting = localHandwriting(modelDir);
const turns = llm && handwriting && takeTurns(llm, handwriting);
const comparer = llm && startComparer(db, embedder, turns?.llm ?? llm);
const indexer = await startIndexer(db, storage, embedder, undefined, comparer?.wake, turns?.open ?? handwriting);
// Hosts set PORT. Locally it may belong to the web server, so the API ignores it there.
const port = Number(production ? required('PORT') : (env.API_PORT ?? 3001));
const server = createApp({ db, storage, embedder, indexer, llm, askLimit: Number(env.ASK_DAILY_LIMIT ?? 200), production,
  demo, mailer, appUrl: (production ? required('APP_URL') : (env.APP_URL ?? 'http://localhost:5173')).replace(/\/$/, ''), storageLimit: storageMb > 0 ? storageMb * 1024 * 1024 : undefined,
  webDir: `${root}web/dist` }).listen(port, () =>
  console.log(`API ready on http://localhost:${port}`),
);

// Node gives up on a request after 5 minutes, which is too short for a big PDF on slow internet.
server.requestTimeout = 60 * 60 * 1000;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(tidying);
    server.closeIdleConnections();
    server.close(async () => {
      await indexer.stop();
      await comparer?.stop();
      await db.close();
      process.exit(0);
    });
  });
}
