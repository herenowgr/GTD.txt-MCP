import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { calendarAgenda } from '../dist/calendar-agenda.js';
import { calendarEntries, connectCalendarAccount } from '../dist/calendar-accounts.js';
import { openCalendarSetup } from '../dist/calendar-setup.js';
import { finishTransfer } from '../dist/calendar-transfer.js';
import { calDavTransport } from '../dist/calendar-transport.js';
import { undoLastChange } from '../dist/undo.js';

const endpoint = 'https://calendar.example.test/work/';
const login = { endpoint, username: 'test-user', password: 'fixture-password' };
const discovery = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response><d:href>/work/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
    <d:displayname>Work</d:displayname>
    <d:current-user-privilege-set><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`;
const report = `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response><d:href>/work/late.ics</d:href><d:propstat><d:prop>
    <d:getetag>"v1"</d:getetag>
    <c:calendar-data>BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:late
SUMMARY:Late appointment
DTSTART:20260328T230000Z
DTEND:20260329T003000Z
END:VEVENT
END:VCALENDAR
</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`;

test('CalDAV transport rejects cross-origin redirects and URLs before sending authorization', async () => {
  const requests = [];
  const transport = calDavTransport(login, async (url, options) => {
    requests.push({ url: url.href, ...options });
    return new Response(null, { status: 307, headers: { Location: 'https://other.example.test/work/' } });
  });
  await assert.rejects(transport.discover(), /different origin/u);
  await assert.rejects(transport.events({
    method: 'GET', calendar: endpoint, url: 'https://other.example.test/work/test.ics',
  }), /different origin/u);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, endpoint);
  assert.equal(requests[0].redirect, 'manual');
  assert.match(requests[0].headers.get('Authorization'), /^Basic /u);
  assert.throws(() => calDavTransport({ ...login, endpoint: 'http://calendar.example.test/work/' }), /HTTPS/u);
});

test('CalDAV transport sets version preconditions on creation and mutation', async () => {
  const headers = [];
  const transport = calDavTransport(login, async (_url, options) => {
    headers.push(options.headers);
    return new Response(null, { status: 204 });
  });
  const address = { calendar: endpoint, url: endpoint + 'event.ics' };
  await transport.events({ ...address, method: 'PUT', body: 'new', create: true });
  await transport.events({ ...address, method: 'PUT', body: 'edited', etag: '"v1"' });
  await transport.events({ ...address, method: 'DELETE', etag: '"v2"' });
  assert.equal(headers[0].get('If-None-Match'), '*');
  assert.equal(headers[1].get('If-Match'), '"v1"');
  assert.equal(headers[2].get('If-Match'), '"v2"');
});

test('calendar agenda uses the requested local day and reports unavailable sources', async () => {
  const account = await connectCalendarAccount(login, undefined, async (_url, { method }) =>
    new Response(method === 'REPORT' ? report : discovery, { status: 207 }));
  const inaccessible = await connectCalendarAccount({ ...login, username: 'other-user' }, undefined,
    async (_url, { method }) => method === 'REPORT' ? new Response(null, { status: 403 }) : new Response(discovery, { status: 207 }));
  const agenda = await calendarAgenda({ accounts: [account, inaccessible], defaultCalendar: null }, '2026-03-29', 'Europe/Athens');
  assert.deepEqual(agenda.events.map(({ title, start, end }) => [title, start, end]),
    [['Late appointment', '2026-03-29T01:00:00', '2026-03-29T02:30:00']]);
  assert.equal(agenda.calendarsChecked, 2);
  assert.equal(agenda.unavailable.length, 1);
  assert.match(agenda.unavailable[0].account, /^other-user/u);
});

test('local settings reject foreign origins and reused links, and apply secrets only after save', async (t) => {
  let saved;
  const setup = await openCalendarSetup({ accounts: [], defaultCalendar: null }, (state) => { saved = state; },
    async () => new Response(discovery, { status: 207 }));
  t.after(() => setup.close());
  const { origin, hash } = new URL(setup.url);
  const claimToken = hash.slice(1);
  const post = (token, body, requestOrigin = origin) => fetch(origin + '/session', {
    method: 'POST',
    headers: { Origin: requestOrigin, 'Content-Type': 'application/json', 'X-PlainDo-Session': token },
    body: JSON.stringify(body),
  });
  assert.equal((await fetch(origin)).status, 200);
  assert.equal((await post(claimToken, { operation: 'claim' }, 'https://other.example.test')).status, 403);
  const claimed = await post(claimToken, { operation: 'claim' }).then((response) => response.json());
  assert.ok(claimed.token);
  assert.equal((await post(claimToken, { operation: 'claim' })).status, 403);
  const candidate = await post(claimed.token, { operation: 'test', ...login }).then((response) => response.json());
  assert.equal(candidate.accounts.length, 1);
  assert.ok(!JSON.stringify(candidate).includes(login.password));
  assert.equal(saved, undefined);
  const response = await post(claimed.token, { operation: 'save' });
  assert.equal(response.status, 200);
  await response.text();
  assert.deepEqual(await setup.completion, { status: 'saved', calendarCount: 1 });
  assert.equal(saved.accounts.length, 1);
  await assert.rejects(fetch(origin));
});

test('calendar-to-calendar transfer remembers its destination before removing the source and resumes without another PUT', async () => {
  const source = endpoint + 'original.ics';
  const targetCalendar = 'https://calendar.example.test/personal/';
  const id = randomUUID();
  const target = targetCalendar + id + '.ics';
  const data = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:single-event',
    'DTSTART:20260329T120000Z', 'DTEND:20260329T130000Z', 'SUMMARY:Original',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'DESCRIPTION:Reminder', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n') + '\r\n';
  const resources = new Map([[source, { data, etag: '"original"' }]]);
  const state = { accounts: [], defaultCalendar: null };
  let writes = 0;
  let interrupted = true;
  async function send(url, { method, headers, body }) {
    if (method === 'PROPFIND') {
      return new Response(url.href === endpoint ? discovery : discovery.replace('/work/', '/personal/'), { status: 207 });
    }
    if (method === 'GET') {
      const current = resources.get(url.href);
      return current ? new Response(current.data, { headers: { ETag: current.etag } }) : new Response(null, { status: 404 });
    }
    if (method === 'PUT') {
      writes++;
      assert.equal(headers.get('If-None-Match'), '*');
      resources.set(url.href, { data: body, etag: '"destination"' });
      return new Response(null, { status: 201 });
    }
    assert.equal(method, 'DELETE');
    assert.equal(headers.get('If-Match'), '"original"');
    if (interrupted) throw new Error('test network interruption');
    resources.delete(url.href);
    return new Response(null, { status: 204 });
  }
  state.accounts.push(await connectCalendarAccount(login, undefined, send));
  state.accounts.push(await connectCalendarAccount({ ...login, endpoint: targetCalendar }, undefined, send));
  const [origin, destination] = calendarEntries(state);
  const job = {
    direction: 'event_to_event', id, fingerprint: '0'.repeat(64), status: 'prepared', preview: 'Move one event',
    source: { id: origin.summary.id, accountId: origin.account.id, calendar: endpoint, url: source, data, etag: '"original"' },
    destination: { id: destination.summary.id, accountId: destination.account.id, calendar: targetCalendar, url: target, data },
  };
  const mark = async () => { job.status = 'destination_saved'; };
  await assert.rejects(finishTransfer('unused', state, job, mark), /Could not reach/u);
  assert.equal(writes, 1);
  assert.equal(job.status, 'destination_saved');
  assert.equal(resources.get(target).data, data);
  assert.ok(resources.has(source));
  interrupted = false;
  const unchanged = resources.get(target);
  resources.set(target, { ...unchanged, etag: '"external"' });
  await assert.rejects(finishTransfer('unused', state, job, mark), /changed/u);
  assert.ok(resources.has(source));
  resources.set(target, unchanged);
  await finishTransfer('unused', state, job, mark);
  assert.equal(writes, 1);
  assert.ok(!resources.has(source));
});

test('Undo restores and verifies the original event before deleting the move destination', async () => {
  const originUrl = endpoint + 'original.ics';
  const destinationUrl = endpoint + 'created.ics';
  const original = 'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:fixture\nDTSTART:20260329T120000Z\nSUMMARY:Original\nEND:VEVENT\nEND:VCALENDAR\n';
  const resources = new Map([[destinationUrl, { data: original, etag: '"moved"' }]]);
  const writes = [];
  const account = await connectCalendarAccount(login, undefined, async (url, { method, headers, body }) => {
    if (method === 'PROPFIND') return new Response(discovery, { status: 207 });
    const saved = resources.get(url.href);
    if (method === 'GET') return saved ? new Response(saved.data, { headers: { ETag: saved.etag } }) : new Response(null, { status: 404 });
    writes.push({ method, url: url.href });
    if (method === 'PUT') {
      assert.equal(headers.get('If-None-Match'), '*');
      resources.set(url.href, { data: body, etag: '"restored"' });
      return new Response(null, { status: 201 });
    }
    assert.equal(headers.get('If-Match'), '"moved"');
    resources.delete(url.href);
    return new Response(null, { status: 204 });
  });
  const state = { accounts: [account], defaultCalendar: null };
  const [{ summary }] = calendarEntries(state);
  const base = { kind: 'event', calendarId: summary.id, calendar: endpoint };
  const undo = {
    id: randomUUID(), description: 'Move one event', attempting: false, progress: [],
    steps: [
      { ...base, url: originUrl, before: original, after: null },
      { ...base, url: destinationUrl, before: null, after: { data: original, etag: '"moved"' } },
    ],
  };
  resources.set(destinationUrl, { data: original, etag: '"newer"' });
  await assert.rejects(undoLastChange('unused', state, undo, async () => {}), /newer version/u);
  assert.deepEqual(writes, []);
  resources.set(destinationUrl, { data: original, etag: '"moved"' });
  await undoLastChange('unused', state, undo, async () => {});
  assert.deepEqual(writes, [{ method: 'PUT', url: originUrl }, { method: 'DELETE', url: destinationUrl }]);
  assert.equal(resources.get(originUrl).data, original);
  assert.equal(resources.has(destinationUrl), false);
});
