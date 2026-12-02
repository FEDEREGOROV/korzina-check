import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {readCatalog,catalogIssue,catalogMatchStatus,priceIssue,applyCatalogPrices,safeLink} from './catalog.js';
import {calculate,demoBasket} from './core.js';
const now=Date.parse('2026-12-02T10:00:00Z');
const address='Москва, Нагатинская улица, 1'; // Synthetic test context, not a user-selected address.
const product={id:'a',store:'pyaterochka',name:'Молоко 900 мл',price:100,price_basis:'pack',pack_value:900,pack_unit:'ml',available:true};
const feed=(patch={})=>({format:'korzina.catalog.v1',provider:'Тестовый поставщик',city:'Москва',currency:'RUB',channel:'retailer_delivery',delivery_address:address,collected_at:'2026-12-02T09:00:00Z',products:[product],...patch});
const row={id:'r',name:'Молоко',size:'900 мл',qty:1,bank:110,direct:null};
test('real Shopoclick example stays reference-only and names exact store formats',()=>{
 const c=readCatalog(JSON.parse(fs.readFileSync(new URL('./shopoclick-example.json',import.meta.url))));
 assert.equal(c.city,'Новосибирск');assert.equal(c.channel,'unknown');assert.ok(c.items.length>0);
 assert.match(catalogIssue(c,address),/Не подтверждено/);
 assert.throws(()=>applyCatalogPrices([row],{r:c.items[0].id},c,'pyaterochka',address,now));
});
test('even an address-ready sample can never fill prices',()=>{const c=readCatalog(feed(),{example:true});assert.match(catalogIssue(c,address),/пример/);});
test('delivery channel, city and address must all match',()=>{
 for(const change of [{channel:'kuper'},{city:'Казань'},{delivery_address:''}])assert.ok(catalogIssue(readCatalog(feed(change)),address));
 assert.ok(catalogIssue(readCatalog(feed()),'метро Нагатинская'));
 assert.equal(catalogIssue(readCatalog(feed()),address),null);
});
test('matching fresh delivery price fills only direct side with provenance',()=>{
 const c=readCatalog(feed()),r=applyCatalogPrices([row],{r:'a'},c,'pyaterochka',address,now)[0];
 assert.equal(r.direct,100);assert.equal(r.bank,110);assert.equal(r.catalogSource.productId,'a');assert.equal(row.direct,null);
});
test('old, unavailable, ambiguous and wrong price basis observations are blocked',()=>{
 for(const patch of [{observedAt:'2026-11-30'},{available:false},{basis:'kg'},{conflict:true}]){
  const c=readCatalog(feed());Object.assign(c.items[0],patch);assert.ok(priceIssue(c.items[0],row,now));
 }
});
test('900 ml and 1 litre cannot be matched',()=>{const c=readCatalog(feed());c.items[0].packValue=1;c.items[0].packUnit='l';assert.match(priceIssue(c.items[0],row,now),/Фасовки/);});
test('weighted prices require per-kg basis and keep cart quantity',()=>{const c=readCatalog(feed({products:[{...product,price_basis:'kg'}]}));const weighted={...row,unit:'кг',qty:.7};const r=applyCatalogPrices([weighted],{r:'a'},c,'pyaterochka',address,now)[0];assert.equal(r.direct,100);assert.equal(r.qty,.7);});
test('a same-id price conflict is not silently selected',()=>{const c=readCatalog(feed({products:[product,{...product,price:200}]}));assert.equal(c.items[0].conflict,true);assert.throws(()=>applyCatalogPrices([row],{r:'a'},c,'pyaterochka',address,now));});
test('another store cannot supply the selected price',()=>{assert.throws(()=>applyCatalogPrices([row],{r:'a'},readCatalog(feed()),'magnit',address,now));});
test('untrusted URLs cannot become script links',()=>{assert.equal(safeLink('javascript:alert(1)'),null);assert.equal(safeLink('https://user:secret@example.com'),null);});
test('expired catalog provenance cannot produce a ready comparison after reload',()=>{const b=demoBasket();b.rows[0].catalogSource={observedAt:'2020-01-01'};assert.equal(calculate(b).ready,false);});
test('a reference catalog for Perekrestok cannot open matching for Pyaterochka',()=>{
 const c=readCatalog(feed({channel:'retail_observation',products:[{...product,store:'perekrestok'}]}));
 assert.deepEqual(catalogMatchStatus(c,'pyaterochka',now),{allowed:false,code:'no_store_prices',count:0,message:'В загруженном источнике нет ни одной цены выбранного магазина.'});
 assert.equal(catalogMatchStatus(c,'perekrestok',now).code,'reference_only');
});
test('matching needs a current address catalog, not just a nonempty file',()=>{
 assert.equal(catalogMatchStatus(readCatalog(feed()),'pyaterochka',now).allowed,true);
 assert.equal(catalogMatchStatus(readCatalog(feed({delivery_address:''})),'pyaterochka',now).code,'missing_address');
 assert.equal(catalogMatchStatus(readCatalog(feed({collected_at:'2020-01-01'})),'pyaterochka',now).code,'no_fresh_prices');
 assert.equal(catalogMatchStatus(readCatalog(feed(),{example:true}),'pyaterochka',now).allowed,false);
});
