import './style.css';
import { ROLES } from './roles.js';
import { MODEL, createChat, streamReply, friendlyError } from './gemini.js';
import { renderMarkdown } from './markdown.js';
import { createQuizView, newQuizState } from './quiz.js';

const $ = (sel) => document.querySelector(sel);
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

const state = {
  apiKey: store.get('gemini_api_key', ''),
  useSearch: store.get('use_search', 'false') === 'true',
  roleId: store.get('active_role', 'pm'),
  sessions: {}, // roleId -> { chat, messages: [{role, text, sources, error}], busy, started }
};

const els = {
  roles: $('#roles'),
  messages: $('#messages'),
  composer: $('#composer'),
  input: $('#input'),
  send: $('#send-btn'),
  title: $('#chat-title'),
  kicker: $('#chat-kicker'),
  status: $('#status-pill'),
  searchToggle: $('#search-toggle'),
  latest: $('#latest-btn'),
  reset: $('#reset-btn'),
  dialog: $('#settings'),
  keyInput: $('#api-key'),
  searchSetting: $('#search-setting'),
  quiz: $('#quiz'),
  chatActions: $('#chat-actions'),
  themeBtn: $('#theme-btn'),
};

const role = () => ROLES.find((r) => r.id === state.roleId) ?? ROLES[0];
const session = (id = state.roleId) =>
  (state.sessions[id] ??= { chat: null, messages: [], busy: false, started: false, mode: 'chat', quiz: newQuizState() });

/* ---------- Role buttons ---------- */
function renderRoles() {
  els.roles.innerHTML = '';
  ROLES.forEach((r, i) => {
    const b = document.createElement('button');
    b.className = 'role-btn';
    b.dataset.role = r.id;
    b.setAttribute('aria-pressed', String(r.id === state.roleId));
    b.innerHTML = `
      <span class="role-cap">
        <span class="role-led"></span>
        <span class="role-num">JOB ${String(i + 1).padStart(2, '0')}</span>
        <span class="role-name">${r.short}</span>
        <span class="role-tag">${r.tag}</span>
      </span>`;
    b.addEventListener('click', () => switchRole(r.id));
    els.roles.appendChild(b);
  });
}

function switchRole(id) {
  if (id === state.roleId && session().started) return;
  state.roleId = id;
  store.set('active_role', id);
  document.body.dataset.role = id;
  els.roles.querySelectorAll('.role-btn').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.role === id)),
  );
  const r = role();
  els.title.textContent = r.label;
  els.kicker.textContent = `ROLE ${String(ROLES.indexOf(r) + 1).padStart(2, '0')} · ${r.tag}`;
  renderMessages();
  applyMode();
}

/* ---------- Interview / Quiz mode ---------- */
const quizView = createQuizView({
  container: els.quiz,
  ctx: () => ({ role: role(), apiKey: state.apiKey, quiz: session().quiz, isActive: () => session().mode === 'quiz' }),
  onNeedKey: () => openSettings(),
  onPractice: (text) => {
    session().started = true;
    setMode('chat');
    send(text);
  },
});

function setMode(mode) {
  session().mode = mode;
  applyMode();
}

function applyMode() {
  const quiz = session().mode === 'quiz';
  document.querySelectorAll('.mode-btn').forEach((b) =>
    b.setAttribute('aria-selected', String(b.dataset.mode === session().mode)),
  );
  els.messages.hidden = quiz;
  els.composer.hidden = quiz;
  els.chatActions.hidden = quiz;
  els.quiz.hidden = !quiz;
  if (quiz) {
    quizView.render();
  } else {
    if (state.apiKey && !session().started) startInterview();
    els.input.focus();
  }
}

document.querySelectorAll('.mode-btn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

/* ---------- Theme ---------- */
function currentTheme() {
  return document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
}
function renderThemeBtn() {
  const next = currentTheme() === 'light' ? 'dark' : 'light';
  els.themeBtn.setAttribute('aria-label', `Switch to ${next} mode`);
  els.themeBtn.title = `Switch to ${next} mode`;
}
els.themeBtn.addEventListener('click', () => {
  const next = currentTheme() === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  store.set('theme', next);
  renderThemeBtn();
});
matchMedia('(prefers-color-scheme: light)').addEventListener('change', renderThemeBtn);

/* ---------- Chat ---------- */
async function ensureChat(s, r) {
  if (s.chat) return s.chat;
  s.chat = createChat({ apiKey: state.apiKey, systemInstruction: r.system, useSearch: state.useSearch });
  return s.chat;
}

/** Rebuild every live chat (e.g. after toggling search or changing key) while keeping history. */
function rebuildChats() {
  for (const r of ROLES) {
    const s = state.sessions[r.id];
    if (!s?.chat) continue;
    const history = s.chat.getHistory();
    s.chat = createChat({ apiKey: state.apiKey, systemInstruction: r.system, useSearch: state.useSearch, history });
  }
}

function startInterview() {
  const s = session();
  s.started = true;
  send("Hi! I'm ready to start the mock interview.", { hidden: true });
}

async function send(text, { hidden = false } = {}) {
  const r = role();
  const s = session(r.id);
  if (!text.trim() || s.busy) return;
  if (!state.apiKey) {
    openSettings();
    return;
  }
  s.started = true;
  s.busy = true;
  if (!hidden) s.messages.push({ role: 'user', text, fresh: true });
  const reply = { role: 'model', text: '', sources: [], pending: true, fresh: true };
  s.messages.push(reply);
  renderMessages();

  try {
    const chat = await ensureChat(s, r);
    const result = await streamReply(chat, text, (t) => {
      reply.text = t;
      if (state.roleId === r.id) updateLast(reply);
    });
    reply.text = result.text || '_(no response)_';
    reply.sources = result.sources;
  } catch (err) {
    console.error(err);
    reply.error = true;
    reply.text = friendlyError(err);
  } finally {
    reply.pending = false;
    s.busy = false;
    if (state.roleId === r.id) renderMessages();
  }
}

/* ---------- Rendering ---------- */
function messageNode(m) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${m.role}${m.error ? ' error' : ''}${m.pending ? ' pending' : ''}${m.fresh ? ' fresh' : ''}`;
  m.fresh = false;
  const who = document.createElement('div');
  who.className = 'who';
  who.textContent = m.role === 'user' ? 'YOU' : 'INTERVIEWER';
  const body = document.createElement('div');
  body.className = 'bubble';
  fillBody(body, m);
  wrap.append(who, body);
  return wrap;
}

function fillBody(body, m) {
  if (m.role === 'user') {
    body.textContent = m.text;
    return;
  }
  body.innerHTML = m.text ? renderMarkdown(m.text) : '<span class="typing"><i></i><i></i><i></i></span>';
  if (m.sources?.length) {
    const src = document.createElement('div');
    src.className = 'sources';
    src.innerHTML = '<span class="sources-label">SOURCES</span>';
    m.sources.slice(0, 8).forEach(({ uri, title }) => {
      const a = document.createElement('a');
      a.href = uri;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = title;
      src.appendChild(a);
    });
    body.appendChild(src);
  }
}

function updateLast(m) {
  const last = els.messages.lastElementChild?.querySelector('.bubble');
  if (last) fillBody(last, m);
  els.messages.scrollTop = els.messages.scrollHeight;
}

function renderMessages() {
  const s = session();
  els.messages.innerHTML = '';
  if (!state.apiKey) {
    els.messages.innerHTML = `
      <div class="empty">
        <div class="empty-title">Insert key to power up</div>
        <p>Add your Gemini API key to start a mock interview. It’s stored only in this browser.</p>
        <button class="send-btn" id="empty-key">ADD API KEY</button>
      </div>`;
    $('#empty-key').addEventListener('click', openSettings);
  } else if (!s.messages.length) {
    els.messages.innerHTML = `<div class="empty"><div class="empty-title">Press a job to begin</div></div>`;
  } else {
    s.messages.forEach((m) => els.messages.appendChild(messageNode(m)));
  }
  els.messages.scrollTop = els.messages.scrollHeight;
  const busy = s.busy;
  els.send.disabled = busy;
  els.latest.disabled = busy;
  els.send.textContent = busy ? '···' : 'SEND';
}

function renderStatus() {
  els.status.textContent = state.apiKey ? (state.useSearch ? 'ONLINE · SEARCH' : 'ONLINE') : 'NO KEY';
  els.status.classList.toggle('on', !!state.apiKey);
  els.searchToggle.setAttribute('aria-pressed', String(state.useSearch));
  els.searchSetting.checked = state.useSearch;
}

/* ---------- Settings ---------- */
function openSettings() {
  els.keyInput.value = state.apiKey;
  els.searchSetting.checked = state.useSearch;
  els.dialog.showModal();
  els.keyInput.focus();
}

els.dialog.addEventListener('close', () => {
  if (els.dialog.returnValue !== 'save') return;
  const key = els.keyInput.value.trim();
  const keyChanged = key !== state.apiKey;
  state.apiKey = key;
  key ? store.set('gemini_api_key', key) : store.del('gemini_api_key');
  setSearch(els.searchSetting.checked, keyChanged);
  renderMessages();
  applyMode();
});

$('#clear-key').addEventListener('click', () => {
  els.keyInput.value = '';
  els.keyInput.focus();
});

function setSearch(on, force = false) {
  const changed = on !== state.useSearch;
  state.useSearch = on;
  store.set('use_search', String(on));
  if (changed || force) rebuildChats();
  renderStatus();
}

/* ---------- Events ---------- */
$('#settings-btn').addEventListener('click', openSettings);
els.searchToggle.addEventListener('click', () => setSearch(!state.useSearch));

els.latest.addEventListener('click', () => {
  if (!state.useSearch) setSearch(true);
  send(role().latestPrompt);
});

els.reset.addEventListener('click', () => {
  if (session().busy) return;
  Object.assign(session(), { chat: null, messages: [], started: false });
  renderMessages();
  if (state.apiKey) startInterview();
});

els.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.input.value;
  if (!text.trim() || session().busy) return;
  els.input.value = '';
  autosize();
  send(text);
});

els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    els.composer.requestSubmit();
  }
});

function autosize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 180) + 'px';
}
els.input.addEventListener('input', autosize);

/* ---------- Boot ---------- */
$('#model-name').textContent = MODEL;
renderRoles();
renderStatus();
renderThemeBtn();
switchRole(state.roleId);
if (!state.apiKey) openSettings();
