<template>
  <main class="sc">
    <header class="hero"><span class="label">Trí Đức · NC5</span><h1>Tài khoản và phân quyền</h1>
      <p>Chọn một vai trò để xem dashboard phản ứng thế nào. Các lựa chọn này dùng chung trong bản xem trước trên máy này.</p></header>
    <section class="card">
      <div class="split"><h2>Phiên xem trước</h2><span class="tag">{{ roleLabel }}</span></div>
      <div class="roles">
        <div><button :class="{alt:s.role !== 'operator'}" @click="choose('operator')">Vào vai điều khiển</button><p>Đọc số đo, gửi lệnh và đổi cấu hình.</p></div>
        <div><button :class="{alt:s.role !== 'viewer'}" @click="choose('viewer')">Vào vai chỉ xem</button><p>Đọc số đo, xem biểu đồ và hỏi trợ lý.</p></div>
        <div><button class="alt" @click="choose('guest')">Đăng xuất mô phỏng</button><p>Dashboard yêu cầu chọn lại tài khoản.</p></div>
      </div>
      <p class="notice" role="status">{{ s.messages?.account || 'Bản xem trước dùng tài khoản mẫu.' }}</p>
      <p>Phiên thật và lưu tài khoản MongoDB sẽ được bổ sung trong phần NC5.</p>
      <div><a class="action alt" href="/dashboard/dieu-khien">Kiểm tra trang điều khiển</a></div>
    </section>
  </main>
</template>
<script>
export default {
  computed: {
    s() { return this.msg?.payload || {} },
    roleLabel() { return {operator:'Điều khiển',viewer:'Chỉ xem',guest:'Đã đăng xuất'}[this.s.role] || 'Đang tải' }
  },
  methods: { choose(role) { this.send({payload:{action:'role',role}}) } }
}
</script>
