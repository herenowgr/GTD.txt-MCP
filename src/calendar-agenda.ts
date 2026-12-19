import ICAL from 'ical.js';
import { actionViews, recordDueDate } from '@plaindo/gtdtxt-core';
import { calendarWallTime, collectCalendarFeed, offsetDays, parseCalendar, zoneById } from '@plaindo/dav-core/calendar';
import type { CalendarOccurrence } from '@plaindo/dav-core/calendar';
import { CalDavError } from '@plaindo/dav-core/discovery';
import { fetchCalendarEvents } from '@plaindo/dav-core/events';

import { calendarEntries } from './calendar-accounts.js';
import type { CalendarState } from './calendar-accounts.js';
import { loadTaskRecords, taskRecord } from './task-records.js';

function localInstant(date: string, time: string, timezone: string, event?: CalendarOccurrence) {
  const root = event ? parseCalendar(event.source.data) : new ICAL.Component('vcalendar');
  const local = ICAL.Time.fromDateTimeString(date + 'T' + time + ':00');
  const zone = zoneById(root, timezone);
  if (!zone) throw new CalDavError('A calendar event has an unrecognized time zone.');
  local.zone = zone;
  return local.toJSDate();
}

export function calendarEndFromDuration(date: string, start: string, timezone: string, minutes: number) {
  const first = localInstant(date, start, timezone);
  const end = calendarWallTime(new Date(first.getTime() + minutes * 60_000), timezone);
  return { endDate: end.slice(0, 10), end: end.slice(11, 16) };
}

function occurrenceInterval(event: CalendarOccurrence, timezone: string) {
  const draft = event.draft;
  const floating = draft.zone === 'floating';
  return event.allDay ? [
    localInstant(draft.date, '00:00', timezone),
    localInstant(offsetDays(draft.endDate, 1), '00:00', timezone),
  ] : [
    localInstant(draft.date, draft.start, floating ? timezone : draft.zone, event),
    localInstant(draft.endDate, draft.end, floating ? timezone : draft.zone, event),
  ];
}

export async function calendarAgenda(
  state: CalendarState, date: string, timezone: string, selected?: readonly string[],
  time = { start: '00:00', end: '00:00', endDate: offsetDays(date, 1) },
) {
  const active = calendarEntries(state).filter(({ summary }) => summary.active);
  if (selected?.some((id) => !active.some(({ summary }) => summary.id === id))) {
    throw new CalDavError('Choose an active calendar from list_calendars.');
  }
  const sources = active.filter(({ summary }) => !selected || selected.includes(summary.id));
  const start = localInstant(date, time.start, timezone);
  const end = localInstant(time.endDate, time.end, timezone);
  if (start >= end) throw new CalDavError('The interval end must be after its start.');
  const windows = await Promise.all(sources.map(async ({ account, calendar, summary }) => {
    try {
      const resources = await fetchCalendarEvents(account.transport.events, calendar.url);
      // Recurrence expansion uses the host day. Pad for every possible offset, then filter in the requested zone.
      const report = await collectCalendarFeed(resources, offsetDays(date, -2), offsetDays(time.endDate, 3), AbortSignal.timeout(15_000));
      if (!report) throw new CalDavError('Calendar event expansion timed out.');
      let incomplete = !!resources.incomplete?.length || report.invalid;
      const events = report.events.flatMap((event) => {
        try {
          const [eventStart, eventEnd] = occurrenceInterval(event, timezone);
          const overlaps = eventStart < end && (eventEnd > start || eventEnd.getTime() === eventStart.getTime() && eventStart >= start);
          if (!overlaps) return [];
          return [{
            id: event.key, uid: event.uid, recurrenceId: event.recurrence?.toString(),
            calendarId: summary.id, calendar: summary.name, account: summary.account, title: event.title,
            allDay: event.allDay, recurring: event.recurring, location: event.draft.location,
            notes: event.draft.notes, url: event.draft.url, reminders: event.reminders.map(({ minutes }) => minutes),
            recurrence: event.draft.repeat, writable: summary.writable && event.writable,
            start: event.allDay ? event.draft.date : calendarWallTime(eventStart, timezone),
            end: event.allDay ? event.draft.endDate : calendarWallTime(eventEnd, timezone),
            etag: event.source.etag,
          }];
        } catch {
          incomplete = true;
          return [];
        }
      });
      return { events, unavailable: incomplete ? { ...summary, reason: 'Some calendar events could not be read.' } : null };
    } catch (error) {
      const reason = error instanceof CalDavError
        ? error.status === 403 ? 'CalDAV denied read access to this calendar.' : error.message
        : 'The calendar could not be read.';
      return { events: [], unavailable: { ...summary, reason } };
    }
  }));
  return {
    events: windows.flatMap(({ events }) => events).sort((a, b) => a.start.localeCompare(b.start)),
    unavailable: windows.flatMap(({ unavailable }) => unavailable ? [unavailable] : []),
    calendarsChecked: sources.length,
  };
}

export async function agendaTasks(folder: string, date: string) {
  const result = await loadTaskRecords(folder);
  if (result.error !== null) return { taskError: result.error };
  const tasks = result.records.filter((row) => row.record.status === 'open' && row.file !== 'done.txt');
  const model = (row: typeof tasks[number]) => taskRecord(row, result.revisions[row.file]);
  return {
    due: tasks.filter((row) => recordDueDate(row) === date).map(model),
    overdue: tasks.filter((row) => (recordDueDate(row) ?? date) < date).map(model),
    inboxCount: tasks.filter(({ file }) => file === 'inbox.txt').length,
    nextActions: actionViews(result.records, date).next.map((row) => taskRecord(row, result.revisions[row.file], row)),
  };
}
