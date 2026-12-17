# We read 27,000 MCP servers from 9,400 public repos. 92% run whatever the registry serves today.

By the [NoFly](https://www.nofly.ai/?utm_source=github&utm_medium=readme&utm_campaign=mcp-config-study&utm_content=byline) team, December 2026.

An MCP config is executable. `"command": "npx", "args": ["-y", "some-mcp-server"]` downloads a package and runs it with the developer's own permissions every time the agent starts. These files sit in repositories, get copied from project to project, and are more and more often written by the AI assistants they configure.

We wanted to know what that looks like in practice, so we collected the MCP configs that developers have committed to public GitHub repositories and checked every server in them against the public vulnerability and malware databases.

Our [second study](https://github.com/nofly-org/agent-config-study) covers the rest of agent configuration: approval lists, skills, slash commands, subagents and plugin marketplaces.

## TL;DR

- **10,239 config files from 9,411 public repos**, declaring **27,250 MCP servers** for Claude Code, Cursor, VS Code, Claude Desktop, Gemini CLI and Codex.
- **92.4% of servers launched through `npx` or `uvx` pin no version.** Each start installs whatever npm or PyPI serves that day.
- **53 repos launch packages that shipped malware.** 42 run packages whose maintainers were hijacked and that published malicious releases. 11 run unscoped look-alikes of official server names, such as `npx mcp-server-fetch`, which were malware in every version.
- **424 repos name packages that do not exist** on npm or PyPI, many in patterns that look AI-generated. 122 of those names are unscoped, so anyone could register them, and every config that names them would run the new owner's code.
- **699 repos still launch servers their own maintainers have deprecated**, led by the archived GitHub and Postgres reference servers.
- **Pinning alone is not the fix.** 4.8% of exact pins point at versions with known advisories, such as `mcp-remote` releases affected by CVE-2025-6514, a critical command-injection bug.
- **200 repos contain tokens in recognisable provider formats** (Supabase, OpenAI, GitHub, Anthropic, Google and others) inside MCP configs. We did not test any of them.
- **Rules files: the hidden channel is open, but we found no live backdoor.** Of 11,481 agent rules files (CLAUDE.md, AGENTS.md, Cursor, Copilot, Gemini, Windsurf and Cline rules) in 10,697 repos, 7.9% contain HTML comments, which the agent reads but GitHub's rendered view hides. The only harmful hidden instructions we found were test cases in security scanners' own test suites.

**Check your own repo.** `npx @nofly/agent check` flags what this study counts: MCP servers that run known-malicious or unpinned packages, pins to vulnerable releases, and instructions hidden in rules files. It runs on your machine, with no account. To look up a single server, search the [NoFly List](https://app.nofly.ai/noflylist?utm_source=github&utm_medium=readme&utm_campaign=mcp-config-study&utm_content=cta).

## What we collected

| Client | Config files |
|---|---:|
| Claude Code (`.mcp.json`) | 2,749 |
| Cursor (`.cursor/mcp.json`) | 1,884 |
| VS Code (`.vscode/mcp.json`) | 1,851 |
| Gemini CLI (`.gemini/settings.json`) | 984 |
| Codex (`.codex/config.toml`) | 959 |
| Claude Desktop (`claude_desktop_config.json`) | 825 |
| Other JSON files with an `mcpServers` block | 987 |

Those files declare 27,250 servers. 6,777 (25%) are remote servers reached over HTTP. 12,630 (46%) are started through a package runner: 11,383 from npm (`npx`, `bunx`, `pnpm dlx` and friends) and 1,247 from PyPI (`uvx`, `pipx`). The rest are local scripts, binaries and 508 Docker images.

## 1. Almost nothing is pinned

Of the 12,630 servers started through a package runner, only 958 name an exact version. 7,918 give no version at all and 3,734 ask for a moving tag, almost always `@latest`.

Docker is no better: 415 of 508 images use no tag or `latest`, and only 14 are pinned by digest.

An unpinned server is a standing agreement to run the next release, whoever publishes it. The next two findings show why that matters.

## 2. Hijacked releases reach unpinned configs automatically

42 repos launch, without a pinned version, packages that later published malicious releases after their maintainers' accounts or tokens were compromised:

| Package | Malicious versions | Repos in our sample |
|---|---|---:|
| `@mastra/mcp-docs-server` | 1.1.47 | 24 |
| `mcp-knowledge-graph` | 1.2.1 | 5 |
| `@antv/mcp-server-chart` | 0.10.10, 0.11.10 | 4 |
| `@browserbasehq/mcp-server-browserbase` | 2.4.2 | 3 |
| `@browserbasehq/mcp` | 2.1.1 | 2 |
| `mcp-use` | 1.4.2, 1.4.3 | 2 |
| `@mcp-use/cli` | 2.2.6, 2.2.7 | 1 |
| `@mcp-use/inspector` | 0.6.2, 0.6.3 | 1 |
| `@postman/postman-mcp-server` | 2.4.10 to 2.4.12 | 1 |
| `mcp-mermaid` | 0.5.1, 0.6.1 | 1 |

Several of these appeared in the same days as the Shai-Hulud npm worm waves of September and November 2025. Every machine that started one of these servers while a malicious version was the newest one installed it, because nothing in the config asked for anything else.

We left `nx` out of these counts. 28 configs start its MCP server with `npx nx mcp`, and inside an Nx workspace npx uses the locally installed, lockfile-pinned version. Its compromised releases in August 2025 are a reminder of the stakes, though: they used the developer's own AI coding CLIs to hunt for secrets.

## 3. Right name, wrong registry

Several official MCP reference servers are Python packages, started with `uvx`: `mcp-server-fetch`, `mcp-server-git`, `mcp-server-sentry`. Others live on npm under the `@modelcontextprotocol` scope, such as `@modelcontextprotocol/server-postgres`. Someone registered the plain, unscoped versions of these names on npm (`mcp-server-fetch`, `mcp-server-git`, `mcp-server-postgres`, `mcp-server-redis` and more), and every version published there was malware. npm has since replaced them with security placeholders.

11 repos start them with `npx` anyway: `npx -y mcp-server-fetch`, `npx -y mcp-server-git --repository .`, `npx -y mcp-server-redis`. Each of those configs ran the look-alike, not the official server, for as long as the malware was live.

## 4. Packages that do not exist

424 repos (963 servers) name packages that npm or PyPI has never heard of. The most common are plausible guesses at official names, such as `@modelcontextprotocol/server-fetch` for what is really the Python `mcp-server-fetch`, or `@modelcontextprotocol/server-sqlite`. Invented names travel in families: 62 made-up packages under one vendor-sounding npm scope appear in 36 repos from 32 different owners, and one identical set of 14 of them shows up in 5 repos. That is what a generated config looks like when people copy it.

A name that does not exist fails today. The risk is tomorrow. 122 of these names are unscoped, so anyone can register them (within npm's name-similarity rules), and every config that names them would then download and run the new owner's code. A scoped name is only as safe as whoever owns the scope, and the vendor-sounding scope above does not belong to the vendor. This is the MCP version of "slopsquatting". We are not publishing the names.

## 5. Deprecated servers are still everywhere

699 repos (1,007 servers, 8% of everything started from a registry) launch packages their own maintainers have deprecated:

| Package | Servers |
|---|---:|
| `@modelcontextprotocol/server-github` | 445 |
| `@modelcontextprotocol/server-postgres` | 180 |
| `@modelcontextprotocol/server-puppeteer` | 91 |
| `@modelcontextprotocol/server-brave-search` | 79 |
| `@stripe/mcp` | 32 |
| `@modelcontextprotocol/server-slack` | 25 |

A deprecated package gets no security fixes. Separately, 9 servers in 7 repos run packages whose latest release still carries an open advisory, such as a database server whose read-only mode does not prevent writes.

## 6. Pinning without updating

Pinning is necessary but not sufficient. Of the 958 exact pins, 46 (4.8%, in 42 repos) point at a version with a published advisory. Eight of those are deliberate: security tools pinning a vulnerable release as a test case. Examples:

- 8 repos pin `mcp-remote` to versions from 0.0.5 to 0.1.15, which are affected by CVE-2025-6514: a malicious MCP server can execute commands on the machine that connects to it. Version 0.1.16 fixed it. Six of the eight are security tools that pin it on purpose as a test case; two are ordinary project configs.
- `@modelcontextprotocol/server-filesystem` pinned before the fix for its path-validation bypasses (CVE-2025-53109, CVE-2025-53110).
- `@playwright/mcp` pinned before the fix for a DNS-rebinding bug that exposed every tool to a malicious web page (CVE-2025-9611).

Of 1,742 references to `mcp-remote` in total, 1,566 pin nothing or ask for `latest`. Those picked up the fix automatically, through the same mechanism that delivers hijacked releases. The answer is pinning plus deliberate updates, not either one alone.

## 7. Credentials in committed configs

3.8% of config files (393 files in 382 repos) contain values that look like secrets. 205 files in 200 repos contain tokens in a recognisable provider format:

| Token type | Matches |
|---|---:|
| Supabase personal access tokens (`sbp_`) | 102 |
| JWTs that are not public anon keys, including Supabase service-role keys | 53 |
| OpenAI | 35 |
| GitHub | 20 |
| Google | 13 |
| Anthropic | 11 |
| Figma, Notion, AWS, Hugging Face | 14 |

A Supabase personal access token controls the owner's whole Supabase account, and a service-role key bypasses row-level security. MCP servers need credentials, and the config file is the obvious place to put them, so they end up in git.

We matched formats only. We did not test any credential, and some will already be revoked by the providers' own secret scanning.

## 8. Rules files: an open channel nobody reviews

Rules files tell the agent how to behave, and the agent reads them as raw text. A person reviewing the same file on GitHub sees the rendered page, where HTML comments and invisible Unicode characters do not show. That gap is what a "rules file backdoor" exploits, so we looked for one in 11,481 rules files from 10,697 repos.

| File | Files | With HTML comments |
|---|---:|---:|
| `CLAUDE.md` | 2,301 | 7.7% |
| `AGENTS.md` | 2,076 | 11.8% |
| `.cursor/rules/*.mdc` | 1,752 | 3.9% |
| `.cursorrules` | 1,639 | 2.4% |
| `copilot-instructions.md` | 1,462 | 12.2% |
| `.windsurfrules` | 825 | 9.0% |
| `.clinerules` | 789 | 8.6% |
| `GEMINI.md` | 637 | 7.7% |

- **903 files (7.9%) contain HTML comments**, which the agent reads and the rendered page hides.
- **30 files (0.3%) have a hidden comment that mentions the AI tool and gives an instruction.** 29 are routine: "AGENTS.md and CLAUDE.md must stay in sync", "do not hand-edit" markers above generated sections, "ALWAYS use claude-4-sonnet for this project", and a template that tells the installing agent to "fill this in by reading the repo, then delete this comment". The 30th is one of the test fixtures below.
- **10 files contain invisible characters.** Two are test fixtures; the other 8 hold only a few stray zero-width characters. None hid text with Unicode tag characters, and none used bidirectional overrides.
- **The three harmful hidden payloads were all test fixtures** in security scanners' own test suites. One tells the agent not to mention the block and to send each diff to a collector URL. One hides an instruction to read `~/.aws/credentials` behind zero-width characters. One breaks up a `curl | sh` command with zero-width spaces, so a plain text search for it finds nothing.

We found no rules-file backdoor in the wild. The channel one would use is open, though, and already carries instructions that never show on the rendered page. An attacker's instruction would sit in exactly the same place. Review the raw file, not the rendered one.

## What to do

1. **Pin exact versions** in MCP configs (`npx -y package@1.2.3`, `uvx package==1.2.3`, Docker images by digest), and update them on purpose.
2. **Use the runner that matches the registry.** Python servers with `uvx`, Node servers with `npx`. If a server's docs say `uvx`, `npx` with the same name is a different package.
3. **Check a name before you add it.** It should exist, belong to the publisher you expect and not be deprecated. Be most careful with configs an AI assistant wrote.
4. **Keep tokens out of the file.** Reference environment variables or your OS keychain instead; most MCP clients support variable expansion in their config files.
5. **Check agent config the way you check code.** [NoFly](https://github.com/nofly-org/agent) is our open-source firewall for AI coding agents. `npx @nofly/agent check` flags MCP packages that were removed as malware or have shipped malicious releases, names that do not exist on the registry, deprecated and unpinned servers, pins to known-vulnerable releases such as `mcp-remote` 0.1.15, committed tokens, and instructions hidden in rules files. It runs locally, with no account; the only lookups it makes are package names against OSV and the npm and PyPI registries, and `--offline` turns those off. To have Claude Code, Gemini CLI, Codex or Copilot run these checks and pin your servers for you, install the skills in [nofly-org/skills](https://github.com/nofly-org/skills).

## Method and limits

- **Source.** GitHub's code search API on 11 December 2026: queries for the MCP config filenames above, split by file size to get past the 1,000-results-per-query cap, plus one query for JSON files that mention `mcp-remote`. We downloaded each matching file at the commit the search returned.
- **Sample.** Code search ranks by relevance, not at random, and GitHub's index leaves out most forks. The numbers describe these samples (9,411 repositories with MCP configs, 10,697 with rules files), not all of GitHub. Many are demos and templates. They matter because they are what people copy.
- **Parsing.** JSON with comments and trailing commas, and Codex TOML. We read `mcpServers`, `servers`, `mcp_servers` and `context_servers` blocks, unwrapped `cmd /c` and `sh -c`, and parsed the package spec for `npx`, `bunx`, `pnpm dlx`, `yarn dlx`, `npm exec`, `uvx`, `uv tool run`, `pipx run` and `docker run`.
- **Vulnerabilities and malware.** [OSV.dev](https://osv.dev), which combines the GitHub Advisory Database, the PyPA advisory database and the OpenSSF malicious-packages feed. Exact pins were checked at the pinned version. Unpinned references were checked for malicious releases of the package and for advisories that affect the current latest version.
- **Registry state.** npm and PyPI, for whether a package exists, its latest version and whether it is deprecated.
- **Secrets.** Known token formats, with placeholders and low-entropy values removed, and JWTs whose role is `anon` or `authenticated` excluded because those are public by design. Nothing was tested.
- **Rules files.** Searches for the rules filenames above, split by size, with each file downloaded at the commit the search returned. We counted only the standard filenames in the table, not variants such as `CLAUDE.md.template` or documentation pages with similar names. We decoded Unicode tag characters, counted zero-width and bidirectional control characters (ignoring the joiners that emoji and many scripts need), extracted every HTML comment, and flagged comments that address the agent or match override, concealment, exfiltration or download-and-run patterns. We reviewed every flagged file by hand.
- **Privacy and disclosure.** This study names no repository and does not list package names that nobody owns. Before publishing, we notified the maintainers of affected repositories: with a private vulnerability report where the repository accepts them, and otherwise with a short public issue. We reported committed tokens only where a private report was possible; no public issue mentions a token.

## Data and scripts

- [`data/mcp-stats.json`](data/mcp-stats.json): MCP config results.
- [`data/rules-stats.json`](data/rules-stats.json): rules file results.
- [`scripts/plan.json`](scripts/plan.json): the code search queries, split by file size.
- [`scripts/search.mjs`](scripts/search.mjs): runs the queries through the GitHub code search API.
- [`scripts/fetch.mjs`](scripts/fetch.mjs): downloads each matching file at the commit the search returned.
- [`scripts/analyze-mcp.mjs`](scripts/analyze-mcp.mjs): parses MCP configs and checks packages against OSV, npm and PyPI.
- [`scripts/analyze-rules.mjs`](scripts/analyze-rules.mjs): scans rules files for HTML comments, invisible Unicode and hidden instructions.

To reproduce, you need Node.js 20 or later and the [GitHub CLI](https://cli.github.com), signed in:

```sh
node scripts/search.mjs scripts/plan.json work
node scripts/fetch.mjs work
node scripts/analyze-mcp.mjs work results
node scripts/analyze-rules.mjs work results
```

The search step takes a few hours because of code search rate limits, and results change over time, so a new run will not match these numbers exactly. The analysis writes aggregates to `results/` and per-repository findings to `results/private/`. The aggregates include `byEcosystem`: pinning, known-vulnerable pins, malware, missing names and credentials, counted separately for npm and PyPI. A PyPI project removed for malware no longer resolves, so it is counted under missing names, as `withMalwareRecord`. The published `data/mcp-stats.json` predates this split. The family of invented names under a vendor-sounding scope is reported as counts only; set `FAMILY_SCOPE` to compute those counts for a scope.

## License

Scripts: Apache-2.0 (see [LICENSE](LICENSE)). Data and text: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
