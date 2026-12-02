import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,nextImportChannel,demoBasket,emptyBasket,parseBasketText,parseNumber,validStoredBasket,csvCell} from './core.js';
test('one screenshot fills one side and directs the next import to the missing channel',()=>{
  const b=emptyBasket();assert.equal(nextImportChannel(b),'bank');
  b.rows=[{id:'one',name:'Молоко 900 мл',qty:1,bank:129,direct:null,eligible:true}];
  const c=calculate(b);assert.deepEqual(c.coverage,{total:1,bank:1,direct:0,matched:0});
  assert.equal(c.ready,false);assert.equal(nextImportChannel(b),'direct');
  b.rows[0].direct=119;assert.equal(calculate(b).coverage.matched,1);
  b.verified=true;b.feesVerified=true;assert.equal(calculate(b).ready,true);
});
test('whole basket accounts for prices, service, delivery and future cashback',()=>{
  const c=calculate(demoBasket());assert.equal(c.bank.goods,864);assert.equal(c.direct.goods,784);assert.equal(c.bank.pay,893);assert.equal(c.direct.pay,833);assert.equal(c.bank.cashback,86.4);assert.equal(c.bank.net,806.6);assert.equal(c.saving,26.4);assert.equal(c.ready,true);
});
test('a remaining cashback cap can reverse the result',()=>{const b=demoBasket();b.bank.cap=10;const c=calculate(b);assert.equal(c.bank.cashback,10);assert.equal(c.saving,-50);assert.equal(c.capBlocks,true);});
test('an explicit cashback overrides percentage and cap',()=>{const b=demoBasket();b.bank.exact=30;b.bank.cap=10;assert.equal(calculate(b).bank.cashback,30);});
test('explicit cashback never exceeds the amount paid',()=>{const b=demoBasket();b.bank.exact=9999;assert.equal(calculate(b).bank.cashback,893);});
test('missing prices, unchecked data or minimum order prevent recommendations',()=>{
  const b=demoBasket();b.rows[0].direct=null;assert.equal(calculate(b).ready,false);b.rows[0].direct=119;b.verified=false;assert.equal(calculate(b).ready,false);b.verified=true;b.feesVerified=false;assert.equal(calculate(b).ready,false);b.feesVerified=true;b.direct.minimum=1000;assert.equal(calculate(b).ready,false);assert.equal(calculate(emptyBasket()).ready,false);
});
test('discount is applied once and before percentage cashback',()=>{const b=demoBasket();b.bank.discount=100;const c=calculate(b);assert.equal(c.bank.base,764);assert.equal(c.bank.pay,793);assert.equal(c.bank.cashback,76.4);assert.equal(c.bank.net,716.6);});
test('discount exceeding goods is rejected',()=>{const b=demoBasket();b.bank.discount=1000;assert.equal(calculate(b).ready,false);});
test('a direct-store cashback changes the winner',()=>{const b=demoBasket();b.direct.exact=100;assert.equal(calculate(b).saving,-73.6);});
test('decimal quantities and Russian prices parse',()=>{assert.equal(parseNumber('1 234,50 ₽'),1234.5);assert.equal(parseNumber(''),null);assert.equal(parseNumber('12oops'),null);assert.equal(parseNumber('Infinity'),null);});
test('text import preserves packaging and excludes delivery totals',()=>{
  const rows=parseBasketText('Молоко 3,2%\n900 мл\n129 ₽\nЯйца С1 10 шт; 179; 2\nДоставка 49 ₽\nИтого 536 ₽').rows;assert.equal(rows.length,2);assert.equal(rows[0].name,'Молоко 3,2% 900 мл');assert.equal(rows[0].price,129);assert.equal(rows[1].qty,2);
});
test('ambiguous two-price OCR lines require review',()=>{const rows=parseBasketText('Молоко 900 мл 129 ₽ 159 ₽').rows;assert.equal(rows.length,1);assert.equal(rows[0].ambiguous,true);});
test('phone OCR can confuse the ruble sign without losing packaging',()=>{const rows=parseBasketText('Т-Банк\nКорзина\nМолоко 3,2%\n900 мл\n129 п\nЯйца куриные C1\n10 шт\n179 O\nДоставка 0\nИтого 308 |)').rows;assert.equal(rows.length,2);assert.equal(rows[0].price,129);assert.equal(rows[1].name,'Яйца куриные C1 10 шт');assert.equal(rows[1].price,179);assert.equal(rows[1].ambiguous,true);});
test('OCR currency residue zero is separate from the amount',()=>{const rows=parseBasketText('Молоко 900 мл\n119 0\nЯйца С1 10 шт\n159 O').rows;assert.equal(rows.length,2);assert.equal(rows[0].price,119);assert.equal(rows[1].price,159);assert.equal(rows[1].name,'Яйца С1 10 шт');});
test('stored state validates shape and numeric bounds',()=>{assert.equal(validStoredBasket(demoBasket()),true);const b=demoBasket();b.bank.rate=101;assert.equal(validStoredBasket(b),false);});
test('CSV export escapes formulas and quote characters',()=>{assert.equal(csvCell('=2+2'),'"\'=2+2"');assert.equal(csvCell('Молоко "А"'),'"Молоко ""А"""');});
