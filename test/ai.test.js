const test = require('node:test');
const assert = require('node:assert/strict');
const { fallbackCommentary, topScorerFromBalls, fallbackInningsSummary, moderate, askMatch } = require('../ai');

test('commentary is derived from the supplied delivery facts', () => {
  const line = fallbackCommentary({ wicket: false, runs: 6, batter: 'A Batter', bowler: 'A Bowler' });
  assert.match(line, /Six/);
  assert.match(line, /A Batter/);
});

test('top scorer excludes wide and no-ball penalty runs', () => {
  const top = topScorerFromBalls([
    { batter: 'A Batter', runs: 4, extraType: null },
    { batter: 'B Batter', runs: 1, extraType: 'wide' },
    { batter: 'B Batter', runs: 1, extraType: 'no-ball' },
    { batter: 'B Batter', runs: 2, extraType: 'no-ball' }
  ]);
  assert.deepEqual(top, ['A Batter', 4]);
});

test('local moderation blocks abusive content without an AI key', async () => {
  assert.deepEqual(await moderate('You are an idiot'), { allowed: false, reason: 'Message blocked by moderation' });
  assert.deepEqual(await moderate('Great shot!'), { allowed: true });
});

test('innings summary has exactly three highlights grounded in stored deliveries', () => {
  const highlights = fallbackInningsSummary([
    { over: 0, legal: true, runs: 4, wicket: false, batter: 'A Batter', bowler: 'X Bowler' },
    { over: 0, legal: true, runs: 1, wicket: false, batter: 'A Batter', bowler: 'X Bowler' },
    { over: 0, legal: false, runs: 1, extraType: 'wide', wicket: false, batter: 'B Batter', bowler: 'Y Bowler' },
    { over: 0, legal: true, runs: 0, wicket: true, batter: 'B Batter', bowler: 'Y Bowler' }
  ]);
  assert.equal(highlights.length, 3);
  assert.match(highlights[0], /6\/1 in 0\.3 overs/);
  assert.match(highlights[1], /A Batter with 5 runs/);
  assert.match(highlights[2], /Y Bowler with 1 wicket\(s\) for 1 runs/);
});

test('Ask Match falls back to database-derived facts without an AI key', async () => {
  const answer = await askMatch('Who is the top scorer?', { score: { runs: 44, wickets: 2, overs: '5.0', runRate: 8.8 }, topScorer: { name: 'V. Kohli', runs: 22 }, players: ['V. Kohli'], deliveries: [] });
  assert.equal(answer, 'V. Kohli is the top scorer with 22 runs from the stored ball-by-ball feed.');
});
