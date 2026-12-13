<template>
  <main class="sc">
    <header class="hero"><span class="label">Xuân Trí · NC9</span><h1>Trợ lý phòng học</h1>
      <p>Hỏi về số đo hoặc tình trạng thiết bị. Bản xem trước trả lời từ trạng thái mô phỏng.</p></header>
    <div v-if="!s.readings" class="card">Đang nhận dữ liệu…</div>
    <div v-else-if="s.role === 'guest'" class="card"><p>Hãy chọn tài khoản xem trước để tiếp tục.</p><div><a class="action" href="/dashboard/tai-khoan">Mở tài khoản</a></div></div>
    <section v-else class="card">
      <h2>Hỏi về phòng học</h2>
      <div class="row"><button class="alt" @click="ask('Nhiệt độ trong phòng hiện tại?')">Nhiệt độ hiện tại</button>
        <button class="alt" @click="ask('Cửa sổ và đèn đang ở trạng thái nào?')">Trạng thái cửa sổ và đèn</button></div>
      <form @submit.prevent="ask(question)"><label>Câu hỏi <input v-model="question" maxlength="240" required placeholder="Ví dụ: Phòng hiện tại bao nhiêu độ?"></label><div><button>Gửi câu hỏi</button></div></form>
      <div v-if="s.answer" class="notice" role="status"><strong>{{ s.answer.question }}</strong><p>{{ s.answer.response }}</p></div>
    </section>
  </main>
</template>
<script>
export default {
  data() { return {question:''} },
  computed: {s() { return this.msg?.payload || {} }},
  methods: {ask(question) { if (question.trim()) this.send({payload:{action:'chat',question}}) }}
}
</script>
