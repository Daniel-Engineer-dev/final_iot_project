if (msg.topic === 'cb1/validated') await global.get('nc3Alerts').observe(msg.payload);
return null;
