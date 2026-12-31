// Next move: a calm view of the job search. Everything comes from api/data,
// which reads the private data repo live; the page checks again every 30
// seconds. The site changes a pipeline role's stage (Convert to lead,
// Discard) and can ask the server to search now.

const $ = (sel, root = document) => root.querySelector(sel);

const NAME = 'Next move';
const TABS = ['leads', 'applications', 'pipeline'];
const REFRESH_MS = 30 * 1000;
const OFFLINE_MINUTES = 30;   // the bridge checks in at least every 15
const LIVE = ['applied', 'talking', 'interviewing', 'offer'];
const LANE_EMPTY = { offer: 'Your offer lands here.' };

let data = null;

// ---------- dates ----------

const DAY = 86400000;

// 'YYYY-MM-DD' as local midnight, so a date never shifts across time zones.
function parseDay(s) {
  if (!s) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function today() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
function isoToday() {
  const d = today();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const daysAway = s => { const d = parseDay(s); return d ? Math.round((d - today()) / DAY) : null; };

const fmt = (d, opts) => d.toLocaleDateString('en-GB', opts);
const shortDay = s => fmt(parseDay(s), { weekday: 'short', day: 'numeric', month: 'short' });
const longDay = s => s ? fmt(parseDay(s), { weekday: 'long', day: 'numeric', month: 'long' }) : '';
const clock = iso => iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';

// Today, Tomorrow, or the date; with the time if there is one.
function when(s, time) {
  const n = daysAway(s);
  if (n === null) return '';
  const day = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : shortDay(s);
  return time ? `${day}, ${time}` : day;
}
const isToday = s => daysAway(s) === 0;

// ---------- small builders ----------

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null && kid !== false && kid !== '') node.append(kid);
  return node;
}

const tag = text => el('span', { class: 'tag', text });

function initials(name) {
  return name.replace(/&/g, ' ').split(/\s+/).filter(w => /^[A-Za-z0-9]/.test(w) && !/^(the|of|and)$/i.test(w))
    .slice(0, 2).map(w => w[0].toUpperCase()).join('');
}

// The company's logo from Google's public favicon service, or its initials
// when there is no website or the service only has its stock 16px globe.
function logo(job) {
  const box = el('span', { class: 'logo', 'aria-hidden': 'true' });
  const fallback = () => box.replaceChildren(initials(job.company));
  if (!job.domain) { fallback(); return box; }
  const img = el('img', { alt: '', src: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(job.domain)}&sz=128` });
  img.addEventListener('load', () => { if (img.naturalWidth <= 16) fallback(); });
  img.addEventListener('error', fallback);
  box.append(img);
  return box;
}

// A whole row or card opens its details; buttons and links inside keep their own job.
function opens(node, job) {
  node.tabIndex = 0;
  node.addEventListener('click', e => { if (!e.target.closest('button, a')) openSheet(job); });
  node.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === node) { e.preventDefault(); openSheet(job); }
  });
  return node;
}

const rise = (node, i = 0) => { node.classList.add('rise'); node.style.setProperty('--i', Math.min(i, 10)); return node; };
const jobsIn = (...stages) => data.jobs.filter(j => stages.includes(j.stage));

// ---------- details sheet ----------

const sheet = $('#sheet');
$('#sheet-close').addEventListener('click', () => sheet.close());
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

function openSheet(job) {
  const mark = logo(job);
  mark.id = 'sheet-logo';
  $('#sheet-logo').replaceWith(mark);
  $('#sheet-company').textContent = job.company;
  $('#sheet-title').textContent = job.role;

  const next = $('#sheet-next');
  next.hidden = !(LIVE.includes(job.stage) && job.next_step);
  if (!next.hidden) {
    next.replaceChildren(isToday(job.next_date) && tag('Today'), job.next_step,
      !isToday(job.next_date) && job.next_date && el('span', { text: ` · ${when(job.next_date, job.next_time)}` }),
      isToday(job.next_date) && job.next_time && el('span', { text: ` · ${job.next_time}` }));
  }

  const facts = [
    ['Salary', job.salary || (job.salary_status === 'not stated' ? 'Not stated in the advert' : '')],
    ['Where', job.location],
    ['Type', job.employment_type],
    ['Fit', job.score && [`${job.score} out of 100`, job.fit].filter(Boolean).join('. '), true],
    ['Found on', job.source],
    ['Contact', job.contact],
    ['Applied', longDay(job.applied_on)],
    ['Last heard', longDay(job.last_heard)],
    ['Found', job.stage === 'prospect' && longDay(job.found_on)],
    ['Notes', job.notes, true],
  ];
  $('#sheet-facts').replaceChildren(...facts.filter(f => f[1]).map(([label, value, wide]) =>
    el('div', { class: wide ? 'wide' : null }, el('dt', { text: label }), el('dd', { text: value }))));

  const actions = $('#sheet-actions');
  actions.replaceChildren();
  if (job.stage === 'prospect') {
    actions.append(
      decideButton(job, 'lead', 'Convert to lead', 'btn', () => sheet.close()),
      decideButton(job, 'passed', 'Discard', 'btn btn--plain', () => sheet.close()));
  }
  if (job.link) actions.append(el('a', { class: 'link', href: job.link, target: '_blank', rel: 'noreferrer', text: 'Job advert' }));
  sheet.showModal();
}

// ---------- connect ChatGPT ----------

const connect = $('#connect');
$('#connect-close').addEventListener('click', () => connect.close());
connect.addEventListener('click', e => { if (e.target === connect) connect.close(); });
$('#connect-open').addEventListener('click', async () => {
  connect.showModal();
  const box = $('#connect-url');
  try {
    const res = await fetch('api/connect', { cache: 'no-store' });
    const body = await res.json();
    box.textContent = body.instructions || body.error;
  } catch { box.textContent = 'Couldn’t load the address. Try again.'; }
});
$('#connect-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#connect-url').textContent); toast('Copied. Paste it into ChatGPT.'); }
  catch { toast('Select the address and copy it.'); }
});

// ---------- pruning the pipeline ----------

// A decision waits in this browser until the site has rebuilt with it,
// so a refresh in the meantime doesn't bring a pruned row back.
const PENDING_KEY = 'bosola-pending';
const PENDING_MS = 5 * 60 * 1000;
function readPending() {
  try { return JSON.parse(sessionStorage.getItem(PENDING_KEY)) || {}; } catch { return {}; }
}
function writePending(map) {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(map)); } catch { /* storage off: the rebuild catches up */ }
}
function remember(slug, stage) {
  const pending = readPending();
  if (stage) pending[slug] = { stage, at: Date.now() };
  else delete pending[slug];
  writePending(pending);
}
function applyPending() {
  const pending = readPending();
  for (const [slug, p] of Object.entries(pending)) {
    const job = data.jobs.find(j => j.slug === slug);
    if (!job || Date.now() - p.at > PENDING_MS || job.stage === p.stage) delete pending[slug];
    else setStage(job, p.stage);
  }
  writePending(pending);
}

function setStage(job, stage) {
  job.stage = stage;
  if (stage === 'prospect') delete job.decided_on;
  else job.decided_on = isoToday();
  if (stage === 'lead' && !job.status) job.status = 'Preparing';
}

async function save(slug, stage) {
  const res = await fetch('api/prospect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, stage }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `The server said ${res.status}.`);
}

function decideButton(job, stage, label, cls, first) {
  const btn = el('button', { type: 'button', class: cls, text: label });
  btn.addEventListener('click', () => { first?.(); decide(job, stage); });
  return btn;
}

let toastTimer;
function toast(text, undo) {
  const box = $('#toast');
  $('#toast-text').textContent = text;
  const btn = $('#toast-undo');
  btn.hidden = !undo;
  btn.onclick = () => { box.hidden = true; undo(); };
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 6000);
}

async function decide(job, stage) {
  const before = job.stage;
  const row = document.querySelector(`.prospect[data-slug="${job.slug}"]`);
  const done = () => { setStage(job, stage); renderAll(); };
  if (row) { row.classList.add('leaving', stage === 'lead' ? 'to-lead' : 'to-bin'); setTimeout(done, 420); }
  else done();

  remember(job.slug, stage);
  toast(stage === 'lead' ? `${job.company} moved to leads.` : `${job.company} discarded.`, () => undoDecision(job, before));
  try { await save(job.slug, stage); }
  catch (err) {
    setTimeout(() => { setStage(job, before); remember(job.slug, null); renderAll(); }, 440);
    toast(`Couldn’t save that. ${err.message}`);
  }
}

async function undoDecision(job, before) {
  setStage(job, before);
  remember(job.slug, before);
  renderAll();
  try { await save(job.slug, before); }
  catch (err) { toast(`Couldn’t undo that. ${err.message}`); }
}

// ---------- nav ----------

function renderNav() {
  const count = jobsIn('prospect').length;
  const badge = $('#pipeline-badge');
  badge.hidden = !count;
  badge.textContent = count;
  badge.setAttribute('aria-label', `, ${count} to sort`);
}

// ---------- pipeline ----------

// How fresh the data is: the bridge's last sync, or how long it's been quiet.
function ago(iso) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return `on ${shortDay(new Date(iso).toISOString().slice(0, 10))}`;
}

function renderSync() {
  const health = data.health;
  const box = $('#sync-text');
  if (!health?.last_seen) { box.textContent = 'Waiting for the server’s first check-in.'; return; }
  const quiet = (Date.now() - Date.parse(health.last_seen)) / 60000 > OFFLINE_MINUTES;
  box.replaceChildren(...(quiet
    ? [el('b', { text: 'Server offline' }), ` · last seen ${ago(health.last_seen)}`]
    : [`Synced ${ago(health.last_sync || health.last_seen)}`, health.message ? ` · ${health.message}` : '']));
}

let searchAskedAt = 0;
$('#search-now').addEventListener('click', async () => {
  if (Date.now() - searchAskedAt < 60000) { toast('Already asked. The server picks it up within a minute.'); return; }
  searchAskedAt = Date.now();
  try {
    const res = await fetch('api/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: 'search_now' }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `The server said ${res.status}.`);
    toast('Search requested. New roles appear here as they’re scored.');
  } catch (err) {
    searchAskedAt = 0;
    toast(`Couldn’t ask the server. ${err.message}`);
  }
});

function renderPipeline() {
  renderSync();
  $('#server').replaceChildren(...data.activity.filter(t => t.state !== 'done').map(t =>
    el('li', { class: t.state === 'running' ? null : 'later' }, el('span', { class: 'pulse', 'aria-hidden': 'true' }),
      el('span', {}, el('b', { text: t.title }), t.state === 'running' ? `, since ${clock(t.started)}` : `, next at ${clock(t.started)}`))));

  const prospects = jobsIn('prospect').sort((a, b) => (b.found_on || '').localeCompare(a.found_on || ''));
  $('#pipeline-count').replaceChildren(...(prospects.length ? [el('b', { text: prospects.length }), ' to sort'] : []));

  const list = $('#backlog');
  if (!prospects.length) {
    list.replaceChildren(el('li', { class: 'clear rise' },
      el('p', { class: 'clear__big' }, 'All clear.'),
      el('p', { class: 'clear__small', text: 'New roles arrive here as the server finds them.' })));
    return;
  }
  list.replaceChildren(...prospects.map((job, i) => {
    const found = isToday(job.found_on) ? null : `Found ${daysAway(job.found_on) === -1 ? 'yesterday' : shortDay(job.found_on)}`;
    const detail = [found, job.score && `fit ${job.score}`, job.source].filter(Boolean).join(' · ');
    return rise(opens(el('li', { class: 'prospect', 'data-slug': job.slug },
      logo(job),
      el('div', { class: 'prospect__name' },
        el('b', { text: job.company }), isToday(job.found_on) && tag('New'),
        el('span', { text: [job.role, job.location].filter(Boolean).join(' · ') }),
        detail && el('span', { text: detail[0].toUpperCase() + detail.slice(1) })),
      el('span', { class: 'prospect__salary', text: job.salary || 'Salary not stated' }),
      el('div', { class: 'prospect__actions' },
        decideButton(job, 'lead', 'Convert to lead', 'btn'),
        decideButton(job, 'passed', 'Discard', 'btn btn--plain'))), job), i);
  }));
}

// ---------- leads ----------

function renderLeads() {
  const shelf = $('#shelf');
  const leads = jobsIn('lead').sort((a, b) => (b.decided_on || '').localeCompare(a.decided_on || ''));
  if (!leads.length) {
    shelf.replaceChildren(el('div', { class: 'clear rise', style: 'grid-column: 1 / -1' },
      el('p', { class: 'clear__big' }, 'No leads yet.'),
      el('p', { class: 'clear__small', text: 'Convert a role in the pipeline and it appears here.' })));
    return;
  }
  shelf.replaceChildren(...leads.map((job, i) => rise(opens(el('article', { class: 'product' },
    el('div', { class: 'product__tile' },
      job.status && el('span', { class: 'product__state', text: job.status }),
      logo(job)),
    el('h2', { text: job.company }),
    el('p', { class: 'product__sub', text: [job.role, job.location].filter(Boolean).join(' · ') }),
    el('p', { class: 'product__line' }, 'Salary', el('b', { text: job.salary || 'Not stated' }))), job), i)));
}

// ---------- applications ----------

function card(job) {
  const due = isToday(job.next_date);
  return opens(el('li', { class: 'card' },
    logo(job),
    el('div', { class: 'card__body' },
      el('p', { class: 'card__name', text: job.company }),
      el('p', { class: 'card__role', text: job.role }),
      job.next_step && el('p', { class: 'card__next' },
        due ? tag(job.next_time ? `Today, ${job.next_time}` : 'Today') : el('span', { class: 'card__when', text: `${when(job.next_date, job.next_time)} · ` }),
        job.next_step))), job);
}

function renderApplications() {
  let i = 0;
  for (const stage of LIVE) {
    const lane = $(`[data-lane="${stage}"]`);
    const jobs = jobsIn(stage).sort((a, b) => (a.next_date || '9999').localeCompare(b.next_date || '9999'));
    $('.lane__count', lane).textContent = jobs.length || '';
    $('.lane__cards', lane).replaceChildren(...(jobs.length
      ? jobs.map(j => rise(card(j), i++))
      : [el('li', { class: 'lane__empty' }, LANE_EMPTY[stage] || 'Nothing yet.')]));
  }
}

// ---------- tabs ----------

function show() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'leads';
  for (const t of TABS) $(`#view-${t}`).hidden = t !== tab;
  document.body.dataset.tab = tab;
  for (const a of document.querySelectorAll('#tabs a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  document.title = `${tab[0].toUpperCase()}${tab.slice(1)} · ${NAME}`;
  window.scrollTo(0, 0);
}

function renderAll() {
  renderNav();
  renderPipeline();
  renderLeads();
  renderApplications();
}

// Loads the latest, and redraws only when something changed, so a refresh
// never disturbs what she's looking at.
let signature = '';
async function load() {
  try {
    const res = await fetch('api/data', { cache: 'no-store' });
    if (res.status === 401) { location.href = '/gate'; return; }
    if (!res.ok) throw new Error(res.status);
    const next = await res.json();
    const sig = `${next.revision}|${next.health?.last_seen}`;
    if (sig === signature) { renderSync(); return; }
    signature = sig;
    data = next;
    applyPending();
    renderAll();
  } catch {
    if (!data) $('#shelf').textContent = 'Couldn’t load the latest. Try refreshing.';
  }
}

window.addEventListener('hashchange', show);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden && !sheet.open) load(); }, REFRESH_MS);
show();
load();
