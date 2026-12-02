import {escapeHTML as esc,money} from './core.js?v=1.4.0';
const local=location.origin==='http://127.0.0.1:4318', $=s=>document.querySelector(s);
const labels={browser_observed:'Проверенные карточки доставки',not_loaded:'Не загружен',loading:'Идёт загрузка',reference_loaded:'Каталог точки загружен',blocked:'API заблокировал запрос',needs_session:'Нужна сессия магазина',authorization_required:'Требуется вход',error:'Обновление не удалось'};
export function createRetailerCatalogsUI(api){
 let status=null, snapshot=null, selected='magnit', page=0, query='', busy=false;const cache=new Map();
 async function get(path){const r=await fetch(path,{cache:'no-store'});const body=await r.json();if(!r.ok)throw Error(body.error||'Каталоги недоступны.');return body;}
 async function reload(){
  if(local)status=await get('/api/retailer-catalogs/status');
  else{snapshot=await get('./retailer-catalogs-snapshot.json');status=snapshot;}
 }
 async function result(store){if(!cache.has(store))cache.set(store,local?await get('/api/retailer-catalogs/data?store='+encodeURIComponent(store)):snapshot.catalogs[store]);return cache.get(store);}
 function drawStatus(){
  if(!$('#retailer-states'))return;
  $('#retailer-states').innerHTML=status.stores.map(s=>`<section class="open-source-card"><div class="head"><h3>${esc(s.name)}</h3><span>${esc(labels[s.state]||s.state)}</span></div><p><strong>${s.state==='loading'?'Получено в обновлении: ':''}${s.count||0} товаров с ценами</strong>${s.apiTotal!==undefined?` · счётчик API: ${s.apiTotal}`:''}</p>${s.pages?`<p>Страниц получено: ${s.pages}</p>`:''}${s.storeAddress?`<p>Точка: ${esc(s.storeAddress)} · ${esc(s.storeCode)}</p>`:''}${s.fetchedAt?`<p>${s.state==='loading'?'Предыдущая выгрузка':'Цены получены'}: ${esc(new Date(s.fetchedAt).toLocaleString('ru-RU'))}</p>`:''}${s.error?`<p class="catalog-warning">${esc(s.error)}</p>`:''}<p>${esc(s.state==='loading'?'Идёт постраничная загрузка. Результат будет доступен после завершения.':s.message||'Запустите загрузку для проверки источника.')}</p>${s.dataAvailable?`<button class="button subtle small" data-retailer-view="${esc(s.id)}">Посмотреть товары ${esc(s.name)}</button>`:''}</section>`).join('');
  document.querySelectorAll('[data-retailer-view]').forEach(b=>b.onclick=()=>{selected=b.dataset.retailerView;page=0;query='';drawProducts().catch(e=>api.toast(e.message));});
  $('#retailer-refresh').disabled=!local||busy||status.running;
  $('#retailer-progress').textContent=status.running?'Получаем все страницы API. Окно можно закрыть: локальный сервер продолжит загрузку.':busy?'Проверяем результат…':'';
 }
 async function drawProducts(){
  if(!$('#retailer-products'))return;
  const entry=status.stores.find(s=>s.id===selected);
  if(!entry?.dataAvailable){$('#retailer-products').innerHTML='';return;}
  const data=await result(selected);if(!$('#retailer-products')||!data)return;
  const all=data.data.products, filtered=all.filter(p=>p.name.toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru')));
  const pages=Math.max(1,Math.ceil(filtered.length/100));page=Math.min(page,pages-1);
  $('#retailer-products').innerHTML=`<h3>Товары: ${esc(entry.name)}</h3><p class="inline-note">${esc(data.storeAddress||'')} · ${esc(data.storeCode||'')} · ${all.length} карточек. ${data.addressConfirmed?'Адрес подтверждён.':'Точка доставки для тестового адреса не подтверждена.'}</p><label class="field">Поиск по всему загруженному каталогу<input id="retailer-search" type="search" value="${esc(query)}" placeholder="Название товара"></label><p id="retailer-search-count">Найдено: ${filtered.length} · страница ${page+1} из ${pages}</p><div class="review-wrap"><table class="review-table"><thead><tr><th>Товар</th><th>Цена</th><th>Наличие</th><th>Дата цены</th></tr></thead><tbody>${filtered.slice(page*100,(page+1)*100).map(p=>`<tr><td><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.name)}</a></td><td>${money(p.price)}<small>${p.price_basis==='kg'?'за 1 кг':p.price_basis==='pack'?'за упаковку':'единица не подтверждена'}</small></td><td>${p.available?'В наличии':'Нет в наличии'}</td><td>${esc(new Date(p.observed_at).toLocaleString('ru-RU'))}</td></tr>`).join('')}</tbody></table></div><div class="catalog-actions"><button class="button subtle small" id="retailer-prev" ${page===0?'disabled':''}>Предыдущая страница</button><button class="button subtle small" id="retailer-next" ${page+1>=pages?'disabled':''}>Следующая страница</button><button class="button subtle small" id="retailer-use">Выбрать источником</button></div>`;
  // Restore search focus and caret after rerendering the results.
  $('#retailer-search').oninput=e=>{query=e.target.value;page=0;const input=e.target;const caret=input.selectionStart;drawProducts().then(()=>{const replacement=$('#retailer-search');if(replacement){replacement.focus();replacement.setSelectionRange(caret,caret);}});};
  $('#retailer-prev').onclick=()=>{page--;drawProducts();};$('#retailer-next').onclick=()=>{page++;drawProducts();};
  $('#retailer-use').onclick=()=>api.onCatalog(data,local?async()=>{await refresh();return result(selected);}:async()=>{await reload();return result(selected);}).catch(e=>api.toast(e.message));
 }
 async function refresh(){
  if(!local)throw Error('Для прямого обновления API откройте локальную версию. Здесь опубликована выгрузка с указанной датой.');
  const response=await fetch('/api/retailer-catalogs/refresh',{method:'POST',headers:{'X-Korzina-Local':'1'}});
  if(!response.ok)throw Error('Локальный сервер не запустил загрузку.');
  status=await response.json();const started=Date.now();
  while(status.running){
   drawStatus();if(Date.now()-started>15*60*1000)throw Error('Загрузка продолжается дольше обычного. Проверьте состояние в разделе каталогов.');
   await new Promise(resolve=>setTimeout(resolve,1500));await reload();
  }
  cache.clear();drawStatus();await drawProducts();
  const entry=status.stores.find(s=>s.id==='magnit');if(entry?.state==='error')throw Error(entry.error||'Каталог Магнита не обновлён.');
 }
 async function show(){
  try{await reload();cache.clear();}catch(e){api.toast(e.message);return;}
  api.open('Каталоги магазинов',`<div class="retailer-catalogs-ui"><p class="modal-copy">Тестовый адрес: <strong>${esc(status.testAddress)}</strong>. Он выбран для проверки по вашему поручению. Магазин по близости и магазин, назначенный доставкой, могут различаться.</p>${!local?'<div class="review-note">Здесь опубликована последняя полученная выгрузка. Прямые запросы к API выполняются в <a href="http://127.0.0.1:4318/index.html" target="_blank" rel="noopener">локальной версии</a> кнопкой «Обновить каталоги»; GitHub Pages не запускает сборщик.</div>':''}<div class="catalog-actions"><button class="button primary" id="retailer-refresh" ${!local?'disabled':''}>Обновить каталоги</button><button class="button subtle" data-action="open-sources">Другие источники</button></div><p role="status" id="retailer-progress"></p><div class="open-source-grid" id="retailer-states"></div><div id="retailer-products"></div><p class="inline-note">Самокат требует авторизации, X5 — доступа к защищённому API. Нули означают отсутствие полученных каталогов, а не отсутствие товаров в магазинах. Названия и цены не дополняются вымышленными данными.</p></div>`);
  drawStatus();await drawProducts();
  $('#retailer-refresh').onclick=async()=>{busy=true;drawStatus();try{await refresh();}catch(e){api.toast(e.message);}finally{busy=false;drawStatus();}};
 }
 return {show};
}
