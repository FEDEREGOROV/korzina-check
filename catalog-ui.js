import {readCatalog,catalogIssue,catalogMatchStatus,priceIssue,exactCandidates,applyCatalogPrices,safeLink} from './catalog.js?v=1.5.2';
import {escapeHTML as esc,money,stores,normalize} from './core.js?v=1.3.1';
const $=s=>document.querySelector(s);
const local=location.origin==='http://127.0.0.1:4318';
const requestText=`Здравствуйте! Нужен тестовый доступ к данным для сервиса сравнения корзины Т-Банка с ценами собственной доставки магазинов.
Сети: Самокат, Магнит, Перекрёсток, Пятёрочка. Москва, район метро Нагатинская; точный адрес для теста предоставлю отдельно.
Нужны полный каталог для адреса, SKU/штрихкод, название, фасовка, цена за упаковку или кг, наличие, магазин/даркстор, время получения и ссылка на товар.
Нужны API или JSON и возможность обновления перед сравнением. Цены Купера, Яндекс Еды и полочные цены не подходят.
Прошу прислать пример выгрузки, документацию, частоту и длительность обновления, условия использования данных на сайте, стоимость настройки и ежемесячную стоимость. Сначала хочу сверить тестовые цены с приложениями; оплату пока не оформляю.
Сайт проекта: https://federegorov.github.io/korzina-check/`;

export function createCatalogUI(api) {
 let catalog=null,remote=false,busy=false,fetchTime=null,externalRefresh=null;
 async function post(path,payload){const res=await fetch('/api/feed/'+path,{method:'POST',headers:{'X-Korzina-Local':'1','Content-Type':'application/json'},body:payload?JSON.stringify(payload):undefined});const data=await res.json();if(!res.ok)throw Error(data.error||'Поставщик не ответил.');return data;}
 function accept(result){const parsed=readCatalog(result.data,{example:result.example});catalog=parsed;fetchTime=result.fetchedAt;}
 function invalidate(){for(const b of api.baskets()){for(const r of b.rows)if(r.catalogSource){r.direct=null;delete r.catalogSource;}b.verified=false;}}
 function matchingStatus(){return {...catalogMatchStatus(catalog,api.store().id),provider:catalog?.provider||null};}
 async function refresh(){
   if(!externalRefresh&&(!local||!remote))throw Error('Для обновления нужна выданная поставщиком ссылка в локальной версии сайта.');
   try{accept(externalRefresh?await externalRefresh():await post('refresh'));invalidate();api.changed();}
   catch(error){invalidate();catalog=null;api.changed();throw error;}
 }
 function summary(){
   if(!catalog)return '<div class="review-note">Живой источник ещё не подключён. Нужна ссылка на выгрузку от поставщика или файл JSON.</div>';
   const issue=catalogIssue(catalog,api.location());
   const counts=stores.map(s=>`${s.name}: ${catalog.items.filter(p=>p.store===s.id).length}`).join(' · ');
   return `<div class="review-note"><strong>${esc(catalog.example?'Пример · '+catalog.provider:catalog.provider)}</strong><p>${esc(catalog.city||'Город не указан')} · ${catalog.items.length} цен</p><p>${esc(counts)}</p><p>Адрес: ${esc(catalog.address||'не передан поставщиком')}. ${catalog.complete?'Поставщик пометил каталог полным.':'Полнота каталога не подтверждена.'}</p>${fetchTime?`<p>Файл получен: ${esc(new Date(fetchTime).toLocaleString('ru-RU'))}. Это время загрузки файла, а не обновления каждой цены.</p>`:''}${issue?`<p class="catalog-warning">${esc(issue)}</p>`:''}<p>${catalog.attributionURL?`<a href="${esc(catalog.attributionURL)}" target="_blank" rel="noopener noreferrer">${esc(catalog.attribution)}</a>`:esc(catalog.attribution)}</p></div>`;
 }
 async function show(){
   if(local&&!catalog){try{const status=await fetch('/api/feed/status',{cache:'no-store'}).then(r=>r.json());remote=status.configured;if(remote){const r=await fetch('/api/feed/data',{cache:'no-store'});if(r.ok)accept(await r.json());}}catch{}}
   api.open('Каталог и цены поставщика',`<div class="catalog-ui"><p class="modal-copy">Получайте цены из выгрузки поставщика. После загрузки скриншотов настроенный источник обновляется перед распознаванием; товары сопоставляются на отдельном экране.</p>${summary()}
   ${catalog&&!matchingStatus().allowed?`<div class="catalog-unavailable"><strong>Для сравнения с ${esc(api.store().name)} подходящих цен нет</strong><p>${esc(matchingStatus().message)}</p><p>Источник: ${esc(catalog.provider)} · записей для выбранной сети: ${matchingStatus().count}.</p><div class="catalog-actions"><button class="button primary" data-action="open-sources">Выбрать другой источник</button><button class="button subtle" data-action="direct-import">Добавить скриншот магазина</button></div></div>`:''}
   <div class="catalog-actions">${matchingStatus().allowed?'<button class="button primary" id="catalog-match">Сопоставить с корзиной</button>':''}<button class="button subtle" id="catalog-refresh" ${!remote&&!externalRefresh?'disabled':''}>Обновить каталог</button><button class="text-button" id="catalog-clear">Отключить источник</button><button class="button subtle" data-action="open-sources">Все открытые источники</button></div>
   ${catalog?'<details><summary>Посмотреть товары и цены</summary><label class="field">Поиск по загруженным ценам<input id="catalog-browse-search" type="search" placeholder="Название товара или магазина"></label><div id="catalog-browse"></div></details>':''}
   ${local?`<details><summary>Подключить выданную ссылку</summary><form id="catalog-connect"><label class="field">Поставщик<select id="feed-provider"><option value="shopoclick">Шопоклик</option><option value="parseapp">ParseApp</option><option value="webparsing">Вебпарсинг</option></select></label><label class="field">HTTPS-ссылка на JSON или JSON.gz<input id="feed-url" type="password" autocomplete="off" required placeholder="Ссылка, выданная поставщиком"></label><label class="field">Bearer-токен, если указан в документации<input id="feed-token" type="password" autocomplete="off" placeholder="Необязательно"></label><p class="inline-note">Ссылка и токен остаются в памяти локального сервера до его остановки. Адрес API и формат нужно получить у поставщика. Другие схемы авторизации подключаются по его документации.</p><button class="button primary" type="submit">Загрузить и подключить</button></form></details>`:`<div class="review-note">Для автоматической загрузки запустите «Запустить проверку.command» из папки проекта и <a href="http://127.0.0.1:4318/index.html" target="_blank" rel="noopener">откройте локальную версию</a>. GitHub Pages позволяет загрузить файл, а ключ поставщика вводится в локальной версии.</div>`}
   <label class="field">Или загрузите полученный файл JSON / JSON.gz<input id="catalog-file" type="file" accept=".json,.gz,application/json,application/gzip"></label>
   <button class="button subtle" id="catalog-example">Посмотреть пример Шопоклика</button><div id="catalog-status" role="status" class="catalog-status"></div>
   <details><summary>Получить тестовые данные у поставщика</summary><p>Сначала запросите пример для своего адреса. Доступ и стоимость поставщик согласует отдельно.</p><p><a href="https://parseapp.info/ru/apps/" target="_blank" rel="noopener">ParseApp</a> · <a href="https://webparsing.ru/sources/pyaterochka" target="_blank" rel="noopener">Вебпарсинг</a> · <a href="https://shopoclick.ru/dannye" target="_blank" rel="noopener">Шопоклик</a></p><label class="field">Готовый текст запроса<textarea readonly rows="10">${esc(requestText)}</textarea></label><p class="inline-note">Запрос не отправляется автоматически. Пароли магазинов и банков передавать не нужно.</p></details></div>`);
   const run=async fn=>{if(busy)return;busy=true;const status=$('#catalog-status');status.textContent='Загружаем данные…';document.querySelectorAll('.catalog-ui button').forEach(b=>b.disabled=true);try{await fn();busy=false;await show();}catch(e){if(status.isConnected)status.textContent=e.message;busy=false;document.querySelectorAll('.catalog-ui button').forEach(b=>b.disabled=false);if(!remote&&!externalRefresh)$('#catalog-refresh').disabled=true;}};
   $('#catalog-connect')?.addEventListener('submit',e=>{e.preventDefault();const p={provider:$('#feed-provider').value,url:$('#feed-url').value.trim(),token:$('#feed-token').value.trim()};run(async()=>{const result=await post('configure',p);try{accept(result);}catch(error){await post('clear');remote=false;throw error;}remote=true;externalRefresh=null;invalidate();api.changed();});});
   $('#catalog-file').onchange=e=>{const file=e.target.files[0];if(!file)return;run(async()=>{if(file.size>64*1024*1024)throw Error('Максимальный размер файла — 64 МБ.');let stream=file.stream();if(file.name.endsWith('.gz')){if(!window.DecompressionStream)throw Error('Распакуйте JSON.gz перед загрузкой.');stream=stream.pipeThrough(new DecompressionStream('gzip'));}const reader=stream.getReader(),chunks=[];let total=0;try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>64*1024*1024)throw Error('Распакованный файл больше 64 МБ.');chunks.push(value);}}finally{await reader.cancel();}const parsed=readCatalog(JSON.parse(await new Blob(chunks).text()));if(local&&remote)await post('clear');remote=false;externalRefresh=null;catalog=parsed;fetchTime=new Date().toISOString();invalidate();api.changed();});};
   $('#catalog-example').onclick=()=>run(async()=>{const res=await fetch('./shopoclick-example.json',{cache:'no-store'});if(!res.ok)throw Error('Пример недоступен.');const parsed=readCatalog(await res.json(),{example:true});if(local&&remote)await post('clear');catalog=parsed;remote=false;externalRefresh=null;fetchTime=new Date().toISOString();invalidate();api.changed();});
   $('#catalog-refresh').onclick=()=>run(refresh);
   $('#catalog-clear').onclick=()=>run(async()=>{if(local)await post('clear');catalog=null;remote=false;externalRefresh=null;fetchTime=null;invalidate();api.changed();});
   if($('#catalog-match'))$('#catalog-match').onclick=match;
   if(catalog){const draw=()=>{const q=normalize($('#catalog-browse-search').value),visible=catalog.items.filter(p=>normalize(p.name+' '+(p.locationName||'')+' '+(stores.find(s=>s.id===p.store)?.name||'')).includes(q));$('#catalog-browse').innerHTML=`<p class="inline-note">Найдено: ${visible.length}. Показаны первые 100. Цена относится к указанной дате наблюдения.</p><div class="review-wrap"><table class="review-table"><thead><tr><th>Товар</th><th>Сеть и точка</th><th>Цена</th><th>Дата наблюдения</th></tr></thead><tbody>${visible.slice(0,100).map(p=>`<tr><td>${p.url?`<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.name)}</a>`:esc(p.name)}</td><td>${esc(stores.find(s=>s.id===p.store)?.name||p.store)}<small>${esc(p.locationName||'Точка не указана')}${p.aggregate?' · агрегат по сети':''}</small></td><td>${money(p.price)}</td><td>${esc(p.observedAt?new Date(p.observedAt).toLocaleDateString('ru-RU'):'Не указана')}</td></tr>`).join('')}</tbody></table></div>`;};$('#catalog-browse-search').oninput=draw;draw();}
 }
 function match(){
   if(!matchingStatus().allowed){show();return;}const b=api.basket(),s=api.store();
   const issue=catalogIssue(catalog,api.location());
   const products=catalog.items.filter(p=>p.store===s.id);
   api.open('Сопоставьте товары и упаковки',`<div class="catalog-ui">${summary()}${!b.rows.length?'<p>Сначала добавьте собственную корзину из Т-Банка.</p>':''}
   <p class="modal-copy">${esc(s.name)}. Цена должна относиться к той же упаковке; для весовых товаров — к 1 кг. Дата каждой цены показана ниже.</p><label class="field">Точный адрес для сравнения<input id="catalog-address" value="${esc(api.location())}" placeholder="Москва, улица, дом"></label>
   <div class="review-wrap"><table class="review-table"><thead><tr><th>Товар в корзине</th><th>Товар у поставщика</th><th>Цена и дата</th></tr></thead><tbody>${b.rows.map(row=>{
     const exact=exactCandidates(catalog,s.id,row),suggested=exact.length===1?exact[0].id:'';
     return `<tr data-catalog-row="${esc(row.id)}"><td>${esc(row.name)}<small>${esc(row.size||'Упаковка не указана')}</small></td><td><input data-catalog-search aria-label="Поиск соответствия ${esc(row.name)}" placeholder="Найти в каталоге"><select data-catalog-select aria-label="Товар поставщика для ${esc(row.name)}" data-selected="${esc(suggested)}"></select></td><td data-catalog-price></td></tr>`;
   }).join('')}</tbody></table></div><label class="check-label"><input id="catalog-confirm" type="checkbox">Я сверил названия, фасовки и выбранный адрес. Это цены собственной доставки магазинов.</label><div id="catalog-status" class="catalog-status" role="status">${esc(issue||'Проверьте соответствия перед применением.')}</div><div class="modal-actions"><button class="button subtle" id="catalog-back">Назад</button><button class="button primary" id="catalog-apply" ${catalog.example||catalog.channel!=='retailer_delivery'?'disabled':''}>Заполнить цены магазина</button></div></div>`);
   const draw=(tr,query='')=>{const row=b.rows.find(r=>r.id===tr.dataset.catalogRow),select=tr.querySelector('select'),current=select.value||select.dataset.selected;
     const terms=normalize(query||row.name).split(' ').filter(x=>x.length>2);
     const filtered=products.filter(p=>p.id===current||terms.every(t=>normalize(p.name).includes(t))).slice(0,100);
     const selected=products.find(p=>p.id===current);if(selected&&!filtered.some(p=>p.id===current))filtered.unshift(selected);
     select.innerHTML='<option value="">Не сопоставлено</option>'+filtered.map(p=>`<option value="${esc(p.id)}" ${p.id===current?'selected':''}>${esc(p.name)} · ${money(p.price)}</option>`).join('');select.dataset.selected='';describe(tr);
   };
   const describe=tr=>{const row=b.rows.find(r=>r.id===tr.dataset.catalogRow),p=products.find(p=>p.id===tr.querySelector('select').value);tr.querySelector('[data-catalog-price]').innerHTML=p?`${money(p.price)}<small>${esc(p.observedAt?new Date(p.observedAt).toLocaleString('ru-RU'):'Дата не указана')}</small><small>${esc(priceIssue(p,row)||'Актуальная цена')}</small>`:'—';};
   document.querySelectorAll('[data-catalog-row]').forEach(tr=>{draw(tr);tr.querySelector('input').oninput=e=>draw(tr,e.target.value);tr.querySelector('select').onchange=()=>describe(tr);});
   $('#catalog-back').onclick=show;
   $('#catalog-apply').onclick=()=>{try{if(api.demo())throw Error('Сначала загрузите свою корзину: демонстрационные товары не заполняются.');if(!$('#catalog-confirm').checked)throw Error('Подтвердите товары, упаковки и адрес.');const selections={};document.querySelectorAll('[data-catalog-row]').forEach(tr=>selections[tr.dataset.catalogRow]=tr.querySelector('select').value);
     const address=$('#catalog-address').value.trim();b.rows=applyCatalogPrices(b.rows,selections,catalog,s.id,address);api.setLocation(address);b.verified=false;b.sources.direct=new Date().toISOString();api.changed();api.close();api.toast('Цены заполнены. Проверьте доставку и кешбэк.');
   }catch(e){$('#catalog-status').textContent=e.message;}};
 }
 async function beforeImport(){
   if(externalRefresh){await refresh();return;}
   if(!local)return;
   let status;
   try{const res=await fetch('/api/feed/status',{cache:'no-store'});if(!res.ok)throw Error();status=await res.json();}
   catch{if(remote){invalidate();catalog=null;api.changed();throw Error('Локальный источник недоступен. Каталожные цены сброшены; запустите сервер и повторите.');}return;}
   remote=status.configured;if(remote)await refresh();else if(!catalog&&api.baskets().some(b=>b.rows.some(r=>r.catalogSource))){invalidate();api.changed();}
 }
 async function useExternal(result,refreshSource=null){const parsed=readCatalog(result.data,{example:result.example});if(local&&remote)await post('clear');catalog=parsed;remote=false;externalRefresh=refreshSource;fetchTime=result.fetchedAt;invalidate();api.changed();await show();}
 function source(){return catalog?{fetchedAt:fetchTime,example:catalog.example,data:{format:'korzina.catalog.v1',provider:catalog.provider,currency:'RUB',city:catalog.city,
   channel:catalog.channel,delivery_address:catalog.address,complete:catalog.complete,
   attribution:catalog.attribution,attribution_url:catalog.attributionURL,products:catalog.items.map(p=>({id:p.id,store:p.store,name:p.name,
     price:p.price,price_basis:p.basis,available:p.available,pack_value:p.packValue,pack_unit:p.packUnit,observed_at:p.observedAt,url:p.url,location_name:p.locationName}))}}:null;}
 return {show,match,beforeImport,invalidate,useExternal,source,matchingStatus,canMatch:()=>matchingStatus().allowed,hasCatalog:()=>!!catalog};
}
