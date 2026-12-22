import { createHash } from 'node:crypto';

/** Normalize source URLs for deduplication; reject non-HTTP URLs. */
// Allowed ecosystem categories: exactly the filter buttons in ecosystem.html.
// ecosystem.js filters on an exact category match, so any other value hides
// the project from every filter except "Tất cả". Finer labels go in tags.
export const ECOSYSTEM_CATEGORIES = [
  "RWA / DeFi",
  "Hạ tầng",
  "Ví & Thanh toán",
  "NFT & Cộng đồng",
  "Đầu tư & Đối tác",
];

export function canonicalUrl(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Expected an HTTP source URL');
  if (['twitter.com', 'www.twitter.com', 'www.x.com'].includes(url.hostname)) url.hostname = 'x.com';
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('utm_') || ['ref_src', 's', 't'].includes(key)) url.searchParams.delete(key);
  }
  return url.toString().replace(/\/$/, '');
}

/** Detect the bare Pharos homepage, which is not a project's own website. */
export function isPharosHomepage(value) {
  try {
    const url = new URL(canonicalUrl(value));
    return ['pharos.xyz', 'www.pharos.xyz'].includes(url.hostname) && url.pathname === '/';
  } catch { return false; }
}

/** Accept only real calendar dates in YYYY-MM-DD form. */
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

/** Choose a backfill start that preserves incomplete coverage and overlap. */
export function coverageStart(lastCompleted, today, lookback) {
  const days = Number(lookback);
  if (!Number.isInteger(days) || days < 14 || days > 365) throw new Error('CONTENT_LOOKBACK_DAYS must be an integer from 14 to 365');
  if (!validDate(today) || (lastCompleted && (!validDate(lastCompleted) || lastCompleted > today))) throw new Error('Invalid coverage date');
  const baseline = Date.parse(today) - days * 86400000;
  // Keep a seven-day overlap, and never skip an incomplete interval.
  return new Date(lastCompleted ? Math.min(baseline, Date.parse(lastCompleted) - 7 * 86400000) : baseline).toISOString().slice(0, 10);
}

/**
 * Split pending candidates against the URLs already on main. Landed ones are
 * dropped. A candidate whose proposing PR was merged (another candidate from
 * the same batch landed) but which is itself absent was deleted by the
 * reviewer; without this it would be re-proposed every week. A batch with
 * nothing landed is treated as unmerged and kept.
 */
export function splitReviewedOut(pending, knownUrls, reviewedOut = new Set()) {
  const landed = c => knownUrls.has(canonicalUrl(c.url));
  const merged = new Set(pending.filter(c => c?.proposedIn && landed(c)).map(c => c.proposedIn));
  const kept = [], removed = [];
  for (const c of pending) {
    if (landed(c)) continue;
    // reviewedOut remembers earlier deletions: research re-finds a post for as
    // long as it sits inside the lookback window, long after it left pending.
    const deleted = (c?.proposedIn && merged.has(c.proposedIn)) || reviewedOut.has(canonicalUrl(c.url));
    (deleted ? removed : kept).push(c);
  }
  return { kept, removed };
}

/**
 * Deduplicate candidates by canonical URL. Research re-finds retained posts
 * every run, untagged; a re-found copy keeps the batch tag of the retained one
 * it replaces, or splitReviewedOut could not tell it was deleted in review.
 */
export function mergeByUrl(candidates) {
  const byUrl = new Map(), invalid = [];
  for (const c of candidates) {
    let key;
    try { key = canonicalUrl(c?.url); } catch { invalid.push(c); continue; }
    const prev = byUrl.get(key);
    byUrl.set(key, prev?.proposedIn && !c.proposedIn ? { ...c, proposedIn: prev.proposedIn } : c);
  }
  return { merged: [...byUrl.values()], invalid };
}

/**
 * Validate dated research candidates and assign stable IDs from their URLs.
 * With onReject, a bad candidate is reported and skipped so it can't discard the
 * good ones beside it. Several candidates that are all bad still throw: that
 * points at a broken response, not one weak result.
 */
export function parseCandidates(payload, from, to, onReject) {
  if (!payload || !Array.isArray(payload.candidates)) throw new Error('Research must return a candidates array');
  const parsed = [];
  const rejected = [];
  for (const c of payload.candidates) {
    try { parsed.push(parseCandidate(c, from, to)); }
    catch (error) {
      if (!onReject) throw error;
      rejected.push([c, error]);
    }
  }
  if (rejected.length > 1 && !parsed.length) throw new Error(`All ${rejected.length} candidates were invalid: ${rejected[0][1].message}`);
  for (const [c, error] of rejected) onReject(c, error.message);
  return parsed;
}

function parseCandidate(c, from, to) {
  if (!c || !validDate(c.date) || c.date < from || c.date > to ||
    ![c.title, c.summary].every(v => typeof v === 'string' && v.trim())) throw new Error('Invalid or out-of-window research candidate');
  const url = canonicalUrl(c.url);
  const parsed = new URL(url);
  if (parsed.hostname === 'x.com' && !/^\/[^/]+\/status\/\d+$/.test(parsed.pathname)) throw new Error('X candidates require a post URL');
  if (parsed.hostname === 'vertexaisearch.cloud.google.com') throw new Error('Resolve grounding URLs before candidate conversion');
  return { id: createHash('sha256').update(url).digest('hex').slice(0, 20), url, date: c.date, title: c.title, summary: c.summary };
}

const STRING = { type: 'string' };
/** Every property is required unless listed as optional; the API needs additionalProperties: false. */
const objectSchema = (properties, optional = []) => ({
  type: 'object', properties, additionalProperties: false,
  required: Object.keys(properties).filter(k => !optional.includes(k)),
});
const newsItemSchema = categories => objectSchema({
  id: STRING, title: STRING, category: { type: 'string', enum: categories }, date: STRING,
  summary: STRING, content: STRING, link: STRING, source: STRING,
});

/** JSON schema for the news conversion: one include or explained exclude per candidate. */
export function decisionsSchema(newsCategories) {
  return objectSchema({ decisions: { type: 'array', items: { anyOf: [
    objectSchema({ candidateId: STRING, action: { const: 'include' }, item: newsItemSchema(newsCategories) }),
    objectSchema({ candidateId: STRING, action: { const: 'exclude' }, reason: { const: 'duplicate' }, duplicateOf: STRING }),
    objectSchema({ candidateId: STRING, action: { const: 'exclude' }, reason: { const: 'out_of_scope' }, explanation: STRING }),
  ] } } });
}

/** JSON schema for directory research; techSpecs may only use keys the site already has. */
export function contentSchema(newsCategories, techKeys) {
  return objectSchema({
    news: { type: 'array', items: newsItemSchema(newsCategories) },
    ecosystem: { type: 'array', items: objectSchema({
      id: STRING, name: STRING, category: { type: 'string', enum: ECOSYSTEM_CATEGORIES }, icon: STRING,
      description: STRING, tags: { type: 'array', items: STRING }, website: STRING, status: STRING,
    }) },
    techSpecs: objectSchema(Object.fromEntries(techKeys.map(k => [k, STRING])), techKeys),
    sources: { type: 'array', items: STRING },
  });
}

/** One line naming each step that failed, for the job log. */
export function describeErrors(errors) {
  return errors.map(e => {
    const step = [e.phase, e.name].filter(Boolean).join(' ') || 'other';
    const reason = String(e.reason ?? 'unknown').split('\n')[0];
    return `${step}: ${reason.length > 200 ? `${reason.slice(0, 200)}…` : reason}`;
  }).join('; ');
}

/** Require one traceable decision per candidate without changing source or date. */
export function reconcileDecisions(candidates, payload, existing) {
  if (!payload || !Array.isArray(payload.decisions)) throw new Error('Missing candidate decisions');
  const expected = new Map(candidates.map(c => [c.id, c]));
  const seen = new Set();
  const items = [];
  const existingIds = new Set(existing.map(n => n.id));
  const included = payload.decisions.filter(d => d?.action === 'include');
  const includedIds = new Set(included.map(d => d.candidateId));
  // Models often cite the included item's slug rather than its candidate ID; map it back.
  const includedBySlug = new Map(included.filter(d => typeof d.item?.id === 'string').map(d => [d.item.id, d.candidateId]));
  for (const d of payload.decisions) {
    if (!d || !expected.has(d.candidateId) || seen.has(d.candidateId)) throw new Error('Unknown or repeated candidate decision');
    seen.add(d.candidateId);
    const c = expected.get(d.candidateId);
    if (d.action === 'include') {
      if (!d.item || canonicalUrl(d.item.link) !== c.url || d.item.date !== c.date) throw new Error('Conversion changed candidate source or date');
      items.push(d.item);
    } else if (d.action === 'exclude') {
      if (d.reason === 'duplicate') {
        const target = expected.has(d.duplicateOf) ? d.duplicateOf : (includedBySlug.get(d.duplicateOf) ?? d.duplicateOf);
        if (!existingIds.has(d.duplicateOf) && !(target !== d.candidateId && includedIds.has(target))) throw new Error('Duplicate exclusion must identify existing news or an included candidate');
      } else if (d.reason !== 'out_of_scope' || typeof d.explanation !== 'string' || !d.explanation.trim()) throw new Error('Exclusion requires an explicit supported reason');
    } else throw new Error('Invalid candidate action');
  }
  if (seen.size !== expected.size) throw new Error('Conversion silently omitted candidates');
  return { items, decisions: payload.decisions };
}

// Words that recur across unrelated Pharos news (English, plus unaccented
// Vietnamese words that would otherwise pass the brand heuristic below).
const GENERIC_WORDS = new Set(`pharos network realfi rwa ai defi cefi l1 l2 evm testnet mainnet devnet web3 crypto blockchain
onchain chain token tokens pros vault vaults agent agents native ecosystem foundation alliance protocol finance labs
launch launches live update updates weekly week recap news official partner partners partnership market markets
yield lending staking bridge wallet program campaign event summit community developer developers build builder builders
sinh minh kinh gian giai trong thanh tranh nhanh chung tham khai cung hang tinh chinh nhan quan thong trien
khong nhung trinh hoat dong mang thuc dung phat chuong truong nguoi trang truy giao doanh trung
usd usdc usdt btc eth credit prime private exchange global energy beta airdrop snapshot node full cross series
space center connect korea japan`.split(/\s+/));

const compact = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Distinctive subjects of a news item, as compact key → display label. */
function subjects(item, ecosystem) {
  const title = String(item.title ?? '');
  const slug = `-${item.id ?? ''}-`;
  const keys = new Map();
  for (const e of ecosystem) {
    if (typeof e?.name !== 'string' || e.name.split(/\s+/).every(w => GENERIC_WORDS.has(compact(w)))) continue;
    const byName = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(e.name)}($|[^\\p{L}\\p{N}])`, 'iu').test(title);
    if (byName || (typeof e.id === 'string' && slug.includes(`-${e.id}-`))) keys.set(compact(e.name), e.name);
  }
  // Vietnamese titles are Title Case, so "capitalized" alone means nothing; keep only
  // brand-shaped words: CamelCase, letters+digits, ACRONYMS, $TICKERS, or long ASCII names.
  for (const raw of title.split(/[\s,.:;!?()[\]"“”‘’'/&–—-]+/)) {
    const w = raw.replace(/^\$/, '');
    const key = compact(w);
    if (key.length < 2 || GENERIC_WORDS.has(key) || !/^[A-Za-z0-9+]+$/.test(w)) continue;
    if (raw.startsWith('$') || /[a-z][A-Z]/.test(w) || (/\d/.test(w) && /[a-z]/i.test(w)) ||
      /^[A-Z]{2,}\+?$/.test(w) || /^[A-Z][a-z]{3,}$/.test(w)) keys.set(key, keys.get(key) ?? w);
  }
  return keys;
}

// "Silo" ~ "SiloFinance", "Prosper" ~ "ProsperTicker"; short keys must match exactly.
const sameSubject = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/**
 * Flag new news items that name the same distinctive project/subject as an existing
 * item, or an earlier item in the same batch, dated within ±windowDays. Flags are
 * advisory: a partnership and a later launch can legitimately share both.
 */
export function findSameEventFlags(newItems, existingItems, ecosystem = [], windowDays = 3) {
  const keyed = items => items.map(item => ({ item, keys: subjects(item, ecosystem) }));
  const existing = keyed(existingItems);
  const added = keyed(newItems);
  const flags = [];
  added.forEach(({ item, keys }, i) => {
    for (const other of [...existing, ...added.slice(0, i)]) {
      // Written as !(<=) so an unparseable date (NaN) is skipped, not treated as in-window.
      if (!(Math.abs(Date.parse(item.date) - Date.parse(other.item.date)) <= windowDays * 86400000)) continue;
      const shared = [...keys].filter(([k]) => [...other.keys.keys()].some(o => sameSubject(k, o))).map(([, label]) => label);
      if (shared.length) flags.push({ id: item.id, duplicateOf: other.item.id, date: other.item.date, shared,
        reason: `Same subject (${shared.join(', ')}) within ±${windowDays} days` });
    }
  });
  return flags;
}

/** Retry transient provider failures up to three times with a per-attempt timeout. */
export async function requestJson(url, options, { fetcher = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), timeout = 120000 } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let retry = true;
    try {
      const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(timeout) });
      if (!response.ok) {
        retry = response.status === 429 || response.status >= 500;
        // Avoid echoing upstream bodies that could contain credentials.
        throw new Error(`Provider HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      if (!retry || attempt === 2) throw error;
      await sleep(1000 * 2 ** attempt);
    }
  }
}

// Research-process meta-commentary that must never reach published copy. news.js
// renders summary/content verbatim, so each pattern below is a known leak shape.
const META_COMMENTARY = [
  // "dựa trên đoạn trích tìm kiếm": admits the copy came from a search snippet.
  ['search-snippet', /đoạn trích/iu],
  // "chưa có toàn văn bài viết": admits the full article was not read.
  ['no-full-text', /chưa có toàn văn/iu],
  // A trailing "Lưu ý: …" sentence about the source is the model's caveat slot.
  // A trailing notice about the event itself ("Lưu ý: hạn chót là 30/10.") is fine.
  ['trailing-caveat', /(?:^|[.!?]\s+)lưu ý\s*:[^.!?]*\b(?:nguồn|thông tin|bài viết|toàn văn|tìm kiếm)[^.!?]*[.!?]?\s*$/iu],
  // "Nguồn tin không cung cấp thêm chi tiết": comments on source coverage. Anchored
  // on "nguồn" so "Pharos không cung cấp thêm phần thưởng" stays publishable.
  ['source-gap', /nguồn(?: tin)? không cung cấp thêm/iu],
  // "theo kết quả tìm kiếm": cites the search step rather than the publisher.
  ['search-results', /theo kết quả tìm kiếm/iu],
];

/** Return the name of the first meta-commentary pattern a published text matches, or null. */
export function findMetaCommentary(text) {
  if (typeof text !== 'string') return null;
  return META_COMMENTARY.find(([, re]) => re.test(text))?.[0] ?? null;
}
