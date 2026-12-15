const sessionData = { classroomUser: null, csrfToken: '', requesting: false, actionError: '', privateSettings: null };

const sessionMethods = {
  async readSession() {
    try {
      const response = await fetch('/api/auth/session');
      if (!response.ok) throw new Error();
      const { user, csrfToken } = await response.json();
      this.classroomUser = user;
      this.csrfToken = csrfToken;
      if (user?.role === 'operator') {
        const settings = await fetch('/api/classroom/settings');
        if (settings.ok) this.privateSettings = await settings.json();
      } else this.privateSettings = null;
    } catch {
      this.actionError = 'Không đọc được quyền tài khoản. Hãy tải lại trang.';
    }
  },
  async command(action, fields = {}) {
    if (!this.canEdit || this.requesting) return;
    this.requesting = true;
    this.actionError = '';
    try {
      const response = await fetch('/api/classroom/action', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': this.csrfToken },
        body: JSON.stringify({ action, ...fields })
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) await this.readSession();
        const result = await response.json().catch(() => ({}));
        this.actionError = result.error || 'Không gửi được yêu cầu.';
      }
    } catch {
      this.actionError = 'Mất kết nối với dashboard. Hãy thử lại.';
    } finally {
      this.requesting = false;
    }
  }
};

module.exports = { sessionData, sessionMethods };
