const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomInt } = require('node:crypto');
const { openDatabase, transaction } = require('./database');

class EventError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (message, status) => { throw new EventError(message, status); };
const clone = value => structuredClone(value);
const now = () => new Date().toISOString();
const DEFAULT_PRIZES = [1, 2, 3].map(type => ({ type, text: ['一等奖', '二等奖', '三等奖'][type - 1], title: '', count: type, perDraw: 1, img: '' }));

function printable(value, label, max, allowEmpty = false) {
  if (typeof value !== 'string') fail(`${label}格式不正确`);
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) fail(`${label}不能含控制字符`);
  const text = value.trim();
  if ((!allowEmpty && !text) || [...text].length > max) fail(`${label}长度应为1至${max}个字符`);
  return text;
}
function normalizeStudentId(value) {
  if (typeof value !== 'string' || !/^\d{10}$/.test(value.trim())) fail('学号必须是10位数字');
  return value.trim();
}
function freshEvent(title = '现场幸运抽奖', prizes = DEFAULT_PRIZES) {
  return { schemaVersion: 2, event: { id: randomUUID(), drawGeneration: randomUUID(), title, registrationOpen: true, createdAt: now() }, participants: [], prizes: clone(prizes), rounds: [], lockedParticipantIds: [], version: 0 };
}
function validatedPrizes(prizes) {
  if (!Array.isArray(prizes) || prizes.length < 1 || prizes.length > 20) fail('请设置1至20个奖项');
  const types = new Set();
  return prizes.map(p => {
    if (!p || !Number.isSafeInteger(p.type) || p.type < 1 || types.has(p.type)) fail('奖项编号必须是唯一的正整数');
    types.add(p.type);
    if (!Number.isSafeInteger(p.count) || p.count < 1 || p.count > 10000 || !Number.isSafeInteger(p.perDraw) || p.perDraw < 1 || p.perDraw > Math.min(p.count, 100)) fail('总名额为1至10000人，每轮最多100人且不能超过总名额');
    const img = typeof p.img === 'string' ? p.img : '';
    if (img.length > 300 || (img && !/^\/?(?:img|images|assets)\/[\w./-]+$/.test(img))) fail('奖品图片必须使用本地图片路径');
    return { type: p.type, text: printable(p.text, '奖项名称', 50), title: printable(p.title ?? '', '奖品说明', 100, true), count: p.count, perDraw: p.perDraw, img };
  });
}

class EventStore {
  constructor({ dataFile = process.env.LOTTERY_DB || path.join(__dirname, 'data', 'lottery.sqlite'), legacyFile = path.join(__dirname, 'data', 'lan-event.json') } = {}) {
    this.dataFile = dataFile === ':memory:' ? dataFile : path.resolve(dataFile);
    this.db = openDatabase(this.dataFile);
    try {
      transaction(this.db, () => {
        // This marker also prevents recreation of deliberately deleted activities.
        if (this.db.prepare("SELECT value FROM settings WHERE key = 'initialized'").get()) return;
        let state;
        if (legacyFile && fs.existsSync(legacyFile)) {
          state = JSON.parse(fs.readFileSync(legacyFile, 'utf8').replace(/^\uFEFF/, ''));
          if (state.schemaVersion !== 1 || !state.event?.id || !Array.isArray(state.participants) || !Array.isArray(state.rounds) || !Array.isArray(state.prizes) || !Array.isArray(state.lockedParticipantIds)) throw new Error('旧活动数据损坏，未执行迁移，请恢复备份');
          const migratePerson = p => {
            const { phone, ...rest } = p;
            return { ...rest, studentId: null, ...(phone ? { legacyContact: phone } : {}) };
          };
          state.participants = state.participants.map(migratePerson);
          state.rounds = state.rounds.map(r => ({ ...r, winners: r.winners.map(migratePerson) }));
          state.schemaVersion = 2;
          state.event.drawGeneration ||= randomUUID();
          state.version ||= 0;
          if (!fs.existsSync(legacyFile + '.before-upgrade.bak')) fs.copyFileSync(legacyFile, legacyFile + '.before-upgrade.bak', fs.constants.COPYFILE_EXCL);
        } else state = freshEvent();
        this.save(state);
        this.db.prepare("INSERT INTO settings (key, value) VALUES ('initialized', '1')").run();
      });
    } catch (error) { this.db.close(); throw error; }
  }
  close() { if (this.db.isOpen) this.db.close(); }
  read(eventId) {
    if (eventId !== undefined && (typeof eventId !== 'string' || !eventId || eventId.length > 100)) fail('活动标识格式不正确');
    const row = eventId === undefined
      ? this.db.prepare('SELECT id, payload FROM events ORDER BY rowid LIMIT 1').get()
      : this.db.prepare('SELECT id, payload FROM events WHERE id = ?').get(eventId);
    if (!row) fail('活动不存在或已删除，请选择其他活动', 404);
    const state = JSON.parse(row.payload);
    state.participants = this.db.prepare('SELECT payload FROM participants WHERE event_id = ? ORDER BY rowid').all(row.id).map(p => JSON.parse(p.payload));
    return state;
  }
  save(state) {
    const { participants, ...payload } = state;
    this.db.prepare('INSERT INTO events (id, payload) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload').run(state.event.id, JSON.stringify(payload));
    this.db.prepare('DELETE FROM participants WHERE event_id = ?').run(state.event.id);
    const insert = this.db.prepare('INSERT INTO participants (id, event_id, student_id, payload) VALUES (?, ?, ?, ?)');
    for (const p of participants) insert.run(p.id, state.event.id, p.studentId, JSON.stringify(p));
  }
  snapshot(eventId) { return this.snapshotOf(this.read(eventId)); }
  snapshotOf(state) {
    const won = new Set(state.rounds.flatMap(r => r.winners.map(w => w.id)));
    const eligible = state.event.registrationOpen ? state.participants.map(p => p.id) : state.lockedParticipantIds;
    return clone({ event: state.event, participants: state.participants, prizes: state.prizes, rounds: state.rounds, availableCount: eligible.filter(id => !won.has(id)).length, version: state.version });
  }
  listEvents() {
    return this.db.prepare('SELECT id FROM events ORDER BY rowid DESC').all().map(({ id }) => {
      const s = this.snapshot(id);
      return { ...s.event, participantCount: s.participants.length, winnerCount: s.rounds.reduce((n, r) => n + r.winners.length, 0), version: s.version };
    });
  }
  publicStatus(eventId, receiptId) {
    if (!eventId) fail('请扫描活动二维码');
    if (receiptId !== undefined && typeof receiptId !== 'string') fail('报名凭证格式不正确');
    const s = this.read(eventId);
    const { id, title, registrationOpen } = s.event;
    const result = { event: { id, title, registrationOpen }, count: s.participants.length };
    if (receiptId) {
      const own = s.participants.find(p => p.id === receiptId);
      result.participant = own ? { id: own.id, name: own.name, studentId: own.studentId, joinedAt: own.joinedAt } : null;
    }
    return result;
  }
  async createEvent(body = {}) {
    return transaction(this.db, () => {
      const title = printable(body.title, '活动名称', 80);
      const prizes = body.copyFrom ? this.read(body.copyFrom).prizes : DEFAULT_PRIZES;
      const state = freshEvent(title, prizes);
      this.save(state);
      return this.snapshotOf(state);
    });
  }
  async deleteEvent(eventId, body = {}) {
    return transaction(this.db, () => {
      const state = this.read(eventId);
      if (body.confirmTitle !== state.event.title) fail('请输入完整活动名称确认删除');
      if (body.expectedVersion !== state.version) fail('活动数据已更新，请刷新并确认最新人数后再删除', 409);
      this.db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
      return { events: this.listEvents() };
    });
  }
  async transact(eventId, change) {
    if (!eventId || typeof eventId !== 'string') fail('请求缺少活动标识，请刷新页面');
    return transaction(this.db, () => {
      const s = this.read(eventId);
      const result = change(s);
      if (result?.noChange) return result.value;
      s.version += 1;
      this.save(s);
      return result?.round ? { round: clone(result.round), snapshot: this.snapshotOf(s) }
        : result?.participant ? { participant: clone(result.participant) } : this.snapshotOf(s);
    });
  }
  register(body = {}) {
    return this.transact(body.eventId, s => {
      if (!s.event.registrationOpen) fail('报名已关闭', 409);
      const name = printable(body.name, '姓名', 30);
      const studentId = normalizeStudentId(body.studentId);
      if (s.participants.some(p => p.studentId === studentId)) fail('该学号已报名本场活动，请勿重复提交', 409);
      const participant = { id: randomUUID(), name, studentId, joinedAt: now() };
      s.participants.push(participant);
      return { participant };
    });
  }
  setRegistration(eventId, open) {
    return this.transact(eventId, s => {
      if (typeof open !== 'boolean') fail('报名状态格式不正确');
      if (open && s.rounds.length) fail('已有抽奖结果，请先重置结果再开放报名', 409);
      if (s.event.registrationOpen === open) return { noChange: true, value: this.snapshotOf(s) };
      s.event.registrationOpen = open;
      s.lockedParticipantIds = open ? [] : s.participants.map(p => p.id);
    });
  }
  removeParticipant(eventId, id) {
    return this.transact(eventId, s => {
      if (!s.event.registrationOpen) fail('报名关闭后不能删除参与者', 409);
      const index = s.participants.findIndex(p => p.id === id);
      if (index < 0) fail('参与者不存在', 404);
      s.participants.splice(index, 1);
    });
  }
  configure(eventId, body = {}) {
    return this.transact(eventId, s => {
      if (s.rounds.length) fail('请先重置抽奖结果再修改奖项', 409);
      if (body.expectedVersion !== s.version) fail('活动数据已更新，请取消编辑并重新修改', 409);
      s.event.title = printable(body.title, '活动名称', 80);
      s.prizes = validatedPrizes(body.prizes);
    });
  }
  draw(body = {}) {
    return this.transact(body.eventId, s => {
      const { drawGeneration, prizeType, count, requestId } = body;
      if (typeof drawGeneration !== 'string' || !drawGeneration) fail('抽奖请求缺少版本标识');
      if (drawGeneration !== s.event.drawGeneration) fail('活动结果已重置，请刷新后重新抽奖', 409);
      if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(requestId)) fail('抽奖请求编号格式不正确');
      if (!Number.isSafeInteger(prizeType) || !Number.isSafeInteger(count) || count < 1) fail('抽奖数量或奖项不正确');
      const previous = s.rounds.find(r => r.requestId === requestId);
      if (previous) {
        if (previous.prizeType !== prizeType || previous.winners.length !== count) fail('该请求编号已用于不同抽奖参数', 409);
        return { noChange: true, value: { round: clone(previous), snapshot: this.snapshotOf(s) } };
      }
      if (s.event.registrationOpen) fail('请先关闭报名再抽奖', 409);
      const prize = s.prizes.find(p => p.type === prizeType);
      if (!prize) fail('奖项不存在', 404);
      if (count > prize.perDraw || count > 100) fail('抽奖人数不能超过每轮设置人数');
      const used = s.rounds.filter(r => r.prizeType === prizeType).reduce((n, r) => n + r.winners.length, 0);
      if (count > prize.count - used) fail('该奖项剩余名额不足', 409);
      const won = new Set(s.rounds.flatMap(r => r.winners.map(w => w.id)));
      const locked = new Set(s.lockedParticipantIds);
      const pool = s.participants.filter(p => locked.has(p.id) && !won.has(p.id));
      if (pool.some(p => !p.studentId)) fail('旧版名单中有未填写学号的人员，请移除后重新报名', 409);
      if (count > pool.length) fail('未中奖参与者人数不足', 409);
      const winners = [];
      for (let i = 0; i < count; i++) {
        const [p] = pool.splice(randomInt(pool.length), 1);
        winners.push({ id: p.id, name: p.name, studentId: p.studentId });
      }
      const round = { id: randomUUID(), requestId, prizeType, prizeName: prize.text, winners, createdAt: now() };
      s.rounds.push(round);
      return { round };
    });
  }
  reset(eventId, body = {}) {
    return this.transact(eventId, s => {
      if (body.scope !== 'results') fail('仅支持重置当前活动的中奖结果；新活动请使用新建活动');
      if (body.expectedVersion !== s.version || body.confirmTitle !== s.event.title) fail('活动数据已变化或确认名称不匹配，请重新确认', 409);
      s.rounds = []; s.lockedParticipantIds = []; s.event.registrationOpen = true;
      s.event.drawGeneration = randomUUID();
    });
  }
  backup() {
    return transaction(this.db, () => ({ schemaVersion: 2, exportedAt: now(), events: this.db.prepare('SELECT id FROM events ORDER BY rowid').all().map(({ id }) => this.read(id)) }));
  }
}
module.exports = { EventStore, EventError, normalizeStudentId, printable };
