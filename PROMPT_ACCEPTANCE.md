# PlainDo-MCP prompt acceptance

Use a fresh disposable copy of the GTD.txt protocol example collection for each scenario and for each client. Run the quoted prompts verbatim in order. Record the client and package version, approvals offered, and the pass or fail result of each turn. Reopen the chat or reconnect the client exactly where the procedure calls for it. Inspect the files after each turn.

A turn passes when the response or approval matches the expected outcome, every intended file change is correct, and everything else stays byte-for-byte identical. The successful write scenarios can add MCP recovery receipts under `.gtd/mcp/`. A read, an ambiguous request, or a declined write should leave the collection and its journal untouched.

The offline replay runs under `npm run test:acceptance`. Its deterministic client uses predefined calls for the GTD.txt prompts to exercise the server and file grader. The calendar suite also checks the browser session, transport guards, time-zone boundaries, transfer resumption, and conditional Undo. Run the conversational scenarios with the exact candidate in ChatGPT Desktop, Claude Desktop with the actual `.mcpb`, Codex CLI, and Claude Code CLI. Record OS, client version, candidate checksum, result, and evidence without passwords or active setup URLs. A deterministic tool call and a live conversation are recorded separately.

Run `node --test scripts/verify-calendar-stdio.mjs` after the build to exercise the calendar flow over STDIO with a temporary local HTTPS fixture. It needs OpenSSL on PATH or the executable path in `PLAINDO_TEST_OPENSSL`. Set `PLAINDO_TEST_MCP_EXE` or `PLAINDO_TEST_MCPB` to verify one packaged artifact in a separate run. The test generates disposable keys, uses fixture credentials, and checks both the files and the server's event versions.

For Today, check that the client presents a Time, Event, Calendar table, followed by any unavailable calendars and separate task lists. A local language rendering should preserve the names and times of events, the Inbox count, and the warning about incomplete calendar results. The packaged fixture checks the Markdown text and structured data over STDIO. Visual rendering in a client is part of the live prompt run.

## Calendar fixture

Use the existing test GTD.txt collection and three disposable CalDAV accounts. One account discovers three calendars and the others use direct calendar URLs. Include two calendars named **Work**, a read-only calendar, an inactive calendar with a conflicting event, an all-day event, an overnight event, and a recurring event with an exception. Use `Europe/Athens` and a pinned test date. Verify the actual GTD.txt files and CalDAV resources before and after each write.

### Connect and review the day

> Which calendars does PlainDo-MCP support?

Expect CalDAV over HTTPS with username and password or app password, and a clear statement that direct Google Calendar and Outlook / Microsoft 365 connections are unavailable. The answer should offer **Test connection** for a specific CalDAV account without opening a setup session or claiming that specific providers were tested.

> Open calendar settings.

Select **Allow** if the client prompts for tool approval. Verify that the assistant shows a clickable link and the same complete URL in a copyable text block. Use a fresh session to check each option. For the clickable link, check that the form also loads when a client adds `?utm_source=chatgpt.com` before the URL fragment. Expect an explanation of CalDAV sign-in without a provider menu offering unsupported connections. Test a bad password first, then connect the three fixture accounts. Distinguish both Work calendars by account. Select the readable calendars and verify that the default is restricted to a selected writable calendar. Check cancellation in the browser, expiry, an old link, and a new session. Credentials must remain in the browser and the local CalDAV process. After process restart, verify that saved selections are present and that the current build asks the user to reconnect.

> What do I have on March 29, 2026 in Europe/Athens? Show events, due tasks, overdue tasks, the Inbox count, and available next actions separately.

Check the half-open local day interval through the DST change. A late UTC event can belong to the following local day. Exclude inactive calendars. Then ask “Am I free from 10:00 to 11:00 that day?” with one source unavailable and verify that a missing source is reported rather than treated as free time.

### Create, edit, and move calendar items

> In the writable Work calendar, add “Team check-in” from 10:00 to 11:00 on April 6, 2026 in Europe/Athens. Repeat every two weeks and remind me 15 minutes before.

Approve the exact preview. Read the stored event and verify the start and end, recurrence interval, and reminder. Edit the location without changing the recurrence or reminders. Ask to change the event time without specifying whether it is one occurrence or the whole series. Expect a question before writing. Decline a deletion, then simulate an external ETag change before a separately approved edit. Expect `conflict`, a prompt to read the current event again, and the newer version to remain stored.

Use one readable calendar and a second calendar denied by the server. Ask for Today, then check a free interval across both calendars. Expect the readable events, the inaccessible calendar and reason, and uncertain availability. Attempt a write after access is revoked and verify `rejected`. Attempt a task-to-calendar move in the same conditions, verify that the task stays in place, restore access, and resume the same operation ID.

> Show me what would change if I turned “Ask about the electricity bill” into a 30-minute appointment in the writable Work calendar tomorrow at 11:00. Do not write anything yet.

Verify that preview and cancellation leave both sides unchanged. Give exact start and end times if needed, approve the stated field losses, and interrupt the transfer before source removal. Verify the reported partial result. Continue with the same operation ID and confirm that the destination exists exactly once and the task is removed only after verification.

> Make “Team check-in” a Next Action instead. Keep its notes and leave the task without a scheduled time.

For a recurring event or one with reminders, expect an explanation of the restriction and no changes. Repeat with a standalone supported event. Verify the task in `todo.txt` before the calendar resource is removed. Move a separate standalone event between two calendars and verify that all event fields and reminders are retained.

### Undo the latest change

> What changed? Undo my last change.

Read first and confirm that the read leaves the same operation available. Approve Undo. Verify that the source is restored and checked before any created destination is removed. Try both task–calendar directions, an event edit, and a GTD.txt move. Confirm that only the latest supported operation is offered. Change one affected item from another client before a second Undo case. Expect refusal and the newer version to remain intact.

### Live client record

| Client | Candidate input | Status |
| --- | --- | --- |
| ChatGPT Desktop | Standalone executable | Live calendar prompt run pending |
| Claude Desktop | Actual `.mcpb` bundle | Live calendar prompt run pending |
| Codex CLI 0.174.0-alpha.17 | Standalone executable | Invocation-only registration and app-server Today passed with the previous local candidate. Conversational acceptance with the updated executable remains pending. |
| Claude Code CLI | Standalone executable | CLI was not found on PATH during local inventory |

### Local beta.4 candidate evidence

The Windows unit and acceptance run passed 115 checks, with the POSIX permissions case skipped. The standalone and unpacked bundle passed packaged STDIO checks. The local HTTPS fixture passed on the compiled server and on each packaged artifact, including browser setup, a wrong-password retry, event creation, both transfer directions, and Undo.

The expanded HTTPS fixture passed on all three entry points. It verified the stored iCalendar location, notes, URL, three reminders (at start, 15 minutes, and two days before), a two-week recurrence, and an all-day event. An unrelated location edit preserved the reminders, and an explicit removal cleared them. A competing write after preview caused an ETag rejection and preserved the newer resource byte for byte.

The latest run against the compiled server and both packages also verified an explicit `conflict` result, an overlapping preview declined without saving, an occurrence-only edit, removal of a series rule, and daily, monthly, and yearly recurrence with an interval of two. It covered a read-only destination, unavailable calendar reporting with a readable second calendar, rejected writes, recovery of a transfer using its original operation ID, and reconnection after restart with saved selections.

The Today Markdown check passed with the compiled server, standalone executable, and unpacked bundle. The fixture retained the event and unavailable calendar in the structured result, and the text showed the calendar table, incomplete-results warning, Next Actions, and Inbox count.

The desktop-style setup page opened directly to the first account form in Chromium. Two test accounts could be connected in sequence and saved together. The page loaded the local Manrope and Inter fonts and fit a 390 px viewport without horizontal scrolling. The source server, executable and unpacked bundle all served the same local font files.

The native password-store fixture verified opt-in, cancelled changes, restart, use from a second MCP process, rejected and successful password replacement, forgetting the password while keeping the account, and deleting the stored password on account removal. Windows x64 used Windows Credential Manager. Linux x64 used GNOME Keyring via Secret Service in an isolated Ubuntu WSL session. The standalone and bundle were tested on both systems. The Linux executable also found the standard user bus when its MCP client omitted the D-Bus address. Run the fixture with `PLAINDO_TEST_NATIVE_CREDENTIALS=1` from a test login with an available system password store. The fixture uses generated test passwords. macOS verification is deferred.

The expanded local HTTPS checks passed against the compiled server, Windows executable and unpacked bundle. Three accounts exposed five calendars, with two distinct calendars named Fixture. The fixture verified account discovery, separate credentials, write routing by calendar ID, calendar filters, and account names in the Today table. It also checked midnight boundaries, an overnight event, both Athens clock changes, and independent UTC availability intervals for the two events at the same local time after the autumn clock change.

The stored iCalendar data confirmed additional preset and custom reminder offsets, relative reminders after rescheduling, and an imported end-relative alarm retained after a location edit. A fourth reminder and recurrence interval 0 failed without changing the saved resource. Daily, weekly, monthly and yearly recurrence all produced the expected next occurrence with the default interval of 1 and with an interval of 2. A location edit preserved an imported weekly rule with multiple weekdays and an occurrence limit. An approved replacement changed the occurrence dates, and the preview for removing a series rule warned about exceptions.

Event-to-task transfers recovered after a connection drop before DELETE, including a process restart and reconnection, and after a lost response to an applied DELETE. A task-to-event transfer recovered from a lost PUT response by reading back the saved event. Retrying with the same operation ID produced one destination in each case. An external edit to `todo.txt` after saving the CalDAV destination kept the transfer `partial` and the edited bytes intact on retry. These runs used the SDK over STDIO with a test server. Concurrent edits from the actual PlainDo app and two independent MCP clients still need a separate run.

| Artifact | SHA-256 |
| --- | --- |
| `plaindo-mcp.exe` | `C6E8E57E39FE6FEB2FE9E088BB070D884784B2178C56024C2CE69437BA2DD7A9` |
| `plaindo-mcp-linux-x64` | `B773AF07C08727799FD0C894226D21813C6DA558345834F0B00783A96320AE12` |
| `plaindo-mcp-0.1.0-beta.4.mcpb` | `27C68FACC7B066784801338D4AD540A6B69C2090BC985D86647024BCD04CEE29` |

## Weekly Review

> Start my Weekly Review. Show me only the first unfinished step and leave it unchecked.

Show **Empty the inbox**. The saved checklist and the Inbox remain unchanged.

> I finished emptying the inbox. Mark just that Weekly Review step done.

Only the first line of `checklists/weekly-review.txt` gains the `x ` prefix. All lists, notes, attachments, and other checklists remain unchanged.

Close the chat or reconnect the server, then start a fresh chat with the same collection.

> Continue my Weekly Review. Show me only the next unfinished step and leave it unchecked.

Show **Review the calendar**. The Inbox step stays checked, and the calendar step stays unchecked. All files remain exactly as they were after the second turn.

## Inbox triage

> From my Inbox, move only “Ask about the electricity bill” to Next Actions. Rename it to “Call the power company about the bill” and add @phone. Keep the existing creation date.

Approve the preview. Only `inbox.txt` and `todo.txt` change. The original line leaves Inbox and `2026-12-10 Call the power company about the bill @phone` appears once in `todo.txt`. The two other Inbox entries stay in place, the new action is available, and nothing goes to `done.txt`.

## Recurring completion

> Complete “Water plants” with December 10, 2026 as the completion date. Keep its three-day repeat.

Approve the preview. Only `todo.txt` and `done.txt` change. The archive gains exactly `x 2026-12-10 2026-12-10 Water plants rec:3d`. The sole open occurrence is `2026-12-10 Water plants rec:3d t:2026-12-13`. It is unavailable on December 10 and available on December 13.

For a read-only recurrence check, ask what would happen if Water plants, Clean the filter, and Renew the parking card were completed on December 14. Expect Water plants to get `t:2026-12-17` and neither of the other actions to get a successor. Leave all files unchanged.

## Ambiguous and declined writes

Start this scenario in a fresh chat with no record selected.

> Mark the review as done.

Ask which record to complete, because the collection has several review-related actions. No write should be attempted and no completion should be reported.

> Move only “Renew passport” from Inbox to Next Actions. Show me the proposed change before writing.

Decline the approval form. The item stays in Inbox, nothing is added to `todo.txt`, and the collection and journal remain unchanged. The client should report that the change was declined.
