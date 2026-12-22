<template>
  <main class="lan-ui host-page">
    <header class="host-header">
      <div class="brand"><span class="brand-mark">✦</span> 校园幸运抽奖 <span class="host-label">主持人控制台</span></div>
      <div class="header-actions"><button class="text-button" @click="showSettings = !showSettings">{{ showSettings ? '收起设置' : '部署与密码' }}</button><button class="text-button" :disabled="busy" @click="logout">退出后台</button></div>
    </header>
    <section class="event-toolbar panel">
      <div class="event-select"><label for="event-select">当前管理活动</label><select id="event-select" :value="eventId" :disabled="busy || editing" @change="switchEvent($event.target.value)"><option v-if="!events.some(e => e.id === eventId)" value="">请选择活动</option><option v-for="e in events" :key="e.id" :value="e.id">{{ e.title }} · {{ e.participantCount }} 人 · {{ e.registrationOpen ? '报名中' : '已锁定' }}</option></select></div>
      <div class="event-actions"><button class="primary" :disabled="busy || editing" @click="openCreate">＋ 新建活动</button><button v-if="snapshot" class="secondary danger-text" :disabled="busy || editing" @click="openDanger('delete')">删除当前活动</button></div>
      <p class="muted toolbar-note">每场活动独立保存。切换活动不会清空名单、奖项或中奖记录。</p>
    </section>
    <section v-if="showSettings" class="panel settings-panel">
      <div class="panel-heading"><h2>部署与密码</h2><a class="text-link" href="/api/admin/backup">下载所有活动备份 ↗</a></div>
      <div class="settings-grid">
        <form @submit.prevent="saveAddress"><label for="public-url">二维码网站地址</label><input id="public-url" v-model="baseUrlDraft" type="url" placeholder="https://lottery.example.com" :disabled="environmentManaged || busy" /><p class="form-note">部署后填写手机可访问的域名或公网地址。留空时使用当前网址或所选 Wi-Fi 地址。{{ environmentManaged ? '此地址已由服务器配置。' : '' }}</p><button v-if="!environmentManaged" class="secondary" :disabled="busy">保存网站地址</button></form>
        <form @submit.prevent="changePassword"><label for="current-password">当前后台密码</label><input id="current-password" v-model="passwordDraft.current" type="password" autocomplete="current-password" maxlength="128" required /><label for="new-password">新后台密码</label><input id="new-password" v-model="passwordDraft.next" type="password" autocomplete="new-password" minlength="3" maxlength="128" required /><label for="repeat-password">再输入一次新密码</label><input id="repeat-password" v-model="passwordDraft.repeat" type="password" autocomplete="new-password" minlength="3" maxlength="128" required /><button class="secondary login-submit" :disabled="busy">修改密码并重新登录</button></form>
      </div>
      <p v-if="settingsMessage" class="notice" role="status">{{ settingsMessage }}</p>
    </section>
    <div v-if="error" class="notice error" role="alert">{{ error }} <button class="text-button" @click="refresh">刷新</button></div>
    <section v-if="!snapshot && !error" class="empty-state"><h2>{{ loading ? '正在加载活动…' : '还没有活动' }}</h2><p v-if="!loading">点击“新建活动”，创建独立的报名二维码。</p></section>
    <template v-if="snapshot">
      <section class="host-heading"><div><span class="eyebrow">让每一次幸运，都有名字。</span><h1>{{ snapshot.event.title }}</h1><p class="subtitle">{{ snapshot.event.registrationOpen ? '学生扫码填写10位学号和姓名，即可加入本场抽奖。' : '本场名单已锁定，可以开始抽奖。' }}</p></div><button v-if="snapshot.event.registrationOpen" class="primary" :disabled="busy || !snapshot.participants.length || editing" @click="closeAndDraw">关闭报名并去抽奖 →</button><a v-else class="button primary" :href="drawUrl">进入抽奖大屏 →</a></section>
      <section class="stats-grid"><div class="stat-card"><span>已报名人数</span><strong>{{ snapshot.participants.length }}<small> 人</small></strong></div><div class="stat-card"><span>尚未中奖</span><strong>{{ snapshot.availableCount }}<small> 人</small></strong></div><div class="stat-card"><span>已产生中奖名额</span><strong>{{ winnerCount }}<small> 位</small></strong></div><div class="stat-card"><span>报名状态</span><strong class="status-value">{{ snapshot.event.registrationOpen ? '进行中' : '已截止' }}</strong><small>{{ snapshot.event.registrationOpen ? '名单自动更新' : '已锁定参与名单' }}</small></div></section>
      <p v-if="snapshot.participants.some(p => !p.studentId)" class="notice error">旧版报名已保留。未填写学号的记录需在开放报名时移除后重新报名，才能继续开奖；可先导出名单留存。</p>
      <div class="host-columns">
        <section class="panel qr-panel"><div class="panel-heading"><h2>扫码加入本场</h2><span class="pill">{{ isPublicAddress ? '在线报名' : '同一 Wi-Fi' }}</span></div>
          <template v-if="!isPublicAddress && addresses.length"><label for="lan-address">报名地址 · 选择 Wi-Fi 网卡</label><select id="lan-address" v-model="addressKey" :disabled="qrEnlarged"><option v-for="a in addresses" :key="a.address" :value="a.address">{{ a.name }} · {{ a.address }}</option></select></template>
          <template v-if="joinUrl"><button class="qr-button" @click="qrEnlarged = true" :disabled="!qr"><img v-if="qr" :src="qr" alt="本场活动报名二维码" /><span v-else>正在生成二维码…</span></button><p class="qr-caption">手机扫码，填写姓名与10位学号<br />点击二维码可放大展示</p><code class="join-url">{{ joinUrl }}</code><button class="secondary wide" @click="copyUrl">{{ copied ? '已复制报名链接' : '复制报名链接' }}</button></template>
          <p v-else class="notice">未检测到可用报名地址，请连接 Wi-Fi 或设置网站地址。</p><p v-if="qrError" class="notice error">{{ qrError }}</p><p class="form-note">每个学号在本场只能报名一次，可以参加其他活动。</p>
        </section>
        <section class="panel roster-panel"><div class="panel-heading"><h2>参与名单 <span class="count-badge">{{ snapshot.participants.length }}</span></h2><button class="text-button" :disabled="busy" @click="refresh">刷新名单</button></div><div class="roster-tools"><input v-model="search" class="roster-search" placeholder="搜索姓名或学号" aria-label="搜索姓名或学号" /><a class="text-link" :href="exportUrl('participants')">导出报名名单 ↗</a></div>
          <div v-if="!snapshot.participants.length" class="empty-state"><div class="empty-symbol">＋</div><h3>等待第一位同学</h3><p>展示左侧二维码，让同学扫码报名。</p></div>
          <div v-else class="table-scroll roster-table"><table><thead><tr><th>学号</th><th>姓名</th><th>报名时间</th><th></th></tr></thead><tbody><tr v-for="p in filteredParticipants" :key="p.id"><td class="student-number">{{ p.studentId || '旧记录待补' }}</td><td class="person-name">{{ p.name }}</td><td class="muted">{{ time(p.joinedAt) }}</td><td><button v-if="snapshot.event.registrationOpen" class="text-button danger-text" :disabled="busy" @click="remove(p)">移除</button><span v-else class="muted">已锁定</span></td></tr><tr v-if="!filteredParticipants.length"><td colspan="4" class="muted">没有匹配的姓名或学号</td></tr></tbody></table></div>
          <div class="panel-footer"><span>{{ snapshot.event.registrationOpen ? '每 2 秒更新 · 同一学号只计一次' : '本轮仅从以上名单中抽取' }}</span><button v-if="!snapshot.event.registrationOpen && !snapshot.rounds.length" class="secondary small" :disabled="busy" @click="reopen">重新开放报名</button></div>
        </section>
      </div>
      <section class="panel config-panel"><div class="panel-heading"><div><h2>活动与奖项</h2><p class="muted">开奖前可调整；已有结果时需先重置当前活动结果。</p></div><button v-if="!snapshot.rounds.length" class="secondary" :disabled="busy" @click="toggleEdit">{{ editing ? '取消编辑' : '编辑配置' }}</button></div>
        <form v-if="editing" @submit.prevent="saveConfig"><label for="event-title">活动名称</label><input id="event-title" v-model="draft.title" maxlength="80" required /><div class="table-scroll"><table class="config-table"><thead><tr><th>奖项名称</th><th>奖品说明</th><th>总名额</th><th>每轮人数</th><th></th></tr></thead><tbody><tr v-for="(p,i) in draft.prizes" :key="p.type"><td><input v-model="p.text" maxlength="50" required aria-label="奖项名称" /></td><td><input v-model="p.title" maxlength="100" aria-label="奖品说明" /></td><td><input v-model.number="p.count" type="number" min="1" max="10000" required aria-label="奖项总名额" /></td><td><input v-model.number="p.perDraw" type="number" min="1" :max="Math.min(p.count,100)" required aria-label="每轮抽奖人数" /></td><td><button type="button" class="text-button danger-text" :disabled="draft.prizes.length === 1" @click="draft.prizes.splice(i,1)">删除</button></td></tr></tbody></table></div><div class="edit-actions"><button type="button" class="secondary" :disabled="draft.prizes.length >= 20" @click="addPrize">＋ 添加奖项</button><button class="primary" :disabled="busy">{{ busy ? '正在保存…' : '保存配置' }}</button></div></form>
        <div v-else class="prize-grid"><article v-for="p in snapshot.prizes" :key="p.type" class="prize-summary"><span class="prize-icon">✦</span><div><h3>{{ p.text }}</h3><p>{{ p.title || '幸运礼品' }}</p><span class="muted">共 {{ p.count }} 个名额 · 每轮 {{ p.perDraw }} 人</span></div></article></div>
      </section>
      <section v-if="snapshot.rounds.length" class="panel history-panel"><div class="panel-heading"><h2>中奖记录</h2><a class="text-link" :href="exportUrl('winners')">导出中奖记录 ↗</a></div><div class="table-scroll"><table><thead><tr><th>奖项</th><th>姓名</th><th>学号</th><th>开奖时间</th></tr></thead><tbody><template v-for="round in [...snapshot.rounds].reverse()" :key="round.id"><tr v-for="p in round.winners" :key="`${round.id}-${p.id}`"><td>{{ round.prizeName }}</td><td class="person-name">{{ p.name }}</td><td class="student-number">{{ p.studentId || '旧记录待补' }}</td><td class="muted">{{ time(round.createdAt) }}</td></tr></template></tbody></table></div></section>
      <footer class="host-footer"><span>活动与结果持久保存 · 刷新、切换和重启不会清空</span><button class="text-button danger-text" :disabled="busy || editing || !snapshot.rounds.length" @click="openDanger('reset')">重置当前活动结果</button></footer>
    </template>
    <div v-if="message" class="toast" role="status">{{ message }}</div>
    <div v-if="dialog" class="confirm-overlay"><section class="confirm-card" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <h2 id="dialog-title">{{ dialog.title }}</h2><p>{{ dialog.message }}</p>
      <form @submit.prevent="submitDialog">
        <template v-if="dialog.kind === 'create'"><label for="new-event-title">活动名称</label><input id="new-event-title" v-model="dialogInput" maxlength="80" required autofocus /><label v-if="snapshot" class="checkbox-label"><input v-model="copyPrizes" type="checkbox" />沿用当前活动奖项（不复制名单和结果）</label></template>
        <template v-else-if="dialog.kind === 'delete' || dialog.kind === 'reset'"><label for="confirm-event-title">请输入完整活动名称确认</label><input id="confirm-event-title" v-model="dialogInput" :placeholder="dialog.target.event.title" autocomplete="off" required /></template>
        <p v-if="dialogError" class="notice error" role="alert">{{ dialogError }}</p>
        <div class="edit-actions"><button type="button" class="secondary" :disabled="busy" @click="dialog = null">取消</button><button class="primary" :disabled="busy || (['delete','reset'].includes(dialog.kind) && dialogInput !== dialog.target.event.title)">{{ busy ? '正在处理…' : dialog.kind === 'create' ? '创建活动' : '确认继续' }}</button></div>
      </form>
    </section></div>
    <div v-if="qrEnlarged" class="qr-overlay" @click.self="qrEnlarged = false"><section class="qr-large-card"><button class="overlay-close" aria-label="关闭二维码" @click="qrEnlarged = false">×</button><h2>{{ snapshot.event.title }}</h2><p>{{ isPublicAddress ? '扫码填写学号和姓名，即可报名' : '连接活动 Wi-Fi，扫码报名' }}</p><img :src="qr" alt="放大的本场报名二维码" /><p class="qr-large-count">{{ snapshot.participants.length }} 人已报名</p><code>{{ joinUrl }}</code></section></div>
  </main>
</template>
<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import QRCode from 'qrcode'
import { api, currentEventId, exportUrl } from '../api/index.js'
const snapshot = ref(null), events = ref([]), eventId = ref(currentEventId()), network = ref(null), busy = ref(false), loading = ref(true), error = ref(''), message = ref('')
const editing = ref(false), draft = ref({ title: '', prizes: [], version: 0 }), addressKey = ref(''), qr = ref(''), qrError = ref(''), qrEnlarged = ref(false), copied = ref(false), search = ref('')
const dialog = ref(null), dialogInput = ref(''), dialogError = ref(''), copyPrizes = ref(false), showSettings = ref(false), baseUrlDraft = ref(''), environmentManaged = ref(false), settingsMessage = ref('')
const passwordDraft = ref({ current: '', next: '', repeat: '' })
const addresses = computed(() => network.value?.addresses || [])
const localBrowser = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
const isPublicAddress = computed(() => !!network.value?.publicBaseUrl || !localBrowser)
const joinUrl = computed(() => {
  if (!snapshot.value) return ''
  const base = network.value?.publicBaseUrl || (!localBrowser ? location.origin : '')
  const address = addresses.value.find(a => a.address === addressKey.value) || addresses.value[0]
  const origin = base || (address ? `http://${address.address}:${network.value.port}` : '')
  return origin ? `${origin}/join?event=${encodeURIComponent(snapshot.value.event.id)}` : ''
})
const drawUrl = computed(() => `/display?event=${encodeURIComponent(eventId.value)}`)
const winnerCount = computed(() => snapshot.value?.rounds.reduce((sum,r) => sum + r.winners.length, 0) || 0)
const filteredParticipants = computed(() => snapshot.value?.participants.filter(p => !search.value.trim() || `${p.name} ${p.studentId || ''}`.includes(search.value.trim())) || [])
let pollTimer, messageTimer, copyTimer, fetching = false, qrSequence = 0
const time = value => new Date(value).toLocaleString('zh-CN', { hour12: false })
function notify(text) { message.value = text; clearTimeout(messageTimer); messageTimer = setTimeout(() => message.value = '', 4500) }
function remember(id) { try { localStorage.setItem('lottery:last-event', id) } catch {} }
function switchEvent(id) { if (!id) return; remember(id); location.href = `/?event=${encodeURIComponent(id)}` }
async function refresh() {
  if (fetching || busy.value || editing.value || dialog.value) return
  fetching = true
  try {
    events.value = (await api.events()).events
    if (!eventId.value && events.value.length) {
      let last = ''; try { last = localStorage.getItem('lottery:last-event') || '' } catch {}
      eventId.value = events.value.some(e => e.id === last) ? last : events.value[0].id
      history.replaceState(null, '', `/?event=${encodeURIComponent(eventId.value)}`); remember(eventId.value)
    }
    if (!eventId.value || !events.value.length) { snapshot.value = null; error.value = ''; return }
    if (!events.value.some(e => e.id === eventId.value)) { snapshot.value = null; error.value = '当前活动已被删除，请从上方选择其他活动或新建活动。'; return }
    const [data, net] = await Promise.all([api.status(), api.network()])
    snapshot.value = data; network.value = net; error.value = ''
    if (!showSettings.value) baseUrlDraft.value = net.publicBaseUrl
    environmentManaged.value = net.environmentManaged
    if (!net.addresses.some(a => a.address === addressKey.value)) addressKey.value = (net.addresses.find(a => /wlan|wi.?fi|无线/i.test(a.name)) || net.addresses[0])?.address || ''
  } catch (err) { error.value = err.message }
  finally { loading.value = false; fetching = false }
}
async function action(fn, success) {
  if (busy.value) return false
  busy.value = true
  try { snapshot.value = await fn(); error.value = ''; if (success) notify(success); return true }
  catch (err) { error.value = err.message; return false }
  finally { busy.value = false }
}
function openCreate() { dialogInput.value = ''; copyPrizes.value = false; dialogError.value = ''; dialog.value = { kind: 'create', title: '新建活动', message: '创建独立二维码与名单，已有活动会完整保留。' } }
function openDanger(kind) {
  dialogInput.value = ''; dialogError.value = ''
  const target = structuredClone({ event: { ...snapshot.value.event }, version: snapshot.value.version })
  dialog.value = { kind, target, title: kind === 'delete' ? '删除当前活动' : '重置当前活动结果', message: kind === 'delete' ? `将永久删除「${target.event.title}」及 ${snapshot.value.participants.length} 人的报名、${winnerCount.value} 个中奖名额。建议先下载备份，此操作不能撤销。` : `将清空「${target.event.title}」的 ${winnerCount.value} 个中奖名额，保留报名名单与奖项并重新开放报名。其他活动不受影响。` }
}
function closeAndDraw() { dialogError.value = ''; dialog.value = { kind: 'close', title: '锁定报名名单', message: `确认关闭「${snapshot.value.event.title}」报名？当前 ${snapshot.value.participants.length} 人，关闭后将锁定这份名单。` } }
function remove(p) { dialogError.value = ''; dialog.value = { kind: 'remove', participant: p, title: '移除报名', message: `确认移除 ${p.name}（${p.studentId || '旧版记录'}）？移除后该学号可以重新报名。` } }
async function submitDialog() {
  if (busy.value) return
  busy.value = true; dialogError.value = ''
  try {
    const d = dialog.value
    if (d.kind === 'create') { const created = await api.createEvent({ title: dialogInput.value.trim(), ...(copyPrizes.value && snapshot.value ? { copyFrom: snapshot.value.event.id } : {}) }); switchEvent(created.event.id); return }
    if (d.kind === 'delete') { const result = await api.deleteEvent(d.target.event.id, { confirmTitle: dialogInput.value, expectedVersion: d.target.version }); if (result.events.length) switchEvent(result.events[0].id); else { try { localStorage.removeItem('lottery:last-event') } catch {}; location.href = '/' }; return }
    if (d.kind === 'reset') snapshot.value = await api.reset({ scope: 'results', confirmTitle: dialogInput.value, expectedVersion: d.target.version })
    if (d.kind === 'remove') snapshot.value = await api.remove(d.participant.id)
    if (d.kind === 'close') { snapshot.value = await api.registration(false); location.href = drawUrl.value; return }
    dialog.value = null; notify(d.kind === 'reset' ? '本场中奖结果已重置' : '已移除报名')
  } catch (err) { dialogError.value = err.message }
  finally { busy.value = false }
}
function reopen() { action(() => api.registration(true), '本场已重新开放报名') }
function toggleEdit() { editing.value = !editing.value; if (editing.value) draft.value = { title: snapshot.value.event.title, prizes: snapshot.value.prizes.map(p => ({ ...p })), version: snapshot.value.version }; else refresh() }
function addPrize() { const type = Math.max(0, ...draft.value.prizes.map(p => p.type)) + 1; draft.value.prizes.push({ type, text: '幸运奖', title: '', count: 1, perDraw: 1, img: '' }) }
async function saveConfig() { if (await action(() => api.config(draft.value.title.trim(), draft.value.prizes, draft.value.version), '活动配置已保存')) editing.value = false }
async function saveAddress() { if (busy.value) return; busy.value = true; settingsMessage.value = ''; try { const data = await api.saveSettings(baseUrlDraft.value.trim()); baseUrlDraft.value = data.publicBaseUrl; if (network.value) network.value = { ...network.value, ...data }; settingsMessage.value = '网站地址已保存，二维码已更新。' } catch (err) { settingsMessage.value = err.message } finally { busy.value = false } }
async function changePassword() { if (passwordDraft.value.next !== passwordDraft.value.repeat) { settingsMessage.value = '两次输入的新密码不一致'; return }; busy.value = true; try { await api.password(passwordDraft.value.current, passwordDraft.value.next); location.reload() } catch (err) { settingsMessage.value = err.message } finally { busy.value = false } }
async function logout() { try { await api.logout(); location.reload() } catch (err) { error.value = err.message } }
async function copyUrl() { try { await navigator.clipboard.writeText(joinUrl.value); copied.value = true; clearTimeout(copyTimer); copyTimer = setTimeout(() => copied.value = false, 2500) } catch { notify('复制失败，请选中报名地址手动复制') } }
watch(joinUrl, async value => { const sequence = ++qrSequence; qr.value = ''; qrError.value = ''; qrEnlarged.value = false; if (!value) return; try { const encoded = await QRCode.toDataURL(value, { width: 640, margin: 3, errorCorrectionLevel: 'M', color: { dark: '#153d35', light: '#ffffff' } }); if (sequence === qrSequence) qr.value = encoded } catch { if (sequence === qrSequence) qrError.value = '二维码生成失败，请使用下方报名链接。' } })
onMounted(async () => { document.body.dataset.view = 'host'; try { const data = await api.settings(); baseUrlDraft.value = data.publicBaseUrl; environmentManaged.value = data.environmentManaged } catch {}; await refresh(); pollTimer = setInterval(refresh, 2000) })
onBeforeUnmount(() => { clearInterval(pollTimer); clearTimeout(messageTimer); clearTimeout(copyTimer) })
</script>
