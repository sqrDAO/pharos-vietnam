# Pharos Vietnam

Vietnamese-language community portal for [Pharos Network](https://pharosnetwork.xyz),
a Layer-1 EVM blockchain. The site introduces Pharos to the Vietnamese Web3
community: its technology, ecosystem, roadmap, guides, and news.

> Cổng thông tin cộng đồng Pharos Network tại Việt Nam. **Không phải trang chính
> thức của Pharos Network.** (A community portal — not an official Pharos site.)
> Maintained by [sqrDAO](https://www.sqrdao.com/).

## Stack

- HTML5 (multi-page, static)
- Vanilla JavaScript (ES6+) — no framework
- CSS3 with a custom design-token system
- PP Neue Montreal, self-hosted from `public/fonts/` (no third-party font requests)
- Shared head, navbar and footer as Handlebars partials (`vite-plugin-handlebars`)
- [Vite](https://vite.dev) for the dev server and production build
- Deployed on [Vercel](https://vercel.com)

The JavaScript is plain global scripts (not ES modules); Vite serves and ships
them as-is from `public/js/`, and processes the CSS and HTML at build time.

## Local Development

```bash
npm install      # once
npm run dev      # dev server with HMR → http://localhost:5173
```

Other scripts:

```bash
npm run build    # production build → dist/
npm run preview  # serve the built dist/ locally
npm run content:update  # run the weekly content updater locally (needs API keys, see below)
```

There is no lint step. The only tests cover the content pipeline (see
[Weekly content research](#weekly-content-research)).

## Deployment

Hosted on Vercel (framework preset `vite`, output `dist/`, configured in
[`vercel.json`](./vercel.json)). The Vercel git integration deploys every push to
`main` to production, and pull requests get preview deployments.

## Environment variables

Only the content updater (`npm run content:update` and the weekly workflow) needs
them. Copy `.env.example` to `.env` for local runs; in GitHub Actions the keys are
repository secrets.

| Variable | Required | What it's for |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | Claude research and Vietnamese write-up |
| `XAI_API_KEY` | Yes | Grok searches of the Pharos X accounts |
| `CLAUDE_MODEL` | No | Overrides the default Claude model |
| `XAI_MODEL` | No | Overrides the default Grok model |
| `CONTENT_LOOKBACK_DAYS` | No | Days to look back (default 28) |

## Project Structure

```
pharos-vietnam/
├── index.html          # Landing page (hero, features, ecosystem preview, roadmap, news)
├── about.html          # About Pharos Network
├── ecosystem.html      # Full ecosystem / partner projects list
├── technology.html     # Technical architecture & features
├── guide.html          # Getting-started & testnet guides
├── news.html           # News and updates
├── community.html      # Community resources
├── vite.config.js      # Vite multi-page config (declares each HTML entry)
├── vercel.json         # Vercel deployment config
├── partials/           # Shared head, navbar, footer (Handlebars; per-page values in vite.config.js)
├── scripts/            # Weekly content updater and its tests
├── css/
│   └── style.css       # Design-token system + all components
└── public/
    ├── fonts/          # Self-hosted PP Neue Montreal
    └── js/             # Copied verbatim into the build (plain global scripts)
        ├── data.js     # All site content (window.PharosData)
        ├── ecosystem.js # Ecosystem filter & rendering logic
        ├── news.js     # News grid and category filter
        └── main.js     # Navbar, mobile menu, animations, content rendering
```

## Content / Editing

All site content lives in [`public/js/data.js`](./public/js/data.js) under the global
`window.PharosData` object (ecosystem projects, news items, etc.). Edit content
there rather than in the HTML. When updating content, bump `meta.version` and
`meta.lastUpdated`, and keep `meta.sources` accurate.

Content is written in Vietnamese.

## Design

Design tokens and visual language are documented in [`DESIGN.md`](./DESIGN.md).
The implementation source of truth for tokens is the `:root` block in
[`css/style.css`](./css/style.css).

## Related Repos

- `sqrDES` (sqrDAO design system): https://github.com/sqrDAO/sqrDES
- `sqrDAO`: https://www.sqrdao.com/
- Pharos Network: https://pharosnetwork.xyz

## Weekly content research

GitHub Actions runs the content updater on Sundays at 20:00 Vietnam time and
opens a review PR. Both `ANTHROPIC_API_KEY` and `XAI_API_KEY` repository secrets
are required. Claude (`claude-sonnet-5-5`, server-side web search and fetch)
researches the web and writes Vietnamese content; three Grok
searches cover `pharos_network`, `pharos_eco`, and ecosystem partner accounts.

Research returns dated source candidates before deduplication. Each candidate
must receive an inclusion or an explicit exclusion decision; unexplained
omissions trigger a retry and then an incomplete run. A partnership and a later
product launch are separate events. Model decisions still require human review.

The default lookback is 28 days. Manual workflow dispatch accepts `lookback_days`
(14–365); locally use `CONTENT_LOOKBACK_DAYS`. The updater also looks back to the
last completed coverage date with an overlap, independently of content metadata.
Pending news candidates remain in `.content-state/state.json` until excluded or
present in the checked-out news feed. A candidate a reviewer deletes from a
weekly PR that is then merged is recorded in the same file's `reviewedOut` list
and never proposed again, even though research keeps finding it inside the
lookback window. To publish such an item later, add it to `public/js/data.js` by
hand. CI restores this state through its cache,
with a fallback to the latest retained research artifact if the cache is evicted.
Artifacts are retained for 90 days; after both stores expire, use a manual backfill.

Every run saves sanitized provider responses, candidates, conversion decisions,
validation output, URL errors and a summary in `content-artifacts/`. Inspect the
`content-research-*` Actions artifact and job summary when a run fails. Temporary
API and URL failures are retried. Failed research or validation remains a failed
job, even when valid partial content produces a build-verified review PR; the
error names each step that failed. One search result without a usable URL or date
is skipped and listed in the summary's decisions instead of failing its search.

Run the offline regression suite with:

```bash
node --test scripts/content-pipeline.test.js
```

These tests use simulated provider responses; they do not spend API credits.

## License

MIT, see [LICENSE](./LICENSE). The license covers the code; Pharos Network names and logos belong to their owners, and the sqrDAO name and logos are not licensed for reuse.
