import {escapeHTML as esc} from './core.js?v=1.3.0';
import {collectorCatalog} from './collector-imports.js?v=1.3.0';
import {fetchOpenPrices} from './open-prices.js?v=1.3.0';
const $=s=>document.querySelector(s),local=location.origin==='http://127.0.0.1:4318';
const labels={not_checked:'Ещё не проверено',code_only:'Код доступен · каталога нет',public_reference:'API доступен · справочные цены',example_only:'Доступен пример',authorization_required:'Требуется подключение аккаунта',error:'Ошибка доступа'};
export function createOpenSourcesUI(api){
 let sources=[],busy=false;const loaded=new Map();
 async function post(action,body){const r=await fetch('/api/open-sources/'+action,{method:'POST',headers:{'X-Korzina-Local':'1'},body});const data=await r.json();if(!r.ok)throw Error(data.error||'Источник недоступен.');return data;}
 async function show(){
  if(!sources.length){try{const r=await fetch('./open-sources.json');if(!r.ok)throw Error();sources=await r.json();if(local){const r=await fetch('/api/open-sources/status',{cache:'no-store'});if(r.ok)sources=await r.json();}}catch{api.toast('Не удалось загрузить список открытых источников.');return;}}
  api.open('Открытые источники цен',`<div class="open-sources-ui"><p class="modal-copy">Все найденные варианты собраны здесь. Open Prices загружается сразу без ключа. Остальные сборщики читаются через их выгрузки: запуск стороннего браузера и доступ к магазину остаются отдельным шагом.</p><div class="catalog-actions"><button class="button primary" id="sources-check" ${local?'':'disabled'}>Проверить все источники</button><button class="button subtle" id="sources-back">К каталогам</button></div>${!local?'<p class="inline-note">Open Prices и JSON-импорт работают здесь. Для проверки всех источников и чтения SQLite нужна <a href="http://127.0.0.1:4318/index.html" target="_blank" rel="noopener">локальная версия</a>.</p>':''}<div id="sources-status" role="status" class="catalog-status"></div><div class="open-source-grid">${sources.map(s=>{
    const data=loaded.get(s.id),stats=data?.stats;
    return `<section class="open-source-card"><div class="head"><h3>${esc(s.name)}</h3><span>${esc(s.kind)}</span></div><p>${esc(s.description)}</p><p><strong>${esc(data?'Данные загружены':labels[s.state||'not_checked']||s.state)}</strong></p>${s.message?`<p>${esc(s.message)}</p>`:''}${s.archived?'<p class="catalog-warning">Репозиторий архивирован автором.</p>':''}${s.count!==undefined?`<p>Записей в источнике: ${s.count}${s.id==='openprices'?' по России':''}.</p>`:''}${s.latestObservation?`<p>Последняя дата наблюдения: ${esc(s.latestObservation)}.</p>`:''}${stats?`<p>Загружено: ${stats.observations} наблюдений${stats.locations!==undefined?' · точек Москвы: '+stats.locations:''}.${stats.latestObservation?' Последняя дата: '+esc(stats.latestObservation)+'.':''}${stats.limited?' Объём ограничен; загрузка неполная.':''}</p>`:''}<p class="inline-note">${esc(s.license)}${s.checkedAt?' · проверка '+esc(new Date(s.checkedAt).toLocaleString('ru-RU')):''}</p><div class="catalog-actions">
    ${s.action==='api'?`<button class="button primary" data-source-load="${s.id}">Загрузить цены Москвы</button>`:''}
    ${s.action==='json'?`<label class="button subtle source-file-label">Загрузить JSON<input type="file" accept=".json,application/json" data-source-file="${s.id}" aria-label="JSON ${esc(s.name)}"></label>`:''}
    ${s.action==='sqlite'?`<label class="button subtle source-file-label ${!local?'source-disabled':''}">Загрузить SQLite<input type="file" accept=".db,.sqlite,.sqlite3" data-source-file="${s.id}" aria-label="SQLite Retail Price Tracker" ${!local?'disabled':''}></label>`:''}
    ${s.action==='example'?`<button class="button subtle" data-source-load="${s.id}">Загрузить пример</button>`:''}
    ${s.action==='oauth'?'<a class="text-button" href="http://127.0.0.1:4318/diagnostics.html#samokat-connection" target="_blank" rel="noopener">Открыть подключение Самоката</a>':''}
    ${data?`<button class="text-button" data-source-view="${s.id}">Показать данные</button>`:''}<a class="text-button" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">Описание источника</a></div></section>`;
   }).join('')}</div><p class="inline-note">Проверка репозитория подтверждает доступность кода, а не цен магазина. Наблюдения Open Prices, городские выгрузки и агрегированные минимумы не заполняют цены доставки.</p></div>`);
  const run=async fn=>{if(busy)return;busy=true;const status=$('#sources-status');status.textContent='Загружаем данные…';document.querySelectorAll('.open-sources-ui button,.open-sources-ui input').forEach(el=>el.disabled=true);try{const after=await fn();busy=false;await show();if(after)$('#sources-status').textContent=after;}catch(e){busy=false;if(status.isConnected)status.textContent=e.message;document.querySelectorAll('.open-sources-ui button,.open-sources-ui input').forEach(el=>el.disabled=false);if(!local){$('#sources-check').disabled=true;document.querySelector('[data-source-file="retail-tracker"]').disabled=true;}}};
  $('#sources-back').onclick=api.back;
  $('#sources-check').onclick=()=>run(async()=>{sources=await post('check');return 'Проверка завершена. Статус каждого источника указан отдельно.';});
  document.querySelectorAll('[data-source-load]').forEach(button=>button.onclick=()=>run(async()=>{const id=button.dataset.sourceLoad;let result;
   if(id==='openprices'){try{result=local?await post('openprices'):await fetchOpenPrices();}catch(e){loaded.delete(id);throw e;}}
   else{const r=await fetch('./shopoclick-example.json');if(!r.ok)throw Error('Пример недоступен.');result={data:await r.json(),example:true,fetchedAt:new Date().toISOString()};}
   loaded.set(id,result);return id==='openprices'?`Загружено ${result.stats.observations} наблюдений для нужных сетей Москвы. Нажмите «Показать данные». Это история цен, а не текущие цены доставки.`:'Пример загружен. Его цены не используются в расчёте.';
  }));
  document.querySelectorAll('[data-source-view]').forEach(button=>button.onclick=()=>{const id=button.dataset.sourceView;const refresh=id==='openprices'?async()=>{try{const result=local?await post('openprices'):await fetchOpenPrices();loaded.set(id,result);return result;}catch(e){loaded.delete(id);throw e;}}:null;api.onCatalog(loaded.get(id),refresh).catch(e=>api.toast(e.message));});
  document.querySelectorAll('[data-source-file]').forEach(input=>input.onchange=()=>{const file=input.files[0];if(!file)return;run(async()=>{if(file.size>32*1024*1024)throw Error('Максимальный размер файла — 32 МБ.');const id=input.dataset.sourceFile;let result;
   if(id==='retail-tracker')result=await post('tracker-import',file);
   else{const data=collectorCatalog(JSON.parse(await file.text()),id);result={data,example:false,fetchedAt:new Date().toISOString(),stats:{observations:data.products.length}};}
   loaded.set(id,result);return 'Выгрузка прочитана. Нажмите «Показать данные». Если адрес и время сбора отсутствуют, цены останутся справочными.';
  });});
 }
 return {show};
}
