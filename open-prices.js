const BASE='https://prices.openfoodfacts.org/api/v1/';
const chain=value=>{const s=String(value||'').toLowerCase().replace(/ё/g,'е');return /пятерочк/.test(s)?'pyaterochka':s.includes('перекресток')?'perekrestok':s.includes('самокат')?'samokat':s.includes('магнит')&&!/косметик|аптека|маркет/.test(s)?'magnit':null;};
export async function fetchOpenPrices(fetcher=fetch){
 async function get(path,params){const r=await fetcher(BASE+path+'?'+new URLSearchParams(params),{credentials:'omit',signal:AbortSignal.timeout(20000),headers:{Accept:'application/json'}});if(!r.ok)throw Error('Open Prices вернул HTTP '+r.status);const data=await r.json();if(!Array.isArray(data.items))throw Error('Open Prices вернул другой формат.');return data;}
 const locations=[];let limited=false;
 for(let page=1;page<=5;page++){const data=await get('locations',{osm_address_country_code:'ru',size:100,page});locations.push(...data.items);if(page>=(data.pages||1))break;if(page===5)limited=true;}
 const selected=locations.filter(s=>String(s.osm_address_city||'').toLowerCase()==='москва'&&chain(s.osm_brand||s.osm_name));
 if(selected.length>20)limited=true;const products=[];
 for(const location of selected.slice(0,20))for(let page=1;page<=5;page++){
  const data=await get('prices',{location_id:location.id,currency:'RUB',size:100,page,order_by:'-date'});
  for(const p of data.items){const amount=Number(p.price);if(!Number.isFinite(amount)||amount<=0||p.currency!=='RUB')continue;
   products.push({id:'openprices:'+p.id,store:chain(location.osm_brand||location.osm_name),name:String(p.product_name||p.product?.product_name||'Товар '+(p.product_code||p.id)),price:amount,price_basis:'unknown',available:false,ean:String(p.product_code||''),observed_at:p.date,location_name:location.osm_name,location_id:location.id,url:'https://prices.openfoodfacts.org/prices/'+p.id});
  }
  if(page>=(data.pages||1))break;if(page===5)limited=true;
 }
 return {data:{format:'korzina.catalog.v1',provider:'Open Prices',city:'Москва',currency:'RUB',channel:'retail_observation',delivery_address:'',complete:false,attribution:'Цены: Open Prices / Open Food Facts · ODbL',attribution_url:'https://prices.openfoodfacts.org/',products},example:false,fetchedAt:new Date().toISOString(),stats:{locations:selected.length,observations:products.length,limited,latestObservation:products.map(p=>p.observed_at).filter(Boolean).sort().at(-1)||null}};
}
