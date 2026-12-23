'use strict';

/**
 * Daily Dev Digest — Learning Hub
 *
 * Reads data/digest.json (the single source of truth written by
 * scripts/update-log.js), renders the bento stats, spotlight, filters and card
 * grid, and keeps bookmarks in localStorage. No frameworks, no build step.
 */

const DATA_URL = 'data/digest.json';
const STORAGE_KEY = 'ddd.saved.v1';
const HISTORY_KEY = 'digest_history';
const HISTORY_LIMIT = 30;
const TOAST_DURATION_MS = 2200;

const TOPICS = ['ai', 'typescript', 'nextjs', 'node', 'python', 'devops'];

const TOPIC_META = {
  ai: {
    label: 'AI',
    badge: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
    dot: 'bg-violet-400',
    gradient: 'bg-gradient-to-br from-violet-500/30 via-zinc-900 to-zinc-950',
  },
  typescript: {
    label: 'TypeScript',
    badge: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    dot: 'bg-sky-400',
    gradient: 'bg-gradient-to-br from-sky-500/30 via-zinc-900 to-zinc-950',
  },
  nextjs: {
    label: 'Next.js',
    badge: 'border-zinc-400/25 bg-zinc-400/10 text-zinc-200',
    dot: 'bg-zinc-300',
    gradient: 'bg-gradient-to-br from-zinc-400/20 via-zinc-900 to-zinc-950',
  },
  node: {
    label: 'Node.js',
    badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
    gradient: 'bg-gradient-to-br from-emerald-500/25 via-zinc-900 to-zinc-950',
  },
  python: {
    label: 'Python',
    badge: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
    gradient: 'bg-gradient-to-br from-amber-500/25 via-zinc-900 to-zinc-950',
  },
  devops: {
    label: 'DevOps',
    badge: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    dot: 'bg-rose-400',
    gradient: 'bg-gradient-to-br from-rose-500/25 via-zinc-900 to-zinc-950',
  },
};

const FORMAT_META = {
  Article: { icon: 'file-text', label: 'Article' },
  Video: { icon: 'play', label: 'Video' },
  Repo: { icon: 'git-branch', label: 'Repo' },
};

const state = {
  entries: [],
  query: '',
  format: 'All',
  topic: 'All',
  savedOnly: false,
  historyOnly: false,
  saved: new Set(),
  history: [],
  activeEntry: null,
  previewToken: 0,
  lastFocused: null,
};

const el = {
  stats: document.getElementById('stats'),
  spotlight: document.getElementById('spotlight'),
  grid: document.getElementById('grid'),
  empty: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyText: document.getElementById('emptyText'),
  reset: document.getElementById('resetFilters'),
  summary: document.getElementById('resultSummary'),
  search: document.getElementById('searchInput'),
  clearSearch: document.getElementById('clearSearch'),
  topicPills: document.getElementById('topicPills'),
  tabs: document.querySelector('[role="tablist"]'),
  savedToggle: document.getElementById('savedToggle'),
  savedCount: document.getElementById('savedCount'),
  historyToggle: document.getElementById('historyToggle'),
  historyCount: document.getElementById('historyCount'),
  continueStrip: document.getElementById('continueStrip'),
  continueTitle: document.getElementById('continueTitle'),
  continueTopic: document.getElementById('continueTopic'),
  continueTime: document.getElementById('continueTime'),
  continueResume: document.getElementById('continueResume'),
  continueClear: document.getElementById('continueClear'),
  toast: document.getElementById('toast'),
  toastText: document.getElementById('toastText'),
  videoModal: document.getElementById('videoModal'),
  videoModalBackdrop: document.getElementById('videoModalBackdrop'),
  videoModalPanel: document.getElementById('videoModalPanel'),
  videoModalKind: document.getElementById('videoModalKind'),
  videoModalTopic: document.getElementById('videoModalTopic'),
  videoModalTitle: document.getElementById('videoModalTitle'),
  videoModalClose: document.getElementById('videoModalClose'),
  videoModalMedia: document.getElementById('videoModalMedia'),
  videoModalPlayer: document.getElementById('videoModalPlayer'),
  videoModalContent: document.getElementById('videoModalContent'),
  videoModalLink: document.getElementById('videoModalLink'),
  videoModalLinkLabel: document.getElementById('videoModalLinkLabel'),
  videoModalBookmark: document.getElementById('videoModalBookmark'),
  videoModalBookmarkLabel: document.getElementById('videoModalBookmarkLabel'),
};

let toastTimer = null;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function topicMeta(topic) {
  return (
    TOPIC_META[topic] || {
      label: topic ? topic.charAt(0).toUpperCase() + topic.slice(1) : 'General',
      badge: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-300',
      dot: 'bg-zinc-400',
      gradient: 'bg-gradient-to-br from-zinc-500/20 via-zinc-900 to-zinc-950',
    }
  );
}

function topicLabel(topic) {
  return topicMeta(topic).label;
}

function formatMeta(category) {
  return FORMAT_META[category] || FORMAT_META.Article;
}

function formatDate(iso, { withYear = true } = {}) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso || '—';

  const [, year, month, day] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

/** Highlights query matches inside already-escaped markup. */
function highlight(value, query) {
  const safe = escapeHtml(value);
  const needle = query.trim();
  if (!needle) return safe;

  const pattern = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(
    new RegExp(`(${pattern})`, 'gi'),
    '<mark class="rounded bg-indigo-500/25 px-0.5 text-indigo-100">$1</mark>',
  );
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function showToast(message) {
  if (!el.toast || !el.toastText) return;
  el.toastText.textContent = message;
  el.toast.classList.remove('opacity-0', 'translate-y-3');
  el.toast.classList.add('opacity-100', 'translate-y-0');

  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.toast.classList.add('opacity-0', 'translate-y-3');
    el.toast.classList.remove('opacity-100', 'translate-y-0');
  }, TOAST_DURATION_MS);
}

/* -------------------------------------------------------------------------- */
/* Bookmarks                                                                  */
/* -------------------------------------------------------------------------- */

function loadSaved() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function persistSaved() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...state.saved]));
  } catch {
    /* Private mode or storage disabled: bookmarks stay in-memory for this visit. */
  }
}

function isSaved(entry) {
  return state.saved.has(entry.url);
}

/* -------------------------------------------------------------------------- */
/* Reading history                                                            */
/* -------------------------------------------------------------------------- */

function loadHistory() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(HISTORY_KEY) || '[]');
    if (!Array.isArray(raw)) return [];

    const seen = new Set();
    const items = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const url = clean(entry.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      items.push({
        url,
        title: clean(entry.title) || url,
        category: FORMAT_META[entry.category] ? entry.category : 'Article',
        topic: clean(entry.topic).toLowerCase(),
        viewedAt: clean(entry.viewedAt) || new Date().toISOString(),
      });
      if (items.length >= HISTORY_LIMIT) break;
    }
    return items;
  } catch {
    return [];
  }
}

function persistHistory() {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
  } catch {
    /* Private mode or storage disabled: history stays in-memory for this visit. */
  }
}

function isViewed(entry) {
  if (!entry || !entry.url) return false;
  return state.history.some((item) => item.url === entry.url);
}

function formatViewedAgo(iso) {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return '';

  const elapsed = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;

  return new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Rebuilds a card entry for a history record whose source left the archive. */
function historyRecordEntry(record) {
  if (!record || !record.url) return null;

  const existing = state.entries.find((entry) => entry.url === record.url);
  if (existing) return existing;

  return {
    date: '',
    time: '',
    category: FORMAT_META[record.category] ? record.category : 'Article',
    topic: clean(record.topic).toLowerCase(),
    title: clean(record.title) || record.url,
    url: record.url,
    image: '',
    videoUrl: '',
    sourceId: '',
    summary: '',
    fromHistory: true,
  };
}

function renderHistoryUi() {
  const latest = state.history[0] || null;

  if (el.historyCount) el.historyCount.textContent = String(state.history.length);

  if (!el.continueStrip) return;
  el.continueStrip.classList.toggle('hidden', !latest);
  if (!latest) return;

  const topic = topicMeta(latest.topic);
  const title = latest.title || latest.url;

  el.continueTitle.textContent = title;
  el.continueTitle.title = title;
  el.continueTopic.textContent = `#${topic.label}`;
  el.continueTopic.className = `inline-flex items-center rounded-full border ${topic.badge} px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]`;
  el.continueTime.textContent = formatViewedAgo(latest.viewedAt);
  el.continueResume.setAttribute('aria-label', `Resume ${title}`);
}

/** Marks card Viewed badges in place without rebuilding the grid. */
function syncViewedBadges() {
  el.grid.querySelectorAll('article[data-entry]').forEach((card) => {
    const badge = card.querySelector('[data-viewed-badge]');
    if (!badge) return;
    const url = card.getAttribute('data-entry');
    badge.classList.toggle('hidden', !state.history.some((item) => item.url === url));
  });
}

function recordView(entry) {
  if (!entry || !entry.url) return;

  const record = {
    url: entry.url,
    title: clean(entry.title) || entry.url,
    category: FORMAT_META[entry.category] ? entry.category : 'Article',
    topic: clean(entry.topic).toLowerCase(),
    viewedAt: new Date().toISOString(),
  };

  state.history = [record, ...state.history.filter((item) => item.url !== record.url)].slice(
    0,
    HISTORY_LIMIT,
  );
  persistHistory();
  renderHistoryUi();
  syncViewedBadges();

  // The history feed is ordered by view time; defer reordering so clicks on
  // external links are never interrupted by a grid rebuild.
  if (state.historyOnly && !state.activeEntry) {
    window.setTimeout(() => {
      renderGrid();
      refreshIcons();
    }, 0);
  }
}

function clearHistory() {
  if (state.history.length === 0) return;

  state.history = [];
  persistHistory();
  renderHistoryUi();
  syncViewedBadges();
  if (state.historyOnly) {
    renderGrid();
    refreshIcons();
  }
  showToast('Reading history cleared');
}

function resumeLatest() {
  const latest = state.history[0];
  if (!latest) return;

  const entry = findEntry(latest.url) || historyRecordEntry(latest);
  if (!entry) return;

  if (entry.category === 'Video') {
    openVideoModal(entry);
  } else {
    openContentModal(entry);
  }
}

/* -------------------------------------------------------------------------- */
/* Data                                                                       */
/* -------------------------------------------------------------------------- */

function normalizeEntries(rawEntries) {
  const seen = new Set();

  return rawEntries
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => {
      const category = FORMAT_META[entry.category] ? entry.category : 'Article';
      return {
        date: clean(entry.date),
        time: clean(entry.time),
        category,
        topic: clean(entry.topic).toLowerCase(),
        title: clean(entry.title),
        url: clean(entry.url),
        image: clean(entry.image),
        videoUrl: clean(entry.videoUrl),
        sourceId: clean(entry.sourceId),
        summary: clean(entry.summary),
      };
    })
    .filter((entry) => {
      if (!entry.title || !entry.url || !entry.date || seen.has(entry.url)) return false;
      seen.add(entry.url);
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return a.time < b.time ? 1 : a.time > b.time ? -1 : 0;
    });
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

function renderStats() {
  const entries = state.entries;
  const total = entries.length;
  const days = new Set(entries.map((entry) => entry.date));
  const counts = new Map();
  for (const entry of entries) counts.set(entry.topic, (counts.get(entry.topic) || 0) + 1);

  const top = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || TOPICS.indexOf(a[0]) - TOPICS.indexOf(b[0]),
  )[0];
  const newest = entries[0];
  const oldest = entries[entries.length - 1];

  const cards = [
    {
      icon: 'library',
      label: 'Total curated',
      value: String(total),
      hint: total === 1 ? 'resource in the archive' : 'resources in the archive',
    },
    {
      icon: 'calendar-days',
      label: 'Active days',
      value: String(days.size),
      hint: oldest ? `since ${formatDate(oldest.date, { withYear: false })}` : 'no history yet',
    },
    {
      icon: 'flame',
      label: 'Top topic',
      value: top ? topicLabel(top[0]) : '—',
      hint: top ? `${top[1]} ${top[1] === 1 ? 'entry' : 'entries'} logged` : 'waiting for data',
    },
    {
      icon: 'refresh-cw',
      label: 'Last synced',
      value: newest && newest.time ? newest.time : '—',
      hint: newest ? `${formatDate(newest.date)} · PHT` : 'not synced yet',
    },
  ];

  el.stats.innerHTML = cards
    .map(
      (card) => `
      <div class="group relative overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-4 transition duration-300 hover:border-zinc-700/80 hover:bg-zinc-900/60 sm:p-5">
        <div class="pointer-events-none absolute -right-10 -top-12 h-24 w-24 rounded-full bg-indigo-500/10 blur-2xl transition group-hover:bg-indigo-500/20"></div>
        <div class="relative flex items-center gap-2.5">
          <span class="grid h-8 w-8 place-items-center rounded-lg border border-zinc-800 bg-zinc-900 text-indigo-300">
            <i data-lucide="${card.icon}" class="h-4 w-4"></i>
          </span>
          <span class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-500">${card.label}</span>
        </div>
        <p class="relative mt-3 truncate text-2xl font-extrabold tracking-tight text-white">${escapeHtml(card.value)}</p>
        <p class="relative mt-0.5 truncate font-mono text-[10.5px] text-zinc-500">${escapeHtml(card.hint)}</p>
      </div>`,
    )
    .join('');
}

/* -------------------------------------------------------------------------- */
/* Cover art                                                                  */
/* -------------------------------------------------------------------------- */

/** `owner/repo` for a github.com URL, or '' for anything else. */
function githubSlug(url) {
  try {
    const parsed = new URL(clean(url));
    if (!/(^|\.)github\.com$/i.test(parsed.hostname)) return '';
    const [owner, repo] = parsed.pathname.replace(/^\/+/, '').split('/');
    return owner && repo ? `${owner}/${repo.replace(/\.git$/i, '')}` : '';
  } catch {
    return '';
  }
}

/**
 * GitHub's generated OpenGraph preview card. `githubassets.com` does not
 * resolve, so the working endpoint is opengraph.githubassets.com.
 */
function githubPreview(url) {
  const slug = githubSlug(url);
  return slug ? `https://opengraph.githubassets.com/1/${slug}` : '';
}

function youtubeId(url) {
  try {
    const parsed = new URL(clean(url));
    const host = parsed.hostname.replace(/^www\./i, '');
    if (/^youtu\.be$/i.test(host)) return parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
    if (!/(^|\.)(youtube\.com|youtube-nocookie\.com)$/i.test(host)) return '';

    const queryId = parsed.searchParams.get('v');
    if (queryId) return queryId;

    const match = /^\/(?:embed|shorts|live|v)\/([\w-]+)/.exec(parsed.pathname);
    return match ? match[1] : '';
  } catch {
    /* Not a URL we can parse: no thumbnail. */
  }
  return '';
}

function vimeoId(url) {
  try {
    const parsed = new URL(clean(url));
    if (!/(^|\.)vimeo\.com$/i.test(parsed.hostname)) return '';
    return parsed.pathname.split('/').filter(Boolean).find((segment) => /^\d+$/.test(segment)) || '';
  } catch {
    return '';
  }
}

/**
 * Maps a stored video URL to an embeddable player. Returns null when the URL
 * cannot be safely played in place, so callers fall back to the original post.
 */
function videoPlayer(entry) {
  const source = clean(entry.videoUrl);
  if (!source) return null;

  let parsed;
  try {
    parsed = new URL(source);
  } catch {
    return null;
  }

  const embedId = youtubeId(source);
  if (embedId) {
    return {
      type: 'iframe',
      src: `https://www.youtube-nocookie.com/embed/${embedId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`,
    };
  }

  const vimeo = vimeoId(source);
  if (vimeo) {
    return {
      type: 'iframe',
      src: `https://player.vimeo.com/video/${vimeo}?autoplay=1&title=0&byline=0&portrait=0`,
    };
  }

  const host = parsed.hostname.replace(/^www\./i, '');
  const isDirectFile = /\.(mp4|webm|ogv|ogg|mov|m3u8|mpd)(?:$|[?#])/i.test(`${parsed.pathname}${parsed.search}`);
  const isDevtoVideo = /(^|\.)dev\.to$/i.test(host) && /^\/(?:video|media)\//i.test(parsed.pathname);

  if (isDirectFile || isDevtoVideo) {
    return { type: 'video', src: source };
  }

  return null;
}

/** Ordered list of candidate images, tried in turn so a dead link never shows. */
function imageSources(entry) {
  const sources = [];
  if (entry.image) sources.push(entry.image);

  const preview = githubPreview(entry.url);
  if (preview) sources.push(preview);

  const videoId = youtubeId(entry.url);
  if (videoId) {
    sources.push(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);
    sources.push(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  }

  return [...new Set(sources)];
}

/**
 * 16:9 media header: cover image over a stylised gradient placeholder. The
 * placeholder is always painted underneath, so a failed image simply reveals it
 * instead of a broken-image icon.
 */
function mediaBlock(entry, { priority = false, large = false, frameClass = '' } = {}) {
  const topic = topicMeta(entry.topic);
  const format = formatMeta(entry.category);
  const sources = imageSources(entry);
  const cover = sources[0] || '';
  const isVideo = entry.category === 'Video';
  const playSize = large ? 'h-14 w-14' : 'h-12 w-12';
  const playIcon = large ? 'h-6 w-6' : 'h-5 w-5';

  // Every thumbnail is a preview trigger: videos play, articles/repos open the reader.
  const action = isVideo ? 'watch' : 'preview';
  const actionLabel = isVideo
    ? `Watch video: ${entry.title}`
    : entry.category === 'Repo'
      ? `Preview repository: ${entry.title}`
      : `Read article: ${entry.title}`;
  const open = `<button type="button" data-action="${action}" data-url="${escapeHtml(entry.url)}"
        aria-label="${escapeHtml(actionLabel)}"
        class="relative block aspect-[2/1] w-full cursor-pointer overflow-hidden bg-zinc-950 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400/70 ${topic.gradient} ${frameClass}">`;

  return `
    ${open}
      <div class="absolute inset-0 flex flex-col items-center justify-center gap-2">
        <span class="grid ${large ? 'h-12 w-12' : 'h-11 w-11'} place-items-center rounded-xl border ${topic.badge} bg-black/25 backdrop-blur-sm">
          <i data-lucide="${format.icon}" class="${large ? 'h-5 w-5' : 'h-4 w-4'}"></i>
        </span>
        <span class="inline-flex items-center gap-1.5 rounded-full border ${topic.badge} bg-black/30 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em]">
          <span class="h-1.5 w-1.5 rounded-full ${topic.dot}"></span>#${escapeHtml(topic.label)}
        </span>
      </div>

      ${
        cover
          ? `<img src="${escapeHtml(cover)}" alt="${escapeHtml(entry.title)}"
              data-sources="${escapeHtml(JSON.stringify(sources))}" data-source-index="0"
              loading="${priority ? 'eager' : 'lazy'}" decoding="async" fetchpriority="${priority ? 'high' : 'auto'}"
              class="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />`
          : ''
      }

      <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-zinc-950/70 via-zinc-950/5 to-transparent"></div>

      ${
        isVideo
          ? `<div class="pointer-events-none absolute inset-0 grid place-items-center">
              <span class="grid ${playSize} place-items-center rounded-full border border-white/40 bg-black/60 text-white shadow-xl shadow-black/60 backdrop-blur-sm transition duration-300 group-hover:scale-110 group-hover:bg-black/75">
                <i data-lucide="play" class="${playIcon} ml-0.5 fill-current"></i>
              </span>
            </div>`
          : ''
      }
    </button>`;
}

function badges(entry) {
  const topic = topicMeta(entry.topic);
  const format = formatMeta(entry.category);

  return `
    <span class="inline-flex items-center gap-1.5 rounded-full border ${topic.badge} px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em]">
      <span class="h-1.5 w-1.5 rounded-full ${topic.dot}"></span>${escapeHtml(topic.label)}
    </span>
    <span class="inline-flex items-center gap-1 rounded-full border border-zinc-700/70 bg-zinc-800/50 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
      <i data-lucide="${format.icon}" class="h-3 w-3"></i>${escapeHtml(format.label)}
    </span>`;
}

function bookmarkButton(entry, size = 'sm') {
  const saved = isSaved(entry);
  const base =
    'inline-flex items-center justify-center rounded-lg border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60';
  const look = saved
    ? 'border-amber-400/40 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20'
    : 'border-zinc-800 bg-zinc-900/60 text-zinc-500 hover:border-zinc-700 hover:text-amber-200';
  const sizing = size === 'lg' ? 'h-9 w-9' : 'h-7 w-7';

  return `<button type="button" data-action="bookmark" data-url="${escapeHtml(entry.url)}" aria-pressed="${saved}"
    aria-label="${saved ? 'Remove bookmark' : 'Save resource'}" title="${saved ? 'Remove bookmark' : 'Save resource'}"
    class="${base} ${look} ${sizing}">
    <i data-lucide="star" class="h-3.5 w-3.5 ${saved ? 'fill-amber-300/90' : ''}"></i>
  </button>`;
}

function copyButton(entry) {
  return `<button type="button" data-action="copy" data-url="${escapeHtml(entry.url)}"
    aria-label="Copy URL" title="Copy URL"
    class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/60 text-zinc-500 transition hover:border-zinc-700 hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70">
    <i data-lucide="copy" class="h-3.5 w-3.5"></i>
  </button>`;
}

/** "Watch" affordance for video cards; plays in the modal when a source exists. */
function watchButton(entry, { large = false } = {}) {
  if (entry.category !== 'Video') return '';
  const sizing = large ? 'rounded-xl px-4 py-2 text-xs' : 'rounded-lg px-2.5 py-1.5 text-[11px]';

  return `<button type="button" data-action="watch" data-url="${escapeHtml(entry.url)}"
    aria-label="Watch video: ${escapeHtml(entry.title)}"
    class="inline-flex items-center gap-1.5 border border-indigo-400/30 bg-indigo-500/15 font-bold text-indigo-200 transition hover:border-indigo-400/50 hover:bg-indigo-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70 ${sizing}">
    <i data-lucide="play" class="h-3.5 w-3.5 fill-current"></i> ${large ? 'Watch video' : 'Watch'}
  </button>`;
}

/** "Read Article" / "Inspect Repo" affordance for the preview modal. */
function readButton(entry, { large = false } = {}) {
  if (entry.category === 'Video') return '';

  const isRepo = entry.category === 'Repo';
  const label = isRepo ? 'Inspect Repo' : 'Read Article';
  const icon = isRepo ? 'git-branch' : 'book-open';
  const sizing = large ? 'rounded-xl px-4 py-2 text-xs' : 'rounded-lg px-2.5 py-1.5 text-[11px]';

  return `<button type="button" data-action="preview" data-url="${escapeHtml(entry.url)}"
    aria-label="${label}: ${escapeHtml(entry.title)}"
    class="inline-flex items-center gap-1.5 border ${isRepo ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200 hover:border-emerald-400/50 hover:bg-emerald-500/25' : 'border-sky-400/30 bg-sky-500/15 text-sky-200 hover:border-sky-400/50 hover:bg-sky-500/25'} font-bold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70 ${sizing}">
    <i data-lucide="${icon}" class="h-3.5 w-3.5"></i> ${label}
  </button>`;
}

function openLink(entry, label = 'Open') {
  return `<a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer"
    class="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-[11px] font-bold text-zinc-900 transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70">
    ${label}<i data-lucide="arrow-up-right" class="h-3.5 w-3.5"></i>
  </a>`;
}

function renderSpotlight() {
  const entry = state.entries[0];
  if (!entry) {
    el.spotlight.innerHTML = '';
    return;
  }

  const query = state.query;
  el.spotlight.innerHTML = `
    <article data-entry="${escapeHtml(entry.url)}" class="group relative overflow-hidden rounded-2xl border border-zinc-800/80 bg-gradient-to-br from-indigo-500/[0.10] via-zinc-900/50 to-cyan-500/[0.06] shadow-[0_30px_80px_-50px_rgba(99,102,241,0.8)]">
      <div class="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-indigo-500/20 blur-3xl"></div>
      <div class="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-indigo-400/40 to-transparent"></div>

      <div class="relative flex flex-col md:flex-row">
        ${mediaBlock(entry, {
          priority: true,
          large: true,
          frameClass:
            'border-b border-zinc-800/70 md:aspect-auto md:min-h-[260px] md:w-[42%] md:shrink-0 md:self-stretch md:border-b-0 md:border-r',
        })}

        <div class="flex min-w-0 flex-1 flex-col justify-center p-5 sm:p-6">
          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/30 bg-indigo-400/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] text-indigo-300">
              <i data-lucide="flame" class="h-3 w-3"></i> Latest spotlight
            </span>
            ${badges(entry)}
          </div>

          <h2 class="mt-3 max-w-2xl text-lg font-bold leading-snug text-white sm:text-2xl">
            <a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer"
              class="transition hover:text-indigo-200 focus:outline-none focus-visible:underline">${highlight(entry.title, query)}</a>
          </h2>

          ${entry.summary ? `<p class="mt-2 max-w-2xl text-[13px] leading-relaxed text-zinc-400 sm:text-sm">${highlight(entry.summary, query)}</p>` : ''}

          <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            ${bookmarkButton(entry, 'lg')}
            ${watchButton(entry, { large: true })}
            ${readButton(entry, { large: true })}
            <a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer"
              class="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-zinc-900 transition hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70">
              Open resource<i data-lucide="arrow-up-right" class="h-4 w-4"></i>
            </a>
            <span class="font-mono text-[10.5px] text-zinc-500">${escapeHtml(formatDate(entry.date))} · ${escapeHtml(entry.time || '—')} PHT</span>
          </div>
        </div>
      </div>
    </article>`;
}

function renderPills() {
  const counts = new Map();
  for (const entry of state.entries) counts.set(entry.topic, (counts.get(entry.topic) || 0) + 1);

  const pill = (value, label, count) => {
    const active = state.topic === value;
    const look = active
      ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
      : 'border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200';

    return `<button type="button" data-topic="${escapeHtml(value)}" aria-pressed="${active}"
      class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70 ${look}">
      ${escapeHtml(label)}
      <span class="rounded-full bg-black/30 px-1.5 py-px font-mono text-[9.5px] ${active ? 'text-indigo-200' : 'text-zinc-500'}">${count}</span>
    </button>`;
  };

  const items = [pill('All', 'All topics', state.entries.length)];
  for (const topic of TOPICS) items.push(pill(topic, topicLabel(topic), counts.get(topic) || 0));

  el.topicPills.innerHTML = items.join('');
}

function renderGrid() {
  const query = state.query.trim().toLowerCase();
  const spotlightEntry = state.entries[0] || null;
  const defaultFeed =
    !query && state.format === 'All' && state.topic === 'All' && !state.savedOnly && !state.historyOnly;
  const pool = state.historyOnly
    ? state.history.map((record) => historyRecordEntry(record)).filter(Boolean)
    : state.entries;
  const filtered = pool.filter((entry) => {
    // The newest entry is already featured in the spotlight; only repeat it in
    // the grid once a search query or filter is active.
    if (defaultFeed && entry === spotlightEntry) return false;
    if (state.format !== 'All' && entry.category !== state.format) return false;
    if (state.topic !== 'All' && entry.topic !== state.topic) return false;
    if (state.savedOnly && !isSaved(entry)) return false;
    if (!query) return true;

    return [entry.title, entry.summary, entry.date, entry.time, entry.category, topicLabel(entry.topic), entry.url]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  el.grid.innerHTML = filtered
    .map(
      (entry) => `
      <article data-entry="${escapeHtml(entry.url)}" class="group relative flex flex-col overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-900/40 transition duration-300 hover:-translate-y-0.5 hover:border-zinc-700 hover:bg-zinc-900/70 hover:shadow-[0_24px_50px_-30px_rgba(99,102,241,0.55)] ${entry.category === 'Video' ? '' : 'cursor-pointer'}">
        ${mediaBlock(entry)}

        <div class="flex flex-1 flex-col p-5">
          <div class="flex items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5 pr-1">
              ${badges(entry)}
              <span
                data-viewed-badge
                class="${isViewed(entry) ? '' : 'hidden'} inline-flex items-center gap-1 rounded-full border border-zinc-700/60 bg-zinc-800/40 px-2 py-0.5 text-[10px] font-medium text-zinc-500"
                title="You have viewed this resource"
              >
                <i data-lucide="eye" class="h-3 w-3"></i>Viewed
              </span>
            </div>
            ${bookmarkButton(entry)}
          </div>

          <h3 class="mt-3 line-clamp-2 text-[14.5px] font-semibold leading-snug text-zinc-100">
            <a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer"
              class="transition group-hover:text-white focus:outline-none focus-visible:underline">${highlight(entry.title, state.query)}</a>
          </h3>

          <p class="mt-2 line-clamp-2 min-h-[2.6rem] text-[12.5px] leading-relaxed text-zinc-400">
            ${highlight(entry.summary || 'A hand-picked resource from the daily digest.', state.query)}
          </p>

          <div class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-3.5">
            <span class="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-zinc-500">
              <i data-lucide="calendar-clock" class="h-3.5 w-3.5"></i>${escapeHtml(formatDate(entry.date, { withYear: false }))} · ${escapeHtml(entry.time || '—')} PHT
            </span>
            <div class="flex items-center gap-1.5">
              ${watchButton(entry)}
              ${readButton(entry)}
              ${copyButton(entry)}
              ${openLink(entry)}
            </div>
          </div>
        </div>
      </article>`,
    )
    .join('');

  const hasResults = filtered.length > 0;
  el.empty.classList.toggle('hidden', hasResults);
  el.grid.classList.toggle('hidden', !hasResults);

  if (hasResults) {
    el.summary.textContent = state.historyOnly
      ? `Showing ${filtered.length} viewed ${filtered.length === 1 ? 'resource' : 'resources'} · most recent first`
      : `Showing ${filtered.length} of ${state.entries.length} ${
          state.entries.length === 1 ? 'resource' : 'resources'
        } · newest first`;
    return;
  }

  el.summary.textContent = `0 of ${pool.length} resources match`;
  if (state.historyOnly && state.history.length === 0) {
    el.emptyTitle.textContent = 'No reading history yet';
    el.emptyText.textContent =
      'Open a resource preview or its external link and it will show up here. History is stored in this browser only.';
  } else if (state.savedOnly && state.saved.size === 0) {
    el.emptyTitle.textContent = 'No bookmarks yet';
    el.emptyText.textContent = 'Tap the star on any card to keep it here. Bookmarks are stored in this browser only.';
  } else if (state.historyOnly) {
    el.emptyTitle.textContent = 'No viewed resources match those filters';
    el.emptyText.textContent = 'Try a broader search term, another topic, or clear the history view.';
  } else {
    el.emptyTitle.textContent = 'No resources match those filters';
    el.emptyText.textContent = 'Try a broader search term, another topic, or clear the saved-only view.';
  }
}

function renderAll() {
  renderStats();
  renderSpotlight();
  renderPills();
  renderHistoryUi();
  renderGrid();
  refreshIcons();
}

/* -------------------------------------------------------------------------- */
/* Interactions                                                               */
/* -------------------------------------------------------------------------- */

async function copyUrl(url) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(url);
        showToast('URL copied to clipboard');
        return;
      } catch {
        /* Permission denied or insecure context: fall through to the legacy path. */
      }
    }

    const area = document.createElement('textarea');
    area.value = url;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(area);

    if (!copied) throw new Error('execCommand copy returned false');
    showToast('URL copied to clipboard');
  } catch {
    showToast('Copy failed — open the resource instead');
  }
}

function toggleBookmark(url) {
  if (state.saved.has(url)) {
    state.saved.delete(url);
    showToast('Removed from saved');
  } else {
    state.saved.add(url);
    showToast('Saved to your bookmarks');
  }

  persistSaved();
  el.savedCount.textContent = String(state.saved.size);
  renderSpotlight();
  renderGrid();
  refreshIcons();
  if (state.activeEntry) syncModalBookmark(state.activeEntry);
}

/* -------------------------------------------------------------------------- */
/* Preview modal (video, article, repo)                                       */
/* -------------------------------------------------------------------------- */

const MODAL_KINDS = {
  video: {
    label: 'Now playing',
    icon: 'play',
    fill: 'fill-current',
    tone: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-300',
  },
  article: {
    label: 'Article reader',
    icon: 'book-open',
    fill: '',
    tone: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  },
  repo: {
    label: 'Repository preview',
    icon: 'git-branch',
    fill: '',
    tone: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  },
};

function findEntry(url) {
  const entry = state.entries.find((item) => item.url === url);
  if (entry) return entry;

  const record = state.history.find((item) => item.url === url);
  return record ? historyRecordEntry(record) : null;
}

/** Mirrors the saved state onto the modal footer button. */
function syncModalBookmark(entry) {
  const saved = isSaved(entry);
  el.videoModalBookmark.setAttribute('aria-pressed', String(saved));
  el.videoModalBookmark.setAttribute('aria-label', saved ? 'Remove bookmark' : 'Save resource');
  el.videoModalBookmarkLabel.textContent = saved ? 'Saved' : 'Save';

  const icon = el.videoModalBookmark.querySelector('[data-lucide="star"], svg.lucide-star');
  if (icon) icon.classList.toggle('fill-amber-300/90', saved);
}

/** Paints the shared chrome (kind badge, topic, title, footer link). */
function showModal(entry, kind) {
  const meta = MODAL_KINDS[kind] || MODAL_KINDS.article;

  state.activeEntry = entry;
  state.previewToken += 1;
  state.lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const topic = topicMeta(entry.topic);
  el.videoModalKind.className = `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] ${meta.tone}`;
  el.videoModalKind.innerHTML = `<i data-lucide="${meta.icon}" class="h-3 w-3 ${meta.fill}"></i> ${escapeHtml(meta.label)}`;

  el.videoModalTopic.className = `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${topic.badge}`;
  el.videoModalTopic.innerHTML = `<span class="h-1.5 w-1.5 rounded-full ${topic.dot}"></span>#${escapeHtml(topic.label)}`;

  el.videoModalTitle.textContent = entry.title;
  el.videoModalLink.href = entry.url;
  el.videoModalLinkLabel.textContent = kind === 'video' ? 'Open Original Post' : 'Open Original Source';

  syncModalBookmark(entry);
  el.videoModal.classList.remove('hidden');
  el.videoModal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
  el.videoModalClose.focus({ preventScroll: true });
  recordView(entry);

  return state.previewToken;
}

function openVideoModal(entry) {
  if (!entry) return;

  const player = videoPlayer(entry);

  // Entries saved before `videoUrl` existed cannot play in place: hand off.
  if (!player) {
    recordView(entry);
    showToast('No in-page source — opening the original post');
    window.open(entry.url, '_blank', 'noopener,noreferrer');
    return;
  }

  showModal(entry, 'video');
  el.videoModalContent.classList.add('hidden');
  el.videoModalContent.innerHTML = '';
  el.videoModalMedia.classList.remove('hidden');

  el.videoModalPlayer.innerHTML =
    player.type === 'iframe'
      ? `<iframe src="${escapeHtml(player.src)}" title="${escapeHtml(entry.title)}"
          class="h-full w-full border-0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
      : `<video src="${escapeHtml(player.src)}" controls autoplay playsinline
          class="w-full h-full rounded-lg bg-black" title="${escapeHtml(entry.title)}"></video>`;
}

function closeModal() {
  if (!el.videoModal || el.videoModal.classList.contains('hidden')) return;

  // Invalidate any in-flight preview fetch, then tear the player down so audio
  // stops the instant the modal closes.
  state.previewToken += 1;

  el.videoModalPlayer.querySelectorAll('video').forEach((video) => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  });
  el.videoModalPlayer.innerHTML = '';
  el.videoModalContent.innerHTML = '';
  el.videoModalContent.classList.add('hidden');
  el.videoModalMedia.classList.add('hidden');

  el.videoModal.classList.add('hidden');
  el.videoModal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('overflow-hidden');

  const restore = state.lastFocused;
  const reorderHistory = state.historyOnly;
  state.activeEntry = null;
  state.lastFocused = null;
  if (restore && document.contains(restore)) restore.focus({ preventScroll: true });

  if (reorderHistory) {
    renderGrid();
    refreshIcons();
  }
}

/* -------------------------------------------------------------------------- */
/* Preview sources, sanitising and markup                                     */
/* -------------------------------------------------------------------------- */

/**
 * Strips scripts, inline handlers and javascript: URLs out of third-party HTML
 * before it is injected into the reader. Image data URIs are left intact.
 */
function sanitizeHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html ?? '');

  template.content.querySelectorAll('script, style, link, meta, form, input, button, object, embed').forEach((node) => node.remove());
  template.content.querySelectorAll('*').forEach((node) => {
    for (const attribute of [...node.attributes]) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();

      if (name.startsWith('on')) {
        node.removeAttribute(attribute.name);
      } else if ((name === 'href' || name === 'src') && /^javascript:/i.test(value)) {
        node.removeAttribute(attribute.name);
      } else if (name === 'src' && /^data:/i.test(value) && !/^data:image\//i.test(value)) {
        node.removeAttribute(attribute.name);
      }
    }

    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    if (node.tagName === 'IMG') {
      node.setAttribute('loading', 'lazy');
      node.setAttribute('decoding', 'async');
    }
  });

  return template.innerHTML;
}

/** Dev.to REST path for an entry: numeric sourceId, else username/slug from the URL. */
function devtoArticlePath(entry) {
  const sourceId = clean(entry.sourceId);
  if (/^\d+$/.test(sourceId)) return `/api/articles/${sourceId}`;

  try {
    const url = new URL(clean(entry.url));
    if (!/(^|\.)dev\.to$/i.test(url.hostname)) return '';

    const [username, slug] = url.pathname.replace(/^\/+/, '').split('/');
    if (!username || !slug) return '';

    return `/api/articles/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`;
  } catch {
    return '';
  }
}

/** `owner/repo` for a GitHub entry, from sourceId first and the URL second. */
function repoSlug(entry) {
  const sourceId = clean(entry.sourceId);
  if (/^[\w.-]+\/[\w.-]+$/.test(sourceId)) return sourceId;

  try {
    const url = new URL(clean(entry.url));
    if (!/(^|\.)github\.com$/i.test(url.hostname)) return '';

    const [owner, repo] = url.pathname.replace(/^\/+/, '').split('/');
    return owner && repo ? `${owner}/${repo.replace(/\.git$/i, '')}` : '';
  } catch {
    return '';
  }
}

function previewLoadingMarkup(label) {
  return `<div class="flex min-h-[240px] flex-col items-center justify-center gap-3 py-10 text-center">
    <span class="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-indigo-400"></span>
    <p class="text-xs font-medium text-zinc-400">${escapeHtml(label)}</p>
  </div>`;
}

function previewErrorMarkup(entry, error) {
  return `<div class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 sm:p-5">
    <p class="flex items-center gap-2 text-sm font-semibold text-amber-200">
      <i data-lucide="triangle-alert" class="h-4 w-4"></i> Could not load the full preview
    </p>
    <p class="mt-1.5 text-[12.5px] leading-relaxed text-amber-100/80">${escapeHtml(error.message || 'The upstream request failed.')}</p>
    <p class="mt-3 text-[13px] leading-relaxed text-zinc-300">${escapeHtml(entry.summary || 'Open the original source to keep reading.')}</p>
    <a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer"
      class="mt-4 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-bold text-zinc-900 transition hover:bg-amber-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/70">
      Open Original Source<i data-lucide="arrow-up-right" class="h-4 w-4"></i>
    </a>
  </div>`;
}

function setModalContent(html) {
  el.videoModalContent.innerHTML = html;
  el.videoModalContent.scrollTop = 0;
  refreshIcons();
}

async function renderArticlePreview(entry, token) {
  const path = devtoArticlePath(entry);
  if (!path) throw new Error('This entry does not point at a readable dev.to article.');

  const response = await fetch(`https://dev.to${path}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`dev.to responded with HTTP ${response.status}.`);

  const article = await response.json();
  if (token !== state.previewToken) return;

  const body = sanitizeHtml(article.body_html || '');
  if (!body) throw new Error('dev.to returned an empty article body.');

  const meta = [
    article.user && article.user.name ? `by ${article.user.name}` : '',
    article.reading_time_minutes ? `${article.reading_time_minutes} min read` : '',
    Number.isFinite(article.public_reactions_count) ? `${article.public_reactions_count} reactions` : '',
    Number.isFinite(article.comments_count) ? `${article.comments_count} comments` : '',
  ].filter(Boolean);

  const tags = Array.isArray(article.tag_list) ? article.tag_list.slice(0, 6) : [];

  setModalContent(`
    <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium text-zinc-500">
      ${meta.map((item) => `<span>${escapeHtml(item)}</span>`).join('<span class="text-zinc-700">·</span>')}
    </div>
    ${
      tags.length
        ? `<div class="mt-2.5 flex flex-wrap gap-1.5">${tags
            .map(
              (tag) =>
                `<span class="rounded-full border border-zinc-800 bg-zinc-900/70 px-2 py-0.5 font-mono text-[10px] text-zinc-400">#${escapeHtml(String(tag))}</span>`,
            )
            .join('')}</div>`
        : ''
    }
    <article class="prose prose-invert prose-sm mt-5 max-w-none prose-headings:font-semibold prose-headings:text-zinc-100 prose-p:text-zinc-300 prose-li:text-zinc-300 prose-strong:text-zinc-100 prose-a:text-sky-300 prose-code:text-amber-200 prose-pre:border prose-pre:border-zinc-800 prose-pre:bg-zinc-900 prose-pre:text-zinc-200 prose-blockquote:border-l-zinc-700 prose-blockquote:text-zinc-400 sm:prose-base">
      ${body}
    </article>`);
}

async function renderRepoPreview(entry, token) {
  const slug = repoSlug(entry);
  if (!slug) throw new Error('Could not work out which GitHub repository this is.');

  const [repoResponse, readmeResponse] = await Promise.all([
    fetch(`https://api.github.com/repos/${slug}`, { headers: { Accept: 'application/vnd.github+json' } }),
    fetch(`https://api.github.com/repos/${slug}/readme`, {
      headers: { Accept: 'application/vnd.github.html+json' },
    }).catch(() => null),
  ]);

  if (!repoResponse.ok) {
    const remaining = repoResponse.headers.get('x-ratelimit-remaining');
    if (repoResponse.status === 429 || (repoResponse.status === 403 && remaining === '0')) {
      throw new Error('The GitHub API rate limit is exhausted. Try again in a little while.');
    }
    throw new Error(`GitHub responded with HTTP ${repoResponse.status}.`);
  }

  const repo = await repoResponse.json();
  if (token !== state.previewToken) return;

  let readme = '';
  let readmeNote = '';
  if (readmeResponse && readmeResponse.ok) {
    readme = sanitizeHtml(await readmeResponse.text());
  } else if (readmeResponse && readmeResponse.status === 404) {
    readmeNote = 'This repository does not have a README to preview.';
  } else {
    readmeNote = 'The README could not be loaded right now.';
  }
  if (token !== state.previewToken) return;

  const stat = (icon, label, value) => `
    <div class="flex items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
      <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-zinc-700/70 bg-zinc-800/60 text-zinc-300">
        <i data-lucide="${icon}" class="h-4 w-4"></i>
      </span>
      <span class="min-w-0">
        <span class="block font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">${label}</span>
        <span class="block truncate text-sm font-semibold text-zinc-100">${escapeHtml(String(value ?? '—'))}</span>
      </span>
    </div>`;

  setModalContent(`
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="font-mono text-xs text-zinc-400">${escapeHtml(repo.full_name || slug)}</p>
      ${repo.private ? '<span class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">Private</span>' : ''}
    </div>
    ${repo.description ? `<p class="mt-1.5 text-[13px] leading-relaxed text-zinc-400">${escapeHtml(repo.description)}</p>` : ''}

    <div class="mt-4 grid gap-2 sm:grid-cols-3">
      ${stat('star', 'Stars', Number(repo.stargazers_count || 0).toLocaleString('en-US'))}
      ${stat('git-fork', 'Forks', Number(repo.forks_count || 0).toLocaleString('en-US'))}
      ${stat('code', 'Language', repo.language || '—')}
    </div>

    <div class="mt-5 flex items-center gap-2 border-t border-zinc-800/80 pt-4">
      <i data-lucide="file-text" class="h-3.5 w-3.5 text-zinc-500"></i>
      <h3 class="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">README.md</h3>
    </div>
    ${
      readme
        ? `<article class="prose prose-invert prose-sm mt-3 max-w-none prose-headings:font-semibold prose-headings:text-zinc-100 prose-p:text-zinc-300 prose-li:text-zinc-300 prose-strong:text-zinc-100 prose-a:text-emerald-300 prose-code:text-amber-200 prose-pre:border prose-pre:border-zinc-800 prose-pre:bg-zinc-900 prose-pre:text-zinc-200 prose-blockquote:border-l-zinc-700 prose-blockquote:text-zinc-400 sm:prose-base">${readme}</article>`
        : `<p class="mt-3 text-[13px] text-zinc-400">${escapeHtml(readmeNote)}</p>`
    }`);
}

async function openContentModal(entry) {
  if (!entry) return;

  const kind = entry.category === 'Repo' ? 'repo' : 'article';
  const token = showModal(entry, kind);

  el.videoModalPlayer.innerHTML = '';
  el.videoModalMedia.classList.add('hidden');
  el.videoModalContent.classList.remove('hidden');
  setModalContent(previewLoadingMarkup(kind === 'repo' ? 'Fetching repository details…' : 'Fetching the full article…'));

  try {
    if (kind === 'repo') await renderRepoPreview(entry, token);
    else await renderArticlePreview(entry, token);
  } catch (error) {
    if (token !== state.previewToken) return;
    setModalContent(previewErrorMarkup(entry, error));
  }
}

/** Tries each candidate cover in turn, then falls back to the painted placeholder. */
function handleImageError(event) {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;

  const raw = img.getAttribute('data-sources');
  if (!raw) return;

  let sources;
  try {
    sources = JSON.parse(raw);
  } catch {
    return;
  }

  if (!Array.isArray(sources) || sources.length === 0) return;

  const nextIndex = Number(img.dataset.sourceIndex || '0') + 1;
  if (nextIndex < sources.length) {
    img.dataset.sourceIndex = String(nextIndex);
    img.src = sources[nextIndex];
    return;
  }

  // Every candidate failed: reveal the gradient placeholder underneath.
  img.style.display = 'none';
}

function handleActionClick(event) {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;

  const url = trigger.getAttribute('data-url');
  if (!url) return;

  const action = trigger.getAttribute('data-action');
  if (action === 'copy') {
    copyUrl(url);
  } else if (action === 'bookmark') {
    toggleBookmark(url);
  } else if (action === 'watch') {
    openVideoModal(findEntry(url));
  } else if (action === 'preview') {
    openContentModal(findEntry(url));
  }
}

/**
 * Clicking anywhere on an article/repo card opens the preview; clicks on real
 * links and buttons keep their own behaviour.
 */
function handleCardClick(event) {
  if (event.target.closest('a, button')) return;

  const card = event.target.closest('[data-entry]');
  if (!card) return;

  const entry = findEntry(card.getAttribute('data-entry'));
  if (!entry || entry.category === 'Video') return;

  openContentModal(entry);
}

/** External link buttons (card, spotlight, modal footer) count as views too. */
function handleExternalLinkClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) return;

  const link = target.closest('a[href]');
  if (!link) return;

  const href = clean(link.getAttribute('href'));
  if (!href || href.startsWith('#')) return;

  const entry = findEntry(href);
  if (entry) recordView(entry);
}

function setFormat(format) {
  state.format = format;
  el.tabs.querySelectorAll('[data-format]').forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.getAttribute('data-format') === format));
  });
  renderGrid();
  refreshIcons();
}

function setTopic(topic) {
  state.topic = topic;
  renderPills();
  renderGrid();
  refreshIcons();
}

function setSavedOnly(enabled) {
  state.savedOnly = enabled;
  if (enabled && state.historyOnly) {
    state.historyOnly = false;
    el.historyToggle.setAttribute('aria-pressed', 'false');
  }
  el.savedToggle.setAttribute('aria-pressed', String(enabled));
  renderGrid();
  refreshIcons();
}

function setHistoryOnly(enabled) {
  state.historyOnly = enabled;
  if (enabled && state.savedOnly) {
    state.savedOnly = false;
    el.savedToggle.setAttribute('aria-pressed', 'false');
  }
  el.historyToggle.setAttribute('aria-pressed', String(enabled));
  renderGrid();
  refreshIcons();
}

function syncSearchUi() {
  const hasQuery = state.query.length > 0;
  el.clearSearch.classList.toggle('hidden', !hasQuery);
  el.clearSearch.classList.toggle('grid', hasQuery);
}

function resetFilters() {
  state.query = '';
  state.format = 'All';
  state.topic = 'All';
  state.savedOnly = false;
  state.historyOnly = false;

  el.search.value = '';
  syncSearchUi();
  el.savedToggle.setAttribute('aria-pressed', 'false');
  el.historyToggle.setAttribute('aria-pressed', 'false');
  el.tabs.querySelectorAll('[data-format]').forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.getAttribute('data-format') === 'All'));
  });

  renderAll();
  el.search.focus();
}

function bindEvents() {
  window.addEventListener('error', handleImageError, true);

  el.grid.addEventListener('click', handleActionClick);
  el.spotlight.addEventListener('click', handleActionClick);
  el.grid.addEventListener('click', handleCardClick);
  el.spotlight.addEventListener('click', handleCardClick);
  document.addEventListener('click', handleExternalLinkClick);

  el.search.addEventListener('input', (event) => {
    state.query = event.target.value;
    syncSearchUi();
    renderGrid();
    refreshIcons();
  });

  el.clearSearch.addEventListener('click', () => {
    state.query = '';
    el.search.value = '';
    syncSearchUi();
    renderGrid();
    refreshIcons();
    el.search.focus();
  });

  el.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-format]');
    if (tab) setFormat(tab.getAttribute('data-format'));
  });

  el.topicPills.addEventListener('click', (event) => {
    const pill = event.target.closest('[data-topic]');
    if (pill) setTopic(pill.getAttribute('data-topic'));
  });

  el.savedToggle.addEventListener('click', () => setSavedOnly(!state.savedOnly));
  el.historyToggle.addEventListener('click', () => setHistoryOnly(!state.historyOnly));
  el.continueResume.addEventListener('click', resumeLatest);
  el.continueClear.addEventListener('click', clearHistory);
  el.reset.addEventListener('click', resetFilters);

  el.videoModalClose.addEventListener('click', closeModal);
  el.videoModalBackdrop.addEventListener('click', (event) => {
    // Clicking the dark area around the panel closes the modal.
    if (!el.videoModalPanel.contains(event.target)) closeModal();
  });
  el.videoModalBookmark.addEventListener('click', () => {
    if (state.activeEntry) toggleBookmark(state.activeEntry.url);
  });

  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const typing =
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    if (event.key === 'Escape' && state.activeEntry) {
      event.preventDefault();
      closeModal();
      return;
    }

    // The modal owns the keyboard while it is open.
    if (state.activeEntry) return;

    if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      el.search.focus();
      el.search.select();
      return;
    }

    if (event.key === 'Escape' && document.activeElement === el.search) {
      if (state.query) {
        state.query = '';
        el.search.value = '';
        syncSearchUi();
        renderGrid();
        refreshIcons();
      } else {
        el.search.blur();
      }
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                       */
/* -------------------------------------------------------------------------- */

function renderError(error) {
  el.stats.innerHTML = `
    <div class="col-span-full rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200 sm:col-span-2 lg:col-span-4">
      <p class="flex items-center gap-2 font-semibold"><i data-lucide="triangle-alert" class="h-4 w-4"></i>Could not load data/digest.json</p>
      <p class="mt-1 text-amber-200/80">${escapeHtml(error.message)}</p>
    </div>`;

  el.spotlight.innerHTML = '';
  el.grid.innerHTML = '';
  el.grid.classList.add('hidden');
  el.empty.classList.remove('hidden');
  el.emptyTitle.textContent = 'The digest could not be loaded';
  el.emptyText.textContent =
    'If you are opening index.html directly from disk, serve the folder over HTTP (for example: python -m http.server) so the browser can fetch the JSON file.';
  el.summary.textContent = 'Data unavailable';
  refreshIcons();
}

async function init() {
  document.getElementById('year').textContent = String(new Date().getFullYear());
  state.saved = loadSaved();
  el.savedCount.textContent = String(state.saved.size);
  state.history = loadHistory();
  renderHistoryUi();

  bindEvents();
  syncSearchUi();
  renderPills();
  refreshIcons();

  try {
    const response = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);

    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Expected data/digest.json to contain a JSON array');

    state.entries = normalizeEntries(data);
    renderAll();
  } catch (error) {
    renderError(error);
  }
}

init();
