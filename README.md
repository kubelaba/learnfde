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
- Switch to **Quiz** for a multiple-choice knowledge check (5/10/15 questions, three difficulty levels). Answers are revealed at the end with an AI analysis of strengths, gaps and what to study next. **Practise gaps in interview** sends the missed topics to the interviewer.
- The sun/moon button switches between dark and light mode (defaults to your system setting).

Model: `gemini-3.8-flash` (set in `src/gemini.js`). Interviewer prompts and quiz topics live in `src/roles.js`; quiz UI is in `src/quiz.js`.
