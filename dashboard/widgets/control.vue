<template>
  <main class="sc">
    <header class="hero"><h1>Điều khiển thiết bị</h1><p>Đèn RGB và cửa sổ của phòng học.</p></header>
    <div>
      <p v-if="classroomUser && !canEdit" class="notice wide">Tài khoản của bạn có quyền xem trạng thái thiết bị.</p>
      <p v-if="!s.online" class="notice wide">ESP32 ngoại tuyến. Điều khiển sẽ khả dụng khi thiết bị kết nối.</p>
      <p v-if="actionError" class="notice wide" role="alert">{{ actionError }}</p>
      <section class="grid">
        <article class="card">
          <div class="split"><h2>Đèn RGB</h2><span class="tag">{{ !s.led ? 'Chưa rõ' : s.led.on ? 'Đang bật' : 'Đang tắt' }}</span></div>
          <div v-if="s.led" class="row"><span :style="{display:'inline-block',width:'30px',height:'30px',borderRadius:'50%',background:s.led.on ? s.led.color : '#839697',opacity:s.led.on ? Math.max(.25,s.led.brightness/100) : 1}"></span>
            <span class="muted">Đã áp dụng {{ appliedLedColor }} · {{ s.led.brightness }}%</span></div>
          <form @submit.prevent="apply(true)">
            <fieldset class="led-colors" :disabled="busy('led')">
              <legend>Màu đèn</legend>
              <div class="row">
                <label v-for="option in ledColors" :key="option.value" class="led-color-choice" :class="{selected: color === option.value}">
                  <input type="radio" name="led-color" v-model="color" :value="option.value">
                  <span class="led-color-swatch" :style="{backgroundColor: option.value}" aria-hidden="true"></span>
                  {{ option.label }}
                </label>
              </div>
            </fieldset>
            <label>Độ sáng {{ brightness }}% <input type="range" v-model.number="brightness" min="0" max="100" :disabled="busy('led')"></label>
            <div class="row"><button :disabled="busy('led')" type="submit">Bật / áp dụng</button><button class="alt" :disabled="busy('led')" @click="apply(false)" type="button">Tắt đèn</button></div>
          </form>
          <p role="status">{{ s.messages?.led || 'Chưa gửi lệnh cho đèn.' }}</p>
        </article>
        <article class="card">
          <div class="split"><h2>Cửa sổ SG90</h2><span class="tag">{{ !s.window ? 'Chưa rõ' : s.window.open ? 'Lệnh mở đã áp dụng' : 'Lệnh đóng đã áp dụng' }}</span></div>
          <p v-if="Number.isFinite(s.window?.angle)">Góc servo đã đặt {{ s.window.angle }}°</p>
          <div class="row"><button :disabled="busy('window')" @click="command('window',{open:true})">Mở cửa sổ</button>
            <button class="alt" :disabled="busy('window')" @click="command('window',{open:false})">Đóng cửa sổ</button></div>
          <p role="status">{{ s.messages?.window || 'Chưa gửi lệnh cho cửa sổ.' }}</p>
        </article>
      </section>
      <section class="grid">
        <article class="card">
          <h2>Thông báo điện thoại · ntfy</h2>
          <form @submit.prevent="command('ntfy',{channel})">
            <label>Tên kênh <input type="text" v-model="channel" placeholder="Tên kênh trong ứng dụng ntfy" :disabled="!canEdit" maxlength="64" required></label>
            <div><button :disabled="!canEdit || requesting">Lưu kênh</button></div>
          </form>
          <p role="status">{{ s.messages?.ntfy || (s.ntfyConfigured ? 'Đã cấu hình kênh thông báo.' : 'Chưa cấu hình kênh thông báo.') }}</p>
        </article>
        <article class="card"><h2>Nhật ký ntfy</h2>
          <ul class="log" v-if="notifications.length"><li v-for="e in notifications" :key="e.id">{{ e.text }}<time>{{ clock(e.time) }}</time></li></ul>
          <p v-else>Chưa gửi thông báo nào.</p>
        </article>
      </section>
    </div>
  </main>
</template>
<script>
export default {
  data() {
    const ledColors = [
      { label: 'Đỏ', value: '#ff0000' },
      { label: 'Xanh lá', value: '#00ff00' },
      { label: 'Xanh dương', value: '#0000ff' }
    ];
    return { /* session data */ ledColors, color: ledColors[0].value, brightness: 60, channel: '', seededLed: false };
  },
  computed: {
    s() { return this.msg?.payload || {} },
    canEdit() { return this.classroomUser?.role === 'operator'; },
    appliedLedColor() {
      const current = this.s.led?.color;
      return this.ledColors.find(option => option.value === current)?.label || current;
    },
    notifications() { return this.s.events?.filter(e=>e.kind==='ntfy').slice(0,5) || [] }
  },
  watch: {
    privateSettings(settings) { if (settings && !this.channel) this.channel = settings.ntfyTopic || ''; },
    s: { immediate:true, handler(value) {
      if (!this.seededLed && value.led) {
        if (this.ledColors.some(option => option.value === value.led.color)) this.color = value.led.color;
        this.brightness = value.led.brightness;
        this.seededLed = true;
      }
    } }
  },
  mounted() { this.readSession(); },
  methods: {
    /* session methods */
    busy(device) { return !this.canEdit || this.requesting || !this.s.online || Boolean(this.s.pending?.[device]); },
    apply(on) { this.command('led', { color: this.color, brightness: this.brightness, on }); },
    clock(ms) { return new Date(ms).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }); }
  }
}
</script>
