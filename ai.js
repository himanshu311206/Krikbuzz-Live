// Provider-ready AI adapter. Configure LLM_API_URL + LLM_API_KEY for any
// OpenAI-compatible provider (OpenRouter, Groq, etc.). No key is required for
// the deterministic, data-only demo fallback.
const blockedWords = /\b(hate|kill|idiot|stupid|abuse)\b/i;

async function providerCompletion(messages, maxTokens = 80) {
  if (!process.env.LLM_API_URL || !process.env.LLM_API_KEY) return null;
  const response = await fetch(process.env.LLM_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.LLM_API_KEY}` },
    body: JSON.stringify({ model: process.env.LLM_MODEL || 'gpt-4o-mini', temperature: 0.2, max_tokens: maxTokens, messages })
  });
  if (!response.ok) throw new Error(`LLM provider returned ${response.status}`);
  const json = await response.json();
  return json.choices?.[0]?.message?.content?.trim() || null;
}

function fallbackCommentary(ball) {
  if (ball.extraType === 'wide') return `Wide! ${ball.bowler} sprays it down the leg side.`;
  if (ball.extraType === 'no-ball') return `No ball called against ${ball.bowler}; a free hit is coming.`;
  if (ball.wicket) return `WICKET! ${ball.bowler} breaks through as ${ball.batter} departs.`;
  if (ball.runs === 6) return `Six! ${ball.batter} launches it into the stands.`;
  if (ball.runs === 4) return `Four! Beautiful timing from ${ball.batter}.`;
  if (ball.runs === 0) return `${ball.bowler} keeps it tight - no run.`;
  return `${ball.batter} collects ${ball.runs} run${ball.runs > 1 ? 's' : ''}.`;
}

function topScorerFromBalls(balls) {
  const runsByBatter = new Map();
  for (const ball of balls) {
    const batterRuns = ball.extraType ? Math.max(0, ball.runs - 1) : ball.runs;
    runsByBatter.set(ball.batter, (runsByBatter.get(ball.batter) || 0) + batterRuns);
  }
  return [...runsByBatter].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || null;
}

async function generateCommentary(ball) {
  const fallback = fallbackCommentary(ball);
  try {
    const result = await providerCompletion([
      { role: 'system', content: 'Write exactly one concise, family-friendly cricket commentary line. Use only the JSON facts given. Do not add players, statistics, or events.' },
      { role: 'user', content: JSON.stringify({ over: ball.over, ball: ball.ball, runs: ball.runs, wicket: ball.wicket, batter: ball.batter, bowler: ball.bowler }) }
    ]);
    return result && result.length <= 220 ? result : fallback;
  } catch { return fallback; }
}

function fallbackInningsSummary(balls) {
  const runs = balls.reduce((total, ball) => total + ball.runs, 0);
  const wickets = balls.filter(ball => ball.wicket).length;
  const legal = balls.filter(ball => ball.legal).length;
  const overs = `${Math.floor(legal / 6)}.${legal % 6}`;
  const batterRuns = new Map();
  const bowlingFigures = new Map();
  for (const ball of balls) {
    batterRuns.set(ball.batter, (batterRuns.get(ball.batter) || 0) + (ball.extraType ? Math.max(0, ball.runs - 1) : ball.runs));
    const figures = bowlingFigures.get(ball.bowler) || { wickets: 0, runs: 0 };
    figures.wickets += ball.wicket ? 1 : 0;
    figures.runs += ball.runs;
    bowlingFigures.set(ball.bowler, figures);
  }
  const topScorer = [...batterRuns].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const bestBowler = [...bowlingFigures].sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs || a[0].localeCompare(b[0]))[0];
  return [
    `Final score: ${runs}/${wickets} in ${overs} overs.`,
    topScorer ? `Top scorer: ${topScorer[0]} with ${topScorer[1]} runs.` : 'No batter runs were recorded.',
    bestBowler ? `Best bowling: ${bestBowler[0]} with ${bestBowler[1].wickets} wicket(s) for ${bestBowler[1].runs} runs.` : 'No bowling figures were recorded.'
  ];
}

async function generateInningsSummary(balls) {
  const fallback = fallbackInningsSummary(balls);
  if (!process.env.LLM_API_URL || !process.env.LLM_API_KEY) return fallback;
  try {
    const response = await providerCompletion([
      { role: 'system', content: 'Return only JSON with a highlights array containing exactly 3 concise strings. Use only facts in the supplied ball-by-ball data. Do not invent players, events, or numbers.' },
      { role: 'user', content: JSON.stringify(balls.map(ball => ({ over: ball.over, ball: ball.ball, runs: ball.runs, legal: ball.legal, wicket: ball.wicket, extraType: ball.extraType, batter: ball.batter, bowler: ball.bowler }))) }
    ], 180);
    if (!response) return fallback;
    const parsed = JSON.parse(response);
    if (!Array.isArray(parsed.highlights) || parsed.highlights.length !== 3 || parsed.highlights.some(item => typeof item !== 'string' || !item.trim() || item.length > 180)) {
      throw new Error('AI summary must contain exactly three concise highlights');
    }
    return parsed.highlights.map(item => item.trim());
  } catch (error) {
    console.warn('AI innings summary failed; using data-only highlights:', error.message);
    return fallback;
  }
}

async function moderate(text) {
  // Local fail-closed checks keep abuse blocked even when an LLM provider fails.
  if (blockedWords.test(text)) return { allowed: false, reason: 'Message blocked by moderation' };
  try {
    const result = await providerCompletion([
      { role: 'system', content: 'Reply only ALLOW or BLOCK. BLOCK harassment, threats, hate, sexual content, or abuse.' },
      { role: 'user', content: text }
    ]);
    if (result?.toUpperCase().startsWith('BLOCK')) return { allowed: false, reason: 'Message blocked by moderation' };
  } catch { /* local moderation remains available */ }
  return { allowed: true };
}

function fallbackAsk(question, context) {
  const q = question.toLowerCase();
  if (/top scorer|most run/.test(q)) return context.topScorer ? `${context.topScorer.name} is the top scorer with ${context.topScorer.runs} runs from the stored ball-by-ball feed.` : 'No deliveries have been bowled yet, so there is no top scorer.';
  if (/score|total|run rate/.test(q)) return `The stored score is ${context.score.runs}/${context.score.wickets} after ${context.score.overs} overs, at a run rate of ${context.score.runRate}.`;
  if (/wicket/.test(q)) return `The stored feed records ${context.score.wickets} wicket${context.score.wickets === 1 ? '' : 's'} so far.`;
  return 'I can only answer questions grounded in the stored match data, such as the score, wickets, or top scorer.';
}

async function askMatch(question, context) {
  const fallback = fallbackAsk(question, context);
  try {
    const result = await providerCompletion([
      { role: 'system', content: 'You are Krikbuzz Match AI. Answer in one concise sentence, using ONLY the supplied MATCH_DATA JSON. Never invent a player, number, event, or result. If the data does not answer the question, respond exactly: I cannot answer that from the stored match data.' },
      { role: 'user', content: JSON.stringify({ question, MATCH_DATA: context }) }
    ], 100);
    if (!result || result.length > 320) return fallback;
    // Grounding guardrail: an answer may only mention known player names and
    // numbers that appear in the supplied fact set. Otherwise use safe fallback.
    const names = context.players || [];
    const unknownName = [...result.matchAll(/\b[A-Z]\.[ ]?[A-Z][a-z]+\b/g)].some(match => !names.includes(match[0]));
    const permittedNumbers = new Set(JSON.stringify(context).match(/\b\d+(?:\.\d+)?\b/g) || []);
    const unknownNumber = [...result.matchAll(/\b\d+(?:\.\d+)?\b/g)].some(match => !permittedNumbers.has(match[0]));
    return unknownName || unknownNumber ? fallback : result;
  } catch { return fallback; }
}

module.exports = { fallbackCommentary, generateCommentary, topScorerFromBalls, fallbackInningsSummary, generateInningsSummary, moderate, askMatch };
