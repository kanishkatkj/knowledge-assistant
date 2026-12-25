import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// Deliberately slow, so guessing passwords from a leaked database is expensive.
const cost: ScryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 32, cost, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** Returns "salt:hash". The random salt makes equal passwords produce different hashes. */
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}

export async function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  const actual = await derive(password, Buffer.from(salt, 'hex'));
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}
