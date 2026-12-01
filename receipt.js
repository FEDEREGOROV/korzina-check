// Associate price and description by position, not Tesseract's column reading order.
import {parseNumber,normalize} from './core.js?v=1.1.0';
export function parseReceipt(data,width,height){
 const words=(data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>(p.lines||[]).flatMap(l=>l.words||[])));
 const right=words.filter(w=>w.bbox.x0>width*.74&&w.bbox.y0>height*.1);
 const groups=[];
 for(const w of right.sort((a,b)=>a.bbox.y0-b.bbox.y0)){
  const cy=(w.bbox.y0+w.bbox.y1)/2;
  let g=groups.find(g=>Math.abs(g.cy-cy)<Math.max(8,(w.bbox.y1-w.bbox.y0)*.6));
  if(!g){g={cy,words:[]};groups.push(g);}g.words.push(w);
 }
 const prices=groups.map(g=>{const text=g.words.sort((a,b)=>a.bbox.x0-b.bbox.x0).map(w=>w.text).join(' ');const m=text.match(/(\d{1,3}(?:[ \u202f]\d{3})*[,.]\d{2}|\d+[,.]\d{2})/);return m?{cy:g.cy,total:parseNumber(m[1])}:null;}).filter(Boolean);
 const rows=[],excluded=[];
 for(let i=0;i<prices.length;i++){
  const p=prices[i],prev=prices[i-1],next=prices[i+1];
  const gap=Math.min(prev?p.cy-prev.cy:Infinity,next?next.cy-p.cy:Infinity,width*.23);
  const lo=prev?(prev.cy+p.cy)/2:p.cy-gap*.62,hi=next?(p.cy+next.cy)/2:p.cy+gap*.53;
  const left=words.filter(w=>w.bbox.x0>width*.18&&w.bbox.x0<width*.77&&(w.bbox.y0+w.bbox.y1)/2>lo&&(w.bbox.y0+w.bbox.y1)/2<hi);
  const lines=[];
  for(const w of left.sort((a,b)=>a.bbox.y0-b.bbox.y0)){
   const cy=(w.bbox.y0+w.bbox.y1)/2;let l=lines.find(l=>Math.abs(l.cy-cy)<(w.bbox.y1-w.bbox.y0)*.6);
   if(!l){l={cy,words:[]};lines.push(l);}l.words.push(w);
  }
  const texts=lines.sort((a,b)=>a.cy-b.cy).map(l=>l.words.sort((a,b)=>a.bbox.x0-b.bbox.x0).map(w=>w.text).join(' ').trim());
  if(texts.some(t=>/^(?:товары|итого|к оплате|доставка|сборы)\b/i.test(t)))continue;
  const meta=texts.find(t=>/^\d+(?:[,.]\d+)?\s*(?:шт|кг|г(?=\s|$)|мл|л(?=\s|$))/i.test(t))||'';
  const name=texts.filter(t=>t!==meta&&!/^(?:возврат|раскупили|ваш заказ|т.?банк|заказ отмен)/i.test(t)).join(' ').replace(/\s*(?:Возврат|Раскупили).*$/i,'').trim();
  if(!name||!/[а-я]/i.test(name))continue;
  const quantity=meta.match(/^(\d+(?:[,.]\d+)?)\s*шт/i),weight=meta.match(/^(\d+(?:[,.]\d+)?)\s*кг/i);
  const qty=quantity?parseNumber(quantity[1]):weight?parseNumber(weight[1]):1;
  const row={name,qty,price:p.total/qty,lineTotal:p.total,unit:weight?'кг':'шт',ambiguous:true};
  if(texts.some(t=>/раскупили/i.test(t)))excluded.push({...row,reason:'Раскупили'});else rows.push(row);
 }
 return {rows,excluded,cancelled:/заказ\s+отмен[её]н/i.test(data.text||'')};
}
export function mergeReceipts(receipts){
 const rows=[],seen=new Set();let duplicates=0;
 for(const receipt of receipts)for(const row of receipt.rows){const key=normalize(row.name)+'|'+row.qty+'|'+row.lineTotal;if(seen.has(key)){duplicates++;continue;}seen.add(key);rows.push(row);}
 return {rows,duplicates,excluded:receipts.flatMap(r=>r.excluded),cancelled:receipts.some(r=>r.cancelled)};
}

export async function recognizeReceipt(canvas,worker,onProgress=()=>{}){
 const {width:w,height:h}=canvas,ctx=canvas.getContext('2d'),x=Math.floor(w*.79),cw=Math.floor(w*.94)-x;
 const pixels=ctx.getImageData(x,0,cw,h).data, bands=[];let start=null,last=0;
 for(let y=Math.floor(h*.105);y<h;y++){
  let count=0;for(let xx=0;xx<cw;xx++){const n=(y*cw+xx)*4;if(Math.max(pixels[n],pixels[n+1],pixels[n+2])<210||pixels[n]>150&&pixels[n+1]<130&&pixels[n+2]<130)count++;}
  if(count>3){if(start===null)start=y;last=y;}
  else if(start!==null&&y-last>Math.max(7,w*.007)){if(last-start>w*.009)bands.push({cy:(start+last)/2});start=null;}
 }
 if(start!==null&&last-start>w*.009)bands.push({cy:(start+last)/2});
 const crop=(left,top,width,height)=>{const c=document.createElement('canvas');c.width=Math.round(width);c.height=Math.round(height);c.getContext('2d').drawImage(canvas,left,top,width,height,0,0,c.width,c.height);return c;};
 const rows=[],excluded=[];let allText='',debug='';
 await worker.setParameters({tessedit_pageseg_mode:'6'});
 for(let i=0;i<bands.length;i++){
  onProgress(i/bands.length);const cy=bands[i].cy;
  const pc=crop(x,Math.max(0,cy-w*.035),cw,Math.min(w*.08,h-cy+w*.035));
  const pcx=pc.getContext('2d'),pi=pcx.getImageData(0,0,pc.width,pc.height);for(let z=0;z<pi.data.length;z+=4){const black=pi.data[z+1]<190;pi.data[z]=pi.data[z+1]=pi.data[z+2]=black?0:255;}pcx.putImageData(pi,0,0);await worker.setParameters({tessedit_pageseg_mode:'8',tessedit_char_whitelist:'0123456789,.'});const {data:pd}=await worker.recognize(pc);const pm=pd.text.match(/(\d{1,3}(?:[ \u202f]\d{3})*[,.]\d{2}|\d+[,.]\d{2})/);
  debug+='PRICE '+Math.round(cy)+': '+pd.text+'\n';if(!pm)continue;
  const gap=Math.min(i?cy-bands[i-1].cy:w*.18,i+1<bands.length?bands[i+1].cy-cy:w*.18,w*.19);
  const top=Math.max(0,cy-gap*.55),bottom=Math.min(h,cy+gap*.5);
  const nc=crop(w*.20,top,w*.59,bottom-top);await worker.setParameters({tessedit_pageseg_mode:'6',tessedit_char_whitelist:''});const {data:nd}=await worker.recognize(nc);allText+=nd.text+'\n';
  const lines=nd.text.split('\n').map(l=>l.trim()).filter(Boolean);
  if(lines.some(l=>/^(?:товары|итого|к оплате|доставка|заказ отмен)/i.test(l)))continue;
  const meta=lines.find(l=>/возврат|раскупили/i.test(l)&&/^\d+(?:[,.]\d+)?\s*(?:шт|wt|wr|wт|кг|kr|г(?=\s|$)|r\b|мл|л(?=\s|$))/i.test(l))||'';
  if(!meta)continue;
  const name=lines.filter(l=>l!==meta&&!/^(?:возврат|раскупили)/i.test(l)).join(' ').replace(/\s*(?:возврат|раскупили).*$/i,'').trim();
  if(!name||!/[а-я]/i.test(name))continue;
  const qtyMatch=meta.match(/^(\d+(?:[,.]\d+)?)\s*(шт|wt|wr|wт|кг|kr)/i);
  const qty=qtyMatch?parseNumber(qtyMatch[1]):1,unit=qtyMatch&&/кг|kr/i.test(qtyMatch[2])?'кг':'шт',total=parseNumber(pm[1]);
  const row={name:name.replace(/(\d+)\s*(?:wt|wr|wт)\b/gi,'$1 шт'),qty,unit,price:total/qty,lineTotal:total,ambiguous:true};
  if(/раскупили/i.test(nd.text))excluded.push({...row,reason:'Раскупили'});else rows.push(row);
 }
 return {rows,excluded,text:allText,debug};
}
