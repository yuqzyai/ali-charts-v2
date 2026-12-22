import test from 'node:test';
import assert from 'node:assert/strict';
import { instOf, biasTag, cvdTag, bookTag, tagText, CVD15_TH, BOOK1_TH15, BOOK1_TH1H, BOOK1_CENTER } from '../src/app/ali/backtest-tags.ts';

test('tags are per instrument: BTC and gold each only for what passed on their own data', () => {
  assert.equal(instOf('BTCUSDT'), 'BTC'); assert.equal(instOf('XAUUSDT'), 'XAU'); assert.equal(instOf('ETHUSDT'), null);
  assert.equal(biasTag('BTC', '15m', 4), null, 'the bias tag did not pass on BTC');
  assert.equal(biasTag(null, '15m', 4), null);
  assert.equal(cvdTag('XAU', 0.9), null, 'the taker-flow tag did not pass on gold');
  assert.equal(bookTag('XAU', 2), null);
  assert.equal(biasTag('XAU', '1h', 5), null, 'nothing passed at 1h and above');
});

test('gold\'s strong 5m/15m leans read against the lean, with the stronger threshold\'s rate', () => {
  const a = biasTag('XAU', '15m', 3.2)!, b = biasTag('XAU', '15m', -2.1)!, c = biasTag('XAU', '5m', 1.6)!;
  assert.equal(a.dir, -1); assert.ok(a.hit > 0.6 && a.lo > 0.5);
  assert.equal(b.dir, 1); assert.equal(b.horizon, '15m bar');
  assert.equal(c.dir, -1); assert.equal(biasTag('XAU', '5m', 1.2), null);
  assert.equal(tagText(b), '↑ 54 % (backtest)');
});

test('BTC: an extreme 15m taker burst fades; a heavy side of the ±1 % book leans the move its way', () => {
  assert.equal(cvdTag('BTC', CVD15_TH * 0.9), null);
  assert.equal(cvdTag('BTC', CVD15_TH + 0.01)!.dir, -1);
  assert.equal(cvdTag('BTC', -CVD15_TH - 0.01)!.dir, 1);
  assert.equal(bookTag('BTC', BOOK1_CENTER + BOOK1_TH1H * 0.5), null);
  assert.equal(bookTag('BTC', BOOK1_CENTER + BOOK1_TH1H + 0.01)!.horizon, 'hour');
  const s = bookTag('BTC', BOOK1_CENTER - BOOK1_TH15 - 0.01)!; assert.equal(s.dir, -1); assert.equal(s.horizon, '15m');
});

test('every shipped tag\'s CI excludes a coin flip', () => {
  for (const t of [biasTag('XAU', '15m', 3), biasTag('XAU', '15m', 2), biasTag('XAU', '5m', 1.5), cvdTag('BTC', 0.5), bookTag('BTC', 1), bookTag('BTC', 0.3)]) {
    assert.ok(t && t.lo > 0.5 && t.hit < t.hi && t.coverage > 0 && t.coverage < 1, JSON.stringify(t));
  }
});
