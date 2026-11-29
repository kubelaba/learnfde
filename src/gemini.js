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
