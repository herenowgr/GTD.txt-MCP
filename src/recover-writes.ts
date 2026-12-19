import { createHmac, randomBytes } from 'node:crypto';
import { collectionRoot } from './verified-files.js';
import { dirname, join } from 'node:path';

import { acceptedContent } from '@modelcontextprotocol/server';
import type { McpServer } from '@modelcontextprotocol/server';
import { collectionFiles, contextsFile, isChecklistPath } from '@plaindo/gtdtxt-core';
import { z } from 'zod';

import { requestApproval } from './approval.js';

import { inspectPendingWrite, listPendingWrites, resumePendingWrite } from './write-journal.js';
import { acquireCollectionLock } from './collection-lock.js';
import { isLiteralCollectionPath, isNotePath } from './collection-path.js';
import { inspectInterruptedFile, localStageIsBusy, recoverLocalStage } from './replace-local-file.js';
import { pinDirectory } from './verified-files.js';
import { toolOutput } from './tool-output.js';

const confirm = z.object({ confirm: z.boolean().describe('Resume this exact approved write plan.') });
const confirmRestore = z.object({ confirm: z.boolean().describe('Restore the verified original file.') });

function reply(report: Record<string, unknown>, isError = false) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(report) }], structuredContent: report, isError };
}

export function registerWriteRecovery(server: McpServer, folder: string): void {
  const approvalSecret = randomBytes(32);
  server.registerTool('recover_interrupted_file', {
    description: 'Restore the verified original file after an interrupted direct write left it missing. Use a collection-relative list, checklist, or note path. Requires approval. Never replaces an existing file.',
    inputSchema: z.strictObject({ path: z.string().refine((path) => path === contextsFile || collectionFiles.some((file) => file === path) ||
      isLiteralCollectionPath(path) && (isChecklistPath(path) || isNotePath(path))) }),
    outputSchema: toolOutput.recover_interrupted_file,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ path }, ctx) => {
    try {
      const root = await collectionRoot(folder);
      const target = join(root, path);
      const verify = await pinDirectory(dirname(target));
      if (await localStageIsBusy(target)) return reply({ code: 'FILE_BUSY', path }, true);
      const revision = await inspectInterruptedFile(target);
      if (!revision) return reply({ code: 'RECOVERABLE_FILE_NOT_FOUND', path }, true);
      const key = createHmac('sha256', approvalSecret).update(JSON.stringify([root, path, revision])).digest('hex');
      if (!Object.hasOwn(ctx.mcpReq.inputResponses ?? {}, key)) {
        return requestApproval(server, ctx, key, {
          message: `Restore the original copy of ${path}? This does not apply the interrupted edit.`, requestedSchema: confirmRestore,
        });
      }
      if (acceptedContent(ctx.mcpReq.inputResponses, key, confirmRestore)?.confirm !== true) return reply({ status: 'declined', path });
      const release = await acquireCollectionLock(root);
      if (!release) return reply({ code: 'FILE_BUSY', path }, true);
      try {
        await verify();
        if (!await recoverLocalStage(target, revision)) return reply({ code: 'FILE_BUSY', path }, true);
        return reply({ status: 'restored', path });
      } finally {
        await release();
      }
    } catch {
      return reply({ code: 'FILE_RECOVERY_CONFLICT', path, message: 'The file or its recovery state could not be verified.' }, true);
    }
  });
  server.registerTool('list_pending_writes', {
    description: 'Find approved writes that are still pending in the configured collection. Shows request IDs, operations, affected files, and whether to resume, wait, or review conflicting changes. Read only.',
    inputSchema: z.strictObject({}),
    outputSchema: toolOutput.list_pending_writes,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    try {
      const { operations, unreadable } = await listPendingWrites(await collectionRoot(folder));
      return reply({ operations: operations.map((operation) => ({
        ...operation, nextAction: operation.status === 'ready' ? 'resume' : operation.status === 'busy' ? 'wait' : 'review',
      })), unreadable });
    } catch {
      return reply({ code: 'WRITE_JOURNAL_UNREADABLE', message: 'Could not read the write journal for the configured collection.' }, true);
    }
  });

  server.registerTool('resume_pending_write', {
    description: 'Resume one compatible approved write selected from list_pending_writes. Conflicting files are kept for review. The user approves the recovery before it writes or changes the journal.',
    inputSchema: z.strictObject({ request_id: z.uuid().describe('Request ID from list_pending_writes.') }),
    outputSchema: toolOutput.resume_pending_write,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ request_id }, ctx) => {
    const requestId = request_id.toLowerCase();
    try {
      const root = await collectionRoot(folder);
      const entry = await inspectPendingWrite(root, requestId);
      if (entry.status === 'completed') return reply({ status: 'already_completed', requestId });
      if (entry.status !== 'pending') return reply({ code: 'PENDING_WRITE_NOT_FOUND', requestId }, true);
      const { summary, revision } = entry;
      if (summary.status !== 'ready') {
        const code = summary.status === 'busy' ? 'PENDING_WRITE_BUSY' : summary.status === 'conflict' ? 'PENDING_WRITE_CONFLICT' : 'PENDING_WRITE_UNREADABLE';
        return reply({ code, ...summary, nextAction: summary.status === 'busy' ? 'wait' : 'review' }, true);
      }

      const key = createHmac('sha256', approvalSecret).update(JSON.stringify([root, requestId, revision, summary.files])).digest('hex');
      if (!Object.hasOwn(ctx.mcpReq.inputResponses ?? {}, key)) {
        const message = [`Resume ${summary.tool} request ${requestId}?`,
          ...(summary.description ? [summary.description] : []),
          ...summary.files.map(({ file, state }) => `- ${file}: ${state === 'saved' ? 'already saved' : 'write pending'}`),
        ].join('\n');
        return requestApproval(server, ctx, key, { message, requestedSchema: confirm });
      }
      if (acceptedContent(ctx.mcpReq.inputResponses, key, confirm)?.confirm !== true) return reply({ status: 'declined', requestId });

      const result = await resumePendingWrite(root, requestId, revision);
      if (result.status === 'updated') return reply({ status: 'resumed', requestId, result: result.report });
      if (result.status === 'completed') return reply({ status: 'already_completed', requestId });
      if (result.status === 'not_found') return reply({ code: 'PENDING_WRITE_NOT_FOUND', requestId }, true);
      if (result.status === 'partial' || result.status === 'unconfirmed') {
        return reply({ code: result.status === 'partial' ? 'PENDING_WRITE_PARTIAL' : 'PENDING_WRITE_UNCONFIRMED',
          requestId, saved: result.saved, pending: result.pending, message: 'List pending writes again to review the saved and remaining files.' }, true);
      }
      return reply({ code: result.status === 'busy' ? 'PENDING_WRITE_BUSY' : 'PENDING_WRITE_CONFLICT', requestId }, true);
    } catch {
      return reply({ code: 'PENDING_WRITE_UNREADABLE', requestId, message: 'List pending writes again to check the operation before retrying.' }, true);
    }
  });
}
