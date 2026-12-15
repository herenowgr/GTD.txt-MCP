import { lstat, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { isLiteralCollectionPath, isTextPath, resolveCollectionEntry } from './collection-path.js';
import { collectionRoot } from './verified-files.js';
import { toolOutput } from './tool-output.js';

type Attachment = { path: string; kind: 'text' | 'attachment' };


async function attachmentInventory(root: string): Promise<Attachment[]> {
  const files: Attachment[] = [];
  const pending = ['files'];
  while (pending.length) {
    const path = pending.pop();
    if (path === undefined) break;
    const nativePath = join(root, path);
    const entry = await lstat(nativePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!entry || entry.isSymbolicLink()) continue;
    if (path === 'files' && !entry.isDirectory()) throw new Error('Expected files/ to be a directory.');

    const resolved = await resolveCollectionEntry(root, path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT' && error.code !== 'OUTSIDE_COLLECTION') throw error;
    });
    if (!resolved || relative(nativePath, resolved)) continue;
    if (entry.isDirectory()) {
      const entries = await readdir(resolved).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return [];
      });
      for (const name of entries) {
        const child = `${path}/${name}`;
        if (isLiteralCollectionPath(child)) pending.push(child);
      }
    } else if (entry.isFile() && entry.nlink === 1) {
      files.push({ path, kind: isTextPath(path) ? 'text' : 'attachment' });
    }
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

export function registerListCollectionAttachments(server: McpServer, folder: string): void {
  server.registerTool('list_collection_attachments', {
    description: 'Find local notes and attachments in the collection files/ directory, including unlinked files. Returns literal relative paths and file kinds without reading file contents. Use a returned path when linking a file to a record.',
    inputSchema: z.strictObject({}),
    outputSchema: toolOutput.list_collection_attachments,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try {
      const root = await collectionRoot(folder);
      const report = { directory: 'files', files: await attachmentInventory(root) };
      return { content: [{ type: 'text', text: JSON.stringify(report) }], structuredContent: report, isError: false };
    } catch {
      const report = { code: 'ATTACHMENTS_UNREADABLE', message: 'Could not list the local files directory.' };
      return { content: [{ type: 'text', text: JSON.stringify(report) }], structuredContent: report, isError: true };
    }
  });
}
