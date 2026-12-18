#!/usr/bin/env node
'use strict';

/**
 * Daily Dev Digest updater.
 *
 * Appends at most twelve curated learning resources per Manila calendar day to
 * `data/digest.json`, then regenerates `README.md` from that file so the log and
 * the Learning Hub site can never drift apart.
 *
 * - Every entry is `{ date, time, category, topic, title, url, summary }`.
 * - Topics rotate through the high-demand list instead of being fully random,
 *   so consecutive runs spread coverage across AI, TypeScript, Next.js, Node.js,
 *   Python and DevOps.
 * - Duplicates are rejected when either the normalized URL or the lowercased
 *   title already exists in `data/digest.json`.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const README = path.join(ROOT, 'README.md');
const DIGEST = path.join(ROOT, 'data', 'digest.json');
const USER_AGENT = 'daily-dev-digest';
const REQUEST_TIMEOUT_MS = 20_000;
const TIME_ZONE = 'Asia/Manila';
const MAX_ENTRIES_PER_DAY = 12;
const MAX_FETCH_ATTEMPTS = 9;

const TOPICS = ['ai', 'typescript', 'nextjs', 'node', 'python', 'devops'];

const TOPIC_LABELS = {
  ai: 'AI',
  typescript: 'TypeScript',
  nextjs: 'Next.js',
  node: 'Node.js',
  python: 'Python',
  devops: 'DevOps',
};

// Verified public channel IDs, grouped by topic. YouTube's RSS feeds are
// keyless and expose each channel's ~15 most recent uploads.
const VIDEO_CHANNELS = {
  ai: ['UCXUPKJO5MZQN11PqgIvyuvQ', 'UCbfYPyITQ-7l4upoX8nvctg'], // Andrej Karpathy, Two Minute Papers
  typescript: ['UCswG6FSbgZjbWtdf_hMLaow', 'UCFbNIlppjAuEX4znoulh0Cw'], // Matt Pocock, Web Dev Simplified
  nextjs: ['UCbRP3c757lWg9M-U7TyEkXA', 'UCZMli3czZnd1uoc1ShTouQw'], // Theo - t3.gg, leerob
  node: ['UC29ju8bIPH5as8OGnQzwJyA', 'UC8butISFwT-Wl7EV0hUK0BQ'], // Traversy Media, freeCodeCamp
  python: ['UCVhQ2NnY5Rskt6UjCUkJ_DA', 'UCaiL2GDNpLYH6Wokkk1VNcg'], // ArjanCodes, mCoding
  devops: ['UCdngmbVKX1Tgre699-XLlUA', 'UCfz8x0lVzJpb_dgWm9kPVrw'], // TechWorld with Nana, DevOps & AI Toolkit
};

const SOURCES = [
  { category: 'Article', label: 'dev.to articles', fetchItems: fetchArticles },
  { category: 'Video', label: 'YouTube video feeds', fetchItems: fetchVideos },
  { category: 'Repo', label: 'GitHub repositories', fetchItems: fetchRepos },
];

const pickRandom = (list) => list[Math.floor(Math.random() * list.length)];

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function decodeEntities(value) {
  return clean(value)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'");
}

/**
 * Today's date and time in Asia/Manila, independent of the host clock's zone.
 * `en-CA` renders ISO-style YYYY-MM-DD, so the heading never falls back to the
 * UTC date (which lags Manila by eight hours and mislabels pre-08:00 runs).
 */
function manilaNow(date = new Date()) {
  return {
    date: date.toLocaleDateString('en-CA', { timeZone: TIME_ZONE }),
    time: date.toLocaleTimeString('en-GB', {
      timeZone: TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
  };
}

async function get(url, headers) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`responded ${res.status} ${res.statusText}`);
  return res;
}

/**
 * Condenses a description into one or two clean sentences. Markdown/HTML tags,
 * entities and dangling whitespace are stripped before the sentence split, and
 * overly long text is cut at a word boundary.
 */
function summarize(text, fallback = '') {
  const plain = decodeEntities(String(text ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/[`*_#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!plain) return fallback;

  const sentences = plain.match(/[^.!?]+[.!?]+/g);
  let summary = sentences && sentences.length ? sentences.slice(0, 2).join(' ').trim() : plain;

  if (summary.length > 260) {
    const cutAt = summary.lastIndexOf(' ', 250);
    summary = `${summary.slice(0, cutAt > 120 ? cutAt : 250).trimEnd()}...`;
  }

  return summary;
}

/**
 * GitHub's automatic OpenGraph preview card for a repository. Accepts either a
 * `owner/repo` slug or a full github.com URL.
 *
 * Note: `githubassets.com` is not a resolvable host — GitHub serves these
 * previews from `opengraph.githubassets.com`, and the leading `1` is a cache
 * key that keeps the generated card stable.
 */
function githubPreviewUrl(repository) {
  const raw = clean(repository)
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const [owner, repo] = raw.split('/');
  if (!owner || !repo) return '';
  return `https://opengraph.githubassets.com/1/${owner}/${repo}`;
}

function isGithubUrl(value) {
  try {
    return /(^|\.)github\.com$/i.test(new URL(clean(value)).hostname);
  } catch {
    return false;
  }
}

/** `owner/repo` from a github.com URL, ignoring deeper paths. */
function githubSlugFromUrl(value) {
  try {
    const url = new URL(clean(value));
    if (!/(^|\.)github\.com$/i.test(url.hostname)) return '';
    const [owner, repo] = url.pathname.replace(/^\/+/, '').split('/');
    return owner && repo ? `${owner}/${repo.replace(/\.git$/i, '')}` : '';
  } catch {
    return '';
  }
}

/** The best automatic preview image we can infer for an entry without fetching. */
function inferImage(entry) {
  if (clean(entry.image)) return clean(entry.image);
  return isGithubUrl(entry.url) ? githubPreviewUrl(entry.url) : '';
}

function youtubeIdFromUrl(value) {
  try {
    const url = new URL(clean(value));
    const host = url.hostname.replace(/^www\./i, '');
    if (/^youtu\.be$/i.test(host)) return url.pathname.replace(/^\/+/, '').split('/')[0] || '';
    if (!/(^|\.)youtube\.com$/i.test(host)) return '';
    const fromQuery = url.searchParams.get('v');
    if (fromQuery) return fromQuery;
    const match = /^\/(?:embed|shorts|live|v)\/([\w-]+)/.exec(url.pathname);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

/**
 * Playable source for an entry. YouTube entries already store the canonical
 * watch URL, so older video rows become watchable without a migration.
 */
function inferVideoUrl(entry) {
  if (clean(entry.videoUrl)) return clean(entry.videoUrl);
  if (clean(entry.category) === 'Video' && youtubeIdFromUrl(entry.url)) return clean(entry.url);
  return '';
}

/**
 * Stable upstream identifier used for in-app previews: GitHub's `owner/repo`,
 * a YouTube video id, or the numeric DEV.to article id. DEV.to URLs only carry
 * a slug suffix (not the id), so older articles stay '' and the front end
 * resolves them by username/slug instead.
 */
function inferSourceId(entry) {
  if (clean(entry.sourceId)) return clean(entry.sourceId);
  if (isGithubUrl(entry.url)) return githubSlugFromUrl(entry.url);
  return youtubeIdFromUrl(entry.url);
}

/**
 * Fills in `image`, `videoUrl` and `sourceId` for entries saved before those
 * fields existed: GitHub links get their preview card and slug, video links
 * get their source, everything else defaults to ''.
 */
function backfillMedia(entries) {
  let changed = false;

  const next = entries.map((entry) => {
    const image = inferImage(entry);
    const videoUrl = inferVideoUrl(entry);
    const sourceId = inferSourceId(entry);
    if (image !== entry.image || videoUrl !== entry.videoUrl || sourceId !== entry.sourceId) {
      changed = true;
      return { ...entry, image, videoUrl, sourceId };
    }
    return entry;
  });

  return { entries: next, changed };
}

/**
 * DEV.to keeps uploaded-video metadata on a separate endpoint that the article
 * list payload omits. One request builds an id → embed URL index per run.
 */
let devtoVideoIndexPromise = null;

function loadDevtoVideoIndex() {
  if (!devtoVideoIndexPromise) {
    devtoVideoIndexPromise = get('https://dev.to/api/videos', { Accept: 'application/json' })
      .then((res) => res.json())
      .then((data) => {
        const index = new Map();
        if (Array.isArray(data)) {
          for (const video of data) {
            const embed = clean(video.video_source_url || video.video || video.cloudinary_video_url);
            if (video.id && embed) index.set(Number(video.id), embed);
          }
        }
        return index;
      })
      .catch(() => new Map());
  }
  return devtoVideoIndexPromise;
}

/** Pulls a playable URL out of a DEV.to article page. */
function extractVideoFromHtml(html) {
  const patterns = [
    /"video_source_url"\s*:\s*"([^"]+)"/i,
    /<meta[^>]+property="og:video:url"[^>]+content="([^"]+)"/i,
    /<meta[^>]+property="og:video"[^>]+content="([^"]+)"/i,
    /<iframe[^>]+src="([^"]+)"/i,
    /<video[^>]+src="([^"]+)"/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(String(html ?? ''));
    if (match) return decodeEntities(match[1]);
  }

  return '';
}

/**
 * Resolves the playable URL for a DEV.to post: the list field first, then the
 * site's video index, then the article page itself (the only detail endpoint
 * that actually exposes embedded video).
 */
async function resolveDevtoVideoUrl(article) {
  const direct = clean(article.video_source_url);
  if (direct) return direct;

  const index = await loadDevtoVideoIndex();
  if (article.id && index.has(Number(article.id))) return index.get(Number(article.id));

  const pageUrl = clean(article.path) ? `https://dev.to${clean(article.path)}` : clean(article.url);
  if (!pageUrl) return '';

  try {
    const html = await (await get(pageUrl, { Accept: 'text/html' })).text();
    return extractVideoFromHtml(html);
  } catch (error) {
    console.warn(`DEV.to video lookup failed for ${pageUrl}: ${error.message}`);
    return '';
  }
}

async function fetchArticles(topic) {
  const url = `https://dev.to/api/articles?tag=${encodeURIComponent(topic)}&top=7&per_page=20`;
  const data = await (await get(url, { Accept: 'application/json' })).json();
  if (!Array.isArray(data)) throw new Error('unexpected dev.to payload');

  const videoIndex = await loadDevtoVideoIndex();
  const items = data.map((article) => ({
    title: clean(article.title),
    url: clean(article.url || article.canonical_url),
    image: clean(article.cover_image || article.social_image || ''),
    summary: summarize(article.description, `A practical #${topic} article from the dev.to community.`),
    videoUrl: clean(article.video_source_url) || videoIndex.get(Number(article.id)) || '',
    sourceId: article.id ? String(article.id) : '',
    article,
  }));

  // Only a few DEV.to posts are videos; spend detail requests on those.
  const videoPosts = items.filter((item) => {
    if (item.videoUrl || !item.title || !item.url) return false;
    const tags = String(item.article.tag_list || '')
      .toLowerCase()
      .split(',')
      .map((tag) => tag.trim());
    return tags.includes('video') || /video/i.test(clean(item.article.type_of));
  });

  await Promise.all(
    videoPosts.slice(0, 3).map(async (item) => {
      item.videoUrl = await resolveDevtoVideoUrl(item.article);
    }),
  );

  return items.filter((item) => item.title && item.url).map(({ article, ...item }) => item);
}

async function fetchVideos(topic) {
  const channelId = pickRandom(VIDEO_CHANNELS[topic] || []);
  if (!channelId) return [];

  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
  const xml = await (await get(url, { Accept: 'application/xml' })).text();

  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map(([, entry]) => {
      const videoUrl = clean((entry.match(/<link rel="alternate" href="([^"]+)"/) || [])[1]);
      const thumbnail = clean((entry.match(/<media:thumbnail url="([^"]+)"/) || [])[1]);
      const videoId = (/[?&]v=([\w-]+)/.exec(videoUrl) || [])[1];

      return {
        title: decodeEntities((entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
        url: videoUrl,
        image: thumbnail || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''),
        videoUrl,
        sourceId: videoId || '',
        summary: summarize(
          (entry.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1],
          `A recent #${topic} video from a hand-picked developer channel.`,
        ),
      };
    })
    .filter((item) => item.title && /^https:\/\/www\.youtube\.com\/watch\?v=/.test(item.url));
}

async function fetchRepos(topic) {
  const query = encodeURIComponent(`topic:${topic} stars:>500`);
  const url = `https://api.github.com/search/repositories?q=${query}&sort=updated&per_page=20`;
  const data = await (await get(url, { Accept: 'application/vnd.github+json' })).json();
  if (!Array.isArray(data.items)) throw new Error('unexpected GitHub payload');

  return data.items
    .map((repo) => {
      const fallback = `A widely used ${clean(repo.language) || topic} repository with ${Number(
        repo.stargazers_count || 0,
      ).toLocaleString('en-US')} GitHub stars.`;
      return {
        title: clean(repo.full_name),
        url: clean(repo.html_url),
        image: githubPreviewUrl(repo.full_name),
        videoUrl: '',
        sourceId: clean(repo.full_name),
        summary: summarize(repo.description, fallback),
      };
    })
    .filter((item) => item.title && item.url);
}

/**
 * Canonical form of a URL for duplicate detection. Query parameters (tracking
 * tags, pagination, share IDs) and trailing slashes are dropped. YouTube watch
 * URLs are the one exception: their `v` parameter identifies the video, so it
 * is kept while every other parameter is stripped.
 */
function normalizeUrl(value) {
  const raw = clean(value);
  if (!raw) return '';

  let url;
  try {
    url = new URL(raw);
  } catch {
    return raw.replace(/[?#].*$/, '').replace(/\/+$/, '');
  }

  const isYouTubeWatch = /(^|\.)youtube\.com$/i.test(url.hostname) && url.pathname === '/watch';
  const videoId = isYouTubeWatch ? url.searchParams.get('v') : null;
  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${pathname}${videoId ? `?v=${videoId}` : ''}`;
}

/** Canonical form of an entry title: unescaped, whitespace-collapsed, lowercased. */
function normalizeTitle(value) {
  return clean(String(value ?? '').replace(/\\([\[\]])/g, '$1')).toLowerCase();
}

/** Normalized URLs and titles of every entry already curated. */
function collectSeen(entries) {
  const urls = new Set();
  const titles = new Set();

  for (const entry of entries) {
    urls.add(normalizeUrl(entry.url));
    titles.add(normalizeTitle(entry.title));
  }

  return { urls, titles };
}

/** True when either the normalized URL or the lowercased title is already logged. */
function isDuplicate(item, seen) {
  return seen.urls.has(normalizeUrl(item.url)) || seen.titles.has(normalizeTitle(item.title));
}

function normalizeEntry(entry) {
  return {
    date: clean(entry.date),
    time: clean(entry.time),
    category: clean(entry.category) || 'Article',
    topic: clean(entry.topic).toLowerCase(),
    title: clean(entry.title),
    url: clean(entry.url),
    image: clean(entry.image),
    videoUrl: clean(entry.videoUrl),
    sourceId: clean(entry.sourceId),
    summary: clean(entry.summary),
  };
}

const isValidEntry = (entry) =>
  Boolean(entry && typeof entry === 'object' && clean(entry.date) && clean(entry.title) && clean(entry.url));

/**
 * Legacy README bullets, kept so a fresh clone can rebuild `data/digest.json`
 * from the log if the data file is ever missing:
 * - **[08:00 PHT]** [Article | #ai]: [Title](https://example.com/post)
 */
const LEGACY_ENTRY_PATTERN =
  /^-\s+\*\*\[(\d{1,2}:\d{2})\s+PHT\]\*\*\s+\[([^|\]]+?)\s*\|\s*#([\w-]+)\]:\s+\[(.+)\]\((\S+)\)\s*$/;

function parseLegacyReadme(readme) {
  const entries = [];
  let currentDate = '';

  for (const line of readme.split(/\r?\n/)) {
    const heading = /^###\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line.trim());
    if (heading) {
      currentDate = heading[1];
      continue;
    }

    const match = LEGACY_ENTRY_PATTERN.exec(line.trim());
    if (!match || !currentDate) continue;

    const [, time, category, topic, title, url] = match;
    entries.push(
      normalizeEntry({
        date: currentDate,
        time,
        category,
        topic,
        title,
        url,
        summary: '',
      }),
    );
  }

  return entries;
}

/** Reads data/digest.json, falling back to a one-time import from README.md. */
function readDigest() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DIGEST, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('expected a JSON array');
    return parsed.filter(isValidEntry).map(normalizeEntry);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`data/digest.json could not be read: ${error.message}`);
    }

    // One-time migration: rebuild the data file from the existing markdown log
    // so a fresh clone never loses history.
    const legacy = fs.existsSync(README) ? parseLegacyReadme(fs.readFileSync(README, 'utf8')) : [];
    if (legacy.length) console.log(`Imported ${legacy.length} legacy README entries into data/digest.json.`);
    return legacy;
  }
}

function writeDigest(entries) {
  fs.mkdirSync(path.dirname(DIGEST), { recursive: true });
  fs.writeFileSync(DIGEST, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
}

/** Newest entry first: date descending, then time descending. */
function compareNewestFirst(a, b) {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  return a.time < b.time ? 1 : a.time > b.time ? -1 : 0;
}

function escapeMarkdownTitle(title) {
  return clean(title).replace(/([\[\]])/g, '\\$1');
}

function renderEntry(entry) {
  const title = escapeMarkdownTitle(entry.title);
  const url = entry.url.replace(/\)/g, '%29');
  const time = entry.time ? `[${entry.time} PHT]` : '[PHT]';
  const lines = [`- **${time}** [${entry.category} | #${entry.topic}]: [${title}](${url})`];
  if (entry.summary) lines.push(`  > ${entry.summary}`);
  return lines.join('\n');
}

/**
 * Rebuilds README.md from the digest: a short intro, a stats line and one
 * `### YYYY-MM-DD` section per active day in chronological order.
 */
function renderReadme(entries) {
  const sorted = [...entries].sort(compareNewestFirst).reverse();
  const days = [...new Set(sorted.map((entry) => entry.date))].sort();
  const topicCounts = new Map();

  for (const entry of sorted) {
    topicCounts.set(entry.topic, (topicCounts.get(entry.topic) || 0) + 1);
  }

  const topTopic = [...topicCounts.entries()].sort(
    (a, b) => b[1] - a[1] || TOPICS.indexOf(a[0]) - TOPICS.indexOf(b[0]),
  )[0];

  const lines = [
    '# Daily Dev Digest',
    '',
    'Automatically curates high-demand industry learning resources across **AI, TypeScript, Next.js, Node.js, Python, and DevOps**. Every day a scheduled GitHub Actions workflow picks fresh articles, videos, and repositories from keyless public sources, then syncs both this log and the [dailydev-digest.netlify.app](https://dailydev-digest.netlify.app/) — no API keys, no duplicates.',
    '',
    `**${sorted.length} curated resources · ${days.length} active days · up to ${MAX_ENTRIES_PER_DAY} per day**${
      topTopic ? ` · top topic: ${TOPIC_LABELS[topTopic[0]] || topTopic[0]}` : ''
    } · timestamps in Asia/Manila (PHT).`,
    '',
    '## Daily Log',
  ];

  for (const day of days) {
    lines.push('', `### ${day}`, '');
    const dayEntries = sorted.filter((entry) => entry.date === day).sort((a, b) => (a.time < b.time ? -1 : 1));
    lines.push(dayEntries.map(renderEntry).join('\n\n'));
  }

  return `${lines.join('\n')}\n`;
}

/** Writes README.md only when the generated markdown actually changed. */
function syncReadme(entries) {
  const markdown = renderReadme(entries);
  const current = fs.existsSync(README) ? fs.readFileSync(README, 'utf8') : '';
  if (current === markdown) return false;

  fs.writeFileSync(README, markdown, 'utf8');
  return true;
}

/** Topic order for this run, rotated by how many entries already exist. */
function rotationOrder(seed) {
  const offset = ((seed % TOPICS.length) + TOPICS.length) % TOPICS.length;
  return TOPICS.map((_, index) => TOPICS[(index + offset) % TOPICS.length]);
}

function buildEntry({ date, time, category, topic, item }) {
  return {
    date,
    time,
    category,
    topic,
    title: clean(item.title),
    url: clean(item.url),
    image: clean(item.image),
    videoUrl: clean(item.videoUrl),
    sourceId: clean(item.sourceId),
    summary: clean(item.summary),
  };
}

async function main() {
  const { date, time } = manilaNow();
  const backfilled = backfillMedia(readDigest());

  const entries = backfilled.entries;
  if (backfilled.changed) {
    writeDigest(entries);
    console.log('Backfilled missing image/videoUrl/sourceId fields in data/digest.json.');
  }

  // Keep the markdown mirror in sync even when there is nothing new to add.
  if (syncReadme(entries)) console.log('Regenerated README.md from data/digest.json.');

  const todaysEntries = entries.filter((entry) => entry.date === date);
  if (todaysEntries.length >= MAX_ENTRIES_PER_DAY) {
    console.log(`${date} already has ${todaysEntries.length} entries; nothing to do.`);
    return 0;
  }

  const seen = collectSeen(entries);
  const failures = [];
  let attempts = 0;
  let responses = 0;

  search: for (const topic of rotationOrder(entries.length)) {
    for (const source of shuffle(SOURCES)) {
      if (attempts >= MAX_FETCH_ATTEMPTS) break search;
      attempts += 1;

      let items;
      try {
        items = await source.fetchItems(topic);
        responses += 1;
      } catch (error) {
        console.warn(`${source.label} failed for #${topic}: ${error.message}`);
        failures.push(error);
        continue;
      }

      const fresh = items.find((item) => !isDuplicate(item, seen));
      if (!fresh) {
        console.log(`No unseen item from ${source.label} for #${topic}; continuing.`);
        continue;
      }

      const entry = buildEntry({ date, time, category: source.category, topic, item: fresh });
      const nextEntries = [entry, ...entries];

      writeDigest(nextEntries);
      syncReadme(nextEntries);

      console.log(`Added ${entry.category} | #${entry.topic} at ${entry.time} PHT: ${entry.title}`);
      console.log(renderEntry(entry));
      return 0;
    }
  }

  if (responses === 0 && failures.length > 0) {
    throw new Error('Every source failed; no entry written.');
  }

  console.log('All sources responded but none offered an unseen item; no entry written.');
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(`daily-digest update failed: ${error.message}`);
      process.exitCode = 1;
    });
}

module.exports = {
  MAX_ENTRIES_PER_DAY,
  TOPICS,
  backfillMedia,
  extractVideoFromHtml,
  githubPreviewUrl,
  inferImage,
  inferSourceId,
  inferVideoUrl,
  isDuplicate,
  isGithubUrl,
  manilaNow,
  normalizeUrl,
  parseLegacyReadme,
  readDigest,
  renderReadme,
  resolveDevtoVideoUrl,
  rotationOrder,
  summarize,
  syncReadme,
  writeDigest,
};
