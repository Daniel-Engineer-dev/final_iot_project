'use strict';

const form = document.querySelector('#auth-form');
const title = document.querySelector('#title');
const confirmField = document.querySelector('#confirmation');
const mode = document.querySelector('#switch');
const submit = document.querySelector('#submit');
const status = document.querySelector('#status');
let creating = false;
let csrfToken;

function message(text) {
  status.textContent = text;
  status.hidden = !text;
}

mode.addEventListener('click', () => {
  creating = !creating;
  title.textContent = creating ? 'Đăng ký' : 'Đăng nhập';
  submit.textContent = title.textContent;
  mode.textContent = creating ? 'Quay lại đăng nhập' : 'Tạo tài khoản chỉ xem';
  confirmField.hidden = !creating;
  form.elements.confirmation.disabled = !creating;
  form.elements.confirmation.required = creating;
  form.elements.password.autocomplete = creating ? 'new-password' : 'current-password';
  message('');
});

async function session() {
  const response = await fetch('/api/auth/session', { cache: 'no-store' });
  if (!response.ok) throw new Error('Chưa kết nối được trang đăng nhập.');
  return response.json();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (creating && form.elements.password.value !== form.elements.confirmation.value) {
    message('Mật khẩu xác nhận chưa trùng khớp.');
    return;
  }
  submit.disabled = true;
  mode.disabled = true;
  message('');
  try {
    csrfToken ??= (await session()).csrfToken;
    const body = Object.fromEntries(new FormData(form));
    const response = await fetch(`/api/auth/${creating ? 'register' : 'login'}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 403) csrfToken = undefined;
      throw new Error(result.error || 'Chưa đăng nhập được.');
    }
    window.location.replace('/dashboard/tong-quan');
  } catch (error) {
    message(error.message || 'Chưa kết nối được máy chủ.');
  } finally {
    submit.disabled = false;
    mode.disabled = false;
  }
});
