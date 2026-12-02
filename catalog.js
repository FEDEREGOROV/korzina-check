// Prices supplied by a provider. Unknown sales channels never become delivery prices.
const norm = s => String(s ?? '').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
const chains = new Map([['самокат','samokat'],['магнит','magnit'],['магнит экспресс','magnit'],['перекресток','perekrestok'],['пятерочка','pyaterochka']]);
const ids = new Set(chains.values());
const stamp = value => {const t=Date.parse(value);return Number.isFinite(t)?new Date(t).toISOString():null;};
const positive = n => typeof n==='number' && Number.isFinite(n) && n>0 && n<1000000;
function pack(value,unit){const units={g:['g',1],'г':['g',1],kg:['g',1000],'кг':['g',1000],ml:['ml',1],'мл':['ml',1],l:['ml',1000],'л':['ml',1000],pcs:['pcs',1],'шт':['pcs',1]};const u=units[String(unit).toLowerCase()];return u&&positive(Number(value))?[Number(value)*u[1],u[0]]:null;}
function rowPack(row){const text=String(row.size||row.name).toLowerCase(),m=text.match(/(?:(\d+)\s*[xх×]\s*)?(\d+(?:[.,]\d+)?)\s*(кг|мл|шт|г|л|kg|ml|pcs|g|l)(?=\s|\.|$|[,;)])/i);return m?pack(Number(m[2].replace(',','.'))*Number(m[1]||1),m[3]):null;}
export const safeLink = value => {try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
export function readCatalog(data,{example=false}={}) {
  if(!data || typeof data!=='object' || Array.isArray(data))throw Error('Нужен JSON-каталог поставщика.');
  if(data.currency && data.currency!=='RUB')throw Error('Поддерживаются только цены в рублях.');
  let items=[], provider='',city='',address='',channel='unknown',complete=false,attribution='',attributionURL=null;
  if(data.format==='korzina.catalog.v1') {
    if(!Array.isArray(data.products)||data.products.length>200000)throw Error('Некорректный список товаров.');
    provider=String(data.provider||'Поставщик');city=String(data.city||'');address=String(data.delivery_address||'');
    channel=data.channel==='retailer_delivery'?'retailer_delivery':'unknown';complete=data.complete===true;
    attribution=String(data.attribution||provider);attributionURL=safeLink(data.attribution_url);
    items=data.products.filter(p=>p&&p.id!==undefined&&p.id!==null&&String(p.id)&&ids.has(p.store)&&typeof p.name==='string'&&positive(p.price)).map(p=>({
      id:String(p.id),store:p.store,name:p.name.slice(0,500),price:p.price,packValue:p.pack_value,packUnit:String(p.pack_unit||''),
      basis:['pack','kg'].includes(p.price_basis)?p.price_basis:'unknown',available:p.available===true,
      observedAt:stamp(p.observed_at||data.collected_at),url:safeLink(p.url),ean:String(p.ean||''),
      locationName:String(p.location_name||'').slice(0,250),aggregate:p.aggregate===true,
      priceCondition:p.price_condition==='unconfirmed'?'unconfirmed':null,priceNote:String(p.price_note||'').slice(0,500),
    }));
  } else if(Array.isArray(data.products)&&Array.isArray(data.prices)&&Array.isArray(data.stores)) {
    if(data.prices.length>200000||data.products.length>200000)throw Error('Каталог слишком большой.');
    // This is the documented Shopoclick export. It has no confirmed delivery address/channel.
    provider='Шопоклик';city=String(data.city||'');attribution=String(data.attribution||'Цены: Шопоклик');
    attributionURL=safeLink(data.attribution_url)||'https://shopoclick.ru/dannye';
    const products=new Map(data.products.filter(p=>p&&typeof p.name==='string').map(p=>[String(p.id),p]));
    const stores=new Map(data.stores.filter(Boolean).map(s=>[String(s.id),chains.get(norm(s.chain))]));
    items=data.prices.flatMap(r=>{
      if(!r)return [];const p=products.get(String(r.product_id)),store=stores.get(String(r.store_id));
      if(!p||!store||!positive(r.price))return [];
      return [{id:String(r.store_id)+':'+String(p.id),store,name:p.name.slice(0,500),price:r.price,
        packValue:p.pack_value,packUnit:String(p.pack_unit||''),basis:'unknown',available:null,
        observedAt:stamp(r.date),url:safeLink(p.url),ean:''}];
    });
  } else throw Error('Формат выгрузки не распознан. Нужен JSON Шопоклика или согласованный формат адресного каталога.');
  if(!items.length)throw Error('В выгрузке нет цен Самоката, Магнита, Перекрёстка или Пятёрочки.');
  // Keep the most recent observation per identifier. Conflicting same-time prices remain ambiguous.
  const unique=new Map();
  for(const p of items){const key=p.store+':'+p.id,old=unique.get(key);if(!old||Date.parse(p.observedAt)>Date.parse(old.observedAt))unique.set(key,p);else if(old.observedAt===p.observedAt&&old.price!==p.price)old.conflict=true;}
  return {provider:provider.slice(0,150),city:city.slice(0,150),address:address.slice(0,350),channel,complete,
    example,attribution:attribution.slice(0,500),attributionURL,items:[...unique.values()]};
}
export function catalogIssue(catalog,targetAddress,now=Date.now()) {
  if(!catalog)return 'Каталог не подключён.';
  if(catalog.example)return 'Это пример выгрузки. Его цены не используются в расчёте.';
  if(catalog.channel!=='retailer_delivery')return 'Не подтверждено, что это цены собственной доставки магазинов.';
  if(!/москва/i.test(catalog.city))return 'Каталог должен быть для Москвы.';
  if(!catalog.address||norm(catalog.address)!==norm(targetAddress))return 'Укажите точный адрес из выгрузки: улицу и дом. Метки метро недостаточно.';
  return null;
}
export function catalogMatchStatus(catalog,store,now=Date.now()) {
  if(!catalog)return {allowed:false,code:'no_catalog',count:0,message:'Источник цен не подключён.'};
  const items=catalog.items.filter(p=>p.store===store),count=items.length;
  if(!count)return {allowed:false,code:'no_store_prices',count,message:'В загруженном источнике нет ни одной цены выбранного магазина.'};
  if(catalog.example)return {allowed:false,code:'example',count,message:'Это пример выгрузки. Его цены не используются для сравнения корзины.'};
  if(catalog.channel!=='retailer_delivery')return {allowed:false,code:'reference_only',count,message:'Это справочные наблюдения. Источник не подтверждает цены собственной доставки выбранного магазина.'};
  if(!/москва/i.test(catalog.city))return {allowed:false,code:'wrong_city',count,message:'Эта выгрузка для другого города. Нужен каталог доставки по Москве.'};
  if(!catalog.address)return {allowed:false,code:'missing_address',count,message:'Источник не передал адрес доставки. Ввод адреса здесь не загрузит отсутствующие данные магазина.'};
  const fresh=items.some(p=>p.available===true&&!p.conflict&&['pack','kg'].includes(p.basis)&&Number.isFinite(Date.parse(p.observedAt))&&now-Date.parse(p.observedAt)>=-300000&&now-Date.parse(p.observedAt)<=86400000);
  if(!fresh)return {allowed:false,code:'no_fresh_prices',count,message:'Нет доступных цен с подтверждённой единицей и датой не старше 24 часов. Обновите адресный каталог.'};
  return {allowed:true,code:'ready',count,message:'Есть подходящие цены для сопоставления.'};
}
export function priceIssue(item,row,now=Date.now()) {
  if(!item||item.conflict)return 'Цена неоднозначна.';
  if(item.priceCondition==='unconfirmed')return item.priceNote||'Условия акции требуют проверки. Цена не включена в итог.';
  if(item.available!==true)return 'Наличие не подтверждено.';
  const age=now-Date.parse(item.observedAt);
  if(!Number.isFinite(age)||age< -300000||age>24*3600000)return 'Цена старше 24 часов или время получения некорректно.';
  const weighted=row.unit==='кг';
  if(item.basis!==(weighted?'kg':'pack'))return weighted?'Нужна цена за 1 кг.':'Нужна цена за одну упаковку.';
  if(!weighted){const expected=rowPack(row),actual=pack(item.packValue,item.packUnit);if(expected&&actual&&(expected[1]!==actual[1]||Math.abs(expected[0]-actual[0])>0.001))return 'Фасовки отличаются. Выберите ту же упаковку.';}
  return null;
}
export function exactCandidates(catalog,store,row) {
  const key=norm(row.name+' '+(row.size||'')),name=norm(row.name);
  return catalog.items.filter(p=>p.store===store && (norm(p.name)===key||(!row.size&&norm(p.name)===name)));
}
export function applyCatalogPrices(rows,selections,catalog,store,targetAddress,now=Date.now()) {
  const issue=catalogIssue(catalog,targetAddress,now);if(issue)throw Error(issue);
  const updates=[];
  for(const row of rows){const id=selections[row.id];if(!id)continue;
    const item=catalog.items.find(p=>p.store===store&&p.id===id);
    const issue=priceIssue(item,row,now);if(issue)throw Error(row.name+': '+issue);
    updates.push({id:row.id,item});
  }
  if(!updates.length)throw Error('Выберите хотя бы один товар с актуальной ценой.');
  return rows.map(row=>{const hit=updates.find(u=>u.id===row.id);return hit?{...row,direct:hit.item.price,
    catalogSource:{provider:catalog.provider,productId:hit.item.id,observedAt:hit.item.observedAt,address:catalog.address,url:hit.item.url}}:{...row};});
}
