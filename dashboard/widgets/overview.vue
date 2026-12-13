<template>
  <main class="sc">
    <header class="hero">
      <span class="label">Nhóm 07 · Ánh sáng USB · Các thiết bị khác giả lập</span>
      <h1>Phòng học thông minh</h1>
      <p>Xem số đo trong phòng, điều khiển đèn và cửa sổ, theo dõi sự kiện ngoài giờ.</p>
    </header>
    <section v-if="!s.readings" class="card" aria-live="polite">Đang nhận dữ liệu…</section>
    <section v-else-if="s.role === 'guest'" class="card"><h2>Phiên đã đăng xuất</h2><p>Chọn tài khoản xem trước để mở bảng điều khiển.</p><div><a class="action" href="/dashboard/tai-khoan">Mở tài khoản</a></div></section>
    <div v-else>
      <div class="row" style="margin:0 0 13px">
        <span class="tag" :class="{off: !s.online}"><i class="dot"></i> ESP32 giả lập {{ s.online ? 'trực tuyến' : 'ngoại tuyến' }}</span>
        <span class="muted">Số đo lúc {{ clock(s.readings.time) }}</span>
      </div>
      <section class="grid metrics" aria-label="Số đo cảm biến">
        <article class="card" v-for="metric in metrics" :key="metric.key">
          <h2>{{ metric.name }}</h2><div class="metric-value">{{ s.readings[metric.key] ?? '—' }} <small>{{ metric.unit }}</small></div>
          <p>{{ metric.sensor }}</p>
        </article>
      </section>
      <section class="grid">
        <article class="card">
          <h2>Thiết bị trong phòng</h2>
          <div class="split"><span>Đèn RGB</span><span class="tag">{{ s.led.on ? 'Đang bật · ' + s.led.brightness + '%' : 'Đang tắt' }}</span></div>
          <div class="split"><span>Cửa sổ SG90</span><span class="tag">{{ s.window.open ? 'Đang mở' : 'Đang đóng' }}</span></div>
          <div class="split"><span>Giám sát ngoài giờ</span><span class="tag">{{ s.armed ? 'Đang bật' : 'Đang tắt' }}</span></div>
          <div><a class="action alt" href="/dashboard/dieu-khien">Mở trang điều khiển</a></div>
        </article>
        <article class="card">
          <h2>Hoạt động gần đây</h2>
          <ul class="log" v-if="s.events.length">
            <li v-for="e in s.events.slice(0, 4)" :key="e.id">{{ e.text }}<time>{{ clock(e.time) }}</time></li>
          </ul>
          <p v-else>Chưa có sự kiện. Các thao tác giám sát và thông báo sẽ xuất hiện ở đây.</p>
        </article>
      </section>
    </div>
  </main>
</template>
<script>
export default {
  computed: {
    s() { return this.msg?.payload || {} },
    metrics() {
      return [
        {key:'temperature',name:'Nhiệt độ',unit:'°C',sensor:'DHT22'},
        {key:'humidity',name:'Độ ẩm',unit:'%',sensor:'DHT22'},
        {key:'light',name:'Ánh sáng',unit:'%',sensor:this.s.light ? 'USB · ADC ' + this.s.light.raw + ' · ' + this.clock(this.s.light.time) : 'Chờ tín hiệu USB'},
        {key:'distance',name:'Khoảng cách',unit:'cm',sensor:'HC-SR04 · vật cản trước lối vào'}
      ]
    }
  },
  methods: {
    clock(ms) { return new Date(ms).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}) }
  }
}
</script>
