<template>
  <main class="sc">
    <div>
      <p v-if="actionError" class="notice wide" role="alert">{{ actionError }}</p>
      <section class="card wide">
        <h2>Lịch sử cảm biến</h2>
        <p v-if="archiveStatus" class="muted">{{ archiveStatus }}</p>
        <form class="history-filters" @submit.prevent="loadHistory">
          <label>Số đo
            <select v-model="metric">
              <option v-for="(item, key) in metrics" :key="key" :value="key">{{ item.label }}</option>
            </select>
          </label>
          <label>Từ ngày <input type="date" v-model="from" required></label>
          <label>Đến ngày <input type="date" v-model="to" :min="from || undefined" required></label>
          <button type="submit" :disabled="loading">Xem biểu đồ</button>
        </form>
        <p v-if="loading" role="status">Đang tải lịch sử…</p>
        <p v-else-if="historyError" role="alert">{{ historyError }}</p>
        <p v-else-if="result && !result.count" role="status">Không có số đo trong khoảng ngày đã chọn.</p>
        <div v-else-if="result?.count" class="chart">
          <div class="split">
            <strong>{{ currentMetric.label }}</strong>
            <span class="muted">{{ result.count }} mẫu · giờ Việt Nam</span>
          </div>
          <div class="split muted">
            <span>Thấp nhất {{ formatValue(result.min) }} {{ currentMetric.unit }}<small v-if="Number.isFinite(result.minAt)"> · {{ dateTime(result.minAt) }}</small></span>
            <span>Cao nhất {{ formatValue(result.max) }} {{ currentMetric.unit }}<small v-if="Number.isFinite(result.maxAt)"> · {{ dateTime(result.maxAt) }}</small></span>
          </div>
          <svg viewBox="0 0 600 160" preserveAspectRatio="none" role="img" :aria-label="'Biểu đồ ' + currentMetric.label">
            <path d="M0 20 H600 M0 80 H600 M0 140 H600" stroke="#d1e1dd" stroke-width="1" fill="none"/>
            <polyline v-if="plot.length > 1" :points="plot.map(p => p.x + ',' + p.y).join(' ')" fill="none" stroke="#008374" stroke-width="2" vector-effect="non-scaling-stroke"/>
            <circle v-for="(point, index) in plot" :key="index" :cx="point.x" :cy="point.y" r="3" fill="#008374" v-show="plot.length <= 40">
              <title>{{ dateTime(point.at) }} · {{ formatValue(point.value) }} {{ currentMetric.unit }}</title>
            </circle>
          </svg>
          <div class="split muted"><span>{{ dateTime(result.points[0].at) }}</span><span>{{ dateTime(result.points.at(-1).at) }}</span></div>
          <p v-if="result.aggregated">{{ result.points.length }} điểm trung bình theo khoảng thời gian. Min và max tính từ tất cả các mẫu.</p>
        </div>
      </section>
      <section class="grid">
        <article class="card"><h2>Cảnh báo nhiệt độ</h2>
          <form @submit.prevent="command('email',{address,threshold})">
            <label>Email nhận cảnh báo <input type="email" v-model="address" placeholder="ten@example.com" required :disabled="!canEdit"></label>
            <label>Ngưỡng (°C) <input type="number" min="10" max="60" step="0.1" v-model.number="threshold" required :disabled="!canEdit"></label>
            <div class="row"><button :disabled="!canEdit || requesting">Lưu cấu hình</button><button type="button" class="alt" :disabled="!canEdit || requesting || !email.configured || !email.addressSet || email.testing" @click="command('testEmail')">Thử gửi email</button></div>
          </form>
          <p v-if="!email.configured">Chưa kết nối dịch vụ gửi email.</p>
          <p v-if="email.status" role="status">{{ email.status }}</p>
        </article>
        <article class="card"><h2>Nhật ký email</h2><ul class="log" v-if="emails.length"><li v-for="(e, index) in emails" :key="index">{{ e.text }}<time>{{ clock(e.time) }}</time></li></ul><p v-else>Chưa có lần gửi nào.</p></article>
      </section>
    </div>
  </main>
</template>
<script>
export default {
  data() {
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const params = new URLSearchParams(window.location.search);
    const metrics = {
      temperature: { label: 'Nhiệt độ · DHT20', unit: '°C' },
      humidity: { label: 'Độ ẩm · DHT20', unit: '%RH' },
      lightAdc: { label: 'Ánh sáng · ADC', unit: 'ADC' },
      lightPercent: { label: 'Ánh sáng · mức tương đối', unit: '%' },
      distanceCm: { label: 'Khoảng cách · HC-SR04', unit: 'cm' }
    };
    const selected = params.get('metric');
    return {
      /* session data */
      metrics, metric: Object.hasOwn(metrics, selected) ? selected : 'temperature',
      from: params.get('from') || today, to: params.get('to') || today,
      result: null, loading: false, historyError: '', request: null,
      address: '', threshold: 30, seeded: false
    };
  },
  computed: {
    s() { return this.msg?.payload || {} },
    canEdit() { return this.classroomUser?.role === 'operator'; },
    email() { return this.s.nc3 || {}; },
    archiveStatus() {
      const state = this.s.nc1;
      if (!state) return '';
      if (state.queueError) return state.queueError + '.';
      const queued = state.pending ? ' · ' + state.pending + ' bản ghi đang chờ đồng bộ' : '';
      if (state.databaseError) return 'Lỗi đồng bộ MongoDB' + queued;
      if (!state.enabled) return 'Chưa cấu hình MongoDB' + queued;
      if (state.lastSavedAt) return 'Đã đồng bộ lúc ' + this.clock(state.lastSavedAt) + queued;
      return 'Đang chờ đồng bộ lịch sử' + queued;
    },
    emails() { return this.email.events?.slice(0, 6) || []; },
    currentMetric() { return this.metrics[this.result?.metric] },
    plot() {
      if (!this.result?.count) return [];
      const { points, min, max } = this.result;
      const start = points[0].at;
      const span = points.at(-1).at - start;
      return points.map(point => ({ ...point,
        x: span ? 8 + (point.at - start) / span * 584 : 300,
        y: max > min ? 140 - (point.value - min) / (max - min) * 120 : 80
      }));
    }
  },
  watch: {
    privateSettings(settings) { if (settings && !this.address) this.address = settings.emailAddress || ''; },
    msg() { this.syncState(); }
  },
  mounted() { this.readSession(); this.syncState(); this.loadHistory(); },
  unmounted() { this.request?.abort(); },
  methods: {
    /* session methods */
    syncState() {
      if (!this.seeded && this.s.nc3) {
        this.threshold = this.email.threshold;
        this.seeded = true;
      }
    },
    async loadHistory() {
      this.request?.abort();
      this.result = null;
      this.historyError = '';
      if (!this.from || !this.to || this.from > this.to) {
        this.historyError = 'Hãy chọn khoảng ngày hợp lệ.';
        this.loading = false;
        return;
      }
      const request = new AbortController();
      this.request = request;
      this.loading = true;
      const query = { metric: this.metric, from: this.from, to: this.to };
      try {
        const response = await fetch('/api/nc2/history?' + new URLSearchParams(query), { signal: request.signal });
        const result = await response.json();
        if (request.signal.aborted) return;
        if (!response.ok) {
          this.historyError = response.status === 503
            ? 'Chưa kết nối được kho dữ liệu lịch sử. Hãy thử lại sau.'
            : result.error || 'Chưa tải được lịch sử.';
          return;
        }
        this.result = result;
        const url = new URL(window.location.href);
        for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
        window.history.replaceState(window.history.state, '', url);
      } catch {
        if (!request.signal.aborted) this.historyError = 'Mất kết nối với máy chủ lịch sử. Hãy thử lại.';
      } finally {
        if (this.request === request) {
          this.loading = false;
          this.request = null;
        }
      }
    },
    formatValue(value) { return value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }); },
    dateTime(ms) { return new Date(ms).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }); },
    clock(ms) { return ms ? new Date(ms).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}) : '–' }
  }
}
</script>
<style>
  .sc .history-filters { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; }
  .sc .history-filters label { flex: 1 1 150px; min-width: 0; margin: 0; }
  .sc .history-filters button { flex-shrink: 0; }
</style>
