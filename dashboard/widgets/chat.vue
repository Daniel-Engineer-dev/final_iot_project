<template>
  <main class="sc">
    <header class="hero"><h1>Trợ lý phòng học</h1><p>Hỏi về số đo hiện tại, lịch sử hoặc tình trạng thiết bị.</p></header>
    <section class="card">
      <div class="row">
        <button class="alt" :disabled="busy" @click="ask('Nhiệt độ trong phòng hiện tại?')">Nhiệt độ hiện tại</button>
        <button class="alt" :disabled="busy" @click="ask('Khoảng cách vật cản hiện tại?')">Khoảng cách</button>
        <button class="alt" :disabled="busy" @click="ask('Giám sát, PIR và còi đang thế nào?')">PIR và còi</button>
        <button class="alt" :disabled="busy" @click="ask('Cửa sổ và đèn đang ở trạng thái nào?')">Cửa sổ và đèn</button>
        <button class="alt" :disabled="busy" @click="ask('Lịch sử nhiệt độ hôm nay?')">Lịch sử nhiệt độ</button>
      </div>
      <form @submit.prevent="ask(question)">
        <label>Câu hỏi <input v-model="question" maxlength="240" required placeholder="Ví dụ: Nhiệt độ phòng hôm nay cao nhất bao nhiêu?"></label>
        <div><button :disabled="busy || !question.trim()">{{ busy ? 'Đang trả lời…' : 'Gửi câu hỏi' }}</button></div>
      </form>
      <p v-if="error" class="notice" role="status">{{ error }}</p>
      <article v-if="reply" class="notice" role="status">
        <strong>{{ reply.question }}</strong>
        <p>{{ reply.answer }}</p>
        <small v-if="reply.notice">{{ reply.notice }}</small>
        <details v-if="reply.evidence.length">
          <summary>Dữ liệu tham chiếu</summary>
          <ul><li v-for="line of reply.evidence" :key="line">{{ line }}</li></ul>
        </details>
      </article>
    </section>
  </main>
</template>

<script>
export default {
  data() { return { question: '', error: '', reply: null, busy: false, csrfToken: '' } },
  methods: {
    async ask(input) {
      const question = input.trim()
      if (this.busy || !question) return
      this.question = question
      this.busy = true
      this.error = ''
      this.reply = null
      try {
        if (!this.csrfToken) {
          const response = await fetch('/api/auth/session', { cache: 'no-store' })
          if (!response.ok) throw new Error('Chưa kết nối được trang tài khoản.')
          const session = await response.json()
          if (!session.user) return window.location.replace('/dang-nhap')
          this.csrfToken = session.csrfToken
        }
        const response = await fetch('/api/classroom/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrfToken },
          body: JSON.stringify({ question })
        })
        if (response.status === 401) return window.location.replace('/dang-nhap')
        if (response.status === 403) this.csrfToken = ''
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Chưa nhận được phản hồi.')
        this.reply = { ...result, question }
      } catch (error) {
        this.error = error.message || 'Chưa kết nối được máy chủ. Hãy thử lại.'
      } finally {
        this.busy = false
      }
    }
  }
}
</script>
