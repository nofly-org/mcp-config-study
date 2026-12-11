# MCP config study

What do developers' AI coding agents run? We collected the MCP configs and agent rules files committed to public GitHub repositories, and checked every server in them against the public vulnerability and malware databases and the npm and PyPI registries.

This repository holds the aggregate results and the scripts that produced them. Results date from 11 December 2026.

## Results

| | |
|---|---|
| Sample | 10,239 MCP config files from 9,411 repos, declaring 27,250 servers for Claude Code, Cursor, VS Code, Claude Desktop, Gemini CLI and Codex |
| Unpinned | 92.4% of servers started through `npx` or `uvx` name no version, so each start installs whatever the registry serves that day |
| Malware | 42 repos run, unpinned, packages whose maintainers were hijacked and that shipped malicious releases. 11 run unscoped look-alikes of official server names that were malware in every version |
| Packages that do not exist | 424 repos (963 servers) name packages that npm or PyPI has never heard of. 122 of the names are unscoped, so anyone could register them |
| Deprecated | 699 repos (1,007 servers) run packages their maintainers have deprecated |
| Vulnerable pins | 46 of 958 exact pins (4.8%) point at versions with published advisories. Eight of those are security tools pinning a vulnerable release on purpose, as a test case |
| Committed tokens | 205 files in 200 repos hold tokens in a recognisable provider format. None were tested |
| Rules files | Of 11,481 rules files in 10,697 repos, 7.9% contain HTML comments, which the agent reads and GitHub's rendered view hides. The only harmful hidden instructions were test fixtures in security scanners' test suites |

## Files

- `data/mcp-stats.json`: MCP config results.
- `data/rules-stats.json`: rules file results.
- `scripts/plan.json`: the code search queries, split by file size to stay under GitHub's 1,000-results-per-query cap.
- `scripts/search.mjs`: runs the queries through the GitHub code search API.
- `scripts/fetch.mjs`: downloads each matching file at the commit the search returned.
- `scripts/analyze-mcp.mjs`: parses MCP configs and checks packages against [OSV.dev](https://osv.dev), npm and PyPI.
- `scripts/analyze-rules.mjs`: scans rules files for HTML comments, invisible Unicode and hidden instructions.

## Reproduce

Requires Node.js 20 or later and the [GitHub CLI](https://cli.github.com), signed in.

```sh
node scripts/search.mjs scripts/plan.json work
node scripts/fetch.mjs work
node scripts/analyze-mcp.mjs work results
node scripts/analyze-rules.mjs work results
```

The search step takes a few hours because of code search rate limits. Code search results change over time, so a new run will not match these numbers exactly.

The analysis writes public aggregates to `results/` and the per-repository findings to `results/private/`. One family of invented package names is reported as counts only, with its npm scope withheld; set `FAMILY_SCOPE` to compute those counts for a scope.

## What is not published

This repository names no repository and no file, and it contains no credential. It also leaves out the names of packages that do not exist on the registry. A list of names that configs run but nobody owns is a ready-made target list for anyone who wants to register them.

## Disclosure

Before publishing, we notified the maintainers of affected repositories. We sent a private vulnerability report where the repository accepts them, and otherwise opened a short public issue. We reported committed tokens only where a private report was possible; no public issue mentions a token.

## Limits

- Code search ranks results by relevance, not at random, and leaves most forks out of its index. The numbers describe this sample, not all of GitHub.
- Many repos are demos and templates. They matter because they are what people copy.
- Secrets were matched by format only, with placeholders, low-entropy values and public Supabase anon keys removed.

## License

Scripts: Apache-2.0 (see `LICENSE`). Data: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Made by [NoFly](https://github.com/nofly-org/agent), the open-source firewall for AI coding agents.
