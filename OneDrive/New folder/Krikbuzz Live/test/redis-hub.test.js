const test = require('node:test');
const assert = require('node:assert/strict');
const { createRedisHub } = require('../redis-hub');

class FakeRedisBus {
  constructor() { this.subscribers = new Map(); this.values = new Map(); this.sortedSets = new Map(); }
  client() {
    return {
      subscribe: async (channel, callback) => {
        const callbacks = this.subscribers.get(channel) || [];
        callbacks.push(callback);
        this.subscribers.set(channel, callbacks);
      },
      publish: async (channel, value) => {
        for (const callback of this.subscribers.get(channel) || []) callback(value);
      },
      sendCommand: async command => {
        const [operation, ...args] = command;
        if (operation === 'SET') {
          const [key, value] = args;
          if (this.values.has(key)) return null;
          this.values.set(key, value);
          return 'OK';
        }
        if (operation === 'DEL') return this.values.delete(args[0]) ? 1 : 0;
        if (operation === 'EVAL') {
          const [, , key, now, cutoff, member, limit] = args;
          const entries = this.sortedSets.get(key) || new Map();
          for (const [entry, score] of entries) if (score <= Number(cutoff)) entries.delete(entry);
          entries.set(member, Number(now));
          if (entries.size > Number(limit)) {
            entries.delete(member);
            this.sortedSets.set(key, entries);
            return 0;
          }
          this.sortedSets.set(key, entries);
          return 1;
        }
        throw new Error(`Unsupported fake Redis command: ${operation}`);
      }
    };
  }
}

test('Redis hub fans events across instances without duplicating local delivery', async () => {
  const bus = new FakeRedisBus();
  const errors = [];
  const received = { first: [], second: [] };
  const makeHub = instanceId => createRedisHub({
    publisher: bus.client(),
    subscriber: bus.client(),
    channel: 'krikbuzz:events',
    instanceId,
    sendLocal: (matchId, message) => received[instanceId].push({ matchId, message }),
    isMatchValid: matchId => matchId === 'demo',
    onError: (description, error) => errors.push(`${description}: ${error.message}`)
  });
  const first = makeHub('first');
  const second = makeHub('second');
  await Promise.all([first.subscribe(), second.subscribe()]);

  const ball = { type: 'ball', seq: 7 };
  await first.broadcast('demo', ball);
  assert.deepEqual(received.first, [{ matchId: 'demo', message: ball }]);
  assert.deepEqual(received.second, [{ matchId: 'demo', message: ball }]);

  const chat = { type: 'chat', message: { text: 'Go team!' } };
  await second.broadcast('demo', chat);
  assert.deepEqual(received.first[1], { matchId: 'demo', message: chat });
  assert.deepEqual(received.second[1], { matchId: 'demo', message: chat });
  assert.deepEqual(errors, []);
});

test('Redis hub coordinates prediction claims and rolling chat limits across instances', async () => {
  const bus = new FakeRedisBus();
  const makeHub = instanceId => createRedisHub({
    publisher: bus.client(),
    subscriber: bus.client(),
    channel: 'krikbuzz:events',
    instanceId,
    sendLocal: () => {},
    isMatchValid: () => true,
    onError: () => {}
  });
  const first = makeHub('first');
  const second = makeHub('second');
  const claim = 'prediction:demo:user:1:3';
  assert.equal(await first.claimOnce(claim, 3600), true);
  assert.equal(await second.claimOnce(claim, 3600), false);
  await first.releaseClaim(claim);
  assert.equal(await second.claimOnce(claim, 3600), true);

  for (let i = 0; i < 5; i++) assert.equal(await (i % 2 ? first : second).allowWithinWindow('chat:demo:user', 5, 10000), true);
  assert.equal(await first.allowWithinWindow('chat:demo:user', 5, 10000), false);
});
