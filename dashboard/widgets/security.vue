<template>
  <main class="sc">
    <header class="hero"><span class="label">Xuân Trí · CB3, NC7, NC8</span><h1>Giám sát ngoài giờ</h1>
      <p>Đọc mức sáng, khoảng cách và thử luồng PIR kích hoạt còi.</p></header>
    <div v-if="!s.readings" class="card">Đang nhận dữ liệu…</div>
    <div v-else>
      <section class="grid">
        <article class="card"><h2>Ánh sáng tương đối</h2><div class="metric-value">{{ s.readings.light }} <small>%</small></div><p>Quang trở LM393</p></article>
        <article class="card"><h2>Khoảng cách vật cản</h2><div class="metric-value">{{ s.readings.distance }} <small>cm</small></div><p>HC-SR04 ở lối vào</p></article>
      </section>
      <section class="grid">
        <article class="card">
          <div class="split"><h2>Chế độ giám sát</h2><span class="tag">{{ s.armed ? 'Đang bật' : 'Đang tắt' }}</span></div>
          <div class="split"><span>Cảm biến PIR</span><span class="tag">{{ s.motion ? 'Có chuyển động' : 'Đang yên' }}</span></div>
          <div class="split"><span>Còi 5 V</span><span class="tag" :class="{off:s.buzzer}">{{ s.buzzer ? 'Đang kêu' : 'Đang tắt' }}</span></div>
          <div class="row"><button :disabled="!canEdit || !s.online" @click="sendAction('arm')">{{ s.armed ? 'Tắt giám sát' : 'Bật giám sát' }}</button>
            <button class="alt" :disabled="!canEdit || !s.online || !s.armed" @click="sendAction('motion')">Giả lập chuyển động</button>
            <button class="alt" :disabled="!canEdit || !s.motion" @click="sendAction('clearMotion')">Tắt còi</button></div>
          <p role="status">{{ s.messages.security || 'Bật giám sát để thử sự kiện PIR.' }}</p>
        </article>
        <article class="card">
          <div class="split"><h2>Nhật ký giám sát</h2><span class="tag" :class="{off:!s.online}">{{ s.online ? 'Trực tuyến' : 'Ngoại tuyến' }}</span></div>
          <ul v-if="events.length" class="log"><li v-for="e in events" :key="e.id">{{ e.text }}<time>{{ clock(e.time) }}</time></li></ul>
          <p v-else>Chưa có sự kiện.</p>
          <div><button class="alt" :disabled="!canEdit" @click="sendAction('connection')">{{ s.online ? 'Giả lập mất kết nối' : 'Kết nối lại ESP32' }}</button></div>
        </article>
      </section>
    </div>
  </main>
</template>
<script>
export default {
  mixins: [{
    data() { return { accountRole: null } },
    async mounted() {
      try {
        const response = await fetch('/api/auth/session');
        if (response.status === 401) return location.replace('/login');
        if (response.ok) this.accountRole = (await response.json()).user.role;
      } catch { this.accountRole = null }
    }
  }],
  computed:{
    s() { return this.msg?.payload || {} },
    canEdit() { return this.accountRole === 'operator' },
    events() { return this.s.events?.filter(e=>e.kind==='PIR'||e.kind==='Thiết bị').slice(0,8) || [] }
  },
  methods:{
    clock(ms) { return new Date(ms).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}) },
    sendAction(action) { this.send({payload:{action}}) }
  }
}
</script>
