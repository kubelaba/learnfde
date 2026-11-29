# MockLoop — AI Interviewer

Mock interviews for three AI roles: **AI Product Manager**, **Forward Deployed Engineer**, and **UI/UX Designer**. Built with Vite (vanilla JS) and the Gemini SDK (`@google/genai`).

```bash
npm install
npm run dev
```

- On first load, enter your Gemini API key (get one at https://aistudio.google.com/apikey). It is stored only in your browser's localStorage.
- Press a job button on the left to switch roles. Each role keeps its own conversation.
- Toggle **Google Search** to ground answers in live web results, or press **Latest openings** to search for current job postings for the active role. Sources show under the reply.
- Say "wrap up" to get a final scorecard and prep plan.

Model: `gemini-3.8-flash` (set in `src/gemini.js`). Interviewer prompts live in `src/roles.js`.
