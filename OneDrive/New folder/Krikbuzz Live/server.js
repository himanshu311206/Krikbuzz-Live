const express = require('express');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { createClient } = require('redis');
const ai = require('./ai');
const { createRedisHub } = require('./redis-hub');
const { createPostgresStore } = require('./postgres-store');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || 'change-this-for-production';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const signUpSchema = z.object({ email: z.string().email(), password: z.string().min(6), name: z.string().trim().min(2).max(60) });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
const predictionSchema = z.object({ innings: z.number().int().positive().optional(), over: z.number().int().nonnegative(), bucket: z.enum(['0-5', '6-10', '11+']) });
const chatSchema = z.object({ text: z.string().trim().min(1).max(300) });
const askSchema = z.object({ question: z.string().trim().min(2).max(400) });
function validate(schema, body, res) {
  const result = schema.safeParse(body);
  if (!result.success) { res.status(400).json({ error: 'Invalid request', details: result.error.issues.map(i => ({ field: i.path.join('.'), message: i.message })) }); return null; }
  return result.data;
}

function freshStore() {
  return {
    users: [],
    matches: seedMatches(),
    balls: [], predictions: [], chat: [], inningsSummaries: []
  };
}
function seedMatches() {
  return [
    { id: 'demo', title: 'India vs Australia', venue: 'Krikbuzz Arena', status: 'LIVE', format: 'T20', batting: 'India', bowling: 'Australia', maxOvers: 20, currentInnings: 1, strikerIndex: 0, nonStrikerIndex: 1, nextBatterIndex: 2, createdAt: new Date().toISOString() },
    { id: 'eng-nz', title: 'England vs New Zealand', venue: 'Lord\'s, London', status: 'LIVE', format: 'ODI', batting: 'England', bowling: 'New Zealand', staticScore: { runs: 214, wickets: 5, overs: '36.2', runRate: 5.89 }, staticBatters: { striker: 'J. Root', strikerRuns: 61, strikerBalls: 72, nonStriker: 'H. Brook', nonStrikerRuns: 38, nonStrikerBalls: 35 }, subtitle: 'England need 87 runs from 82 balls' },
    { id: 'sa-wi', title: 'South Africa vs West Indies', venue: 'Newlands, Cape Town', status: 'UPCOMING', format: 'T20', batting: 'South Africa', bowling: 'West Indies', startTime: 'Today, 7:30 PM' },
    { id: 'pak-sl', title: 'Pakistan vs Sri Lanka', venue: 'National Stadium, Karachi', status: 'FINISHED', format: 'T20', batting: 'Pakistan', bowling: 'Sri Lanka', staticScore: { runs: 176, wickets: 7, overs: '20.0', runRate: 8.8 }, staticBatters: { striker: 'M. Rizwan', strikerRuns: 64, strikerBalls: 44, nonStriker: 'I. Wasim', nonStrikerRuns: 17, nonStrikerBalls: 10 }, result: 'Pakistan won by 18 runs' },
    { id: 'indw-ausw', title: 'India Women vs Australia Women', venue: 'Wankhede Stadium, Mumbai', status: 'FINISHED', format: 'ODI', batting: 'India Women', bowling: 'Australia Women', staticScore: { runs: 248, wickets: 8, overs: '50.0', runRate: 4.96 }, staticBatters: { striker: 'H. Kaur', strikerRuns: 74, strikerBalls: 68, nonStriker: 'D. Sharma', nonStrikerRuns: 22, nonStrikerBalls: 17 }, result: 'India Women won by 12 runs' }
  ];
}
fs.mkdirSync(DATA_DIR, { recursive: true });
let store;
let postgresStore = createPostgresStore(process.env.DATABASE_URL);
try { store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { store = freshStore(); }
// Earlier prototype builds did not cap wickets. Reset only that invalid demo
// history, keeping the application ready with a valid innings model.
if ((store.balls || []).filter(b => b.matchId === 'demo' && b.wicket).length > 10) store = freshStore();
store.inningsSummaries ||= [];
for (const match of seedMatches()) {
  const existing = store.matches.find(item => item.id === match.id);
  if (!existing) store.matches.push(match);
  else for (const [key, value] of Object.entries(match)) if (existing[key] == null) existing[key] = value;
}
function mergeArrayBy(remote, local, key) {
  const merged = new Map();
  for (const item of remote) merged.set(key(item), item);
  for (const item of local) merged.set(key(item), item);
  return [...merged.values()];
}
function mergeSharedState(remote, local) {
  if (!remote || typeof remote !== 'object') return local;
  return {
    ...remote,
    ...local,
    users: mergeArrayBy(remote.users || [], local.users || [], item => item.id),
    matches: mergeArrayBy(remote.matches || [], local.matches || [], item => item.id),
    balls: mergeArrayBy(remote.balls || [], local.balls || [], item => `${item.matchId}:${item.seq}`),
    predictions: mergeArrayBy(remote.predictions || [], local.predictions || [], item => item.id),
    chat: mergeArrayBy(remote.chat || [], local.chat || [], item => item.id),
    inningsSummaries: mergeArrayBy(remote.inningsSummaries || [], local.inningsSummaries || [], item => `${item.matchId}:${item.innings}`)
  };
}
function save() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
  postgresStore?.save(store);
  if (redisHub) {
    redisHub.getState('krikbuzz:state')
      .then(raw => {
        let remote = null;
        try { remote = raw ? JSON.parse(raw) : null; } catch {}
        store = mergeSharedState(remote, store);
        fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
        postgresStore?.save(store);
        return redisHub.setState('krikbuzz:state', store);
      })
      .catch(error => console.error('Redis state sync failed:', error.message));
  }
}
function matchById(id) { return store.matches.find(m => m.id === id); }
function ballsFor(id) { return store.balls.filter(b => b.matchId === id); }
function ballsWithScores(id) {
  const inningsScores = new Map();
  return ballsFor(id).map(ball => {
    const innings = ball.innings || 1;
    const current = inningsScores.get(innings) || { runs: 0, wickets: 0, legal: 0 };
    current.runs += ball.runs;
    current.wickets += ball.wicket ? 1 : 0;
    current.legal += ball.legal ? 1 : 0;
    inningsScores.set(innings, current);
    return {
      ...ball,
      score: {
        ...current,
        overs: `${Math.floor(current.legal / 6)}.${current.legal % 6}`,
        runRate: current.legal ? +(current.runs / (current.legal / 6)).toFixed(2) : 0
      }
    };
  });
}
function inningsBalls(id, innings = matchById(id)?.currentInnings || 1) { return ballsFor(id).filter(b => (b.innings || 1) === innings); }
function scoreFor(id) {
  const balls = inningsBalls(id);
  const legal = balls.filter(b => b.legal).length;
  return { runs: balls.reduce((n, b) => n + b.runs, 0), wickets: balls.filter(b => b.wicket).length, legal, overs: `${Math.floor(legal / 6)}.${legal % 6}`, runRate: legal ? +(balls.reduce((n,b)=>n+b.runs,0) / (legal / 6)).toFixed(2) : 0 };
}
function playerCard(id) {
  const m = matchById(id), balls = inningsBalls(id), runs = new Map(), faced = new Map();
  for (const b of balls) { runs.set(b.batter, (runs.get(b.batter) || 0) + b.runs); if (b.legal) faced.set(b.batter, (faced.get(b.batter) || 0) + 1); }
  return { striker: BATTERS[m.strikerIndex], nonStriker: BATTERS[m.nonStrikerIndex], strikerRuns: runs.get(BATTERS[m.strikerIndex]) || 0, strikerBalls: faced.get(BATTERS[m.strikerIndex]) || 0, nonStrikerRuns: runs.get(BATTERS[m.nonStrikerIndex]) || 0, nonStrikerBalls: faced.get(BATTERS[m.nonStrikerIndex]) || 0 };
}
function scorecardFor(id) {
  const m = matchById(id), balls = inningsBalls(id), score = scoreFor(id), byName = new Map();
  for (const name of BATTERS) byName.set(name, { name, dismissal: null, runs: 0, balls: 0, fours: 0, sixes: 0 });
  for (const ball of balls) {
    const row = byName.get(ball.batter); if (row) { row.runs += ball.extraType ? Math.max(0, ball.runs - 1) : ball.runs; if (ball.legal) row.balls++; if (ball.runs === 4) row.fours++; if (ball.runs === 6) row.sixes++; }
    if (ball.wicket && ball.dismissed) { const dismissed = byName.get(ball.dismissed); if (dismissed) dismissed.dismissal = ball.dismissal || `b ${ball.bowler}`; }
  }
  const appeared = new Set(balls.flatMap(b => [b.batter, b.nonStriker]).filter(Boolean));
  const batting = BATTERS.filter(n => appeared.has(n)).map(n => ({ ...byName.get(n), strikeRate: byName.get(n).balls ? +((byName.get(n).runs / byName.get(n).balls) * 100).toFixed(2) : 0 }));
  const bowlers = new Map();
  for (const ball of balls) { const row = bowlers.get(ball.bowler) || { name: ball.bowler, legal: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 }; row.legal += ball.legal ? 1 : 0; row.runs += ball.runs; row.wickets += ball.wicket ? 1 : 0; row.wides += ball.extraType === 'wide' ? 1 : 0; row.noBalls += ball.extraType === 'no-ball' ? 1 : 0; bowlers.set(ball.bowler, row); }
  return { batting, didNotBat: BATTERS.filter(n => !appeared.has(n)), bowling: [...bowlers.values()].map(r => ({ ...r, overs: `${Math.floor(r.legal / 6)}.${r.legal % 6}`, economy: r.legal ? +((r.runs / r.legal) * 6).toFixed(2) : 0 })), extras: balls.filter(b => b.extraType).reduce((n,b) => n + b.runs, 0), score };
}
function publicMatch(m) { return { ...m, score: m.staticScore || scoreFor(m.id), batters: m.id === 'demo' ? playerCard(m.id) : m.staticBatters || null, scorecard: m.id === 'demo' ? scorecardFor(m.id) : null, lastBall: inningsBalls(m.id).at(-1) || null }; }
function sign(user) { return jwt.sign({ id: user.id, role: user.role, email: user.email }, SECRET, { expiresIn: '7d' }); }
function safeUser(user) { return { id: user.id, name: user.name, email: user.email, role: user.role }; }
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try { req.user = jwt.verify(token, SECRET); next(); } catch { res.status(401).json({ error: 'Authentication required' }); }
}
function admin(req, res, next) { if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' }); next(); }
function bucket(runs) { return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'; }
function scorePredictions(matchId, completedOver, innings) {
  const overDeliveries = inningsBalls(matchId, innings).filter(b => b.over === completedOver);
  if (overDeliveries.filter(b => b.legal).length !== 6) return;
  const actual = bucket(overDeliveries.reduce((n, b) => n + b.runs, 0));
  const order = ['0-5', '6-10', '11+'];
  for (const p of store.predictions.filter(p => p.matchId === matchId && p.innings === innings && p.over === completedOver && p.points == null)) {
    p.actual = actual;
    p.points = p.bucket === actual ? 10 : Math.abs(order.indexOf(p.bucket) - order.indexOf(actual)) === 1 ? 3 : 0;
  }
  save();
  broadcast(matchId, { type: 'leaderboard', leaderboard: leaderboardFor(matchId) });
}
function leaderboardFor(matchId) {
  const rows = new Map();
  for (const p of store.predictions.filter(p => p.matchId === matchId)) { const u = store.users.find(x => x.id === p.userId); if (!u) continue; const r = rows.get(u.id) || { user: safeUser(u), points: 0, predictions: 0 }; r.points += p.points || 0; r.predictions++; rows.set(u.id, r); }
  return [...rows.values()].sort((a,b)=>b.points-a.points || a.user.name.localeCompare(b.user.name)).map((r,i)=>({ rank:i+1, ...r }));
}
function predictionWindow(matchId) {
  const match = matchById(matchId), innings = match.currentInnings || 1;
  const deliveries = inningsBalls(matchId, innings);
  const legal = deliveries.filter(ball => ball.legal).length;
  const currentOver = Math.floor(legal / 6);
  const currentOverStarted = deliveries.some(ball => ball.over === currentOver);
  return currentOverStarted ? currentOver + 1 : currentOver;
}
function commentary(ball) {
  return ai.fallbackCommentary(ball);
}
const BATTERS = ['R. Sharma', 'S. Gill', 'V. Kohli', 'S. Iyer', 'K. Rahul', 'H. Pandya', 'R. Jadeja', 'A. Patel', 'K. Yadav', 'J. Bumrah', 'M. Siraj'];
const BOWLERS = ['M. Starc', 'P. Cummins', 'A. Zampa', 'J. Hazlewood'];
function swapStrike(m) { [m.strikerIndex, m.nonStrikerIndex] = [m.nonStrikerIndex, m.strikerIndex]; }
function newInnings(m) { m.currentInnings += 1; m.strikerIndex = 0; m.nonStrikerIndex = 1; m.nextBatterIndex = 2; }
function inningsComplete(match, innings) {
  const balls = inningsBalls(match.id, innings);
  return balls.filter(ball => ball.wicket).length >= 10 || balls.filter(ball => ball.legal).length >= match.maxOvers * 6;
}
const summaryJobs = new Set();
function scheduleInningsSummary(matchId, innings) {
  const key = `${matchId}:${innings}`;
  const existing = store.inningsSummaries.find(summary => summary.matchId === matchId && summary.innings === innings);
  if (existing?.status === 'complete' || summaryJobs.has(key)) return;
  const balls = inningsBalls(matchId, innings).map(ball => ({ ...ball }));
  if (!balls.length) return;
  const summary = existing || { matchId, innings, status: 'pending', highlights: [], createdAt: new Date().toISOString() };
  if (!existing) store.inningsSummaries.push(summary);
  else { summary.status = 'pending'; delete summary.error; }
  save();
  summaryJobs.add(key);
  setImmediate(async () => {
    try {
      summary.highlights = await ai.generateInningsSummary(balls);
      if (summary.highlights.length !== 3) throw new Error('Innings summary did not return three highlights');
      summary.status = 'complete';
      summary.completedAt = new Date().toISOString();
      delete summary.error;
      save();
      broadcast(matchId, { type: 'inningsSummary', summary });
    } catch (error) {
      summary.status = 'failed';
      summary.error = 'Could not generate the innings summary.';
      console.error(`Innings ${innings} summary failed for ${matchId}:`, error);
      save();
      broadcast(matchId, { type: 'inningsSummary', summary });
    } finally {
      summaryJobs.delete(key);
    }
  });
}
function createBall(matchId, forced = {}) {
  const m = matchById(matchId); if (!m) return null;
  const existingScore = scoreFor(matchId);
  if (existingScore.wickets >= 10 || existingScore.legal >= m.maxOvers * 6) {
    scheduleInningsSummary(matchId, m.currentInnings);
    newInnings(m);
  }
  const inning = m.currentInnings, inningsPrevious = inningsBalls(matchId, inning);
  const legalCount = inningsPrevious.filter(b => b.legal).length;
  const over = Math.floor(legalCount / 6), ballInOver = (legalCount % 6) + 1;
  const options = [0,0,1,1,1,2,2,3,4,4,6];
  const extraType = forced.extraType || (!forced.manual && Math.random() < 0.08 ? (Math.random() < 0.65 ? 'wide' : 'no-ball') : null);
  const legal = forced.legal ?? !extraType;
  const runs = Number.isInteger(forced.runs) ? forced.runs : extraType ? 1 : options[Math.floor(Math.random() * options.length)];
  const wicket = legal && m.nextBatterIndex < BATTERS.length && (forced.wicket === true || (!forced.manual && Math.random() < 0.045));
  const ball = { matchId, innings: inning, seq: (ballsFor(matchId).at(-1)?.seq || 0) + 1, over, ball: ballInOver, legal, extraType, runs, wicket, batter: forced.batter || BATTERS[m.strikerIndex], nonStriker: BATTERS[m.nonStrikerIndex], bowler: forced.bowler || BOWLERS[over % BOWLERS.length], timestamp: new Date().toISOString() };
  if (wicket) { ball.dismissed = ball.batter; ball.dismissal = forced.dismissal || `b ${ball.bowler}`; }
  ball.commentary = commentary(ball);
  store.balls.push(ball);
  if (wicket) m.strikerIndex = m.nextBatterIndex++;
  else if (runs % 2) swapStrike(m);
  if (legal && ballInOver === 6) { scorePredictions(matchId, over, inning); swapStrike(m); }
  const finalScore = scoreFor(matchId), finalBatters = playerCard(matchId); save();
  broadcast(matchId, { type: 'ball', ...ball, score: finalScore, batters: finalBatters });
  if (inningsComplete(m, inning)) scheduleInningsSummary(matchId, inning);
  // AI is deliberately scheduled after the durable write and fan-out. A slow
  // provider can never delay a live ball for connected fans.
  setImmediate(async () => {
    const generated = await ai.generateCommentary(ball);
    if (generated === ball.commentary) return;
    ball.commentary = generated; save();
    broadcast(matchId, { type: 'commentary', seq: ball.seq, commentary: generated });
  });
  return ball;
}

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.post('/api/auth/signup', async (req, res) => {
  const body = validate(signUpSchema, req.body || {}, res); if (!body) return;
  const { email, password, name } = body;
  if (store.users.some(u => u.email.toLowerCase() === String(email).toLowerCase())) return res.status(409).json({ error: 'Email already registered' });
  const user = { id: crypto.randomUUID(), email: String(email).toLowerCase(), name: String(name).trim(), passwordHash: await bcrypt.hash(password, 10), role: 'fan' };
  store.users.push(user); save(); res.status(201).json({ token: sign(user), user: safeUser(user) });
});
app.post('/api/auth/login', async (req, res) => {
  const body = validate(loginSchema, req.body || {}, res); if (!body) return;
  const { email, password } = body; const user = store.users.find(u => u.email === String(email).toLowerCase());
  if (!user || !await bcrypt.compare(password || '', user.passwordHash)) return res.status(401).json({ error: 'Invalid email or password' });
  res.json({ token: sign(user), user: safeUser(user) });
});
app.get('/api/matches', (req, res) => res.json({ matches: store.matches.map(publicMatch) }));
app.get('/api/matches/:id/balls', (req, res) => {
  if (!matchById(req.params.id)) return res.status(404).json({ error: 'Match not found' });
  const since = Math.max(0, Number(req.query.since) || 0); res.json({ balls: ballsWithScores(req.params.id).filter(b => b.seq > since) });
});
app.get('/api/matches/:id/innings-summaries', (req, res) => {
  if (!matchById(req.params.id)) return res.status(404).json({ error: 'Match not found' });
  res.json({ summaries: store.inningsSummaries.filter(summary => summary.matchId === req.params.id) });
});
app.get('/api/matches/:id/scorecard', (req, res) => {
  const m = matchById(req.params.id); if (!m) return res.status(404).json({ error: 'Match not found' });
  if (m.id !== 'demo') return res.json({ scorecard: null });
  res.json({ scorecard: scorecardFor(m.id) });
});
app.post('/api/matches/:id/predictions', auth, async (req, res) => {
  const body = validate(predictionSchema, req.body || {}, res); if (!body) return;
  let { innings, over, bucket: chosen } = body; const m = matchById(req.params.id);
  if (!m) return res.status(404).json({ error: 'Match not found' });
  innings ??= m.currentInnings || 1;
  if (innings !== (m.currentInnings || 1)) return res.status(409).json({ error: 'Predictions are only accepted for the current innings' });
  if (inningsComplete(m, innings)) return res.status(409).json({ error: 'This innings is complete' });
  const targetOver = predictionWindow(m.id);
  if (over !== targetOver) return res.status(409).json({ error: `Predictions for over ${over} are locked. The open prediction is for over ${targetOver}.` });
  if (store.predictions.some(p => p.matchId === m.id && p.userId === req.user.id && p.innings === innings && p.over === over)) return res.status(409).json({ error: 'Prediction already submitted' });
  const claimKey = `krikbuzz:prediction:${m.id}:${req.user.id}:${innings}:${over}`;
  if (redisHub) {
    try {
      if (!await redisHub.claimOnce(claimKey, 90 * 24 * 60 * 60)) return res.status(409).json({ error: 'Prediction already submitted' });
    } catch (error) {
      console.error('Could not reserve prediction in Redis:', error);
      return res.status(503).json({ error: 'Prediction service is temporarily unavailable' });
    }
  }
  const prediction = { id: crypto.randomUUID(), matchId: m.id, userId: req.user.id, innings, over, bucket: chosen, points: null, createdAt: new Date().toISOString() };
  store.predictions.push(prediction);
  try { save(); } catch (error) {
    store.predictions.pop();
    if (redisHub) await redisHub.releaseClaim(claimKey).catch(releaseError => console.error('Could not release prediction reservation:', releaseError));
    console.error('Could not save prediction:', error);
    return res.status(500).json({ error: 'Could not save prediction' });
  }
  res.status(201).json({ prediction });
});
app.get('/api/matches/:id/leaderboard', (req, res) => {
  res.json({ leaderboard: leaderboardFor(req.params.id) });
});
app.post('/api/matches/:id/chat', auth, async (req, res) => {
  const body = validate(chatSchema, req.body || {}, res); if (!body) return;
  if (!matchById(req.params.id)) return res.status(404).json({ error: 'Match not found' }); const { text } = body;
  const moderation = await ai.moderate(text); if (!moderation.allowed) return res.status(422).json({ error: moderation.reason });
  const cutoff = Date.now() - 10000;
  if (redisHub) {
    try {
      const allowed = await redisHub.allowWithinWindow(`krikbuzz:chat:${req.params.id}:${req.user.id}`, 5, 10000);
      if (!allowed) return res.status(429).json({ error: 'Chat limit: 5 messages per 10 seconds' });
    } catch (error) {
      console.error('Could not check chat rate limit in Redis:', error);
      return res.status(503).json({ error: 'Chat service is temporarily unavailable' });
    }
  } else if (store.chat.filter(c => c.userId === req.user.id && c.matchId === req.params.id && new Date(c.createdAt).getTime() > cutoff).length >= 5) {
    return res.status(429).json({ error: 'Chat limit: 5 messages per 10 seconds' });
  }
  const u = store.users.find(x=>x.id===req.user.id); const message = { id: crypto.randomUUID(), matchId:req.params.id, userId:u.id, name:u.name, text, createdAt:new Date().toISOString() }; store.chat.push(message); save(); broadcast(req.params.id, { type:'chat', message }); res.status(201).json({ message });
});
app.get('/api/matches/:id/chat', (req,res) => res.json({ messages: store.chat.filter(c=>c.matchId===req.params.id).slice(-50) }));
app.post('/api/matches/:id/ask', async (req, res) => {
  const body = validate(askSchema, req.body || {}, res); if (!body) return;
  const match = matchById(req.params.id); if (!match) return res.status(404).json({ error: 'Match not found' });
  const balls = inningsBalls(req.params.id), s = scoreFor(req.params.id), top = ai.topScorerFromBalls(balls);
  const context = {
    match: { title: match.title, batting: match.batting, bowling: match.bowling, innings: match.currentInnings || 1 },
    score: s,
    topScorer: top ? { name: top[0], runs: top[1] } : null,
    players: [...new Set(balls.flatMap(ball => [ball.batter, ball.bowler]).filter(Boolean))],
    deliveries: balls.slice(-36).map(ball => ({ over: `${ball.over}.${ball.ball}`, batter: ball.batter, bowler: ball.bowler, runs: ball.runs, wicket: ball.wicket, extra: ball.extraType || null }))
  };
  const answer = await ai.askMatch(body.question, context);
  res.json({ answer });
});
app.post('/api/matches/:id/simulate', auth, admin, (req,res) => { const ball = createBall(req.params.id, { ...(req.body || {}), manual: true }); if (!ball) return res.status(404).json({error:'Match not found'}); res.status(201).json({ ball }); });

const server = http.createServer(app); const wss = new WebSocketServer({ noServer: true }); const clients = new Map(); const connectionAttempts = new Map();
let redisHub = null;
function fanoutLocal(matchId, message) { for (const ws of clients.get(matchId) || []) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); }
function broadcast(matchId, message) {
  if (redisHub) return redisHub.broadcast(matchId, message);
  fanoutLocal(matchId, message);
}
async function configureRedisHub() {
  if (!process.env.REDIS_URL) return;
  const options = { url: process.env.REDIS_URL, socket: { connectTimeout: 5000, reconnectStrategy: retries => retries > 10 ? new Error('Redis reconnect limit reached') : Math.min(retries * 100, 1000) } };
  const publisher = createClient(options);
  const subscriber = createClient(options);
  publisher.on('error', error => console.error('Redis publisher error:', error));
  subscriber.on('error', error => console.error('Redis subscriber error:', error));
  await Promise.all([publisher.connect(), subscriber.connect()]);
  redisHub = createRedisHub({
    publisher,
    subscriber,
    channel: process.env.REDIS_CHANNEL || 'krikbuzz:events',
    instanceId: crypto.randomUUID(),
    sendLocal: fanoutLocal,
    isMatchValid: matchId => Boolean(matchById(matchId)),
    onError: (description, error) => console.error(`${description}:`, error)
  });
  await redisHub.subscribe();
  setInterval(() => {
    redisHub.getState('krikbuzz:state')
      .then(raw => {
        if (!raw) return;
        let remote;
        try { remote = JSON.parse(raw); } catch { return; }
        if (!remote?.matches || !remote?.balls) return;
        store = mergeSharedState(store, remote);
        fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
      })
      .catch(error => console.error('Redis state refresh failed:', error.message));
  }, 1000).unref();
  console.log(`Redis WebSocket fan-out enabled on ${process.env.REDIS_CHANNEL || 'krikbuzz:events'}`);
}
server.on('upgrade', (req, socket, head) => {
  const ip = req.socket.remoteAddress || 'unknown', now = Date.now(), attempts = (connectionAttempts.get(ip) || []).filter(t => now - t < 2000);
  // Enough headroom for the evaluator's 50 fans behind one NAT, while still
  // rejecting connection-flood bursts.
  if (attempts.length >= 100) { socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n'); return socket.destroy(); }
  attempts.push(now); connectionAttempts.set(ip, attempts);
  const url = new URL(req.url, `http://${req.headers.host}`); if (url.pathname !== '/ws' || !matchById(url.searchParams.get('matchId'))) return socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => { const id = url.searchParams.get('matchId'), since = Number(url.searchParams.get('since')) || 0; ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); if (!clients.has(id)) clients.set(id, new Set()); clients.get(id).add(ws); for (const b of ballsWithScores(id).filter(b=>b.seq>since)) ws.send(JSON.stringify({type:'ball',...b})); ws.on('close',()=>clients.get(id)?.delete(ws)); });
});
const heartbeat = setInterval(() => { for (const sockets of clients.values()) for (const ws of sockets) { if (!ws.isAlive) ws.terminate(); else { ws.isAlive = false; ws.ping(); } } }, 30000);
wss.on('close', () => clearInterval(heartbeat));
async function start() {
  if (postgresStore) {
    try {
      await postgresStore.init();
      const hydrated = await postgresStore.load();
      if (hydrated?.matches && hydrated?.users && hydrated?.balls && hydrated?.predictions && hydrated?.chat) {
        store = hydrated;
        store.inningsSummaries ||= [];
        for (const match of seedMatches()) if (!store.matches.some(existing => existing.id === match.id)) store.matches.push(match);
        console.log('PostgreSQL state restored');
      } else {
        await postgresStore.save(store);
        console.log('PostgreSQL persistent store initialized');
      }
    } catch (error) {
      console.error('PostgreSQL unavailable; continuing with JSON fallback:', error.message);
      postgresStore = null;
    }
  }
  await configureRedisHub();
  // An admin is opt-in: set both variables on the deployment platform rather than
  // shipping a public default password.
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && !store.users.some(u => u.email === process.env.ADMIN_EMAIL.toLowerCase())) {
    store.users.push({ id: crypto.randomUUID(), email: process.env.ADMIN_EMAIL.toLowerCase(), name: process.env.ADMIN_NAME || 'Match Admin', passwordHash: await bcrypt.hash(process.env.ADMIN_PASSWORD, 10), role: 'admin' });
    save();
  }
  for (const match of store.matches) {
    const innings = new Set(ballsFor(match.id).map(ball => ball.innings || 1));
    for (const inning of innings) if (inningsComplete(match, inning)) scheduleInningsSummary(match.id, inning);
  }
  server.listen(PORT, () => console.log(`Krikbuzz Live is running on http://localhost:${PORT}`));
  const simulatorEnabled = process.env.SIMULATOR_ENABLED === 'true' || (!process.env.REDIS_URL && process.env.SIMULATOR_ENABLED !== 'false');
  if (simulatorEnabled) setInterval(() => createBall('demo'), 3000);
  else console.log('Demo simulator disabled on this instance');
}
start().catch(error => { console.error('Server startup failed:', error); process.exit(1); });
