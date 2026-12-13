<template>
  <main class="sc">
    <header class="hero"><span class="label">Trí Đức · CB2, NC4, NC6</span><h1>Điều khiển thiết bị</h1>
      <p>Thử LED RGB, cửa sổ SG90 và nhật ký thông báo trên điện thoại.</p></header>
    <div v-if="!s.led" class="card">Đang nhận dữ liệu…</div>
    <div v-else>
      <p v-if="!canEdit" class="notice wide">Bạn đang dùng tài khoản chỉ xem.</p>
      <section class="grid">
        <article class="card">
          <div class="split"><h2>LED RGB</h2><span class="tag">{{ s.led.on ? 'Đang bật' : 'Đang tắt' }}</span></div>
          <div class="row"><span :style="{display:'inline-block',width:'30px',height:'30px',borderRadius:'50%',background:s.led.on ? s.led.color : '#839697',opacity:s.led.on ? Math.max(.25,s.led.brightness/100) : 1}"></span>
            <span class="muted">Đã áp dụng {{ s.led.color }} · {{ s.led.brightness }}%</span></div>
          <form @submit.prevent="apply(true)">
            <label>Màu đèn <input type="color" v-model="color" :disabled="busy('led')"></label>
            <label>Độ sáng {{ brightness }}% <input type="range" v-model.number="brightness" min="0" max="100" :disabled="busy('led')"></label>
            <div class="row"><button :disabled="busy('led')" type="submit">Bật / áp dụng</button><button class="alt" :disabled="busy('led')" @click="apply(false)" type="button">Tắt đèn</button></div>
          </form>
          <p role="status">{{ s.messages.led || 'Chưa gửi lệnh LED.' }}</p>
        </article>
        <article class="card">
          <div class="split"><h2>Cửa sổ SG90</h2><span class="tag">{{ s.window.open ? 'Đang mở' : 'Đang đóng' }}</span></div>
          <p>Trạng thái cập nhật sau khi nhận phản hồi cho đúng mã lệnh.</p>
          <div class="row"><button :disabled="busy('window')" @click="command('window',{open:true})">Mở cửa sổ</button>
            <button class="alt" :disabled="busy('window')" @click="command('window',{open:false})">Đóng cửa sổ</button></div>
          <p role="status">{{ s.messages.window || 'Chưa gửi lệnh cửa sổ.' }}</p>
          <div class="row"><button class="alt" :disabled="!canEdit" @click="command('timeout')">{{ s.timeoutNext ? 'Hủy thử mất phản hồi' : 'Thử mất phản hồi' }}</button>
          <span class="muted" v-if="s.timeoutNext">Lệnh thiết bị tiếp theo sẽ hết thời gian chờ.</span></div>
        </article>
      </section>
      <section class="grid">
        <article class="card">
          <h2>Thông báo điện thoại · ntfy</h2>
          <form @submit.prevent="command('ntfy',{channel})">
            <label>Tên kênh giả lập <input type="text" v-model="channel" placeholder="phong-hoc-07" :disabled="!canEdit" required></label>
            <div><button :disabled="!canEdit">Lưu kênh</button></div>
          </form>
          <p role="status">{{ s.messages.ntfy || 'Chưa có kênh. Bản xem trước chỉ ghi vào nhật ký.' }}</p>
        </article>
        <article class="card"><h2>Nhật ký ntfy</h2>
          <ul class="log" v-if="notifications.length"><li v-for="e in notifications" :key="e.id">{{ e.text }}</li></ul>
          <p v-else>Chưa có thông báo. Lưu kênh rồi thử mở cửa sổ.</p>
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
  data() { return {color:'#23c6a6',brightness:60,channel:'phong-hoc-07', seeded:false} },
  computed: {
    s() { return this.msg?.payload || {} },
    canEdit() { return this.accountRole === 'operator' },
    notifications() { return this.s.events?.filter(e=>e.kind==='ntfy').slice(0,5) || [] }
  },
  watch: {
    s: { immediate:true, handler(value) {
      if (!this.seeded && value.led) {
        this.color=value.led.color; this.brightness=value.led.brightness;
        if (value.ntfyTopic) this.channel=value.ntfyTopic;
        this.seeded=true
      }
    } }
  },
  methods: {
    busy(device) { return !this.canEdit || !this.s.online || Boolean(this.s.pending?.[device]) },
    command(action,fields={}) { this.send({payload:{action,...fields}}) },
    apply(on) { this.command('led',{color:this.color,brightness:this.brightness,on}) }
  }
}
</script>
