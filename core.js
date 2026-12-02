export const stores = [
  {id:'samokat',name:'Самокат',logo:'с',url:'https://samokat.ru/'},
  {id:'magnit',name:'Магнит',logo:'М',url:'https://magnit.ru/'},
  {id:'perekrestok',name:'Перекрёсток',logo:'✳',url:'https://www.perekrestok.ru/'},
  {id:'pyaterochka',name:'Пятёрочка',logo:'5',url:'https://5ka.ru/'}
];
export const money = n => new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2}).format(n);
export const number = n => new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3}).format(n);
export const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
export const uid = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
export const normalize = name => name.toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9%.,]/g,' ').replace(/\s+/g,' ').trim();
export const escapeHTML = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function parseNumber(value) {
  if(typeof value==='number') return Number.isFinite(value)?value:null;
  const clean=String(value??'').trim().replace(/[\s\u00a0\u202f₽]/g,'').replace(',','.');
  if(!clean||!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  const n=Number(clean); return Number.isFinite(n)?n:null;
}
export const emptyFees = () => ({delivery:0,service:0,discount:0,rate:0,cap:null,base:null,exact:null,minimum:0});
export const emptyBasket = () => ({rows:[],bank:emptyFees(),direct:emptyFees(),verified:false,feesVerified:false,updatedAt:null,sources:{bank:null,direct:null}});
export function demoBasket() {
  const basket=emptyBasket();
  basket.rows=[
    ['Молоко 3,2%','900 мл',129,119,'milk','🥛'],
    ['Яйца куриные С1','10 шт',179,159,'eggs','🥚'],
    ['Бананы','1 кг',139,129,'banana','🍌'],
    ['Авокадо Хасс','2 шт',199,179,'avocado','🥑'],
    ['Творог 5%','200 г',119,109,'cottage','🥣'],
    ['Хлеб цельнозерновой','350 г',99,89,'bread','🍞']
  ].map(([name,size,bank,direct,art,emoji])=>({id:uid(),name,size,qty:1,bank,direct,eligible:true,art,emoji}));
  basket.bank={...emptyFees(),service:29,rate:10,cap:500};
  basket.direct={...emptyFees(),delivery:49};
  basket.verified=true;basket.feesVerified=true;
  return basket;
}
function amount(rows,channel,fees) {
  const goods=round(rows.reduce((sum,row)=>sum+(row[channel]??0)*row.qty,0));
  const discount=round(Math.min(fees.discount,goods));
  const discountedGoods=round(goods-discount);
  const pay=round(discountedGoods+fees.delivery+fees.service);
  const eligibleGoods=round(rows.reduce((sum,row)=>sum+(row.eligible?((row[channel]??0)*row.qty):0),0));
  // An order-wide discount is allocated proportionally unless the user enters an explicit base.
  const base=fees.base===null?round(goods>0?eligibleGoods*discountedGoods/goods:0):Math.min(fees.base,pay);
  const computed=round(base*fees.rate/100);
  const cashback=round(Math.min(pay,fees.exact===null?Math.min(computed,fees.cap??Infinity):fees.exact));
  return {goods,discount,pay,base,cashback,net:round(pay-cashback),belowMinimum:discountedGoods<fees.minimum,invalidDiscount:fees.discount>goods};
}
export function calculate(basket) {
  const coverage={total:basket.rows.length,
    bank:basket.rows.filter(row=>Number.isFinite(row.bank)&&row.bank>0).length,
    direct:basket.rows.filter(row=>Number.isFinite(row.direct)&&row.direct>0).length,
    matched:basket.rows.filter(row=>Number.isFinite(row.bank)&&row.bank>0&&Number.isFinite(row.direct)&&row.direct>0).length};
  const stale=basket.rows.filter(row=>row.catalogSource&&(!Number.isFinite(Date.parse(row.catalogSource.observedAt))||Date.now()-Date.parse(row.catalogSource.observedAt)>86400000||Date.now()-Date.parse(row.catalogSource.observedAt)<-300000)).length;
  const validRows=basket.rows.every(row=>row.name.trim()&&row.qty>0&&Number.isFinite(row.qty)&&['bank','direct'].every(k=>Number.isFinite(row[k])&&row[k]>0)&&(!row.catalogSource||Number.isFinite(Date.parse(row.catalogSource.observedAt))&&Date.now()-Date.parse(row.catalogSource.observedAt)>=-300000&&Date.now()-Date.parse(row.catalogSource.observedAt)<=86400000));
  const bank=amount(basket.rows,'bank',basket.bank),direct=amount(basket.rows,'direct',basket.direct);
  const complete=basket.rows.length>0&&validRows;
  const ready=complete&&basket.verified&&basket.feesVerified&&!bank.belowMinimum&&!direct.belowMinimum&&!bank.invalidDiscount&&!direct.invalidDiscount;
  const saving=round(direct.net-bank.net),markup=round(bank.goods-direct.goods);
  const needed=round(Math.max(0,bank.pay-direct.net));
  const breakEven=needed===0?0:bank.base>0?needed/bank.base*100:Infinity;
  const capBlocks=basket.bank.exact===null&&basket.bank.cap!==null&&needed>basket.bank.cap;
  return {bank,direct,coverage,complete,ready,saving,markup,markupPercent:direct.goods?markup/direct.goods*100:0,breakEven,capBlocks,stale,missing:basket.rows.filter(row=>row.bank===null||row.direct===null).length};
}
export function nextImportChannel(basket){
  const {coverage}=calculate(basket);
  return coverage.bank>0&&coverage.direct<coverage.total?'direct':'bank';
}
const skipLine=/^(?:корзина|доставка|сервисный|сборка|пакеты|итого|к оплате|оплатить|скидка|промокод|ваша выгода|кешбэк|кэшбэк|баллы|бонус|рекомендуем|добавить|удалить|заменить|оформить|продолжить|минимальный|самокат|перекр[её]сток|пят[её]рочка|магнит|т[\s-]*банк)(?:\b|\s|$)/i;
export function parseBasketText(text) {
  // Conservative OCR suggestions: only prices with a currency marker, or delimited rows.
  // Nothing is applied without the review screen; old/struck-out prices must be checked there.
  const rows=[];const rejected=[];let pending=[];
  const lines=String(text).replace(/\u00a0/g,' ').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  for(const line of lines) {
    if(skipLine.test(line)){pending=[];continue;}
    const cells=line.split(/[;\t|]/).map(s=>s.trim());
    if(cells.length>=2&&/[а-яa-z]/i.test(cells[0])) {
      const price=parseNumber(cells[1]);const qty=cells[2]?parseNumber(cells[2]):1;
      if(price>0&&qty>0) {rows.push({name:cells[0],price,qty});pending=[];continue;}
    }
    const matches=[...line.matchAll(/(\d{1,3}(?:[ \u202f]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?|р\.)(?=\s|$|[,;])/gi)];
    // On phone screenshots OCR often reads ₽ as п, O or P. Accept an isolated
    // amount with this residue only after a product name; always require review.
    const isolated=line.match(/^(\d{1,3}(?:[ \u202f]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:[пПpPрРrRоОoO0]|[|()]{1,3})?$/);
    let inferred=false;
    if(!matches.length&&isolated&&pending.some(x=>/[а-яa-z]/i.test(x))&&parseNumber(isolated[1])>=10){const candidate=[line,isolated[1]];candidate.index=0;matches.push(candidate);inferred=true;}
    if(matches.length) {
      const first=matches[0];
      const before=line.slice(0,first.index).replace(/[×xх]\s*\d+(?:[.,]\d+)?\s*$/i,'').trim();
      const name=[...pending,before].filter(Boolean).join(' ').replace(/^[-•+\s]+/,'').trim();
      const price=parseNumber(first[1]);
      const qmatch=line.match(/(?:[×xх]\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*шт\.?\s*[×xх])/i);
      const qty=qmatch?parseNumber(qmatch[1]||qmatch[2]):1;
      if(name&&/[а-яa-z]/i.test(name)&&price>0&&qty>0) rows.push({name,price,qty,ambiguous:matches.length>1||inferred});
      else rejected.push(line);
      pending=[];
    }else if(!/^\d+(?:[.,]\d+)?$/.test(line)&&line.length>2){
      pending.push(line);if(pending.length>3)pending.shift();
    }
  }
  return {rows,rejected};
}
export function validStoredBasket(b) {
  if(!b||!Array.isArray(b.rows)||b.rows.length>500)return false;
  const validFee=f=>f&&['delivery','service','discount','rate','minimum'].every(k=>Number.isFinite(f[k])&&f[k]>=0)&&f.rate<=100&&['cap','base','exact'].every(k=>f[k]===null||(Number.isFinite(f[k])&&f[k]>=0));
  return validFee(b.bank)&&validFee(b.direct)&&typeof b.verified==='boolean'&&typeof b.feesVerified==='boolean'&&b.rows.every(r=>typeof r.id==='string'&&typeof r.name==='string'&&r.name.length<1000&&Number.isFinite(r.qty)&&r.qty>0&&['bank','direct'].every(k=>r[k]===null||Number.isFinite(r[k])&&r[k]>0));
}
export function csvCell(value) {
  let text=String(value??'');
  if(/^[=+\-@\t\r]/.test(text))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
