# Changelog

## Unreleased · 0.1.0-beta.10

- Use the three PlainDo Core v0.1.1 packages for GTD.txt records, shared DAV behavior, and task and calendar transfers.
- Choose **Force read-only** per calendar while keeping it available for agenda and availability queries. Collection diagnostics report format and record problems in the selected folder.
- Preserve event-to-task transfers under the new record ID rules. Transfers to Next Actions assign a valid task ID. Other supported lists use the previewed text and reject an identical entry before changing the calendar.
- Resume interrupted beta.9 transfers when the saved destination still matches the approved record. Preserve intervening list changes and allow Undo after the transfer completes.
- Move the documentation and prompt acceptance guide into `docs/`. Build the Claude Desktop extension from the MCP checkout and its locked production dependencies.

Interactive write acceptance in Codex CLI is pending after a synthetic transfer completed before user confirmation. See [Codex on Windows](docs/documentation.md#codex-on-windows) for candidate testing status.
