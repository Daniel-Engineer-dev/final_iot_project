const result = await global.get('nc2History')(msg.req.query);
msg.statusCode = result.statusCode;
msg.payload = result.payload;
msg.headers = { 'Cache-Control': 'no-store' };
return msg;
