#!/usr/bin/env node
'use strict';

/**
 * Appends one curated learning resource to README.md per run, up to five per
 * day, grouped under a `### YYYY-MM-DD` heading (Asia/Manila calendar).
 *
 * - Skips the run when today's heading already holds 5 or more entries.
 * - Picks a random topic from the high-demand list and one of three keyless
 *   public sources: dev.to articles, YouTube channel feeds, GitHub repos.
 * - Appends the first item whose normalized URL and lowercased title are both
 *   new to README.md, stamped with the current Manila time.
 */

const fs = require('node:fs');
const path = require('node:path');

const README = path.join(__dirname, '..', 'README.md');
const USER_AGENT = 'daily-dev-digest';
const REQUEST_TIMEOUT_MS = 20_000;
const TIME_ZONE = 'Asia/Manila';
const MAX_ENTRIES_PER_DAY = 5;

const TOPICS = ['ai', 'typescript', 'nextjs', 'node', 'python', 'devops'];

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

/** Today's date and time in Asia/Manila, independent of the host clock's zone. */
function manilaNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const part = (type) => parts.find((entry) => entry.type === type)?.value ?? '';
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    time: `${part('hour')}:${part('minute')}`,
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

async function fetchArticles(topic) {
  const url = `https://dev.to/api/articles?tag=${encodeURIComponent(topic)}&top=7&per_page=20`;
  const data = await (await get(url, { Accept: 'application/json' })).json();
  if (!Array.isArray(data)) throw new Error('unexpected dev.to payload');

  return data
    .map((article) => ({
      title: clean(article.title),
      url: clean(article.url || article.canonical_url),
    }))
    .filter((item) => item.title && item.url);
}

async function fetchVideos(topic) {
  const channelId = pickRandom(VIDEO_CHANNELS[topic] || []);
  if (!channelId) return [];

  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
  const xml = await (await get(url, { Accept: 'application/xml' })).text();

  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
    .map(([, entry]) => ({
      title: decodeEntities((entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
      url: clean((entry.match(/<link rel="alternate" href="([^"]+)"/) || [])[1]),
    }))
    .filter((item) => item.title && /^https:\/\/www\.youtube\.com\/watch\?v=/.test(item.url));
}

async function fetchRepos(topic) {
  const query = encodeURIComponent(`topic:${topic} stars:>500`);
  const url = `https://api.github.com/search/repositories?q=${query}&sort=updated&per_page=20`;
  const data = await (await get(url, { Accept: 'application/vnd.github+json' })).json();
  if (!Array.isArray(data.items)) throw new Error('unexpected GitHub payload');

  return data.items
    .map((repo) => {
      const description = clean(repo.description);
      const cutAt = description.lastIndexOf(' ', 87);
      const shortDescription =
        description.length > 90
          ? `${description.slice(0, cutAt > 40 ? cutAt : 87).trimEnd()}...`
          : description;
      return {
        title: shortDescription ? `${clean(repo.full_name)} — ${shortDescription}` : clean(repo.full_name),
        url: clean(repo.html_url),
      };
    })
    .filter((item) => item.title && item.url);
}

function formatEntry({ time, category, topic, item }) {
  const title = item.title.replace(/([\[\]])/g, '\\$1');
  return `- **[${time} PHT]** [${category} | #${topic}]: [${title}](${item.url})`;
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

// Matches entries written by formatEntry(), e.g.
// - **[08:00 PHT]** [Article | #ai]: [Title](https://example.com/post)
const ENTRY_PATTERN = /^-\s+\*\*\[[^\]]*\]\*\*\s+\[[^\]]*\]:\s+\[(.+)\]\((\S+)\)\s*$/;

/** Collects the normalized URLs and titles of every entry already in README.md. */
function collectLoggedEntries(readme) {
  const urls = new Set();
  const titles = new Set();

  for (const line of readme.split(/\r?\n/)) {
    const match = ENTRY_PATTERN.exec(line.trim());
    if (!match) continue;

    const [, title, url] = match;
    urls.add(normalizeUrl(url));
    titles.add(normalizeTitle(title));
  }

  return { urls, titles };
}

/** True when either the normalized URL or the lowercased title is already logged. */
function isDuplicate(item, seen) {
  return seen.urls.has(normalizeUrl(item.url)) || seen.titles.has(normalizeTitle(item.title));
}

/**
 * Returns the line range of today's heading and how many bullets sit under it.
 * The section ends at the next heading or at end of file.
 */
function findTodaysSection(lines, date) {
  const heading = `### ${date}`;
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return null;

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^#{1,6}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }

  const bullets = lines.slice(start + 1, end).filter((line) => /^-\s/.test(line.trim())).length;
  return { start, end, bullets };
}

function readmeWithDateHeading(readme, date) {
  const body = readme.replace(/\s+$/, '');
  return `${body}\n\n### ${date}\n`;
}

function addEntry(line, readme, date) {
  const lines = readme.replace(/\s+$/, '').split(/\r?\n/);
  const section = findTodaysSection(lines, date);
  if (!section) return `${readme.replace(/\s+$/, '')}\n\n### ${date}\n${line}\n`;

  lines.splice(section.end, 0, line);
  return `${lines.join('\n')}\n`;
}

async function main() {
  const { date, time } = manilaNow();
  let readme = fs.readFileSync(README, 'utf8');

  let section = findTodaysSection(readme.split(/\r?\n/), date);
  if (!section) {
    readme = readmeWithDateHeading(readme, date);
    fs.writeFileSync(README, readme, 'utf8');
    console.log(`Added heading "### ${date}".`);
    section = findTodaysSection(readme.split(/\r?\n/), date);
  }

  if (section.bullets >= MAX_ENTRIES_PER_DAY) {
    console.log(`${date} already has ${section.bullets} entries; nothing to do.`);
    return 0;
  }

  const topic = pickRandom(TOPICS);
  const failures = [];
  const seen = collectLoggedEntries(readme);

  // Try the randomly ordered sources in turn so a source that is rate limited,
  // down, or already fully quoted in README.md cannot stall the daily commit.
  for (const source of shuffle(SOURCES)) {
    let items;
    try {
      items = await source.fetchItems(topic);
    } catch (error) {
      console.warn(`${source.label} failed: ${error.message}`);
      failures.push(error);
      continue;
    }

    const fresh = items.find((item) => !isDuplicate(item, seen));
    if (!fresh) {
      console.log(`No unseen item from ${source.label} for #${topic}; trying another source.`);
      continue;
    }

    const entry = formatEntry({ time, category: source.category, topic, item: fresh });
    fs.writeFileSync(README, addEntry(entry, readme, date), 'utf8');
    console.log(`Appended ${source.category} | #${topic} at ${time} PHT: ${fresh.title}`);
    console.log(entry);
    return 0;
  }

  if (failures.length === SOURCES.length) {
    throw new Error('Every source failed; no entry written.');
  }

  console.log('All sources responded but none offered an unseen item; no entry written.');
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(`daily-digest update failed: ${error.message}`);
    process.exitCode = 1;
  });
