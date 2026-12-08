import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLanguage, translate, validateMessageCatalogs } from '../src/messages.mjs';

test('German and English catalogs have key and placeholder parity', () => {
  assert.doesNotThrow(validateMessageCatalogs);
});

test('language priority is CLI then project config then locale', () => {
  assert.equal(resolveLanguage('de', 'en', 'en_US').language, 'de');
  assert.equal(resolveLanguage(null, 'en', 'de_DE').language, 'en');
  assert.equal(resolveLanguage(null, null, 'de_DE').source, 'locale');
  assert.throws(() => resolveLanguage('fr', 'en'), /Unsupported installer language/);
  assert.throws(() => resolveLanguage(null, null, 'it_IT'), /Unsupported installer language/);
  assert.throws(() => resolveLanguage(null, null, 'de:en'), /Ambiguous installer language/);
  assert.equal(resolveLanguage('de', 'invalid', 'fr_FR').language, 'de');
});

test('C/POSIX and unset locales fall back to English', () => {
  for (const locale of ['C', 'POSIX', 'C.UTF-8', 'C.utf8', { LANG: 'C.UTF-8' }, { LC_ALL: 'C', LANG: 'de_DE.UTF-8' }, {}, '', null]) {
    assert.deepEqual(resolveLanguage(null, null, locale), { language: 'en', source: 'locale' }, JSON.stringify(locale));
  }
  assert.equal(resolveLanguage('de', null, 'C.UTF-8').language, 'de');
  assert.equal(resolveLanguage(null, 'de', 'C.UTF-8').language, 'de');
  assert.throws(() => resolveLanguage(null, null, 'Ca_ES.UTF-8'), /Unsupported installer language/);
});

test('single-message fallback is explicit', () => {
  const result = translate('de', 'install_complete', { count: 2 });
  assert.equal(result.language, 'de');
  assert.equal(result.fallback, false);
  assert.match(result.text, /2/);
  assert.throws(() => translate('de', 'does-not-exist'), /missing message for de/);
});
