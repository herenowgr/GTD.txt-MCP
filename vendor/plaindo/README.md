# Shared PlainDo libraries

This directory is a source snapshot of PlainDo's `gtdtxt-core` and `caldav-core` packages. It lets MCP builds use a known version of both libraries from this repository's release commit. The PlainDo application lives in its own repository. [PlainDo source repository](https://github.com/herenowgr/PlainDo)

To update the snapshot, sync the package sources and their license from a reviewed PlainDo revision, regenerate the npm lockfile, and run the MCP unit, acceptance, and packaged tests. The release provenance identifies the tree for each package.
