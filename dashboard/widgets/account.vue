<template>
  <main class="sc">
    <header class="hero"><h1>Tài khoản</h1><p>Quản lý phiên đăng nhập của bạn.</p></header>
    <section class="card">
      <p v-if="loading" role="status">Đang tải thông tin tài khoản…</p>
      <template v-else-if="user">
        <div class="split">
          <h2>{{ user.username }}</h2>
          <span class="tag">{{ user.role === 'operator' ? 'Điều khiển' : 'Chỉ xem' }}</span>
        </div>
        <p v-if="user.role === 'operator'">Bạn có thể xem số đo, điều khiển thiết bị và thay đổi cấu hình phòng.</p>
        <p v-else>Bạn có thể xem số đo, lịch sử và hỏi trợ lý về phòng học.</p>
        <div><button class="alt" :disabled="leaving" @click="logout">{{ leaving ? 'Đang đăng xuất…' : 'Đăng xuất' }}</button></div>
      </template>
      <p v-if="error" class="notice" role="status">{{ error }}</p>
    </section>
  </main>
</template>

<script>
export default {
  data() { return { user: null, csrfToken: '', loading: true, leaving: false, error: '' } },
  async mounted() {
    try {
      const response = await fetch('/api/auth/session', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const session = await response.json()
      if (!session.user) return window.location.replace('/dang-nhap')
      this.user = session.user
      this.csrfToken = session.csrfToken
    } catch {
      this.error = 'Chưa tải được thông tin tài khoản. Hãy tải lại trang.'
    } finally {
      this.loading = false
    }
  },
  methods: {
    async logout() {
      this.leaving = true
      this.error = ''
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': this.csrfToken } })
        if (response.ok || response.status === 401) return window.location.replace('/dang-nhap')
        const result = await response.json()
        this.error = result.error || 'Chưa đăng xuất được. Hãy thử lại.'
      } catch {
        this.error = 'Chưa kết nối được máy chủ. Hãy thử lại.'
      } finally {
        this.leaving = false
      }
    }
  }
}
</script>
