<template>
  <main class="sc">
    <header class="hero"><h1>Giám sát ngoài giờ</h1><p>Phát hiện chuyển động và theo dõi lối vào phòng.</p></header>
    <div>
      <p v-if="actionError" class="notice wide" role="alert">{{ actionError }}</p>
      <section class="grid">
        <article class="card">
          <h2>Ánh sáng</h2><div class="metric-value">{{ formatReading(lightValue) }} <small>{{ useLightPercent ? '%' : 'ADC' }}</small></div>
          <p v-if="useLightPercent && Number.isFinite(s.lightMeasurement?.adc)">ADC {{ s.lightMeasurement.adc }}</p>
          <p>{{ readingTime(s.lightMeasurement, lightValue) }}</p>
        </article>
        <article class="card">
          <h2>Khoảng cách vật cản</h2><div class="metric-value">{{ formatReading(distance?.value) }} <small>cm</small></div>
          <p v-if="distance?.receivedAt && !Number.isFinite(distance.value)">
            {{ distance.error || 'Không đọc được số đo' }} · Thử lúc {{ clock(distance.receivedAt) }}
          </p>
          <p v-else>{{ readingTime(distance, distance?.value) }}</p>
          <p v-if="distance?.lastValidAt && !Number.isFinite(distance.value)" class="muted">
            Lần hợp lệ gần nhất lúc {{ clock(distance.lastValidAt) }}
          </p>
        </article>
      </section>
      <section class="grid">
        <article class="card">
          <div class="split"><h2>Chế độ giám sát</h2><span class="tag">{{ securityConnection || (s.security.armed ? 'Đang bật' : 'Đang tắt') }}</span></div>
          <div class="split"><span>Cảm biến PIR</span><span class="tag">{{ pirStatus }}</span></div>
          <div class="split"><span>Còi cảnh báo</span><span class="tag" :class="{off:!securityConnection && s.security?.buzzer}">
            {{ securityConnection || (s.security.buzzer ? 'Đang kêu' : 'Đang tắt') }}
          </span></div>
          <p v-if="securityConnection && s.security?.receivedAt" class="muted">Trạng thái gần nhất lúc {{ clock(s.security.receivedAt) }}</p>
          <div class="row">
            <button :disabled="busy" @click="command('arm',{armed:!s.security?.armed})">{{ s.security?.armed ? 'Tắt giám sát' : 'Bật giám sát' }}</button>
            <button class="alt" :disabled="busy || !s.security?.buzzer" @click="command('clearMotion')">Tắt còi</button>
          </div>
          <p v-if="classroomUser && !canEdit">Tài khoản này chỉ có quyền xem.</p>
          <p v-if="s.messages?.security" role="status">{{ s.messages.security }}</p>
        </article>
        <article class="card">
          <div class="split"><h2>Nhật ký giám sát</h2><span class="tag" :class="{off:!s.online}">{{ s.online ? 'Trực tuyến' : 'Ngoại tuyến' }}</span></div>
          <ul v-if="events.length" class="log"><li v-for="e in events" :key="e.id">{{ e.text }}<time>{{ clock(e.time) }}</time></li></ul>
          <p v-else>Chưa có sự kiện.</p>
        </article>
      </section>
    </div>
  </main>
</template>
<script>
export default {
  data() { return { /* session data */ }; },
  computed:{
    s() { return this.msg?.payload || {} },
    distance() { return this.s.distanceMeasurement; },
    useLightPercent() { return Number.isFinite(this.s.lightMeasurement?.percent); },
    lightValue() { return this.useLightPercent ? this.s.lightMeasurement.percent : this.s.lightMeasurement?.adc; },
    canEdit() { return this.classroomUser?.role === 'operator'; },
    securityConnection() {
      if (!this.s.online) return 'Mất kết nối';
      if (!this.s.securitySynced || !this.s.security || Date.now() - this.s.security.receivedAt >= 45_000) return 'Đang đồng bộ';
      return '';
    },
    busy() { return !this.canEdit || this.requesting || !!this.securityConnection || !!this.s.pending?.security; },
    events() { return this.s.events?.filter(e => e.kind === 'pir' || e.kind === 'connection').slice(0, 8) || []; },
    pirStatus() {
      if (this.securityConnection) return this.securityConnection;
      if (this.s.security.ready === false) return 'Đang khởi động';
      if (this.s.security.motion) return 'Có chuyển động';
      return this.s.security.armed ? 'Chưa phát hiện chuyển động' : 'Giám sát đã tắt';
    }
  },
  mounted() { this.readSession(); },
  methods:{
    /* session methods */
    clock(ms) { return new Date(ms).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }); },
    formatReading(number) { return Number.isFinite(number) ? number.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : '—'; },
    readingTime(reading, number) {
      if (!reading) return 'Chưa có số đo';
      if (!Number.isFinite(number)) return 'Không đọc được số đo';
      if (reading.source === 'usb') return 'USB · Cập nhật lúc ' + this.clock(reading.receivedAt);
      const stale = !this.s.online || Date.now() - reading.receivedAt >= 15_000;
      return (reading === this.s.lightMeasurement ? 'MQTT · ' : '') + (stale ? 'Số đo gần nhất lúc ' : 'Cập nhật lúc ') + this.clock(reading.receivedAt);
    }
  }
}
</script>
