const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');
const fs = require('fs');
const os = require('os');
const path = require('path');

const port = 3199;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-contract-'));
const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, JWT_SECRET: 'contract-test-secret', ADMIN_EMAIL: 'admin@example.test', ADMIN_PASSWORD: 'secret7', LLM_API_URL: '', LLM_API_KEY: '', REDIS_URL: '', SIMULATOR_ENABLED: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
let childOutput = '';
child.stdout.on('data', chunk => { childOutput += chunk; });
child.stderr.on('data', chunk => { childOutput += chunk; });
const base = `http://127.0.0.1:${port}`;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(path, options) { const response = await fetch(base + path, options); return { status: response.status, body: await response.json() }; }
async function main() {
  try {
    let health;
    for (let i = 0; i < 40; i++) {
      try { health = await request('/api/health'); if (health.status === 200) break; }
      catch (error) { if (child.exitCode !== null) throw new Error(`Contract server exited during startup: ${childOutput || error.message}`); }
      await wait(150);
    }
    assert.equal(health?.status, 200, `Contract server did not start: ${childOutput}`);
    assert.equal(health.body.status, 'ok');
    const email = `contract-${Date.now()}@example.com`;
    const signup = await request('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'secret7', name: 'Contract Fan' }) });
    assert.equal(signup.status, 201); assert.ok(signup.body.token); assert.equal(signup.body.user.role, 'fan');
    const adminLogin = await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.test', password: 'secret7' }) });
    assert.equal(adminLogin.status, 200);
    const firstWide = await request('/api/matches/demo/simulate', { method: 'POST', headers: { Authorization: `Bearer ${adminLogin.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ runs: 1, extraType: 'wide', legal: false }) });
    assert.equal(firstWide.status, 201);
    const matchList = await request('/api/matches');
    const demo = matchList.body.matches.find(match => match.id === 'demo');
    const targetOver = 1;
    const wrongInnings = await request('/api/matches/demo/predictions', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ innings: 99, over: targetOver, bucket: '6-10' }) });
    assert.equal(wrongInnings.status, 409);
    const prediction = await request('/api/matches/demo/predictions', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ over: targetOver, bucket: '6-10' }) });
    assert.equal(prediction.status, 201);
    assert.equal(prediction.body.prediction.bucket, '6-10');
    const duplicatePrediction = await request('/api/matches/demo/predictions', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ over: targetOver, bucket: '0-5' }) });
    assert.equal(duplicatePrediction.status, 409);
    const denied = await request('/api/matches/demo/simulate', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 403);
    const abusiveChat = await request('/api/matches/demo/chat', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'You are an idiot' }) });
    assert.equal(abusiveChat.status, 422);
    for (let i = 0; i < 5; i++) {
      const chat = await request('/api/matches/demo/chat', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `Fan message ${i}` }) });
      assert.equal(chat.status, 201);
    }
    const limitedChat = await request('/api/matches/demo/chat', { method: 'POST', headers: { Authorization: `Bearer ${signup.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'One too many' }) });
    assert.equal(limitedChat.status, 429);
    const balls = await request('/api/matches/demo/balls?since=0'); assert.equal(balls.status, 200);
    const cumulative = new Map();
    for (const ball of balls.body.balls) {
      const innings = ball.innings || 1;
      const current = cumulative.get(innings) || { runs: 0, wickets: 0, legal: 0 };
      current.runs += ball.runs; current.wickets += ball.wicket ? 1 : 0; current.legal += ball.legal ? 1 : 0;
      cumulative.set(innings, current);
      assert.deepEqual(ball.score, { ...current, overs: `${Math.floor(current.legal / 6)}.${current.legal % 6}`, runRate: current.legal ? +(current.runs / (current.legal / 6)).toFixed(2) : 0 });
    }
    const scoreBySeq = new Map(balls.body.balls.map(ball => [ball.seq, ball.score]));
    await new Promise((resolve, reject) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`); const timer = setTimeout(() => reject(new Error('WebSocket replay/live delivery timed out')), 5000); ws.on('message', raw => { const message = JSON.parse(raw); if (message.type === 'ball') { assert.equal(typeof message.seq, 'number'); if (scoreBySeq.has(message.seq)) assert.deepEqual(message.score, scoreBySeq.get(message.seq)); else assert.equal(typeof message.score.runs, 'number'); clearTimeout(timer); ws.close(); resolve(); } }); ws.on('error', reject); });
    for (let i = 0; i < 120; i++) {
      const delivery = await request('/api/matches/demo/simulate', { method: 'POST', headers: { Authorization: `Bearer ${adminLogin.body.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ runs: 0 }) });
      assert.equal(delivery.status, 201);
    }
    let summaries;
    for (let i = 0; i < 30; i++) {
      summaries = await request('/api/matches/demo/innings-summaries');
      if (summaries.body.summaries.some(summary => summary.status === 'complete')) break;
      await wait(100);
    }
    const completedSummary = summaries.body.summaries.find(summary => summary.status === 'complete');
    assert.ok(completedSummary);
    assert.equal(completedSummary.highlights.length, 3);
    console.log('Contract smoke test passed');
  } finally {
    const exited = child.exitCode !== null ? Promise.resolve() : new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
