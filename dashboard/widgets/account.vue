<template>
  <main class="sc">
    <header class="hero"><h1>Tài khoản</h1></header>
    <section class="card" v-if="user">
      <h2>{{ user.username }}</h2>
      <p>{{ user.role === 'operator' ? 'Được xem và điều khiển' : 'Chỉ xem' }}</p>
      <button @click="logout">Đăng xuất</button>
      <p v-if="error" role="status">{{ error }}</p>
    </section>
  </main>
</template>
<script>
export default {
  data() { return { user: null, error: '' } },
  async mounted() {
    const response = await fetch('/api/auth/session');
    if (response.status === 401) return location.replace('/login');
    if (response.ok) this.user = (await response.json()).user;
  },
  methods: {
    async logout() {
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST' });
        if (response.ok) return location.replace('/login');
      } catch {}
      this.error = 'Chưa đăng xuất được. Hãy thử lại.';
    }
  }
}
</script>
