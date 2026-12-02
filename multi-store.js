import {stores,round} from './core.js';
import {readCatalog,priceIssue,catalogIssue} from './catalog.js?v=1.5.2';

const clean=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/([сc])(?=\d)/g,'с')
 .replace(/(\d)\s*r(?=\s|$|[.,;)])/g,'$1г').replace(/\bco(?=\s+[а-я])/g,'со');
export function packaging(row){
 const explicitValue=Number(row.packValue),explicitUnit=row.packUnit;
 if(Number.isFinite(explicitValue)&&explicitValue>0){
  const units={g:['g',1],'г':['g',1],kg:['g',1000],'кг':['g',1000],ml:['ml',1],'мл':['ml',1],l:['ml',1000],'л':['ml',1000],pcs:['pcs',1],'шт':['pcs',1]};
  const u=units[explicitUnit];if(u)return [u[0],explicitValue*u[1]];
 }
 const text=clean(row.size||row.name).replace(/(\d)\s*[rг](?=\s|$)/g,'$1г');
 const m=text.match(/(?:(\d+)\s*[xх×]\s*)?(\d+(?:[.,]\d+)?)\s*(кг|kg|мл|ml|шт|pcs|г|g|л|l)(?=\s|[.,;)]|$)/i);
 if(!m)return null;
 const value=Number(m[2].replace(',','.'))*Number(m[1]||1),unit=m[3];
 return ['кг','kg'].includes(unit)?['g',value*1000]:['л','l'].includes(unit)?['ml',value*1000]:[{'г':'g','мл':'ml','шт':'pcs'}[unit]||unit,value];
}
function tokens(row){
 let name=clean(row.name);
 // Receipt OCR commonly reads the egg grade С0 as СО. Only normalize eggs.
 if(/яйц/.test(name))name=name.replace(/(^|\s)[сc][оo](?=\s|$)/g,'$1с0');
 name=name.replace(/\d+\s*[xх×]\s*\d+(?:[.,]\d+)?\s*(?:кг|мл|шт|г|л)\.?/g,' ')
  .replace(/\d+(?:[.,]\d+)?\s*(?:кг|kg|мл|ml|шт|pcs|г|g|л|l)(?=\s|[.,;)]|$)/g,' ');
 return [...new Set(name.replace(/[^a-zа-я0-9%]+/g,' ').split(' ').filter(Boolean))].sort();
}
function samePack(row,item){
 const wanted=packaging(row),found=packaging(item);
 return !!wanted&&!!found&&wanted[0]===found[0]&&Math.abs(wanted[1]-found[1])<.001;
}
function basisFits(row,item){return item.basis===(row.unit==='кг'?'kg':'pack');}
function exact(row,item){
 const a=tokens(row),b=tokens(item);
 return a.length>0&&a.join(' ')===b.join(' ')&&basisFits(row,item)&&
  (row.unit==='кг'||samePack(row,item));
}
function similarity(row,item){
 if(!basisFits(row,item))return 0;
 if(packaging(row)&&packaging(item)&&!samePack(row,item)&&row.unit!=='кг')return 0;
 const words=clean(row.name).replace(/[^a-zа-я0-9%]+/g,' ').split(' ').filter(Boolean);
 const primary=words[0],other=clean(item.name);
 if(primary?.length>=4&&!other.includes(primary.replace(/[ыиаоь]$/,'')))return 0;
 if(words.includes('чиа')&&!other.includes('чиа'))return 0;
 const a=tokens(row),b=tokens(item),common=a.filter(x=>b.includes(x));
 if(!common.length)return 0;
 // Suggestions are never accepted as identical products or included in totals.
 const fraction=common.length/Math.max(a.length,b.length);
 return Math.max(fraction,primary?.length>=4?.3:0)+(samePack(row,item)?.15:0);
}
export function catalogKey(result){return [result?.data?.provider,result?.storeCode,result?.storeAddress,result?.data?.delivery_address].join('|');}
export function compareStore(row,result,selection=null,now=Date.now()){
 if(!result)return {state:'no_catalog',item:null,candidates:[]};
 let catalog;try{catalog=readCatalog(result.data,{example:result.example===true});}catch{return {state:'no_catalog',item:null,candidates:[]};}
 return compareParsed(row,result,catalog,selection,now);
}
function compareParsed(row,result,catalog,selection,now){
 const exactMatches=catalog.items.filter(p=>exact(row,p));
 let item=null,method=null;
 if(selection&&selection.catalogKey===catalogKey(result)){
  const found=catalog.items.find(p=>p.id===selection.productId);
  if(found&&basisFits(row,found)&&(!packaging(row)||samePack(row,found)||row.unit==='кг')){item=found;method='confirmed';}
 }
 if(!item&&exactMatches.length===1){item=exactMatches[0];method='exact';}
 if(item){
  const issue=priceIssue(item,row,now);
  const channelIssue=catalogIssue(catalog,result.testAddress||catalog.address,now);
  return {state:issue?'invalid':channelIssue?'reference':'matched',item,method,
   message:issue||channelIssue||'Товар и фасовка совпали.',lineTotal:round(item.price*row.qty),candidates:[]};
 }
 const differentPacks=catalog.items.filter(p=>basisFits(row,p)&&row.unit!=='кг'&&packaging(row)&&packaging(p)&&!samePack(row,p)&&tokens(row).join(' ')===tokens(p).join(' '));
 if(differentPacks.length)return {state:'different_pack',item:null,candidates:differentPacks.slice(0,5)};
 const candidates=catalog.items.map(p=>({item:p,score:similarity(row,p)})).filter(x=>x.score>=.3)
  .sort((a,b)=>b.score-a.score).slice(0,5).map(x=>x.item);
 return {state:candidates.length?'candidates':'not_found',item:null,candidates};
}
export function compareAllStores(rows,results,selections={},now=Date.now()){
 const prepared={};
 for(const [id,result] of Object.entries(results||{})){
  try{const parsed=readCatalog(result.data,{example:result.example===true});prepared[id]={result,catalog:{...parsed,items:parsed.items.filter(p=>p.store===id)}};}catch{}
 }
 const compared=rows.map(row=>({row,stores:Object.fromEntries(stores.map(s=>{
  const source=prepared[s.id];return [s.id,source?compareParsed(row,source.result,source.catalog,selections[row.id]?.[s.id],now):{state:'no_catalog',item:null,candidates:[]}];
 }))}));
 const totals=Object.fromEntries(stores.map(s=>{
  const cells=compared.map(x=>x.stores[s.id]),matched=cells.filter(c=>c.state==='matched');
  const reference=cells.filter(c=>c.state==='reference'),needsReview=cells.filter(c=>c.state==='candidates');
  const complete=rows.length>0&&matched.length===rows.length;
  return [s.id,{matched:matched.length,reference:reference.length,needsReview:needsReview.length,total:rows.length,
    complete,goods:complete?round(matched.reduce((sum,c)=>sum+c.lineTotal,0)):null,
    knownSubtotal:matched.length?round(matched.reduce((sum,c)=>sum+c.lineTotal,0)):null,
    referenceSubtotal:reference.length?round(reference.reduce((sum,c)=>sum+c.lineTotal,0)):null}];
 }));
 return {rows:compared,totals};
}
