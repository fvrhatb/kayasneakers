const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config');

const env = {NODE_ENV:'production', SITE_URL:'https://kaya.example', DB_HOST:'db.example', DB_NAME:'store', DB_USER:'app', DB_PASSWORD:'local-test-only', MEDIA_DIR:require('node:os').tmpdir()};

test('remote MySQL always verifies its TLS peer and uses a bounded pool', () => {
  const { db } = loadConfig(env);
  assert.equal(db.ssl.rejectUnauthorized, true);
  assert.equal(db.ssl.verifyIdentity, true);
  assert.ok(db.connectionLimit <= 5);
  assert.throws(() => loadConfig({...env, DB_TLS:'off'}), /DB_TLS/);
});

test('local development can use a loopback database without TLS', () => {
  const config = loadConfig({...env, NODE_ENV:'development', DB_HOST:'127.0.0.1', DB_TLS:'off'});
  assert.equal(config.db.ssl, undefined);
});

test('Redis can be configured independently of the MySQL connection', () => {
  assert.equal(loadConfig(env).catalogRedisUrl,undefined);
  const url='rediss://redis.example:6379/0';
  assert.equal(loadConfig({...env,REDIS_URL:url}).catalogRedisUrl,url);
  assert.equal(loadConfig({...env,REDIS_URL:'  '}).catalogRedisUrl,undefined);
});

test('startup rejects missing credentials and unsafe canonical URLs', () => {
  for (const key of ['DB_NAME','DB_HOST','DB_USER','DB_PASSWORD','SITE_URL','MEDIA_DIR']) {
    assert.throws(() => loadConfig({...env,[key]:''}), new RegExp(key));
  }
  for (const value of ['http://kaya.example','https://user@kaya.example','https://kaya.example/store']) {
    assert.throws(() => loadConfig({...env,SITE_URL:value}), /SITE_URL/);
  }
});
