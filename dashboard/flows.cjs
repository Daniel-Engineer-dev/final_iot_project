const fs = require('node:fs');
const path = require('node:path');
const { ENV_TOPIC, SENSING_TOPIC, CONTROL_TOPIC, SECURITY_TOPIC, AVAILABILITY_TOPIC } = require('./nc1/records.cjs');
const { sessionData, sessionMethods } = require('./widgets/classroom-session.js');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/^\uFEFF/, '');
// FlowFuse ui-template accepts plain Vue component options and does not expand mixins.
const readWidget = id => read('widgets/' + id + '.vue')
  .replace('/* session data */', () => Object.entries(sessionData)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(', ') + ', ')
  .replace('/* session methods */', () => Object.values(sessionMethods).join(',\n') + ',');

module.exports = function buildFlows() {
  const nodes = [];
  const owners = [
    ['duc', 'Trí Đức · CB2, NC4–NC6'],
    ['viet', 'Quốc Việt · CB1, NC1–NC3'],
    ['tri', 'Xuân Trí · CB3, NC7–NC9'],
    ['shared', 'Dùng chung · ESP32 và dashboard']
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
        order: 1, width: '12', height: '0', format: readWidget(id), storeOutMessages: false,
        fwdInMessages: false, resendOnRefresh: true, templateScope: 'local', className: '',
        x: 425, y, wires: [[]] }
    );
    widgetIds.push(widget);
  }

  nodes.push({ id: 'shared_style', type: 'ui-template', z: 'shared', group: '', page: '', ui: 'dashboard',
    name: 'Giao diện dùng chung', format: read('widgets/style.css'), templateScope: 'site:style',
    x: 450, y: 420, wires: [[]] });
  const ownerWidgets = Object.fromEntries(owners.map(([id]) => [
    id, widgetIds.filter((_, i) => screens[i][4] === id)
  ]));
  for (const [id] of owners) nodes.push({
    id: 'updates_' + id, type: 'link in', z: id, name: 'Nhận trạng thái dashboard',
    links: ['sim_out'], x: 270, y: 100, wires: [ownerWidgets[id]]
  });
  const sourceNodes = [
    [ENV_TOPIC, 'cb1_mqtt_in', 'CB1 · Nhận số đo DHT20'],
    [SENSING_TOPIC, 'nc1_sensing_in', 'CB3 và NC7 · Ánh sáng, khoảng cách'],
    [CONTROL_TOPIC, 'nc1_control_in', 'NC1 · Phản hồi điều khiển'],
    [SECURITY_TOPIC, 'nc1_security_in', 'NC1 · Sự kiện giám sát'],
    [AVAILABILITY_TOPIC, 'nc1_availability_in', 'NC1 · Trạng thái ESP32']
  ];
  nodes.push(
    { id: 'cb1_broker', type: 'mqtt-broker', name: 'Eclipse Mosquitto', broker: '127.0.0.1', port: String(Number(process.env.MQTT_PORT || 1883)),
      clientid: '', autoConnect: true, usetls: false, protocolVersion: 4, keepalive: '60', cleansession: true },
    ...sourceNodes.map(([topic, id, name], index) => ({ id, type: 'mqtt in', z: 'viet',
      name, topic, qos: topic === ENV_TOPIC ? '0' : '1', datatype: 'json',
      broker: 'cb1_broker', inputs: 0, x: 280, y: 200 + index * 55, wires: [['nc1_route']] })),
    { id: 'nc1_route', type: 'function', z: 'viet', name: 'NC1 · Kiểm tra dữ liệu và thêm giờ nhận',
      func: read('nc1/route.js'), outputs: 2, x: 610, y: 285, wires: [['cb1_to_state', 'nc3_sample'], ['nc1_write']] },
    { id: 'cb1_to_state', type: 'link out', z: 'viet', name: 'Cập nhật số đo trên Tổng quan',
      mode: 'link', links: ['sim_in'], x: 875, y: 200, wires: [] },
    { id: 'nc3_sample', type: 'function', z: 'viet', name: 'NC3 · Cảnh báo nhiệt độ qua Gmail',
      func: read('nc3/sample.js'), outputs: 0, x: 930, y: 255, wires: [] },
    { id: 'nc1_flush', type: 'inject', z: 'viet', name: 'NC1 · Thử ghi lại mỗi 5 giây',
      props: [{ p: 'topic', vt: 'str' }], repeat: '5', once: true, onceDelay: '0.5', topic: 'nc1/flush',
      x: 600, y: 465, wires: [['nc1_write']] },
    { id: 'nc1_write', type: 'function', z: 'viet', name: 'NC1 · Lưu lịch sử MongoDB',
      func: read('nc1/write.js'), outputs: 1, x: 920, y: 325, wires: [['nc1_debug', 'cb1_to_state']] },
    { id: 'nc1_debug', type: 'debug', z: 'viet', name: 'NC1 · Trạng thái lưu', active: false,
      tosidebar: true, console: false, complete: 'payload', targetType: 'msg', x: 1150, y: 325, wires: [] },
    { id: 'nc2_request', type: 'http in', z: 'viet', name: 'NC2 · Yêu cầu lịch sử', url: '/api/nc2/history',
      method: 'get', upload: false, x: 280, y: 560, wires: [['nc2_query']] },
    { id: 'nc2_query', type: 'function', z: 'viet', name: 'NC2 · Truy vấn MongoDB theo ngày',
      func: read('nc2/request.js'), outputs: 1, x: 605, y: 560, wires: [['nc2_response']] },
    { id: 'nc2_response', type: 'http response', z: 'viet', name: 'NC2 · Trả số đo cho biểu đồ',
      x: 930, y: 560, wires: [] },
    { id: 'nc5_login_page', type: 'http in', z: 'duc', name: 'NC5 · Trang đăng nhập', url: '/dang-nhap',
      method: 'get', upload: false, x: 215, y: 250, wires: [['nc5_login_template']] },
    { id: 'nc5_login_template', type: 'template', z: 'duc', name: 'Biểu mẫu đăng nhập và đăng ký',
      field: 'payload', fieldType: 'msg', format: 'html', syntax: 'plain',
      template: read('auth/login.html'), output: 'str', x: 495, y: 250, wires: [['nc5_login_response']] },
    { id: 'nc5_login_response', type: 'http response', z: 'duc', name: 'Trả trang tài khoản',
      x: 755, y: 250, wires: [] },
    { id: 'light_usb', type: 'http in', z: 'tri', name: 'ESP32 · GPIO34', method: 'post',
      url: '/sensing/light', upload: false, x: 135, y: 320, wires: [['light_validate']] },
    { id: 'light_validate', type: 'function', z: 'tri', name: 'Validate ADC', outputs: 2,
      func: read('light-input.js'), x: 350, y: 320, wires: [['light_out'], ['light_response']] },
    { id: 'light_response', type: 'http response', z: 'tri', name: 'USB ACK',
      x: 565, y: 375, wires: [] },
    { id: 'light_out', type: 'link out', z: 'tri', name: 'Light ADC', mode: 'link',
      links: ['sim_in'], x: 560, y: 300, wires: [] },
    { id: 'tick', type: 'inject', z: 'shared', name: 'Kiểm tra kết nối và lệnh chờ', props: [{ p: 'topic', vt: 'str' }],
      repeat: '2', once: true, onceDelay: '0.5', topic: 'tick', x: 150, y: 255, wires: [['sim']] },
    { id: 'sim_in', type: 'link in', z: 'shared', name: 'Nhận thao tác và số đo',
      links: ['cb1_to_state', 'light_out'], x: 205, y: 305, wires: [['sim']] },
    { id: 'sim', type: 'function', z: 'shared', name: 'Trạng thái dashboard',
      func: read('classroom.js'), outputs: 2, initialize: '', finalize: '',
      x: 440, y: 270, wires: [['sim_out'], ['classroom_mqtt_out']] },
    { id: 'classroom_mqtt_out', type: 'mqtt out', z: 'shared', name: 'Gửi lệnh đến ESP32',
      broker: 'cb1_broker', topic: '', qos: '1', retain: 'false',
      x: 685, y: 335, wires: [] },
    { id: 'sim_out', type: 'link out', z: 'shared', name: 'Cập nhật các trang', mode: 'link',
      links: owners.map(([id]) => 'updates_' + id), x: 655, y: 270, wires: [] }
  );
  return nodes;
};
