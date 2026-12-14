#!/usr/bin/env node
'use strict';

/**
 * Appends one curated learning resource to README.md per run.
 *
 * - Skips the run entirely when today's UTC date is already in README.md.
 * - Picks a random topic from the high-demand list and one of three keyless
 *   public sources: dev.to articles, YouTube channel feeds, GitHub repos.
 * - Appends the first item whose URL is not already in README.md.
 */

const fs = require('node:fs');
const path = require('node:path');

const README = path.join(__dirname, '..', 'README.md');
const USER_AGENT = 'daily-dev-digest';
const REQUEST_TIMEOUT_MS = 20_000;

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

const utcToday = () => new Date().toISOString().slice(0, 10);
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

async function get(url, headers) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`responded ${res.status} ${res.statusText}`);
  return res;
}

async function fetchArticles(topic) {
  const url = `https://dev.to/api/articles?tag=${encodeURIComponent(topic)}&top=7&per_page=15`;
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
  const url = `https://api.github.com/search/repositories?q=${query}&sort=updated&per_page=15`;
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

function formatEntry({ date, category, topic, item }) {
  const title = item.title.replace(/([\[\]])/g, '\\$1');
  return `- **${date}** [${category} | #${topic}]: [${title}](${item.url})`;
}

function appendToReadme(readme, entry) {
  const body = readme.replace(/\s+$/, '');
  fs.writeFileSync(README, `${body}\n\n${entry}\n`, 'utf8');
}

async function main() {
  const date = utcToday();
  const readme = fs.readFileSync(README, 'utf8');

  if (readme.includes(date)) {
    console.log(`README.md already has an entry for ${date}; nothing to do.`);
    return 0;
  }

  const topic = pickRandom(TOPICS);
  const failures = [];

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

    const fresh = items.find((item) => !readme.includes(item.url));
    if (!fresh) {
      console.log(`No unseen item from ${source.label} for #${topic}; trying another source.`);
      continue;
    }

    const entry = formatEntry({ date, category: source.category, topic, item: fresh });
    appendToReadme(readme, entry);
    console.log(`Appended ${source.category} | #${topic}: ${fresh.title}`);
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
