<template>
  <main class="sc">
    <header class="hero"><span class="label">Quốc Việt · CB1, NC1–NC3</span><h1>Lịch sử và cảnh báo</h1>
      <p>Xem xu hướng số đo DHT22 và thử cảnh báo nhiệt độ qua email.</p></header>
    <div v-if="!s.history" class="card">Đang nhận dữ liệu…</div>
    <div v-else>
      <section class="card wide">
        <div class="split"><h2>{{ title }}</h2><label>Số mẫu <select v-model.number="limit"><option :value="12">12 mẫu gần nhất</option><option :value="24">24 mẫu gần nhất</option><option :value="60">Toàn bộ mẫu</option></select></label></div>
        <div class="row"><button :class="{alt: metric !== 'temperature'}" @click="metric='temperature'">Nhiệt độ</button>
          <button :class="{alt: metric !== 'humidity'}" @click="metric='humidity'">Độ ẩm</button></div>
        <div class="chart">
          <div class="split muted"><span>Thấp nhất {{ min }} {{ unit }}</span><span>Cao nhất {{ max }} {{ unit }}</span></div>
          <svg viewBox="0 0 600 100" preserveAspectRatio="none" role="img" :aria-label="'Biểu đồ ' + title">
            <path d="M0 20 H600 M0 50 H600 M0 80 H600" stroke="#d1e1dd" stroke-width="1" fill="none"/>
            <polyline :points="points" fill="none" stroke="#008374" stroke-width="3" vector-effect="non-scaling-stroke"/>
          </svg>
          <div class="split muted"><span>{{ clock(samples[0]?.time) }}</span><span>{{ clock(samples.at(-1)?.time) }}</span></div>
        </div>
        <p>{{ samples.length }} mẫu giả lập · giờ Việt Nam</p>
      </section>
      <section class="grid">
        <article class="card"><h2>Cảnh báo nhiệt độ</h2>
          <form @submit.prevent="sendAction('email',{address,threshold})">
            <label>Email nhận cảnh báo <input type="email" v-model="address" placeholder="demo@example.com" required :disabled="!canEdit"></label>
            <label>Ngưỡng (°C) <input type="number" min="10" max="60" step="0.1" v-model.number="threshold" required :disabled="!canEdit"></label>
            <div class="row"><button :disabled="!canEdit">Lưu cấu hình</button><button type="button" class="alt" :disabled="!canEdit" @click="sendAction('testEmail')">Thử gửi email</button></div>
          </form>
          <p role="status">{{ s.messages.email || 'Email thử chỉ xuất hiện trong nhật ký.' }}</p>
        </article>
        <article class="card"><h2>Nhật ký email</h2><ul class="log" v-if="emails.length"><li v-for="e in emails" :key="e.id">{{ e.text }}<time>{{ clock(e.time) }}</time></li></ul><p v-else>Chưa có email giả lập.</p></article>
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
  data() { return {metric:'temperature',limit:24,address:'demo@example.com',threshold:30,seeded:false} },
  computed: {
    s() { return this.msg?.payload || {} },
    canEdit() { return this.accountRole === 'operator' },
    samples() { return this.s.history?.slice(-this.limit) || [] },
    emails() { return this.s.events?.filter(e=>e.kind==='Email').slice(0,6) || [] },
    title() { return this.metric === 'temperature' ? 'Nhiệt độ' : 'Độ ẩm' },
    unit() { return this.metric === 'temperature' ? '°C' : '%' },
    values() { return this.samples.map(point=>point[this.metric]) },
    min() { return Math.min(...this.values) },
    max() { return Math.max(...this.values) },
    points() { return this.values.map((v,i)=> (i/Math.max(1,this.values.length-1)*600) + ',' +
      (90-80*(v-this.min)/Math.max(1,this.max-this.min))).join(' ') }
  },
  watch: {
    s: { immediate:true, handler(value) {
      if (!this.seeded && value.history) {
        this.threshold=value.threshold; if (value.emailAddress) this.address=value.emailAddress; this.seeded=true
      }
    } }
  },
  methods: {
    clock(ms) { return ms ? new Date(ms).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}) : '–' },
    sendAction(action,fields={}) { this.send({payload:{action,...fields}}) }
  }
}
</script>
