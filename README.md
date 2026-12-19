<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/plaindo-mcp-dark.svg">
    <img alt="PlainDo MCP" src="assets/readme/plaindo-mcp-light.svg" width="176" height="35">
  </picture>
</h1>

<p align="center">A local MCP server for Windows and Linux.</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="#calendar-setup">Calendar setup</a> ·
  <a href="docs/documentation.md">Documentation</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://plaindo.eu/">PlainDo website</a>
</p>

Bring the PlainDo experience to your AI assistant. Connect your GTD.txt lists and CalDAV calendars to review your schedule, find available next actions, and capture tasks in your Inbox.

> **Windows and Linux beta.** The features and setup below apply to the upcoming `0.1.0-beta.10` packages. Public downloads are pending. If you have a test package, start with a sample collection.

## What PlainDo-MCP does

- **Find available actions.** Filter by project, context, time, or energy and see what is waiting on a prerequisite.
- **Review your lists.** Find projects missing a next action, search across lists, and retrieve linked notes and checklists.
- **Make changes with approval.** Capture to Inbox, edit and move records, and complete or restore tasks.
- **Continue your Weekly Review.** Work through one checklist step at a time and pick up where you left off.
- **See your day in one place.** Get calendar events, due tasks, available Next Actions, and your Inbox count.
- **Work with your calendar.** Check availability, create and edit events, and move items between tasks and calendars. Use Undo for the latest supported change.

## Getting started

Start with a disposable copy of the [sample GTD.txt collection](https://github.com/herenowgr/GTD.txt/tree/main/examples) or a [blank collection](https://raw.githubusercontent.com/herenowgr/GTD.txt/main/templates/gtd-txt-collection.zip). Choose the folder that contains `inbox.txt`, `todo.txt`, and the other lists.

### ChatGPT Desktop

1. Use the Windows standalone executable, `plaindo-mcp.exe`.
2. In **Settings → MCP servers → Add server**, choose **STDIO** and name the server `plaindo`.
3. Enter the full executable path as the command. Add `--folder` and your collection path as two separate arguments.
4. Save, select **Restart**, and ask “What’s still in my Inbox?” in a new conversation.

### Codex CLI

Open a terminal beside the standalone executable and replace the example collection path with yours.

**Windows PowerShell**

```powershell
codex mcp add plaindo -- "$PWD\plaindo-mcp.exe" --folder "C:\path\to\collection"
```

**Linux**

```sh
codex mcp add plaindo -- "$PWD/plaindo-mcp" --folder "/path/to/collection"
```

### Claude Desktop

1. Use `plaindo-mcp-0.1.0-beta.10.mcpb` on Windows or `plaindo-mcp-linux.mcpb` on Linux once the public packages are available. Use a sample collection while evaluating the bundle.
2. In **Settings → Desktop app → Extensions**, select **Manage → Advanced settings → Install Extension…**.
3. Open the bundle, select your collection folder, then ask “What’s still in my Inbox?” in a local session.

### Claude Code

Open a terminal beside the standalone executable and replace the example collection path with yours.

**Windows PowerShell**

```powershell
claude mcp add --transport stdio --scope user plaindo -- "$PWD\plaindo-mcp.exe" --folder "C:\path\to\collection"
```

**Linux**

```sh
claude mcp add --transport stdio --scope user plaindo -- "$PWD/plaindo-mcp" --folder "/path/to/collection"
```

Start a new chat in your CLI client and ask “What’s still in my Inbox?” If you already registered GTD.txt MCP, update the existing registration to use the new executable or extension and keep the same collection folder.

### Example prompts

- “What does my day look like?”
- “What’s still in my Inbox?”
- “Which projects have no next action?”
- “What can I do in 15 minutes?”
- “Continue my Weekly Review. Show me the next unfinished step.”

## Calendar setup

Ask “Open calendar settings.” If your assistant asks for approval, select **Allow**, then open the temporary link or copy the full URL into your local browser. Enter the HTTPS CalDAV address and your username and password or app password. Choose **Test connection**, select your calendars, and save. Use **Add account** to connect another account. **Remember password on this device** is optional for each account.

Use **Test connection** to check whether your account works. Direct Google Calendar and Outlook / Microsoft 365 sign-in are unavailable.

For each calendar, choose **Respect calendar permissions** (default) or **Force read-only** to prevent MCP from modifying events. Forcing read-only still allows viewing events and checking availability; it removes the calendar from the default-calendar choices.

To change the connection, reopen calendar settings and choose **Edit account** or **Reconnect**, then test and save. To change only the active calendars or the default for new events, change those selections and save directly.

When moving an event to a list, review the proposed task before approving the transfer. If the destination already contains the same task and cannot use an ID, choose a different title or list.

After upgrading from beta.9, use [interrupted transfer recovery](docs/documentation.md#account-availability-and-write-errors) to check and resume a move with its original operation ID.

## Privacy and license

The server runs on your computer. Enter your CalDAV password in the local browser form. Your MCP client receives the task and calendar data returned by tools and may send it to its AI provider. Start with the sample collection to see what the client receives.

The current PlainDo-MCP source is available under the [MIT License](LICENSE). You can use, study, modify, and share it for personal, educational, or commercial purposes. Include the copyright and license notices when you share copies or substantial portions of the code. The earlier beta.9 release assets include their own PolyForm Noncommercial 1.0.0 notices. See the notices shipped with the package you install.

## Build from source

Use Node.js 26.15.1. The lockfile pins the three MIT-licensed npm packages from [PlainDo Core v0.1.1](https://github.com/herenowgr/plaindo-core/releases/tag/v0.1.1). PlainDo Core uses tsdav for CalDAV requests. PlainDo-MCP reads GTD.txt collections from a local folder.

```sh
npm ci
npm test
npm run build
```
