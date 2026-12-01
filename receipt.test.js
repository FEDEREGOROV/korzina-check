import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeReceipts} from './receipt.js';
import {calculate,emptyBasket} from './core.js';
test('overlapping screenshots do not double count identical rows',()=>{
 const a={name:'Молоко 900 мл',qty:1,price:100,lineTotal:100};
 const result=mergeReceipts([{rows:[a],excluded:[],cancelled:false},{rows:[{...a}],excluded:[{name:'Хлеб',reason:'Раскупили'}],cancelled:true}]);
 assert.equal(result.rows.length,1);assert.equal(result.duplicates,1);assert.equal(result.excluded.length,1);assert.equal(result.cancelled,true);
});
test('line totals for quantities and fractional weights remain exact',()=>{
 const b=emptyBasket();b.rows=[{name:'Апельсины',qty:1.078,bank:188.64/1.078,direct:180,eligible:true},{name:'Бургеры',qty:2,bank:359.98/2,direct:170,eligible:true}];
 assert.equal(calculate(b).bank.goods,548.62);
});
