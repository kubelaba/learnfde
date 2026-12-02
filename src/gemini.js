import { GoogleGenAI } from '@google/genai';

export const MODEL = 'gemini-3.8-flash';

let client = null;
let clientKey = null;

function getClient(apiKey) {
  if (!client || clientKey !== apiKey) {
    client = new GoogleGenAI({ apiKey });
    clientKey = apiKey;
  }
  return client;
}

/**
 * Creates a chat session for a role. History is passed in so a session can
 * be rebuilt (e.g. after toggling Google Search) without losing context.
 */
export function createChat({ apiKey, systemInstruction, useSearch, history = [] }) {
  const ai = getClient(apiKey);
  const config = { systemInstruction };
  if (useSearch) config.tools = [{ googleSearch: {} }];
  return ai.chats.create({ model: MODEL, config, history });
}

/**
 * Streams a reply. Calls onText with the accumulated text and returns
 * { text, sources } where sources come from Google Search grounding.
 */
export async function streamReply(chat, message, onText) {
  const stream = await chat.sendMessageStream({ message });
  let text = '';
  const sources = new Map();
  for await (const chunk of stream) {
    if (chunk.text) {
      text += chunk.text;
      onText(text);
    }
    const chunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    for (const g of chunks) {
      if (g.web?.uri && !sources.has(g.web.uri)) {
        sources.set(g.web.uri, g.web.title || new URL(g.web.uri).hostname);
      }
    }
  }
  return { text, sources: [...sources].map(([uri, title]) => ({ uri, title })) };
}

export function friendlyError(err) {
  const msg = String(err?.message || err);
  if (/API key not valid|API_KEY_INVALID|401|403|PERMISSION_DENIED/i.test(msg))
    return 'Your API key was rejected. Open Settings and check it.';
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) return 'Rate limit or quota reached. Wait a moment and try again.';
  if (/404|not found/i.test(msg)) return `The model "${MODEL}" was not found for this key. ${msg}`;
  if (/Failed to fetch|NetworkError/i.test(msg)) return 'Network error reaching the Gemini API.';
  return msg;
}

const QUIZ_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Short skill area, 1-3 words' },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 4 },
          answerIndex: { type: 'integer', minimum: 0, maximum: 3 },
          explanation: { type: 'string', description: 'Why the correct answer is right, 1-2 sentences' },
        },
        required: ['topic', 'question', 'options', 'answerIndex', 'explanation'],
      },
    },
  },
  required: ['questions'],
};

/** Generates a multiple-choice quiz as structured JSON. */
export async function generateQuiz({ apiKey, roleLabel, focus, difficulty, count, avoid = [] }) {
  const ai = getClient(apiKey);
  const prompt = `Create a ${count}-question multiple-choice quiz for someone preparing to interview for a ${roleLabel} role.
Difficulty: ${difficulty}.
Cover a spread of these areas: ${focus}.
Mix conceptual questions with realistic on-the-job scenarios. Each question has exactly 4 plausible options and one correct answer. Vary which option position is correct.
Keep questions under 60 words and options under 25 words.${
    avoid.length ? `\nDo not repeat these earlier questions:\n- ${avoid.slice(-30).join('\n- ')}` : ''
  }`;
  const res = await ai.models.generateContent({
    model: MODEL,
    contents: prompt,
    config: { responseMimeType: 'application/json', responseJsonSchema: QUIZ_SCHEMA },
  });
  const data = JSON.parse(res.text);
  const questions = (data.questions ?? []).filter(
    (q) => q.question && q.options?.length === 4 && q.answerIndex >= 0 && q.answerIndex < 4,
  );
  if (!questions.length) throw new Error('The model returned an empty quiz. Try again.');
  return questions;
}

/** Streams an AI analysis of a finished quiz. */
export async function streamQuizAnalysis({ apiKey, roleLabel, difficulty, questions, answers }, onText) {
  const ai = getClient(apiKey);
  const correct = answers.filter((a, i) => a === questions[i].answerIndex).length;
  const lines = questions
    .map((q, i) => {
      const a = answers[i];
      return `Q${i + 1} [${q.topic}] ${q.question}
  Candidate: ${a == null ? '(skipped)' : q.options[a]} — ${a === q.answerIndex ? 'CORRECT' : 'WRONG'}
  Correct: ${q.options[q.answerIndex]}`;
    })
    .join('\n');
  const prompt = `A candidate preparing for a ${roleLabel} interview took a ${difficulty} quiz and scored ${correct}/${questions.length}.

${lines}

Write a concise performance analysis in Markdown with these sections:
### Verdict
One or two sentences on interview readiness for this role.
### Strengths
### Gaps
Name the underlying concepts behind the misses (not just the question numbers), and what the wrong choices suggest about the candidate's mental model.
### What to study next
3–5 specific, actionable items with how to practise each.
### Interview tip
One tip for how these gaps could show up in a real interview and how to handle it.`;
  const stream = await ai.models.generateContentStream({ model: MODEL, contents: prompt });
  let text = '';
  for await (const chunk of stream) {
    if (chunk.text) {
      text += chunk.text;
      onText(text);
    }
  }
  return text;
}
