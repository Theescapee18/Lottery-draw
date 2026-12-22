let csrfToken = ''
export const currentEventId = () => new URLSearchParams(location.search).get('event') || ''
const eventQuery = () => encodeURIComponent(currentEventId())
export const exportUrl = kind => `/api/admin/export?kind=${kind}&event=${eventQuery()}`
async function request(url, method = 'GET', body) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const headers = body === undefined ? {} : { 'Content-Type': 'application/json' }
    if (csrfToken && !['GET', 'HEAD'].includes(method)) headers['X-CSRF-Token'] = csrfToken
    const res = await fetch(url, { method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    const data = await res.json()
    if (!res.ok) {
      if (res.status === 401 && url !== '/api/auth/login') window.dispatchEvent(new Event('lottery-auth-required'))
      const error = new Error(data.error || `请求失败（${res.status}）`); error.status = res.status; throw error
    }
    if ('authenticated' in data) csrfToken = data.csrfToken || ''
    return data
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('连接超时，请检查网络后重试')
    if (error instanceof TypeError) throw new Error('暂时无法连接服务器，请检查网络或稍后重试')
    throw error
  } finally { clearTimeout(timer) }
}
export const api = {
  session: () => request('/api/auth/session'),
  login: password => request('/api/auth/login', 'POST', { password }),
  logout: () => request('/api/auth/logout', 'POST', {}),
  password: (currentPassword, newPassword) => request('/api/auth/password', 'POST', { currentPassword, newPassword }),
  events: () => request('/api/admin/events'),
  createEvent: body => request('/api/admin/events', 'POST', body),
  deleteEvent: (eventId, body) => request(`/api/admin/events/${encodeURIComponent(eventId)}`, 'DELETE', body),
  status: () => request(`/api/admin/status?event=${eventQuery()}`),
  network: () => request(`/api/admin/network?event=${eventQuery()}`),
  settings: () => request('/api/admin/settings'),
  saveSettings: publicBaseUrl => request('/api/admin/settings', 'POST', { publicBaseUrl }),
  registration: open => request('/api/admin/registration', 'POST', { eventId: currentEventId(), open }),
  config: (title, prizes, expectedVersion) => request('/api/admin/config', 'POST', { eventId: currentEventId(), title, prizes, expectedVersion }),
  remove: id => request(`/api/admin/participants/${encodeURIComponent(id)}`, 'DELETE', { eventId: currentEventId() }),
  reset: body => request('/api/admin/reset', 'POST', { eventId: currentEventId(), ...body }),
  draw: body => request('/api/admin/draw', 'POST', body),
  publicStatus: (eventId, receiptId = '') => request(`/api/public/status?event=${encodeURIComponent(eventId)}${receiptId ? `&receipt=${encodeURIComponent(receiptId)}` : ''}`),
  register: body => request('/api/public/register', 'POST', body)
}
