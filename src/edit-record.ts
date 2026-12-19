import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

import { acceptedContent } from '@modelcontextprotocol/server';
import type { McpServer } from '@modelcontextprotocol/server';
import { attachmentPath, changeRecordFileLink, collectionFiles, draftRecordLine, FieldError, isTemplatePath, parseDocument, saveRecord } from '@plaindo/gtdtxt-core';
import { z } from 'zod';

import { requestApproval } from './approval.js';

import { isLiteralCollectionPath, resolveCollectionEntry } from './collection-path.js';
import { fileRevision, readWritableList, replaceLocalFile } from './replace-local-file.js';
import { acquireCollectionLock } from './collection-lock.js';
import { collectionRoot } from './verified-files.js';
import { editorFields, oneLine, recordFields, recordSource } from './record-write-input.js';
import { loadTaskCollection } from './task-records.js';
import { toolOutput } from './tool-output.js';
import { assertUndoAvailable, rememberUndo } from './undo.js';

const confirmEdit = z.object({ confirm: z.boolean().describe('Apply the displayed record edit.') });

function reply(report: Record<string, unknown>, isError = false) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(report) }], structuredContent: report, isError };
}

function conflict() {
  return reply({ code: 'RECORD_CONFLICT', message: 'The list has changed. Read it again and select the intended record.' }, true);
}

export function registerEditRecord(server: McpServer, folder: string): void {
  const previews = new Map<string, string>();
  server.registerTool('edit_record', {
    description: 'Edit an existing open GTD.txt record in its current list. Use source from a recent record read. The user approves the before-and-after preview before the file changes. Use file_link to add or remove a single local attachment or checklist link without replacing other links.',
    inputSchema: z.strictObject({
      source: recordSource,
      description: oneLine.optional(),
      fields: recordFields.optional().describe('Changed GTD.txt fields. Separate tags with spaces and supply links as arrays.'),
      file_link: z.strictObject({ action: z.enum(['link', 'unlink']), path: z.string().refine(isLiteralCollectionPath) }).optional(),
    }),
    outputSchema: toolOutput.edit_record,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ source, description, fields: changes, file_link }, ctx) => {
    const { file, line, revision } = source;
    try {
      const root = await collectionRoot(folder);
      const path = join(root, file);
      const snapshot = () => readWritableList(path);

      const previous = await snapshot();
      if (!previous || fileRevision(previous.bytes) !== revision) return conflict();
      const result = await loadTaskCollection(root);
      if (result.error !== null) return reply({ code: 'COLLECTION_UNREADABLE', message: result.error }, true);
      const { collection } = result;
      if (fileRevision(collection[file]) !== revision) return conflict();
      const original = parseDocument(collection[file]).lines[line];
      if (original?.record?.status !== 'open') return reply({ code: 'INVALID_RECORD', message: 'Select an open record.' }, true);

      if (file_link && changes?.file !== undefined) throw new FieldError('file', 'Choose either file_link or a replacement file list.');
      if (file_link?.action === 'link') {
        const entry = await resolveCollectionEntry(root, file_link.path).then((resolved) => lstat(resolved)).catch(() => undefined);
        if (isTemplatePath(file_link.path) || !entry?.isFile() || entry.nlink !== 1) {
          throw new FieldError('file', 'Choose a regular collection file or an existing checklist copy.');
        }
      }
      let raw = draftRecordLine(original.raw, description ?? original.record.description, editorFields(changes));
      if (file_link) raw = changeRecordFileLink(raw, file_link.path, file_link.action);
      if (raw === original.raw) return reply({ status: 'unchanged', source });
      const draft = parseDocument(raw).lines[0]?.record;
      if (file === 'projects.txt' && draft?.projects[0] !== original.record.projects[0]) {
        return reply({ code: 'PROJECT_TAG_CHANGE', message: 'Use rename_tag to change the project tag across the collection.' }, true);
      }
      if (changes?.file !== undefined && draft?.metadata.some(({ key, value }) => key === 'file' && !attachmentPath(value))) {
        return reply({ code: 'INVALID_RECORD_EDIT', field: 'file', message: 'Use collection-relative file links.' }, true);
      }
      const updated = saveRecord(collection, { destination: file, raw, source: { file, line, raw: original.raw } });
      if (collectionFiles.some((other) => other !== file && collection[other] !== updated[other])) {
        return reply({ code: 'MULTI_FILE_EDIT', message: 'This edit would also change another list.' }, true);
      }

      const fingerprint = fileRevision(JSON.stringify([root, file, line, revision, raw]));
      let key = previews.get(fingerprint);
      if (!key) {
        key = randomUUID();
        previews.set(fingerprint, key);
      }
      if (!Object.hasOwn(ctx.mcpReq.inputResponses ?? {}, key)) {
        return requestApproval(server, ctx, key, {
          message: `Edit one item in ${file}?\n\nBefore: ${original.raw}\nAfter: ${raw}`,
          requestedSchema: confirmEdit,
        });
      }
      previews.delete(fingerprint);
      if (acceptedContent(ctx.mcpReq.inputResponses, key, confirmEdit)?.confirm !== true) return reply({ status: 'declined', source });

      const next = Buffer.from(updated[file], 'utf8');
      await assertUndoAvailable(root);
      const release = await acquireCollectionLock(root);
      if (!release) return reply({ code: 'RECORD_BUSY', message: 'Another collection write is pending.' }, true);
      let saved;
      try {
        saved = await replaceLocalFile(path, previous, next, snapshot, async () => {
          const current = await loadTaskCollection(root, collectionFiles.filter((other) => other !== file));
          return current.error === null && collectionFiles.every((other) => other === file || current.collection[other] === collection[other]);
        });
        if (saved === 'updated') await rememberUndo(root, key, `Edit “${original.record.description}” in ${file}.`, [{
          kind: 'list', file, before: previous.bytes.toString('utf8'), after: fileRevision(next),
        }]).catch(() => undefined);
      } finally {
        await release();
      }
      if (saved === 'conflict') return conflict();
      if (saved === 'busy') return reply({ code: 'RECORD_BUSY', message: 'A staged write already exists. Read the list before retrying.' }, true);
      return reply({ status: 'updated', source: { file, line, revision: fileRevision(next) }, record: raw });
    } catch (error) {
      if (error instanceof FieldError) return reply({ code: 'INVALID_RECORD_EDIT', field: error.field, message: error.message }, true);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return conflict();
      return reply({ code: 'RECORD_EDIT_FAILED', message: 'Could not apply the edit. Read the list before retrying.' }, true);
    }
  });
}
