'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scryptSync, randomBytes } = require('node:crypto');
const { authenticate, permits, verifyPassword } = require('../dashboard/auth.cjs');

const salt = randomBytes(16);
const password = 'mot-mat-khau-thu-nghiem';
const key = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const hash = `scrypt$16384$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
const user = { _id: 'abc', username: 'viewer_test', passwordHash: hash, role: 'viewer', enabled: true };
const collection = record => ({ findOne: async query => record?.username === query.username ? record : null });

test('authenticates valid password without returning hash', async () => {
  assert.deepEqual(await authenticate(collection(user), 'viewer_test', password), { id: 'abc', username: 'viewer_test', role: 'viewer' });
});
test('rejects wrong password, unknown user, disabled user and unexpected role', async () => {
  assert.equal(await authenticate(collection(user), 'viewer_test', 'wrong'), null);
  assert.equal(await authenticate(collection(user), 'nobody', password), null);
  assert.equal(await authenticate(collection({ ...user, enabled: false }), 'viewer_test', password), null);
  assert.equal(await authenticate(collection({ ...user, role: 'admin' }), 'viewer_test', password), null);
  assert.equal(await verifyPassword(password, 'scrypt$1$2'), false);
});
test('only operators can control, and unknown permissions are denied', () => {
  assert.equal(permits('viewer', 'read'), true);
  assert.equal(permits('viewer', 'control'), false);
  assert.equal(permits('operator', 'control'), true);
  assert.equal(permits('guest', 'read'), false);
  assert.equal(permits('operator', 'other'), false);
});
