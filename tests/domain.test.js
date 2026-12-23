import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeDomain,
  originPatternForDomain,
  safeDomain,
  siteUrlForDomain,
} from '../lib/domain.js';

test('normalizeDomain extrae el dominio de URLs y lo pasa a minúsculas', () => {
  assert.equal(normalizeDomain('https://www.YouTube.com/watch?v=abc'), 'youtube.com');
  assert.equal(normalizeDomain('http://www.example.co.uk:8080/ruta?x=1'), 'example.co.uk');
  assert.equal(normalizeDomain('  youtube.com  '), 'youtube.com');
  assert.equal(normalizeDomain('m.youtube.com/something'), 'm.youtube.com');
  assert.equal(normalizeDomain('www.youtube.com.'), 'youtube.com');
  assert.equal(normalizeDomain('https://www2.example.com/'), 'www2.example.com');
});

test('normalizeDomain acepta dominios internacionales y los convierte a punycode', () => {
  assert.equal(normalizeDomain('https://español.com/algo'), 'xn--espaol-zwa.com');
});

test('normalizeDomain rechaza entradas que no son dominios válidos', () => {
  const invalid = [
    '',
    '   ',
    'localhost',
    '127.0.0.1',
    'http://192.168.1.10/admin',
    'http://[::1]/',
    'javascript:alert(1)',
    'ftp://example.com',
    'foo bar.com',
    'http://usuario:clave@example.com',
    '*.youtube.com',
    '-mal.com',
    'mal-.com',
    'a..b.com',
    '.example.com',
    'example.com:puerto',
    null,
    42,
  ];

  for (const value of invalid) {
    assert.throws(() => normalizeDomain(value), Error, `debería rechazar: ${String(value)}`);
  }
});

test('originPatternForDomain cubre http, https y subdominios', () => {
  assert.equal(originPatternForDomain('youtube.com'), '*://*.youtube.com/*');
  assert.equal(originPatternForDomain('example.co.uk'), '*://*.example.co.uk/*');
});

test('safeDomain solo acepta dominios ya normalizados', () => {
  assert.equal(safeDomain('youtube.com'), 'youtube.com');
  assert.equal(safeDomain('m.youtube.com'), 'm.youtube.com');
  assert.equal(safeDomain('www.youtube.com'), null);
  assert.equal(safeDomain('https://youtube.com'), null);
  assert.equal(safeDomain('youtube.com/../otro'), null);
  assert.equal(safeDomain(''), null);
  assert.equal(safeDomain(null), null);
});

test('siteUrlForDomain construye una URL https segura', () => {
  assert.equal(siteUrlForDomain('youtube.com'), 'https://youtube.com/');
  assert.throws(() => siteUrlForDomain('no es un dominio'));
});
