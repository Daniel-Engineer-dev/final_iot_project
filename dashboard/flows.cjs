const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/^\uFEFF/, '');

module.exports = function buildFlows() {
  const nodes = [];
  const owners = [
    ['duc', 'Trí Đức · CB2, NC4–NC6'],
    ['viet', 'Quốc Việt · CB1, NC1–NC3'],
    ['tri', 'Xuân Trí · CB3, NC7–NC9'],
    ['shared', 'Dùng chung · thiết bị và dữ liệu giả lập']
  ];
  for (const [id, label] of owners) nodes.push({ id, type: 'tab', label, disabled: false, info: '' });

  nodes.push(
    { id: 'dashboard', type: 'ui-base', name: 'Phòng học thông minh', path: '/dashboard',
      includeClientData: true, acceptsClientConfig: [], showPathInSidebar: false,
      showPageTitle: true, navigationStyle: 'fixed', titleBarStyle: 'fixed', showReconnectNotification: true,
      notificationDisplayTime: 2, showDisconnectNotification: true },
    { id: 'theme', type: 'ui-theme', name: 'Phòng học', colors: { surface: '#ffffff', primary: '#007e75',
      bgPage: '#eef4f4', groupBg: '#eef4f4', groupOutline: '#eef4f4' },
      sizes: { density: 'default', pagePadding: '18px', groupGap: '16px', groupBorderRadius: '16px', widgetGap: '12px' } }
  );
  const screens = [
    ['overview', 'Tổng quan', '/tong-quan', 'view-dashboard-outline', 'shared'],
    ['control', 'Điều khiển', '/dieu-khien', 'tune-variant', 'duc'],
    ['history', 'Lịch sử và email', '/lich-su', 'chart-line', 'viet'],
    ['security', 'Giám sát', '/giam-sat', 'shield-outline', 'tri'],
    ['chat', 'Chatbot', '/chatbot', 'message-text-outline', 'tri'],
    ['account', 'Tài khoản', '/tai-khoan', 'account-circle-outline', 'duc']
  ];
  const widgetIds = [];
  const widgetCount = {};
  for (const [order, [id, name, route, icon, owner]] of screens.entries()) {
    const page = 'page_' + id;
    const group = 'group_' + id;
    const widget = 'widget_' + id;
    const y = 100 + (widgetCount[owner] || 0) * 100;
    widgetCount[owner] = (widgetCount[owner] || 0) + 1;
    nodes.push(
      { id: page, type: 'ui-page', name, ui: 'dashboard', path: route, icon, layout: 'grid',
        theme: 'theme', order: order + 1, className: '', visible: 'true', disabled: 'false',
        breakpoints: [{ name: 'Default', px: '0', cols: '3' }, { name: 'Tablet', px: '576', cols: '6' },
          { name: 'Desktop', px: '992', cols: '12' }] },
      { id: group, type: 'ui-group', name, page, width: '12', height: '1', order: 1,
        showTitle: false, className: '', visible: 'true', disabled: 'false', groupType: 'default' },
      { id: widget, type: 'ui-template', z: owner, group, page: '', ui: '', name,
        order: 1, width: '12', height: '0', format: read('widgets/' + id + '.vue'), storeOutMessages: false,
        fwdInMessages: false, resendOnRefresh: true, templateScope: 'local', className: '',
        x: 425, y, wires: [['actions_' + owner]] }
    );
    widgetIds.push(widget);
  }

  nodes.push({ id: 'shared_style', type: 'ui-template', z: 'shared', group: '', page: '', ui: 'dashboard',
    name: 'Giao diện dùng chung', format: read('widgets/style.css'), templateScope: 'site:style',
    x: 450, y: 420, wires: [[]] });
  const ownerWidgets = Object.fromEntries(owners.map(([id]) => [
    id, widgetIds.filter((_, i) => screens[i][4] === id)
  ]));
  for (const [id] of owners) {
    nodes.push(
      { id: 'actions_' + id, type: 'link out', z: id, name: 'Gửi thao tác tới bộ giả lập',
        mode: 'link', links: ['sim_in'], x: 620, y: 100, wires: [] },
      { id: 'updates_' + id, type: 'link in', z: id, name: 'Nhận dữ liệu giả lập',
        links: ['sim_out'], x: 270, y: 100, wires: [ownerWidgets[id]] }
    );
  }
  nodes.push(
    { id: 'light_usb', type: 'http in', z: 'tri', name: 'ESP32 · GPIO34', method: 'post',
      url: '/sensing/light', upload: false, x: 135, y: 320, wires: [['light_validate']] },
    { id: 'light_validate', type: 'function', z: 'tri', name: 'Validate ADC', outputs: 2,
      func: read('light-input.js'), x: 350, y: 320, wires: [['light_out'], ['light_response']] },
    { id: 'light_response', type: 'http response', z: 'tri', name: 'USB ACK',
      x: 565, y: 375, wires: [] },
    { id: 'light_out', type: 'link out', z: 'tri', name: 'Light ADC', mode: 'link',
      links: ['sim_in'], x: 560, y: 300, wires: [] },
    { id: 'tick', type: 'inject', z: 'shared', name: 'Cập nhật mỗi 5 giây', props: [{ p: 'topic', vt: 'str' }],
      repeat: '5', once: true, onceDelay: '0.5', topic: 'tick', x: 150, y: 255, wires: [['sim']] },
    { id: 'sim_in', type: 'link in', z: 'shared', name: 'Nhận thao tác từ các trang',
      links: ['light_out', ...owners.map(([id]) => 'actions_' + id)], x: 205, y: 305, wires: [['sim']] },
    { id: 'sim', type: 'function', z: 'shared', name: 'Thiết bị và dịch vụ giả lập',
      func: read('simulator.js'), outputs: 1, initialize: '', finalize: '',
      x: 440, y: 270, wires: [['sim_out']] },
    { id: 'sim_out', type: 'link out', z: 'shared', name: 'Cập nhật các trang', mode: 'link',
      links: owners.map(([id]) => 'updates_' + id), x: 655, y: 270, wires: [] }
  );
  return nodes;
};
