
import { Match, Ball, Prediction, User } from '../models/index.js';
import { commentary } from './ai.js';
import { scorePrediction } from './scoring.js';

export { scorePrediction } from './scoring.js';

export async function ensureDemo() {
  let match = await Match.findOne({ matchId: 'demo' });
  if (!match) match = await Match.create({ matchId: 'demo' });
  return match;
}

export async function createDelivery(io) {
  const match = await Match.findOne({ matchId: 'demo' });
  if (!match) return null;

  const legal = Math.random() > 0.09;
  const extras = legal ? null : (Math.random() > 0.5 ? 'wide' : 'no-ball');

  let runs = [0, 0, 0, 1, 1, 1, 2, 2, 3, 4, 4, 6][Math.floor(Math.random() * 12)];
  const wicket = Math.random() < 0.045 ? 1 : 0;

  if (wicket) runs = 0;

  const extraRuns = extras === 'wide' || extras === 'no-ball' ? 1 : 0;

  // Find the latest saved sequence to avoid duplicate sequence errors.
  const lastBall = await Ball.findOne({ matchId: 'demo' })
    .sort({ seq: -1 })
    .select('seq');

  const seq = Math.max(match.seq || 0, lastBall?.seq || 0) + 1;

  const over = Math.floor(match.legalBalls / 6);
  const ball = match.legalBalls % 6 + 1;

  const doc = {
    matchId: 'demo',
    seq,
    innings: match.innings,
    over,
    ball,
    runs,
    wickets: wicket,
    extras,
    extraRuns,
    legal,
    totalRuns: runs + extraRuns
  };

  const saved = await Ball.create(doc);

  match.seq = seq;
  match.runs += saved.totalRuns;
  match.wickets += wicket;

  if (legal) match.legalBalls += 1;

  if (match.wickets >= 10) {
    match.innings = 2;
    match.runs = 0;
    match.wickets = 0;
    match.legalBalls = 0;
  }

  await match.save();

  io.to('match:demo').emit('match:event', {
    type: 'ball',
    ...saved.toObject()
  });

  commentary(saved.toObject())
    .then(async line => {
      await Ball.updateOne(
        { _id: saved._id },
        { commentary: line }
      );

      io.to('match:demo').emit('match:event', {
        type: 'commentary',
        seq,
        commentary: line
      });
    })
    .catch(() => {});

  if (legal && match.legalBalls % 6 === 0) {
    await scoreOver(match.innings, over, match.runs, io);
  }

  return saved;
}

async function scoreOver(innings, over, inningsRuns, io) {
  const docs = await Ball.find({ matchId: 'demo', innings, over });
  const total = docs.reduce((s, b) => s + b.totalRuns, 0);

  const predictions = await Prediction.find({
    matchId: 'demo',
    innings,
    over,
    scored: false
  });

  for (const p of predictions) {
    const points = scorePrediction(p.bucket, total);

    await Prediction.updateOne(
      { _id: p._id, scored: false },
      { $set: { points, scored: true } }
    );

    await User.updateOne(
      { _id: p.userId },
      {
        $inc: {
          points,
          correctPredictions: points === 10 ? 1 : 0
        }
      }
    );
  }

  if (predictions.length) {
    io.to('match:demo').emit('match:event', {
      type: 'leaderboard'
    });
  }
}

export async function factualAnswer(question) {
  const m = await Match.findOne({ matchId: 'demo' });

  if (!m) return 'Match information is currently unavailable.';

  const q = question.toLowerCase();

  const balls = await Ball.find({ matchId: 'demo' })
    .sort({ seq: -1 })
    .limit(6);

  if (q.includes('wicket')) {
    return `The current innings has ${m.wickets} wicket${m.wickets === 1 ? '' : 's'} down.`;
  }

  if (q.includes('run rate') || q.includes('runrate')) {
    const rate = m.legalBalls
      ? (m.runs / (m.legalBalls / 6)).toFixed(2)
      : '0.00';

    return `The current run rate is ${rate}.`;
  }

  if (q.includes('last over')) {
    const over = Math.max(
      0,
      Math.floor(Math.max(0, m.legalBalls - 1) / 6)
    );

    const list = await Ball.find({
      matchId: 'demo',
      innings: m.innings,
      over
    });

    if (!list.length) {
      return 'Last-over information is currently unavailable.';
    }

    return `${list.reduce((s, b) => s + b.totalRuns, 0)} runs have been recorded in over ${over + 1}.`;
  }

  if (q.includes('previous') || q.includes('last ball')) {
    if (!balls.length) {
      return 'Previous delivery information is unavailable.';
    }

    const b = balls[0];

    return `The previous delivery (sequence ${b.seq}) added ${b.totalRuns} run(s)${b.wickets ? ' and a wicket' : ''}${b.extras ? ` (${b.extras})` : ''}.`;
  }

  if (q.includes('score') || q.includes('runs')) {
    return `The current score is ${m.runs}/${m.wickets} after ${Math.floor(m.legalBalls / 6)}.${m.legalBalls % 6} overs.`;
  }

  return 'That information is not available from the currently stored match data.';
}
