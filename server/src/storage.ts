import { createReadStream } from 'node:fs';
import { copyFile, mkdir, open, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

/** Part of a file. Both ends are included, like in an HTTP Range header. */
export interface Range {
  start: number;
  end: number;
}

/**
 * Where uploaded files live. Keys are always made by the server, never by the user.
 * Files move in pieces, so a big one never has to fit in memory.
 */
export interface Storage {
  /** Saves a copy of the file at `from`. */
  put(key: string, from: string): Promise<void>;
  read(key: string, range?: Range): Promise<Readable>;
  delete(key: string): Promise<void>;
}

export function diskStorage(dir: string): Storage {
  const at = (key: string) => path.join(dir, key);
  return {
    async put(key, from) {
      await mkdir(path.dirname(at(key)), { recursive: true });
      await copyFile(from, at(key));
    },
    async read(key, range) {
      const file = await open(at(key)); // fails here, not halfway, if the file is missing
      return file.createReadStream(range);
    },
    delete: (key) => rm(at(key), { force: true }),
  };
}

export interface S3Options {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Works with Amazon S3 and services that copy its API. */
export function s3Storage(o: S3Options): Storage {
  const client = new S3Client({
    region: o.region,
    endpoint: o.endpoint,
    forcePathStyle: Boolean(o.endpoint),
    // Some S3-compatible services reject the SDK's newer default checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey },
  });
  const Bucket = o.bucket;
  return {
    async put(Key, from) {
      const { size } = await stat(from);
      await client.send(new PutObjectCommand({
        Bucket, Key, Body: createReadStream(from), ContentLength: size, ContentType: 'application/pdf',
      }));
    },
    async read(Key, range) {
      const Range = range && `bytes=${range.start}-${range.end}`;
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key, Range }));
      return Body as Readable;
    },
    async delete(Key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }));
    },
  };
}
