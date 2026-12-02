import test from 'node:test';
import assert from 'node:assert/strict';
import {collectorCatalog} from './collector-imports.js';
import {readCatalog,catalogIssue} from './catalog.js';
import {fetchOpenPrices} from './open-prices.js';
const pyat={products:[{plu:1,name:'Молоко 900 мл',uom:'шт',is_available:true,prices:{regular:'129.99',discount:null}}]};
test('raw Pyaterochka response preserves rubles without fabricating a collection date',()=>{
 const c=readCatalog(collectorCatalog(pyat,'oi-pyaterochka'));assert.equal(c.items[0].price,129.99);assert.equal(c.items[0].observedAt,null);assert.equal(c.channel,'unknown');assert.ok(catalogIssue(c,'Москва'));
});
test('Perekrestok integer kopecks become rubles exactly once',()=>{
 const raw={content:{items:[{id:2,title:'Товар',priceTag:{price:5199},masterData:{unitName:'шт'},balanceState:'many'}]}};
 const c=readCatalog(collectorCatalog(raw,'oi-perekrestok'));assert.equal(c.items[0].price,51.99);assert.equal(c.items[0].observedAt,null);assert.equal(c.channel,'unknown');
});
test('a collector export requires explicit source, store, delivery address and observed time',()=>{
 const context={store_id:'test-store',channel:'retailer_delivery',city:'Москва',delivery_address:'Москва, тест 1',collected_at:'2026-12-02T09:00:00Z'};
 const wrapped={format:'korzina.collector.export.v1',source:'oi-pyaterochka',context,data:pyat};
 assert.equal(collectorCatalog(wrapped,'oi-pyaterochka').channel,'retailer_delivery');
 assert.equal(collectorCatalog({...wrapped,context:{...context,store_id:''}},'oi-pyaterochka').channel,'unknown');
 assert.equal(collectorCatalog({...wrapped,source:'other'},'oi-pyaterochka').channel,'unknown');
});
test('invalid collector formats fail instead of guessing',()=>{assert.throws(()=>collectorCatalog({products:[]},'oi-perekrestok'));assert.throws(()=>collectorCatalog(pyat,'unknown'));});
test('Open Prices loads only matching Moscow stores and never includes owner or receipt data',async()=>{
 const calls=[];
 const fakeFetch=async url=>{calls.push(url);const u=new URL(url);return {ok:true,json:async()=>u.pathname.endsWith('/locations')?{pages:1,items:[{id:7,osm_address_city:'Москва',osm_name:'Перекрёсток'},{id:8,osm_address_city:'Казань',osm_name:'Магнит'},{id:9,osm_address_city:null,osm_name:'Самокат'}]}:{pages:1,items:[{id:1,currency:'RUB',price:99.99,product_name:'Чай',product_code:'123',date:'2025-09-28',owner:'private-user',proof:{secret:'receipt'}},{id:2,currency:'USD',price:10}]}};};
 const result=await fetchOpenPrices(fakeFetch);
 assert.equal(result.stats.locations,1);assert.equal(result.stats.observations,1);assert.ok(calls[1].includes('location_id=7'));
 assert.equal(result.data.channel,'retail_observation');assert.equal(result.data.products[0].observed_at,'2025-09-28');
 assert.ok(!JSON.stringify(result).includes('private-user'));assert.ok(!JSON.stringify(result).includes('receipt'));
 const c=readCatalog(result.data);assert.ok(catalogIssue(c,'Москва'));assert.equal(c.items[0].locationName,'Перекрёсток');
});
test('Open Prices request failure is surfaced, not returned as an empty successful dataset',async()=>{
 await assert.rejects(fetchOpenPrices(async()=>({ok:false,status:403})),/HTTP 403/);
});
