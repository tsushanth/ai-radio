import test from 'node:test';
import assert from 'node:assert/strict';
import { clientIp, normalizeIp, rateLimitKey } from './clientIp';

const req = (ip: string | undefined, headers: Record<string, string> = {}) => ({ ip, headers }) as never;

test('on Fly the address is Fly-Client-IP, whatever X-Forwarded-For or req.ip say', () => {
  const env = { FLY_APP_NAME: 'ai-radio-backend' };
  // a caller who sends their own X-Forwarded-For cannot choose the address: the Fly header is set by the proxy
  assert.equal(clientIp(req('198.51.100.9', { 'fly-client-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }), env), '203.0.113.7');
  assert.equal(clientIp(req('10.0.0.1', { 'fly-client-ip': '203.0.113.7' }), env), '203.0.113.7');
});

test('off Fly (tests, local) the header is ignored: it is only trusted where the proxy sets it', () => {
  assert.equal(clientIp(req('198.51.100.9', { 'fly-client-ip': '203.0.113.7' }), {}), '198.51.100.9');
});

test('on Fly without the header the address falls back to req.ip', () => {
  assert.equal(clientIp(req('198.51.100.9'), { FLY_APP_NAME: 'x' }), '198.51.100.9');
  assert.equal(clientIp(req(undefined), {}), 'unknown');
});

test('IPv6 callers are counted per /64 and IPv4-mapped addresses as IPv4', () => {
  assert.equal(normalizeIp('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(normalizeIp('2001:db8:1:2::1'), normalizeIp('2001:db8:1:2:ffff::9'));
  assert.notEqual(normalizeIp('2001:db8:1:2::1'), normalizeIp('2001:db8:1:3::1'));
  assert.equal(normalizeIp('::ffff:203.0.113.9'), '203.0.113.9');
});

test('the rate limiters use the same address rules', () => {
  const was = process.env.FLY_APP_NAME;
  process.env.FLY_APP_NAME = 'ai-radio-backend';
  try {
    assert.equal(rateLimitKey(req('10.1.1.1', { 'fly-client-ip': '203.0.113.50' })), '203.0.113.50');
  } finally {
    if (was === undefined) delete process.env.FLY_APP_NAME; else process.env.FLY_APP_NAME = was;
  }
});
