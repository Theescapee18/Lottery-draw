<template>
  <main class="lan-ui join-page login-page">
    <div class="brand"><span class="brand-mark">✦</span> 校园幸运抽奖</div>
    <section class="join-card">
      <span class="eyebrow">主持人入口</span><h1>进入管理后台</h1>
      <p class="subtitle">管理活动、查看报名与现场开奖。</p>
      <form @submit.prevent="login">
        <label for="admin-password">后台密码</label>
        <input id="admin-password" v-model="password" type="password" autocomplete="current-password" placeholder="请输入后台密码" maxlength="128" required :disabled="busy" />
        <p v-if="error" class="notice error" role="alert">{{ error }}</p>
        <button class="primary wide login-submit" :disabled="busy">{{ busy ? '正在验证…' : '进入后台 →' }}</button>
      </form>
    </section>
    <p class="join-footer">学生参加活动，请扫描对应活动二维码。</p>
  </main>
</template>
<script setup>
import { ref, onMounted } from 'vue'
import { api } from '../api/index.js'
const emit = defineEmits(['authenticated'])
const password = ref(''), error = ref(''), busy = ref(false)
onMounted(() => { document.body.dataset.view = 'host' })
async function login() {
  if (busy.value) return
  busy.value = true; error.value = ''
  try { await api.login(password.value); password.value = ''; emit('authenticated') }
  catch (err) { error.value = err.message }
  finally { busy.value = false }
}
</script>
