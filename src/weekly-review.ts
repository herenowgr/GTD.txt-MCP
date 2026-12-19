import { randomUUID } from 'node:crypto';

import type { McpServer } from '@modelcontextprotocol/server';
import { checklistItems, checklistName, foldSearchText, isChecklistPath, isTemplatePath } from '@plaindo/gtdtxt-core';
import { z } from 'zod';

import { builtInWeeklyReview, checklistRevision } from './checklist-file.js';
import { isLiteralCollectionPath, resolveCollectionEntry } from './collection-path.js';
import { collectionRoot, readVerifiedFile } from './verified-files.js';
import { managedWeeklyReviews, weeklyResetReceipt } from './weekly-review-reset.js';
import { RecordSelectionError } from './record-write-input.js';
import { toolOutput } from './tool-output.js';

const defaultPath = 'checklists/weekly-review.txt';
const savedChecklist = (path: string) => isLiteralCollectionPath(path) && isChecklistPath(path) && !isTemplatePath(path);

function reply(report: Record<string, unknown>, isError = false) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(report) }], structuredContent: report, isError };
}

function suggestedTools(text: string) {
  const step = foldSearchText(text);
  if (/^(?:process your inbox|empty (?:the|your) inbox)/u.test(step)) return {
    read: [{ tool: 'list_tasks', arguments: { list: 'inbox' } }], writes: ['organize_record'],
  };
  if (/^(?:gather loose papers|empty your head|capture any new ideas)/u.test(step)) return { writes: ['add_to_inbox'] };
  if (step.startsWith('review next actions')) return {
    read: [{ tool: 'list_next_actions', arguments: {} }], writes: ['apply_record_lifecycle', 'organize_record'],
  };
  if (step.startsWith('review waiting for')) return {
    read: [{ tool: 'list_tasks', arguments: { list: 'waitingfor' } }], writes: ['apply_record_lifecycle', 'edit_record'],
  };
  if (step.startsWith('review projects')) return {
    read: [{ tool: 'list_projects', arguments: {} }], writes: ['organize_record', 'edit_record'],
  };
  if (step.startsWith('review someday')) return {
    read: [{ tool: 'list_tasks', arguments: { list: 'somedaymaybe' } }], writes: ['organize_record', 'delete_record'],
  };
  if (step.startsWith('review any other checklists')) return { read: [{ tool: 'read_collection_file', arguments: {} }] };
  if (step.includes('calendar')) return { external: 'Ask the user to review their calendar and capture any follow-up actions in Inbox.', writes: ['add_to_inbox'] };
  return {};
}

export function registerWeeklyReview(server: McpServer, folder: string): void {
  server.registerTool('weekly_review', {
    description: 'Start or resume a Weekly Review. If a managed occurrence requires preparation, use the returned prepare action with the user’s approval and read the review again. Use set_checklist_item when the user confirms a step is done or wants to reopen it.',
    inputSchema: z.strictObject({ path: z.string().refine(savedChecklist, 'Choose a saved checklist, not a template.').optional() }),
    outputSchema: toolOutput.weekly_review,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async ({ path }) => {
    let managed;
    try {
      const root = await collectionRoot(folder);
      const reviews = await managedWeeklyReviews(root);
      if (path === undefined) {
        const linked = [...new Set(reviews.map(({ review }) => review.path))];
        if (linked.length > 1) return reply({ status: 'choose_checklist', checklists: linked });
        path = linked[0] ?? defaultPath;
      }
      const matching = reviews.filter(({ review }) => review.path === path);
      if (matching.length > 1) return reply({ status: 'ambiguous_review', path });
      [managed] = matching;
      const file = await resolveCollectionEntry(root, path);
      const bytes = await readVerifiedFile(file);
      const revision = checklistRevision(bytes);
      if (managed && !(await weeklyResetReceipt(root, managed.review)).ready) {
        return reply({ status: 'reset_required', path, revision, reviewDate: managed.review.date,
          prepare: { tool: 'prepare_weekly_review', arguments: { source: managed.source, expected_revision: revision } } });
      }
      const items = checklistItems(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      const nextItem = items.find(({ checked }) => !checked) ?? null;
      return reply({
        status: nextItem ? 'ready' : items.length ? 'complete' : 'empty_checklist', path, revision, items, nextItem,
        progress: { checked: items.filter(({ checked }) => checked).length, total: items.length },
        ...(nextItem ? {
          guidance: suggestedTools(nextItem.text),
          markDone: { tool: 'set_checklist_item', arguments: { path, line: nextItem.line, checked: true, expected_revision: revision } },
        } : {}),
      });
    } catch (error) {
      if (error instanceof RecordSelectionError) return reply({ code: error.code, message: error.message }, true);
      if (path && (error as NodeJS.ErrnoException).code === 'ENOENT') return reply({ status: 'missing_checklist', path,
        ...(managed ? {} : { start: { tool: 'create_checklist',
          arguments: { template: builtInWeeklyReview, name: checklistName(path), request_id: randomUUID() } } }) });
      return reply({ code: 'CHECKLIST_UNREADABLE', message: 'Could not read the selected Weekly Review checklist.' }, true);
    }
  });
}
