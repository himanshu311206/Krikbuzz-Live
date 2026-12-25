const { randomUUID } = require('crypto');

const RATE_LIMIT_SCRIPT = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[2])
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[3])
local count = redis.call('ZCARD', KEYS[1])
if count > tonumber(ARGV[4]) then
  redis.call('ZREM', KEYS[1], ARGV[3])
  return 0
end
redis.call('EXPIRE', KEYS[1], math.ceil(tonumber(ARGV[5]) / 1000) + 1)
return 1
`;

function createRedisHub({ publisher, subscriber, channel, instanceId, sendLocal, isMatchValid, onError }) {
  function receive(raw) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch (error) {
      onError('Could not parse Redis pub/sub event', error);
      return;
    }
    if (event?.originId === instanceId) return;
    if (typeof event?.originId !== 'string' || typeof event.matchId !== 'string' || !event.message || typeof event.message.type !== 'string') {
      onError('Received invalid Redis pub/sub event', new Error('Invalid event envelope'));
      return;
    }
    if (!isMatchValid(event.matchId)) {
      onError('Received Redis pub/sub event for unknown match', new Error(event.matchId));
      return;
    }
    sendLocal(event.matchId, event.message);
  }

  return {
    async getState(key) {
      return publisher.get(key);
    },
    async setState(key, state) {
      await publisher.set(key, JSON.stringify(state));
    },
    subscribe() {
      return subscriber.subscribe(channel, receive);
    },
    broadcast(matchId, message) {
      sendLocal(matchId, message);
      try {
        return publisher.publish(channel, JSON.stringify({ originId: instanceId, matchId, message }))
          .catch(error => onError('Could not publish Redis pub/sub event', error));
      } catch (error) {
        onError('Could not publish Redis pub/sub event', error);
        return Promise.resolve();
      }
    },
    async claimOnce(key, ttlSeconds) {
      const result = await publisher.sendCommand(['SET', key, instanceId, 'NX', 'EX', String(ttlSeconds)]);
      return result === 'OK';
    },
    releaseClaim(key) {
      return publisher.sendCommand(['DEL', key]);
    },
    async allowWithinWindow(key, limit, windowMs) {
      const now = Date.now();
      const result = await publisher.sendCommand([
        'EVAL', RATE_LIMIT_SCRIPT, '1', key,
        String(now), String(now - windowMs), `${instanceId}:${randomUUID()}`,
        String(limit), String(windowMs)
      ]);
      return Number(result) === 1;
    }
  };
}

module.exports = { createRedisHub };
