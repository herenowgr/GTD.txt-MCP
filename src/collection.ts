import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';

import { collectionFiles, contextsFile } from '@plaindo/gtdtxt-core';
import type { CollectionFile } from '@plaindo/gtdtxt-core';

import { hasDisplacedTarget } from './replace-local-file.js';
import { collectionRoot, readVerifiedFile } from './verified-files.js';

type ListRead<File extends string = CollectionFile> =
  | { file: File; status: 'found'; text: string }
  | { file: File; status: 'missing' }
  | { file: File; status: 'unreadable'; reason: string };

type CollectionRead =
  | { lists: ListRead[]; folderError: null }
  | { lists: []; folderError: string };

const listDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function fileErrorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? 'UNKNOWN';
}

async function readList<File extends CollectionFile | typeof contextsFile>(folder: string, file: File): Promise<ListRead<File>> {
  const path = join(folder, file);

  try {
    const entry = await lstat(path);
    if (!entry.isFile()) {
      return { file, status: 'unreadable', reason: 'NOT_A_REGULAR_FILE' };
    }

    const bytes = await readVerifiedFile(path);
    try {
      return { file, status: 'found', text: listDecoder.decode(bytes) };
    } catch (error) {
      if (error instanceof TypeError) return { file, status: 'unreadable', reason: 'INVALID_UTF8' };
      throw error;
    }
  } catch (error) {
    const reason = fileErrorCode(error);
    if (reason === 'ENOENT') {
      if (await hasDisplacedTarget(path).catch(() => true)) return { file, status: 'unreadable', reason: 'INTERRUPTED_WRITE' };
      return { file, status: 'missing' };
    }
    return { file, status: 'unreadable', reason };
  }
}

export async function readContextCatalog(folder: string) {
  return readList(await collectionRoot(folder), contextsFile);
}

export async function readCollection(
  folder: string,
  files: readonly CollectionFile[] = collectionFiles,
): Promise<CollectionRead> {
  let root: string;
  try {
    root = await collectionRoot(folder);
    const directory = await opendir(root);
    await directory.close();
  } catch (error) {
    return { lists: [], folderError: fileErrorCode(error) };
  }

  const lists = await Promise.all(files.map((file) => readList(root, file)));
  return { lists, folderError: null };
}
