const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventStore, normalizeStudentId } = require('../event-store');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-store-'));
  const dataFile = path.join(dir, 'lottery.sqlite');
  const stores = [];
  function open(options = {}) { const store = new EventStore({ dataFile, legacyFile: null, ...options }); stores.push(store); return store; }
  const store = open();
  t.after(() => { stores.forEach(s => s.close()); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, dataFile, store, open };
}
const add = (store, eventId, n = 1, name = '张三') => store.register({ eventId, name, studentId: String(n).padStart(10, '0') });
const identity = (store, eventId) => { const e = store.snapshot(eventId).event; return { eventId: e.id, drawGeneration: e.drawGeneration }; };

test('student ID is exactly 10 ASCII digits, remains text and retains leading zeroes', async t => {
  assert.equal(normalizeStudentId(' 0012345678 '), '0012345678');
  for (const value of ['123456789', '12345678901', '12345 6789', '１２３４５６７８９０', 'A123456789', 1234567890, null]) assert.throws(() => normalizeStudentId(value));
  const { store } = fixture(t); const id = store.listEvents()[0].id;
  const p = (await add(store, id)).participant;
  assert.equal(p.studentId, '0000000001'); assert.equal(p.name, '张三'); assert.equal(p.phone, undefined);
  await assert.rejects(add(store, id, 2, '姓名\n'));
});

test('concurrent duplicate submissions and a second database connection cannot duplicate the student in an event', async t => {
  const { store, open } = fixture(t); const id = store.listEvents()[0].id;
  const second = open();
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => add(i % 2 ? store : second, id)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter(r => r.status === 'rejected').every(r => r.reason.status === 409));
  assert.equal(second.snapshot(id).participants.length, 1);
  const saved = JSON.parse(second.db.prepare('SELECT payload FROM participants').get().payload);
  assert.throws(() => second.db.prepare('INSERT INTO participants (id,event_id,student_id,payload) VALUES (?,?,?,?)').run('other', id, saved.studentId, '{}'), /UNIQUE/);
});

test('activities keep separate rosters, prizes, registration state, QR IDs and results across restart', async t => {
  const { store, open } = fixture(t); const a = store.listEvents()[0].id;
  await add(store, a); const before = store.snapshot(a);
  const b = (await store.createEvent({ title: '第二场', copyFrom: a })).event.id;
  assert.notEqual(a, b); assert.equal(store.snapshot(b).participants.length, 0);
  assert.deepEqual(store.snapshot(b).prizes, before.prizes);
  await add(store, b); await store.setRegistration(a, false);
  await store.draw({ ...identity(store, a), prizeType: 1, count: 1, requestId: 'first' });
  assert.equal(store.snapshot(b).rounds.length, 0); assert.equal(store.snapshot(b).event.registrationOpen, true);
  const reloaded = open();
  assert.deepEqual(reloaded.snapshot(a), store.snapshot(a)); assert.deepEqual(reloaded.snapshot(b), store.snapshot(b));
  assert.equal(reloaded.publicStatus(a).event.registrationOpen, false);
  assert.equal(reloaded.publicStatus(b).count, 1);
});

test('closing freezes only that activity; draws remain bounded, idempotent, durable and unique', async t => {
  const { store, open } = fixture(t); const id = store.listEvents()[0].id;
  for (let i = 0; i < 5; i++) await add(store, id, i);
  const intent = { ...identity(store, id), prizeType: 1, count: 1, requestId: 'round1' };
  await assert.rejects(store.draw(intent), e => e.status === 409);
  await store.setRegistration(id, false); await assert.rejects(add(store, id, 9));
  await assert.rejects(store.removeParticipant(id, store.snapshot(id).participants[0].id));
  const results = await Promise.all(Array.from({ length: 5 }, () => store.draw(intent)));
  assert.equal(new Set(results.map(r => r.round.id)).size, 1);
  assert.equal(store.snapshot(id).rounds.length, 1);
  await assert.rejects(store.draw({ ...intent, prizeType: 2 }), e => e.status === 409);
  await assert.rejects(store.draw({ ...intent, requestId: 'over-stock' }), e => e.status === 409);
  await store.draw({ ...intent, prizeType: 2, requestId: 'round2' });
  const snapshot = open().snapshot(id);
  const winners = snapshot.rounds.flatMap(r => r.winners);
  assert.equal(new Set(winners.map(p => p.studentId)).size, 2);
  assert.equal(snapshot.availableCount, 3);
  assert.ok(winners.every(p => /^\d{10}$/.test(p.studentId)));
  await assert.rejects(store.setRegistration(id, true));
});

test('reset affects only the chosen activity and invalidates stale draw intents', async t => {
  const { store } = fixture(t); const id = store.listEvents()[0].id;
  const other = (await store.createEvent({ title: '保留活动' })).event.id;
  await add(store, id); await add(store, other);
  await store.setRegistration(id, false);
  const intent = { ...identity(store, id), prizeType: 1, count: 1, requestId: 'old' };
  await store.draw(intent); const s = store.snapshot(id);
  await assert.rejects(store.reset(id, { scope: 'results', confirmTitle: '错误', expectedVersion: s.version }));
  await store.reset(id, { scope: 'results', confirmTitle: s.event.title, expectedVersion: s.version });
  assert.equal(store.snapshot(id).participants.length, 1); assert.equal(store.snapshot(other).participants.length, 1);
  await store.setRegistration(id, false);
  await assert.rejects(store.draw(intent), e => e.status === 409);
  await assert.rejects(store.reset(id, { scope: 'all' }));
});

test('delete requires matching title and current version, cascades only that event and stays deleted after restart', async t => {
  const { store, open } = fixture(t); const id = store.listEvents()[0].id;
  const other = (await store.createEvent({ title: '另一场' })).event.id; await add(store, other);
  const before = store.snapshot(id); await add(store, id);
  await assert.rejects(store.deleteEvent(id, { confirmTitle: before.event.title, expectedVersion: before.version }), e => e.status === 409);
  const s = store.snapshot(id);
  await assert.rejects(store.deleteEvent(id, { confirmTitle: '错误', expectedVersion: s.version }));
  await store.deleteEvent(id, { confirmTitle: s.event.title, expectedVersion: s.version });
  assert.throws(() => store.snapshot(id), e => e.status === 404);
  assert.equal(store.snapshot(other).participants.length, 1);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM participants WHERE event_id=?').get(id).n, 0);
  const b = store.snapshot(other); await store.deleteEvent(other, { confirmTitle: b.event.title, expectedVersion: b.version });
  assert.deepEqual(open().listEvents(), []);
  await assert.rejects(add(store, other), e => e.status === 404);
});

test('transaction rollback preserves all prior data after a write error', async t => {
  const { store, open } = fixture(t); const id = store.listEvents()[0].id;
  await add(store, id); const before = store.snapshot(id);
  const save = store.save.bind(store);
  store.save = state => { save(state); throw new Error('simulated disk failure'); };
  await assert.rejects(add(store, id, 2), /disk failure/);
  store.save = save;
  assert.deepEqual(store.snapshot(id), before); assert.deepEqual(open().snapshot(id), before);
});

test('legacy migration preserves original JSON and phone records without inventing student IDs', async t => {
  const { store, dir, open } = fixture(t); const legacy = path.join(dir, 'legacy.json');
  const source = { ...store.read(), schemaVersion: 1 };
  source.participants = [{ id: 'legacy-person', name: '老同学', phone: '13800000001', joinedAt: new Date().toISOString() }];
  const original = JSON.stringify(source); fs.writeFileSync(legacy, original);
  const migrated = open({ dataFile: path.join(dir, 'migrated.sqlite'), legacyFile: legacy });
  const p = migrated.snapshot(source.event.id).participants[0];
  assert.equal(p.studentId, null); assert.equal(p.legacyContact, '13800000001'); assert.equal(p.phone, undefined);
  assert.equal(fs.readFileSync(legacy, 'utf8'), original); assert.equal(fs.readFileSync(legacy + '.before-upgrade.bak', 'utf8'), original);
  await migrated.setRegistration(source.event.id, false);
  await assert.rejects(migrated.draw({ ...identity(migrated, source.event.id), prizeType: 1, count: 1, requestId: 'legacy' }), /未填写学号/);
  fs.writeFileSync(legacy, 'invalid JSON');
  assert.throws(() => open({ dataFile: path.join(dir, 'broken.sqlite'), legacyFile: legacy }));
});

test('configuration rejects invalid quantities and stale updates; backup includes every activity without credentials', async t => {
  const { store } = fixture(t); const id = store.listEvents()[0].id; const s = store.snapshot(id);
  await assert.rejects(store.configure(id, { title: '测试', expectedVersion: s.version, prizes: [{ type: 1, text: '奖', title: '', count: 1, perDraw: 2 }] }));
  await store.configure(id, { title: '测试', expectedVersion: s.version, prizes: [{ type: 1, text: '纪念奖', title: '', count: 3, perDraw: 2 }] });
  await assert.rejects(store.configure(id, { title: '过期修改', expectedVersion: s.version, prizes: s.prizes }), e => e.status === 409);
  await store.createEvent({ title: '新活动' });
  const backup = store.backup(); assert.equal(backup.events.length, 2); assert.equal(backup.schemaVersion, 2);
  assert.equal(backup.admin_password, undefined);
});
