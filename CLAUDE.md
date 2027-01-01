@AGENTS.md

## For Claude Code

- AGENTS.md is the source of truth. Put rules there; only what concerns Claude Code alone belongs here.
- After a change to `app/src`, use the `verify-earmixer` skill and open the screenshots it writes.
- The `earmixer` MCP tools (`earshotmixer` in an agent set up before the rename) control the installed app, so `set_eq`, `use_preset` and the like change what the user hears. Never use them to test a change, and ask before any call that sets something.
- The checks run in the commit hook, so give `git commit` a longer timeout: with a change in Rust and a cold `target/` it takes longer than the tool's default timeout of 2 minutes.
