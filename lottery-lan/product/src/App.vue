<template>
  <RegistrationPage v-if="view === 'join'" />
  <main v-else-if="checking" class="lan-ui join-page"><p class="notice">正在连接后台…</p></main>
  <LoginPage v-else-if="!authenticated" @authenticated="authenticated = true" />
  <DrawPage v-else-if="view === 'draw'" />
  <HostDashboard v-else />
</template>
<script setup>
import RegistrationPage from './components/RegistrationPage.vue'
import HostDashboard from './components/HostDashboard.vue'
import DrawPage from './components/DrawPage.vue'
import LoginPage from './components/LoginPage.vue'
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { api } from './api/index.js'
import './site.css'
const view = location.pathname.startsWith('/join') ? 'join' : location.pathname.startsWith('/display') ? 'draw' : 'host'
const authenticated = ref(false), checking = ref(view !== 'join')
function expired() { authenticated.value = false; document.body.dataset.view = 'host' }
onMounted(async () => {
  window.addEventListener('lottery-auth-required', expired)
  if (view === 'join') return
  try { authenticated.value = (await api.session()).authenticated } catch {} finally { checking.value = false }
})
onBeforeUnmount(() => window.removeEventListener('lottery-auth-required', expired))
document.body.dataset.view = view
</script>
