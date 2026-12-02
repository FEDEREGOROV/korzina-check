import test from 'node:test';
import assert from 'node:assert/strict';
import {compareAllStores,compareStore,catalogKey} from './multi-store.js';
const now=Date.parse('2026-12-02T10:00:00Z');
const row={id:'a',name:'Молоко Марка 3,2% 900 мл',size:'',qty:2,unit:'шт',bank:120};
function source(store,products,overrides={}){return {testAddress:'Москва, Тестовая улица, 1',data:{format:'korzina.catalog.v1',provider:'API '+store,currency:'RUB',city:'Москва',channel:'retailer_delivery',delivery_address:'Москва, Тестовая улица, 1',collected_at:new Date(now).toISOString(),products:products.map(p=>({id:'sku',store,name:row.name,price:100,price_basis:'pack',available:true,...p})),...overrides}};}
test('one bank basket compares against all four stores without creating four bank baskets',()=>{
 const ids=['samokat','magnit','perekrestok','pyaterochka'];
 const results=Object.fromEntries(ids.map((id,i)=>[id,source(id,[{price:100+i}])]));
 const result=compareAllStores([row],results,{},now);
 assert.deepEqual(ids.map(id=>result.totals[id].goods),[200,202,204,206]);
 assert.ok(ids.every(id=>result.totals[id].complete));assert.equal(row.bank,120);
});
test('absent catalogs remain absent and reference prices never produce a complete basket',()=>{
 const result=compareAllStores([row],{magnit:source('magnit',[],{channel:'store_delivery_reference',products:[{id:'one',store:'magnit',name:row.name,price:100,price_basis:'pack',available:true}]})},{},now);
 assert.equal(result.rows[0].stores.magnit.state,'reference');assert.equal(result.totals.magnit.goods,null);
 assert.equal(result.totals.magnit.referenceSubtotal,200);assert.equal(result.rows[0].stores.samokat.state,'no_catalog');
 assert.equal(result.totals.samokat.goods,null);
});
test('a different brand or package stays a candidate and is never silently included',()=>{
 const result=compareStore(row,source('magnit',[{name:'Молоко Другая 3,2% 1 л'}]),null,now);
 assert.equal(result.state,'not_found');assert.equal(result.item,null);
 const chosen={catalogKey:catalogKey(source('magnit',[])),productId:'sku'};
 assert.equal(compareStore(row,source('magnit',[{name:'Молоко Другая 3,2% 1 л'}]),chosen,now).item,null);
});
test('OCR gram residue and mixed script preposition preserve exact product identity',()=>{
 const olive={...row,name:'Оливки Марка без косточки, 300r'};
 assert.equal(compareStore(olive,source('magnit',[{name:'Оливки без косточки Марка 300г'}]),null,now).method,'exact');
 const chocolate={...row,name:'Шоколад Марка Клубника co сливками молочный 80г'};
 assert.equal(compareStore(chocolate,source('magnit',[{name:'Шоколад молочный Клубника со сливками Марка 80г'}]),null,now).method,'exact');
});
test('same-weight pumpkin seeds are not suggested for chia and dumplings are not burgers',()=>{
 assert.equal(compareStore({...row,name:'Семена чиа Марка 100г'},source('magnit',[{name:'Семена тыквы Марка 100г'}]),null,now).state,'not_found');
 assert.equal(compareStore({...row,name:'Бургер Марка из говядины 200г'},source('magnit',[{name:'Пельмени Марка из говядины 200г'}]),null,now).state,'not_found');
});
test('egg grade OCR and reordered words match only the same grade and pack',()=>{
 const egg={...row,name:'Яйцо куриное Марка столовое СО 10 шт.',qty:1};
 const match=compareStore(egg,source('magnit',[{name:'Яйцо куриное С0 столовое Марка 10шт'}]),null,now);
 assert.equal(match.method,'exact');
 assert.notEqual(compareStore(egg,source('magnit',[{name:'Яйцо куриное С1 столовое Марка 10шт'}]),null,now).state,'matched');
});
test('stale, unavailable or ambiguous prices cannot become a full comparison',()=>{
 for(const products of [[{observed_at:'2025-01-01'}],[{available:false}],[{}, {id:'other',price:101}]]){
  const r=compareAllStores([row],{magnit:source('magnit',products)},{},now);assert.equal(r.totals.magnit.complete,false);assert.equal(r.totals.magnit.goods,null);
 }
});
test('an address-ready provider example cannot produce a real four-store total',()=>{
 const example={...source('magnit',[{}]),example:true};
 const r=compareAllStores([row],{magnit:example},{},now);
 assert.equal(r.totals.magnit.complete,false);assert.equal(r.totals.magnit.goods,null);
 assert.equal(r.rows[0].stores.magnit.state,'reference');
});
test('explicit retailer pack fields match packaging omitted from the title',()=>{
 const egg={...row,name:'Яйцо куриное Окское столовое СО 10 шт.',qty:1};
 const result=source('pyaterochka',[{name:'Яйцо куриное Окское столовое СО',pack_value:10,pack_unit:'шт'}]);
 assert.equal(compareStore(egg,result,null,now).state,'matched');
 result.data.products[0].pack_value=6;
 const otherPack=compareStore(egg,result,null,now);
 assert.equal(otherPack.state,'different_pack');assert.equal(otherPack.item,null);
 assert.equal(compareAllStores([egg],{pyaterochka:result},{},now).totals.pyaterochka.goods,null);
});
test('uncertain quantity promotion remains visible without producing a basket total',()=>{
 const result=source('pyaterochka',[{price_condition:'unconfirmed',price_note:'От 2 шт: проверьте условия.'}]);
 const compared=compareAllStores([row],{pyaterochka:result},{},now);
 assert.equal(compared.rows[0].stores.pyaterochka.state,'invalid');
 assert.equal(compared.rows[0].stores.pyaterochka.item.price,100);
 assert.equal(compared.totals.pyaterochka.goods,null);
});
