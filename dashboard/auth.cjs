'use strict';

// Accounts created by scripts/create-test-users.cjs use this exact scrypt format.
const { scrypt: scryptCallback, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(scryptCallback);
const ROLES = new Set(['viewer', 'operator']);
const MAX_PASSWORD_BYTES = 1024;

async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES || typeof encoded !== 'string') return false;
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== '16384' || parts[2] !== '8' || parts[3] !== '1') return false;
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (salt.length !== 16 || expected.length !== 64 || salt.toString('base64') !== parts[4] || expected.toString('base64') !== parts[5]) return false;
  const actual = await scrypt(password, salt, expected.length, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(actual, expected);
}

async function authenticate(users, username, password) {
  if (typeof username !== 'string' || !/^[a-z0-9_]{3,64}$/.test(username) || typeof password !== 'string') return null;
  const user = await users.findOne({ username }, { projection: { username: 1, passwordHash: 1, role: 1, enabled: 1 } });
  if (!user || user.enabled !== true || !ROLES.has(user.role) || !await verifyPassword(password, user.passwordHash)) return null;
  // Never return a password hash or other database fields to the browser.
  return { id: String(user._id), username: user.username, role: user.role };
}

function permits(role, permission) {
  if (permission === 'read') return ROLES.has(role);
  if (permission === 'control') return role === 'operator';
  return false;
}

module.exports = {
  authenticate, permits, verifyPassword,
  cryptoForFunction: { scrypt, timingSafeEqual }
};
