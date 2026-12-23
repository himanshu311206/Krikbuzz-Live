import test from 'node:test';import assert from 'node:assert/strict';import { scorePrediction } from './scoring.js';
test('prediction scoring awards exact, adjacent and distant buckets',()=>{assert.equal(scorePrediction('6-10',8),10);assert.equal(scorePrediction('0-5',8),3);assert.equal(scorePrediction('11+',3),0);});
