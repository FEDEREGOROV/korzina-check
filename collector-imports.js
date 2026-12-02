// Native response formats verified against the projects' published snapshots.
const numeric=value=>{if(typeof value!=='number'&&typeof value!=='string')return null;const n=Number(value);return Number.isFinite(n)&&n>0?n:null;};
export function collectorCatalog(input,source) {
 const wrapped=input?.format==='korzina.collector.export.v1';
 const data=wrapped?input.data:input;
 const context=wrapped&&input.source===source?input.context||{}:{};
 const addressReady=context.channel==='retailer_delivery'&&typeof context.store_id==='string'&&context.store_id.trim()&&typeof context.delivery_address==='string'&&context.delivery_address.trim()&&Number.isFinite(Date.parse(context.collected_at));
 let products,provider,store,url;
 if(source==='oi-pyaterochka'){
  if(!Array.isArray(data?.products)||data.products.length>200000)throw Error('Нужен ответ products_list Пятёрочки: объект с массивом products.');
  provider='Open-Inflation · Пятёрочка';store='pyaterochka';url='https://github.com/Open-Inflation/pyaterochka_api';
  products=data.products.flatMap(p=>{
   const price=numeric(p?.prices?.discount)??numeric(p?.prices?.regular);
   if(p?.plu==null||typeof p.name!=='string'||!price)return [];
   return [{id:String(context.store_id||'unknown')+':'+p.plu,store,name:p.name,price,
    price_basis:p.uom==='кг'?'kg':p.uom==='шт'?'pack':'unknown',available:p.is_available===true,
    observed_at:context.collected_at||null,location_name:context.store_id||'Магазин не указан'}];
  });
 }else if(source==='oi-perekrestok'){
  if(!Array.isArray(data?.content?.items)||data.content.items.length>200000)throw Error('Нужен ответ feed Перекрёстка: объект content.items.');
  provider='Open-Inflation · Перекрёсток';store='perekrestok';url='https://github.com/Open-Inflation/perekrestok_api';
  products=data.content.items.flatMap(p=>{
   const kopecks=numeric(p?.priceTag?.price);
   if(p?.id==null||typeof p.title!=='string'||!kopecks)return [];
   const unit=p.masterData?.unitName;
   return [{id:String(context.store_id||'unknown')+':'+p.id,store,name:p.title,price:kopecks/100,
    price_basis:unit==='кг'?'kg':unit==='шт'?'pack':'unknown',available:['many','few'].includes(p.balanceState),
    observed_at:context.collected_at||null,location_name:context.store_id||'Магазин не указан'}];
  });
 }else throw Error('Выберите поддержанный сборщик.');
 if(!products.length)throw Error('В файле нет товаров с ценами нужного формата.');
 return {format:'korzina.catalog.v1',provider,currency:'RUB',city:String(context.city||''),
  channel:addressReady?'retailer_delivery':'unknown',delivery_address:addressReady?context.delivery_address:'',
  complete:context.complete===true,products,attribution:provider+' · данные вашего локального сборщика',attribution_url:url};
}
