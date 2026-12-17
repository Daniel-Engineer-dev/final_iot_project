<template>
  <main class="sc">
    <header class="hero">
      <h1>Phòng học thông minh</h1>
      <p>Theo dõi môi trường và thiết bị trong phòng.</p>
    </header>
    <section class="grid metrics" aria-label="Số đo cảm biến">
      <article class="card" v-for="metric in metrics" :key="metric.key">
        <h2>{{ metric.name }}</h2>
        <div class="metric-value">{{ displayValue(metric.value) }} <small>{{ metric.unit }}</small></div>
        <p v-if="metric.receivedAt && Number.isFinite(metric.value)">
          <span v-if="metric.key === 'light'">{{ metric.usb ? 'USB' : 'MQTT' }} · </span>
          {{ !metric.usb && metric.stale ? 'Số đo gần nhất lúc' : 'Cập nhật lúc' }}
          <time :datetime="new Date(metric.receivedAt).toISOString()">{{ clock(metric.receivedAt) }}</time>
          <span v-if="metric.adc !== undefined"> · ADC {{ metric.adc }}</span>
        </p>
        <p v-else-if="metric.key === 'distance' && metric.receivedAt">
          {{ metric.error || 'Không đọc được số đo' }} · Thử lúc {{ clock(metric.receivedAt) }}
        </p>
        <p v-else>{{ metric.receivedAt ? 'Không đọc được số đo' : 'Chưa có số đo' }}</p>
        <p v-if="metric.lastValidAt && !Number.isFinite(metric.value)" class="muted">
          Lần hợp lệ gần nhất lúc {{ clock(metric.lastValidAt) }}
        </p>
      </article>
    </section>
    <section class="grid">
      <article class="card">
        <div class="split"><h2>Thiết bị trong phòng</h2><span class="tag" :class="{off:!s.online}">{{ s.online ? 'Trực tuyến' : 'Ngoại tuyến' }}</span></div>
        <div class="split"><span>Đèn RGB</span><span class="tag">{{ !s.led ? 'Chưa rõ' : s.led.on ? 'Bật · ' + s.led.brightness + '%' : 'Tắt' }}</span></div>
        <div class="split"><span>Cửa sổ SG90</span><span class="tag">{{ !s.window ? 'Chưa rõ' : s.window.open ? 'Lệnh mở đã áp dụng' : 'Lệnh đóng đã áp dụng' }}</span></div>
        <div class="split"><span>Giám sát ngoài giờ</span><span class="tag">{{ securityStatus }}</span></div>
        <div><a class="action alt" href="/dashboard/dieu-khien">Mở trang điều khiển</a></div>
      </article>
      <article class="card">
        <h2>Hoạt động gần đây</h2>
        <ul class="log" v-if="s.events?.length">
          <li v-for="e in s.events.slice(0, 4)" :key="e.id">{{ e.text }}<time>{{ clock(e.time) }}</time></li>
        </ul>
        <p v-else>Chưa có sự kiện.</p>
      </article>
    </section>
  </main>
</template>
<script>
export default {
  computed: {
    s() { return this.msg?.payload || {} },
    securityStatus() {
      if (!this.s.online) return 'Mất kết nối';
      if (!this.s.securitySynced || !this.s.security || Date.now() - this.s.security.receivedAt >= 45_000) return 'Đang đồng bộ';
      return this.s.security.armed ? 'Bật' : 'Tắt';
    },
    metrics() {
      const { cb1, lightMeasurement, distanceMeasurement, online } = this.s;
      const stale = at => !online || Date.now() - at >= 15_000;
      const environment = { receivedAt: cb1?.receivedAt, stale: stale(cb1?.receivedAt) };
      const usePercent = Number.isFinite(lightMeasurement?.percent);
      const lightAt = lightMeasurement?.receivedAt;
      const distanceAt = distanceMeasurement?.receivedAt;
      return [
        { key: 'temperature', name: 'Nhiệt độ', unit: '°C', value: cb1?.temperature, ...environment },
        { key: 'humidity', name: 'Độ ẩm', unit: '%RH', value: cb1?.humidity, ...environment },
        { key: 'light', name: 'Ánh sáng', unit: usePercent ? '%' : 'ADC',
          value: usePercent ? lightMeasurement.percent : lightMeasurement?.adc,
          adc: usePercent && Number.isFinite(lightMeasurement?.adc) ? lightMeasurement.adc : undefined,
          receivedAt: lightAt, usb: lightMeasurement?.source === 'usb', stale: stale(lightAt) },
        { key: 'distance', name: 'Khoảng cách', unit: 'cm', value: distanceMeasurement?.value,
          receivedAt: distanceAt, stale: stale(distanceAt), lastValidAt: distanceMeasurement?.lastValidAt,
          error: distanceMeasurement?.error }
      ]
    }
  },
  methods: {
    displayValue(value) {
      return Number.isFinite(value) ? value.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) : '—';
    },
    clock(ms) { return new Date(ms).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }); }
  }
}
</script>
