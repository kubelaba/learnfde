import { generateQuiz, streamQuizAnalysis, friendlyError } from './gemini.js';
import { renderMarkdown } from './markdown.js';

const DIFFICULTIES = [
  { id: 'warm-up', label: 'Warm-up', hint: 'Fundamentals' },
  { id: 'interview-ready', label: 'Interview', hint: 'Typical loop' },
  { id: 'senior', label: 'Senior bar', hint: 'Edge cases & trade-offs' },
];
const LENGTHS = [5, 10, 15];
const LETTERS = ['A', 'B', 'C', 'D'];

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const newQuizState = () => ({
  status: 'setup', // setup | loading | active | done
  difficulty: 'interview-ready',
  count: 10,
  questions: [],
  answers: [],
  idx: 0,
  analysis: '',
  analysisDone: false,
  error: '',
  history: [], // { score, total, difficulty, at }
  asked: [], // question texts already used, to avoid repeats
});

/**
 * Quiz view bound to a container. ctx() returns { role, apiKey, quiz, isActive }
 * for the role currently on screen.
 */
export function createQuizView({ container, ctx, onNeedKey, onPractice }) {
  let lastKey = '';
  const scoreOf = (q) => q.answers.filter((a, i) => a === q.questions[i].answerIndex).length;

  async function start() {
    const { role, apiKey, quiz } = ctx();
    if (!apiKey) return onNeedKey();
    Object.assign(quiz, { status: 'loading', error: '', questions: [], answers: [], idx: 0, analysis: '', analysisDone: false });
    render();
    try {
      const questions = await generateQuiz({
        apiKey,
        roleLabel: role.label,
        focus: role.quizFocus,
        difficulty: DIFFICULTIES.find((d) => d.id === quiz.difficulty).label + ` (${quiz.difficulty})`,
        count: quiz.count,
        avoid: quiz.asked,
      });
      quiz.questions = questions;
      quiz.answers = new Array(questions.length).fill(null);
      quiz.asked.push(...questions.map((q) => q.question));
      quiz.status = 'active';
    } catch (err) {
      console.error(err);
      quiz.status = 'setup';
      quiz.error = friendlyError(err);
    }
    if (ctx().quiz === quiz) render();
  }

  async function finish() {
    const { role, apiKey, quiz } = ctx();
    quiz.status = 'done';
    quiz.history.unshift({ score: scoreOf(quiz), total: quiz.questions.length, difficulty: quiz.difficulty, at: Date.now() });
    render();
    try {
      await streamQuizAnalysis(
        {
          apiKey,
          roleLabel: role.label,
          difficulty: quiz.difficulty,
          questions: quiz.questions,
          answers: quiz.answers,
        },
        (t) => {
          quiz.analysis = t;
          if (ctx().quiz === quiz) updateAnalysis(quiz);
        },
      );
    } catch (err) {
      console.error(err);
      quiz.analysis = `**Couldn't generate the analysis:** ${friendlyError(err)}`;
    }
    quiz.analysisDone = true;
    if (ctx().quiz === quiz) render();
  }

  function pick(i) {
    const { quiz } = ctx();
    if (quiz.status !== 'active') return;
    quiz.answers[quiz.idx] = i;
    render();
  }

  function go(delta) {
    const { quiz } = ctx();
    const next = quiz.idx + delta;
    if (next >= quiz.questions.length) return finish();
    quiz.idx = Math.max(0, next);
    render();
  }

  /* ---------- Views ---------- */
  function setupView(quiz, role) {
    const hist = quiz.history.slice(0, 4);
    return `
      <div class="quiz-setup">
        <div class="quiz-kicker">KNOWLEDGE CHECK</div>
        <h2 class="quiz-h">${esc(role.label)} quiz</h2>
        <p class="quiz-sub">Multiple-choice questions generated fresh by Gemini. Answers are revealed at the end, followed by an AI analysis of your strengths and gaps.</p>

        <div class="quiz-field">
          <div class="quiz-label">Difficulty</div>
          <div class="seg" role="radiogroup" aria-label="Difficulty">
            ${DIFFICULTIES.map(
              (d) => `<button type="button" role="radio" class="seg-btn" data-diff="${d.id}" aria-checked="${quiz.difficulty === d.id}">
                <span>${d.label}</span><small>${d.hint}</small></button>`,
            ).join('')}
          </div>
        </div>

        <div class="quiz-field">
          <div class="quiz-label">Questions</div>
          <div class="seg seg-small" role="radiogroup" aria-label="Number of questions">
            ${LENGTHS.map(
              (n) => `<button type="button" role="radio" class="seg-btn" data-count="${n}" aria-checked="${quiz.count === n}"><span>${n}</span></button>`,
            ).join('')}
          </div>
        </div>

        ${quiz.error ? `<div class="quiz-error">${esc(quiz.error)}</div>` : ''}

        <button type="button" class="big-btn" data-act="start"><span>START QUIZ</span></button>

        ${
          hist.length
            ? `<div class="quiz-history"><div class="quiz-label">Recent scores</div>${hist
                .map(
                  (h) => `<div class="hist-row"><span>${DIFFICULTIES.find((d) => d.id === h.difficulty)?.label}</span>
                  <span class="hist-bar"><i style="width:${Math.round((h.score / h.total) * 100)}%"></i></span>
                  <b>${h.score}/${h.total}</b></div>`,
                )
                .join('')}</div>`
            : ''
        }
      </div>`;
  }

  function loadingView(quiz, role) {
    return `
      <div class="quiz-loading">
        <span class="typing"><i></i><i></i><i></i></span>
        <div>Generating ${quiz.count} ${esc(role.short)} questions…</div>
      </div>`;
  }

  function activeView(quiz) {
    const q = quiz.questions[quiz.idx];
    const n = quiz.questions.length;
    const answered = quiz.answers.filter((a) => a != null).length;
    const last = quiz.idx === n - 1;
    const chosen = quiz.answers[quiz.idx];
    return `
      <div class="quiz-active">
        <div class="quiz-progress" aria-label="Progress">
          ${quiz.questions
            .map(
              (_, i) =>
                `<button type="button" class="pip${i === quiz.idx ? ' cur' : ''}${quiz.answers[i] != null ? ' done' : ''}" data-jump="${i}" aria-label="Question ${i + 1}"></button>`,
            )
            .join('')}
        </div>
        <div class="quiz-meta"><span>QUESTION ${quiz.idx + 1} / ${n}</span><span class="quiz-topic">${esc(q.topic)}</span></div>
        <h3 class="quiz-q">${esc(q.question)}</h3>
        <div class="options" role="radiogroup">
          ${q.options
            .map(
              (o, i) => `<button type="button" role="radio" class="option" data-opt="${i}" aria-checked="${chosen === i}">
                <span class="key">${LETTERS[i]}</span><span class="opt-text">${esc(o)}</span></button>`,
            )
            .join('')}
        </div>
        <div class="quiz-nav">
          <button type="button" class="chip" data-act="prev" ${quiz.idx === 0 ? 'disabled' : ''}>← Back</button>
          <span class="quiz-hint">Keys: A–D to answer, Enter for next</span>
          <button type="button" class="send-btn" data-act="next">
            ${last ? `FINISH (${answered}/${n})` : chosen == null ? 'SKIP →' : 'NEXT →'}
          </button>
        </div>
      </div>`;
  }

  function doneView(quiz) {
    const score = scoreOf(quiz);
    const n = quiz.questions.length;
    const pct = Math.round((score / n) * 100);
    const grade = pct >= 85 ? 'Interview ready' : pct >= 65 ? 'Almost there' : pct >= 40 ? 'Keep practising' : 'Build the foundations';
    return `
      <div class="quiz-done">
        <div class="score-card">
          <div class="dial" style="--pct:${pct}"><div class="dial-in"><b>${score}<small>/${n}</small></b><span>${pct}%</span></div></div>
          <div>
            <div class="quiz-kicker">RESULT</div>
            <div class="quiz-h">${grade}</div>
            <div class="score-actions">
              <button type="button" class="send-btn" data-act="again">NEW QUIZ</button>
              <button type="button" class="chip" data-act="practice" ${score === n ? 'disabled' : ''}>Practise gaps in interview</button>
            </div>
          </div>
        </div>

        <div class="msg model"><div class="who">AI ANALYSIS</div>
          <div class="bubble analysis">${
            quiz.analysis ? renderMarkdown(quiz.analysis) : '<span class="typing"><i></i><i></i><i></i></span>'
          }</div>
        </div>

        <div class="review">
          <div class="quiz-label">Answer review</div>
          ${quiz.questions
            .map((q, i) => {
              const a = quiz.answers[i];
              const ok = a === q.answerIndex;
              return `<details class="rev ${ok ? 'ok' : 'bad'}">
                <summary><span class="mark">${ok ? '✓' : a == null ? '–' : '✗'}</span><span class="rev-q">${i + 1}. ${esc(q.question)}</span></summary>
                <div class="rev-body">
                  ${a != null && !ok ? `<div><span class="tag bad">Your answer</span> ${esc(q.options[a])}</div>` : ''}
                  ${a == null ? `<div><span class="tag">Skipped</span></div>` : ''}
                  <div><span class="tag ok">Correct</span> ${esc(q.options[q.answerIndex])}</div>
                  <p>${esc(q.explanation)}</p>
                </div>
              </details>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  function updateAnalysis(quiz) {
    const el = container.querySelector('.analysis');
    if (el) el.innerHTML = renderMarkdown(quiz.analysis);
  }

  function render() {
    const { role, quiz } = ctx();
    const view = { setup: setupView, loading: loadingView, active: activeView, done: doneView }[quiz.status];
    // Only animate when the screen actually changes (new status or question), not on every pick.
    const key = `${role.id}:${quiz.status}:${quiz.idx}`;
    const entering = key !== lastKey;
    lastKey = key;
    const keepScroll = entering ? 0 : container.scrollTop;
    container.innerHTML = view(quiz, role);
    if (entering) container.firstElementChild?.classList.add('enter');
    container.scrollTop = keepScroll;
  }

  /* ---------- Events ---------- */
  container.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const { quiz, role } = ctx();
    if (t.dataset.diff) { quiz.difficulty = t.dataset.diff; render(); }
    else if (t.dataset.count) { quiz.count = Number(t.dataset.count); render(); }
    else if (t.dataset.opt) pick(Number(t.dataset.opt));
    else if (t.dataset.jump) { quiz.idx = Number(t.dataset.jump); render(); }
    else if (t.dataset.act === 'start') start();
    else if (t.dataset.act === 'next') go(1);
    else if (t.dataset.act === 'prev') go(-1);
    else if (t.dataset.act === 'again') { quiz.status = 'setup'; render(); }
    else if (t.dataset.act === 'practice') {
      const missed = [...new Set(quiz.questions.filter((q, i) => quiz.answers[i] !== q.answerIndex).map((q) => q.topic))];
      onPractice(
        `I just took a ${role.short} quiz and missed questions on: ${missed.join(', ')}. Interview me specifically on these areas, starting with the weakest.`,
      );
    }
  });

  document.addEventListener('keydown', (e) => {
    const c = ctx();
    if (!c.isActive() || c.quiz.status !== 'active') return;
    if (e.target.closest('input, textarea, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toUpperCase();
    const li = LETTERS.indexOf(k);
    const ni = ['1', '2', '3', '4'].indexOf(k);
    if (li >= 0 || ni >= 0) { e.preventDefault(); pick(li >= 0 ? li : ni); }
    else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
  });

  return { render };
}
