# Claude Codex Usage

A Claude Code plugin that shows your Codex account's remaining 5-hour and weekly usage, reset countdowns with local reset times, and percentage deltas. When a delta is negative, it estimates how long and what time until usage returns to the expected rate. Run `/codex` to open the panel; close it with `×`.

Requires Linux and an authenticated Codex CLI installed at `/usr/lib/chatgpt/resources/codex`.

## Install

```text
/plugin install codex-usage --marketplace ZianConradie/Claude-Codex-Usage
```

## Validate and test

```bash
claude plugin validate .
claude plugin test .
```
