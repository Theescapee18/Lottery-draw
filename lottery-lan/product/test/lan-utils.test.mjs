import test from 'node:test'
import assert from 'node:assert/strict'
import { drawLimit, makeIntent, toUser } from '../src/lan-utils.mjs'
test('displayed tuple retains full student ID and leading zeroes', () => {
  assert.deepEqual(toUser({ id: 'guest', name: '<b>同学</b>', studentId: '0012345678' }), ['guest', '<b>同学</b>', '0012345678'])
  assert.equal(toUser({ id: 'legacy', name: '旧记录', studentId: null })[2], '旧记录待补')
})
test('draw counts respect per-round cap, remaining prize stock and eligible roster', () => {
  const prize = { type: 2, count: 10, perDraw: 2 }
  const snapshot = { availableCount: 20, rounds: [] }
  assert.equal(drawLimit(snapshot, prize), 2)
  snapshot.availableCount = 1
  assert.equal(drawLimit(snapshot, prize), 1)
  snapshot.availableCount = 20
  snapshot.rounds = [{ prizeType: 2, winners: Array(9).fill({}) }, { prizeType: 3, winners: Array(2).fill({}) }]
  assert.equal(drawLimit(snapshot, prize), 1)
  snapshot.rounds[0].winners.push({})
  assert.equal(drawLimit(snapshot, prize), 0)
  assert.equal(drawLimit(null, prize), 0)
})
test('each intention freezes the event and reset generation with a unique retry identity', () => {
  const event = { id: 'event1', drawGeneration: 'generation1' }
  const a = makeIntent(event, 2, 1), b = makeIntent(event, 2, 1)
  event.id = 'event2'; event.drawGeneration = 'generation2'
  assert.equal(a.eventId, 'event1')
  assert.equal(a.drawGeneration, 'generation1')
  assert.equal(a.prizeType, 2)
  assert.equal(a.count, 1)
  assert.notEqual(a.requestId, b.requestId)
  assert.match(a.requestId, /^[\w-]+$/)
})
