import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import nodemailer from 'nodemailer';
import bcrypt from 'bcrypt';
import User from '../models/user.model.js';
import { login, resendVerificationEmail } from '../controllers/auth.controller.js';

const originalEnvironment = {
  EMAIL: process.env.EMAIL,
  PASSWORD: process.env.PASSWORD,
  JWT_SECRET: process.env.JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN,
};

afterEach(() => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('resends a fresh verification link for an unverified account', async (t) => {
  process.env.EMAIL = 'sender@example.com';
  process.env.PASSWORD = 'email-password';
  process.env.JWT_SECRET = 'test-jwt-secret';

  const user = {
    email: 'person@example.com',
    username: 'Person',
    isVerified: false,
    verificationEmailSentAt: new Date(Date.now() - 61_000),
    verificationToken: 'expired-token',
  };
  let update;
  t.mock.method(User, 'findOneAndUpdate', async (_query, changes) => {
    update = changes;
    return user;
  });

  let sentMessage;
  t.mock.method(nodemailer, 'createTransport', () => ({
    sendMail: async (message) => {
      sentMessage = message;
    },
  }));

  const response = createResponse();
  await resendVerificationEmail({ body: { email: user.email } }, response);

  assert.equal(response.statusCode, 200);
  assert.notEqual(update.$set.verificationToken, 'expired-token');
  assert.equal(jwt.verify(update.$set.verificationToken, process.env.JWT_SECRET).email, user.email);
  assert.equal(sentMessage.to, user.email);
  assert.ok(update.$set.verificationEmailSentAt.getTime() >= Date.now() - 1000);
});

test('does not send another verification email during the resend cooldown', async (t) => {
  process.env.EMAIL = 'sender@example.com';
  process.env.PASSWORD = 'email-password';

  const findOneAndUpdate = t.mock.method(User, 'findOneAndUpdate', async () => null);
  const createTransport = t.mock.method(nodemailer, 'createTransport', () => {
    assert.fail('Email should not be sent during the cooldown');
  });

  const response = createResponse();
  await resendVerificationEmail({ body: { email: 'person@example.com' } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(findOneAndUpdate.mock.callCount(), 1);
  assert.equal(createTransport.mock.callCount(), 0);
});

test('returns the same response for unknown and already verified accounts', async (t) => {
  const findOneAndUpdate = t.mock.method(User, 'findOneAndUpdate', async () => null);
  const createTransport = t.mock.method(nodemailer, 'createTransport', () => {
    assert.fail('No verification email should be sent');
  });
  const responses = [];

  for (const email of ['unknown@example.com', 'verified@example.com']) {
    const response = createResponse();
    await resendVerificationEmail({ body: { email } }, response);
    responses.push(response);
  }

  assert.equal(responses[0].statusCode, 200);
  assert.equal(responses[1].statusCode, 200);
  assert.equal(responses[0].body.message, responses[1].body.message);
  assert.match(responses[0].body.message, /If an unverified account exists/);
  assert.equal(findOneAndUpdate.mock.callCount(), 2);
  assert.equal(createTransport.mock.callCount(), 0);
});

test('issues login tokens with the configured 24-hour expiry', async (t) => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.JWT_EXPIRES_IN = '24h';

  const user = {
    _id: 'user-id',
    email: 'person@example.com',
    password: 'hashed-password',
    isVerified: true,
  };
  t.mock.method(User, 'findOne', async () => user);
  t.mock.method(bcrypt, 'compare', async () => true);

  const response = createResponse();
  await login({ body: { email: user.email, password: 'password' } }, response);

  assert.equal(response.statusCode, 200);
  const decoded = jwt.verify(response.body.token, process.env.JWT_SECRET);
  assert.equal(decoded.exp - decoded.iat, 24 * 60 * 60);
});
