import {stores,money,number,escapeHTML as esc} from './core.js?v=1.5.2';
import {compareAllStores,catalogKey} from './multi-store.js?v=1.5.2';
import {safeLink} from './catalog.js?v=1.5.2';
const local=location.origin==='http://127.0.0.1:4318', $=s=>document.querySelector(s);
export function createMultiStoreUI(api){
 let results={},states=[],loaded=false,pending=null,busy=false,error='',generation=0;
 async function get(url){const response=await fetch(url,{cache:'no-store'});const body=await response.json();if(!response.ok)throw Error(body.error||'Источник цен недоступен.');return body;}
 async function load(){
  if(pending)return pending;
  pending=(async()=>{
   if(local){const status=await get('/api/retailer-catalogs/status');states=status.stores;const pairs=await Promise.all(states.filter(s=>s.dataAvailable).map(async s=>[s.id,await get('/api/retailer-catalogs/data?store='+s.id)]));results=Object.fromEntries(pairs);}
   else{const snapshot=await get('./retailer-catalogs-snapshot.json');states=snapshot.stores;results=snapshot.catalogs;}
   loaded=true;error='';
  })();try{await pending;}finally{pending=null;}
 }
 function activeResults(){
  const all={...results},external=api.source?.();
  if(external)for(const s of stores){if(external.data.products.some(p=>p.store===s.id))all[s.id]={...external,testAddress:api.address()};}
  return all;
 }
 function rows(){return api.basket().rows.filter(r=>Number.isFinite(r.bank)&&r.bank>0);}
 function cellHTML(cell,row,store){
  if(cell.state==='different_pack'){const p=cell.candidates[0];return `<span class="matrix-warning">Другая фасовка · в итог не включена</span><small>${esc(p.name)} · ${esc(p.packValue)} ${esc(p.packUnit)}</small><small>${money(p.price)} за упаковку · ${esc(new Date(p.observedAt).toLocaleString('ru-RU'))}</small>${safeLink(p.url)?`<small><a href="${esc(safeLink(p.url))}" target="_blank" rel="noopener noreferrer">Карточка магазина</a></small>`:''}`;}
  if(cell.item){const p=cell.item,reference=cell.state==='reference',invalid=cell.state==='invalid';return `<strong>${money(cell.lineTotal)}</strong><small>${money(p.price)} ${p.basis==='kg'?'за кг':'за упаковку'}</small><small>${esc(p.observedAt?new Date(p.observedAt).toLocaleString('ru-RU'):'Дата не указана')}</small><small class="${reference||invalid?'matrix-warning':''}">${esc(invalid?cell.message:reference?'Цена точки · адрес не подтверждён':'Товар и фасовка совпали')}</small>${safeLink(p.url)?`<small><a href="${esc(safeLink(p.url))}" target="_blank" rel="noopener noreferrer">Карточка магазина</a></small>`:''}<button class="text-button" data-matrix-match="${esc(row.id)}" data-matrix-store="${store.id}">Проверить товар</button>`;}
  if(cell.state==='candidates'){const p=cell.candidates[0];return `<span class="matrix-warning">Нужно проверить товар</span><small>Похожий: ${esc(p.name)}</small><small>${money(p.price)} ${p.basis==='kg'?'за кг':'за упаковку'} · в сумму не включён</small><button class="text-button" data-matrix-match="${esc(row.id)}" data-matrix-store="${store.id}">Выбрать соответствие</button>`;}
  return `<span class="missing">${cell.state==='no_catalog'?'Нет подключённых цен':'Точный товар не найден'}</span>${cell.state!=='no_catalog'?`<button class="text-button" data-matrix-match="${esc(row.id)}" data-matrix-store="${store.id}">Найти вручную</button>`:''}`;
 }
 async function render(){
  const host=$('#multiStoreComparison'),bankRows=rows(),rev=++generation;
  if(!host)return;if(api.demo()||!bankRows.length){host.hidden=true;return;}host.hidden=false;
  if(!loaded){host.innerHTML='<div class="panel matrix-panel"><h2>Одна корзина — четыре магазина</h2><p>Загружаем доступные цены для сравнения…</p></div>';try{await load();}catch(e){error=e.message;}}
  if(rev!==generation)return;
  const sources=activeResults(),comparison=compareAllStores(bankRows,sources,api.selections());
  const sum=bankRows.reduce((n,r)=>n+r.bank*r.qty,0),allComplete=stores.every(s=>comparison.totals[s.id].complete);
  const winner=allComplete?stores.reduce((best,s)=>comparison.totals[s.id].goods<comparison.totals[best.id].goods?s:best,stores[0]):null;
  host.innerHTML=`<section class="panel matrix-panel"><div class="panel-heading"><div><h2>Ваша корзина в четырёх магазинах</h2><p>${bankRows.length} позиций из Т-Банка · ${money(sum)}. Количество одинаковое во всех столбцах.</p></div><button class="button primary small" id="matrix-refresh" ${busy?'disabled':''}>${busy?'Обновляем цены…':'Обновить цены'}</button></div><p class="matrix-intro">Один скриншот задаёт список покупок для всех четырёх сетей. Сопоставляются товар, фасовка и единица цены. Похожие товары требуют вашей проверки.</p>${!local?'<p class="inline-note">Показана последняя полученная выгрузка. Прямое обновление API доступно в <a href="http://127.0.0.1:4318/index.html" target="_blank" rel="noopener">локальной версии</a>.</p>':''}${error?`<p class="error-box" role="status">${esc(error)}</p>`:''}<div class="matrix-store-status">${stores.map(s=>{const t=comparison.totals[s.id],state=states.find(x=>x.id===s.id),data=sources[s.id];return `<div><strong><span class="store-logo table-logo ${s.id}">${s.logo}</span> ${s.name}</strong><p>${t.matched}/${t.total} цен доставки для сравнения${t.reference?` · ${t.reference} справочных совпадений`:''}${t.needsReview?` · проверить: ${t.needsReview}`:''}</p><small>${esc(data?data.storeAddress||data.data.delivery_address||'Адрес доставки в данных не подтверждён':state?.message||'Каталог не подключён.')}</small>${data?.collectionMethod==='browser_observation'?`<small class="matrix-warning">${esc(data.message)}</small>`:''}</div>`;}).join('')}</div><div class="table-scroll"><table class="matrix-table"><thead><tr><th>Товар и количество</th><th><span class="bank-square">Т</span> Т-Банк<br><small>ваш скриншот</small></th>${stores.map(s=>`<th><span class="store-logo table-logo ${s.id}">${s.logo}</span> ${s.name}</th>`).join('')}</tr></thead><tbody>${comparison.rows.map(({row,stores:cells})=>`<tr><th scope="row">${esc(row.name)}<small>${number(row.qty)} ${esc(row.unit||'шт')} · ${esc(row.size||'фасовка в названии')}</small></th><td><strong>${money(row.bank*row.qty)}</strong><small>${money(row.bank)} ${row.unit==='кг'?'за кг':'за упаковку'}</small></td>${stores.map(s=>`<td>${cellHTML(cells[s.id],row,s)}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><th>Вся корзина · товары</th><td>${money(sum)}</td>${stores.map(s=>{const t=comparison.totals[s.id];return `<td>${t.complete?money(t.goods):'Полная сумма недоступна'}<small>${t.matched} из ${t.total} подтверждённых цен доставки</small></td>`;}).join('')}</tr></tfoot></table></div><p class="matrix-conclusion">${winner?`По стоимости товаров дешевле ${esc(winner.name)}: ${money(comparison.totals[winner.id].goods)}. Доставку, сборы и кешбэк нужно учесть отдельно.`:'Самый выгодный магазин пока не определён: нет полной корзины с подтверждёнными ценами доставки для всех четырёх сетей.'}</p><p class="inline-note">В таблице показана стоимость нужного количества. Справочные цены, неподтверждённые аналоги и отсутствующие данные не считаются полной корзиной.</p></section>`;
  $('#matrix-refresh').onclick=()=>refresh().catch(e=>api.toast(e.message));
  host.querySelectorAll('[data-matrix-match]').forEach(button=>button.onclick=()=>choose(button.dataset.matrixMatch,button.dataset.matrixStore));
 }
 function choose(rowId,storeId){
  const row=rows().find(r=>r.id===rowId),s=stores.find(s=>s.id===storeId),source=activeResults()[storeId];if(!row||!s||!source)return;
  let query=row.name;
  const candidates=source.data.products.filter(p=>p.store===storeId);
  api.open('Проверить товар · '+s.name,`<p class="modal-copy">В корзине: <strong>${esc(row.name)}</strong> · ${number(row.qty)} ${esc(row.unit||'шт')}. Выберите тот же товар и ту же фасовку. Подтверждение товара не подтверждает адрес доставки.</p><label class="field">Поиск в каталоге ${esc(s.name)}<input id="matrix-match-search" type="search" value="${esc(query)}"></label><div id="matrix-match-list"></div><label class="check-label"><input id="matrix-match-confirm" type="checkbox">Это тот же товар, бренд и фасовка. Я проверил цену за упаковку или за кг.</label><div class="modal-actions"><button class="button subtle" id="matrix-match-clear">Снять соответствие</button><button class="button primary" id="matrix-match-apply">Применить соответствие</button></div><p id="matrix-match-error" role="status"></p>`);
  const draw=()=>{const terms=query.toLowerCase().replace(/ё/g,'е').split(/\s+/).filter(Boolean);let filtered=candidates.filter(p=>terms.every(t=>p.name.toLowerCase().replace(/ё/g,'е').includes(t)));if(!filtered.length&&query===row.name){const cell=compareAllStores([row],{[storeId]:source}).rows[0].stores[storeId];filtered=cell.item?[source.data.products.find(p=>String(p.id)===cell.item.id)]:cell.candidates.map(p=>source.data.products.find(x=>String(x.id)===p.id));}$('#matrix-match-list').innerHTML=`<p class="inline-note">Найдено: ${filtered.length}. Показаны первые 50. Если точного товара нет, оставьте строку без цены.</p>${filtered.slice(0,50).filter(Boolean).map(p=>`<label class="matrix-match-option"><input type="radio" name="matrix-match-product" value="${esc(p.id)}"><span>${esc(p.name)}<small>${money(p.price)} · ${p.price_basis==='kg'?'за кг':'за упаковку'}${p.observed_at?' · '+esc(new Date(p.observed_at).toLocaleString('ru-RU')):''}${safeLink(p.url)?` · <a href="${esc(safeLink(p.url))}" target="_blank" rel="noopener noreferrer">Карточка товара</a>`:''}</small></span></label>`).join('')}`;};draw();
  $('#matrix-match-search').oninput=e=>{query=e.target.value;draw();};
  $('#matrix-match-clear').onclick=()=>{api.select(row.id,storeId,null);api.close();render();};
  $('#matrix-match-apply').onclick=()=>{const chosen=$('input[name="matrix-match-product"]:checked');if(!chosen||!$('#matrix-match-confirm').checked){$('#matrix-match-error').textContent='Выберите товар и подтвердите одинаковые бренд и фасовку.';return;}const selection={productId:chosen.value,catalogKey:catalogKey(source)},cell=compareAllStores([row],{[storeId]:source},{[row.id]:{[storeId]:selection}}).rows[0].stores[storeId];if(!cell.item){$('#matrix-match-error').textContent='Единица цены или фасовка отличается. Выберите тот же размер упаковки и цену за упаковку либо за кг.';return;}api.select(row.id,storeId,selection);api.close();render();};
 }
 async function refresh(){
  if(busy)return;busy=true;error='';render();
  try{
   if(local){const r=await fetch('/api/retailer-catalogs/refresh',{method:'POST',headers:{'X-Korzina-Local':'1'}});if(!r.ok)throw Error('Не удалось запустить обновление цен.');let status=await r.json();const started=Date.now();while(status.running){const m=status.stores?.find(s=>s.id==='magnit');api.progress?.(`Обновляем цены: Магнит · получено ${m?.count||0} товаров · страниц ${m?.pages||0}. Остальные сети проверяются отдельно.`,m?.apiTotal?Math.min(.95,(m?.count||0)/m.apiTotal):.01);if(Date.now()-started>15*60*1000)throw Error('Обновление продолжается дольше обычного.');await new Promise(r=>setTimeout(r,1500));status=await get('/api/retailer-catalogs/status');}}
   await load();
  }catch(e){error=e.message;throw e;}finally{busy=false;await render();}
 }
 async function beforeImport(){try{await refresh();}catch(e){api.toast('Корзина будет распознана. Не удалось обновить цены магазинов: '+e.message);}}
 return {render,refresh,beforeImport};
}
