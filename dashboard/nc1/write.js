const archive = global.get('nc1Archive');
try {
  if (msg.topic !== 'nc1/flush') await archive.enqueue(msg.payload);
  const status = await archive.flush();
  const states = {
    'invalid-config': 'Cấu hình MongoDB sai',
    access: 'MongoDB từ chối quyền ghi',
    'write-failed': 'Ghi MongoDB lỗi'
  };
  const problem = states[status.databaseError];
  if (problem) {
    node.status({ fill: 'red', shape: 'ring', text: problem + ' · ' + status.pending + ' mẫu chờ' });
  } else if (!status.enabled) {
    node.status({ fill: 'grey', shape: 'ring', text: 'Chưa cấu hình MongoDB' });
  } else if (status.invalidFiles) {
    node.status({ fill: 'yellow', shape: 'ring', text: status.invalidFiles + ' tệp hàng đợi lỗi' });
  } else {
    node.status({ fill: 'green', shape: 'dot', text: 'Đã lưu phiên này: ' + status.saved + ' · chờ: ' + status.pending });
  }
  return { topic: 'nc1/status', payload: status };
} catch (error) {
  const reason = error.message === 'queue-full' ? 'Hàng đợi đã đầy' : 'Không ghi/đọc được hàng đợi cục bộ';
  node.status({ fill: 'red', shape: 'ring', text: reason });
  node.error('NC1: ' + reason);
  return { topic: 'nc1/status', payload: { queueError: reason } };
}
