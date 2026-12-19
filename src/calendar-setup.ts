import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getAsset, isSea } from 'node:sea';

import { CalDavError } from '@plaindo/dav-core/discovery';
import { z } from 'zod';

import { calendarEntries, connectCalendarAccount, publicCalendar } from './calendar-accounts.js';
import type { CalendarState } from './calendar-accounts.js';
import { setupPage, setupScript, setupStyle } from './calendar-setup-page.js';

const setupFonts = new Set(['manrope-700.woff2', 'inter-latin-wght-normal.woff2', 'inter-greek-wght-normal.woff2']);

const setupRequest = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('claim') }),
  z.strictObject({
    operation: z.literal('test'), id: z.string().length(64).optional(), endpoint: z.string().trim().min(1).max(2048),
    username: z.string().trim().min(1).max(512), password: z.string().max(4096),
    rememberPassword: z.boolean().optional(),
  }),
  z.strictObject({ operation: z.literal('visibility'), id: z.string().length(64), active: z.boolean() }),
  z.strictObject({ operation: z.literal('mode'), id: z.string().length(64), mode: z.enum(['read-write', 'read-only']) }),
  z.strictObject({ operation: z.literal('default'), id: z.string().length(64).nullable() }),
  z.strictObject({ operation: z.literal('remove'), id: z.string().length(64) }),
  z.strictObject({ operation: z.literal('forget'), id: z.string().length(64) }),
  z.strictObject({ operation: z.literal('save') }),
  z.strictObject({ operation: z.literal('cancel') }),
]);

const host = '127.0.0.1';
const sessionLifetime = 5 * 60_000;

function snapshot({ accounts, defaultCalendar }: CalendarState) {
  return {
    defaultCalendar,
    accounts: accounts.map((account) => ({
      id: account.id, endpoint: account.login.endpoint, username: account.login.username,
      label: account.login.username + ' @ ' + new URL(account.login.endpoint).host,
      connected: !!account.login.password,
      rememberPassword: !!account.credentialRef,
      calendars: account.calendars.map((calendar) => publicCalendar(account, calendar)),
    })),
  };
}

function answer(response: ServerResponse, status: number, content: unknown, type = 'application/json; charset=utf-8') {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(type.startsWith('application/json') ? JSON.stringify(content) : content as string | Buffer);
}

async function readOperation(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = chunk as Buffer;
    size += bytes.length;
    if (size > 16_384) throw new CalDavError('The request is too large.');
    chunks.push(bytes);
  }
  const result = setupRequest.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  if (!result.success) throw new CalDavError('Check the values in the form.');
  return result.data;
}

function tokenMatches(supplied: string | string[] | undefined, expected: string) {
  if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/u.test(supplied)) return false;
  return timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'));
}

export async function openCalendarSetup(
  current: CalendarState, commit: (state: CalendarState, active: () => boolean) => void | string | Promise<void | string>,
  send: typeof fetch = fetch,
  lifetime = sessionLifetime, credentialCleanupPending = false,
) {
  let state: CalendarState = {
    defaultCalendar: current.defaultCalendar,
    accounts: current.accounts.map((account) => ({
      ...account, calendars: account.calendars.map((calendar) => ({ ...calendar })),
    })),
  };
  let token = randomBytes(32).toString('hex');
  let claimed = false;
  let busy = false;
  let closed = false;
  let origin = '';
  let expiry: NodeJS.Timeout | undefined;
  let settle: (result: { status: 'saved' | 'cancelled' | 'expired'; calendarCount?: number; message?: string }) => void;
  const completion = new Promise<Parameters<typeof settle>[0]>((resolve) => { settle = resolve; });

  function close(result: Parameters<typeof settle>[0] = { status: 'cancelled' }) {
    if (closed) return;
    closed = true;
    clearTimeout(expiry);
    state = { accounts: [], defaultCalendar: null };
    server.close();
    server.closeIdleConnections();
    settle(result);
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, async (request, response) => {
    const address = server.address();
    if (closed || typeof address !== 'object' || !address ||
      request.headers.host !== host + ':' + address.port ||
      request.headers.origin && request.headers.origin !== origin) {
      answer(response, 403, { message: 'This settings session is unavailable.' });
      return;
    }

    if (request.method === 'GET') {
      // Some chat clients append tracking parameters to the setup page link.
      if (request.url === '/' || request.url?.startsWith('/?')) answer(response, 200, setupPage, 'text/html; charset=utf-8');
      else if (request.url === '/setup.js') answer(response, 200, setupScript, 'text/javascript; charset=utf-8');
      else if (request.url === '/setup.css') answer(response, 200, setupStyle, 'text/css; charset=utf-8');
      else {
        const font = request.url?.slice(1) ?? '';
        if (!setupFonts.has(font)) {
          answer(response, 404, { message: 'Page not found.' });
          return;
        }
        try {
          const bytes = isSea()
            ? Buffer.from(getAsset(font))
            : await readFile(new URL('../assets/calendar-setup/' + font, import.meta.url));
          answer(response, 200, bytes, 'font/woff2');
        } catch {
          answer(response, 404, { message: 'Font unavailable.' });
        }
      }
      return;
    }
    if (request.method !== 'POST' || request.url !== '/session' || request.headers.origin !== origin ||
      request.headers['content-type'] !== 'application/json' || !tokenMatches(request.headers['x-plaindo-session'], token)) {
      answer(response, 403, { message: 'Use the active settings link from the local client.' });
      return;
    }
    if (busy) {
      answer(response, 409, { message: 'A settings request is in progress.' });
      return;
    }
    busy = true;
    try {
      const input = await readOperation(request);
      if (closed) throw new CalDavError('This settings session has expired.');
      if (input.operation === 'claim') {
        if (claimed) throw new CalDavError('This settings link has already been used.');
        claimed = true;
        token = randomBytes(32).toString('hex');
        answer(response, 200, { ...snapshot(state), token, credentialCleanupPending });
        return;
      }
      if (!claimed) throw new CalDavError('Open the settings page before making changes.');
      if (input.operation === 'test') {
        const previous = state.accounts.find(({ id }) => id === input.id);
        if (input.id && !previous) throw new CalDavError('The account no longer exists.');
        const account = await connectCalendarAccount({
          endpoint: input.endpoint, username: input.username, password: input.password,
        }, previous, send);
        if (closed) throw new CalDavError('This settings session has expired.');
        const duplicate = state.accounts.some(({ id }) => id === account.id && id !== previous?.id);
        if (duplicate) throw new CalDavError('This account is already connected. Open it to edit its calendars.');
        if (input.rememberPassword ?? !!previous?.credentialRef) {
          account.credentialRef = !input.password && previous?.credentialRef ? previous.credentialRef : randomUUID();
        }
        state.accounts = previous ? state.accounts.map((entry) => entry.id === previous.id ? account : entry)
          : [...state.accounts, account];
      } else if (input.operation === 'visibility') {
        const match = calendarEntries(state).find(({ summary }) => summary.id === input.id);
        if (!match) throw new CalDavError('The calendar no longer exists.');
        match.calendar.visible = input.active;
      } else if (input.operation === 'mode') {
        const match = calendarEntries(state).find(({ summary }) => summary.id === input.id);
        if (!match) throw new CalDavError('The calendar no longer exists.');
        match.calendar.mode = input.mode;
      } else if (input.operation === 'default') {
        if (input.id && !calendarEntries(state).some(({ summary }) => summary.id === input.id && summary.active && summary.writable)) {
          throw new CalDavError('Choose an active calendar with write access.');
        }
        state.defaultCalendar = input.id;
      } else if (input.operation === 'remove') {
        state.accounts = state.accounts.filter(({ id }) => id !== input.id);
      } else if (input.operation === 'forget') {
        const account = state.accounts.find(({ id }) => id === input.id);
        if (!account) throw new CalDavError('The account no longer exists.');
        if (account.credentialRef) {
          account.credentialRef = undefined;
          account.revision = randomUUID();
        }
      } else if (input.operation === 'save' || input.operation === 'cancel') {
        const saved = input.operation === 'save';
        const calendarCount = calendarEntries(state).filter(({ summary }) => summary.active).length;
        const warning = saved ? await commit(state, () => !closed) : undefined;
        if (closed) throw new CalDavError('This settings session has expired.');
        const message = saved
          ? 'Active calendars: ' + calendarCount + '.' + (warning ? ' ' + warning : '') + ' You can close this page and return to your chat.'
          : 'Changes cancelled.';
        answer(response, 200, { message });
        close(saved ? { status: 'saved', calendarCount, ...(warning && { message: warning }) } : { status: 'cancelled' });
        return;
      }
      if (!calendarEntries(state).some(({ summary }) => summary.id === state.defaultCalendar && summary.active && summary.writable)) {
        state.defaultCalendar = null;
      }
      answer(response, 200, snapshot(state));
    } catch (error) {
      answer(response, 400, { message: error instanceof CalDavError ? error.message : 'The settings request could not be completed.' });
    } finally {
      busy = false;
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not start calendar settings.');
  origin = 'http://' + host + ':' + address.port;
  expiry = setTimeout(() => close({ status: 'expired' }), lifetime).unref();
  server.unref();
  return { url: origin + '/#' + token, completion, close };
}
