import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { generateverificationToken } from '../utils/email.js';

const originalJwtSecret = process.env.JWT_SECRET;

afterEach(() => {
  if (originalJwtSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = originalJwtSecret;
  }
});

test('reports missing JWT_SECRET with configuration guidance', () => {
  delete process.env.JWT_SECRET;

  assert.throws(
    () => generateverificationToken('user@example.com'),
    /JWT_SECRET is not configured.*src\/\.env/
  );
});

test('signs verification tokens with the configured JWT_SECRET', () => {
  process.env.JWT_SECRET = 'test-secret';

  const token = generateverificationToken('user@example.com');
  const decoded = jwt.verify(token, process.env.JWT_SECRET);

  assert.equal(decoded.email, 'user@example.com');
});
