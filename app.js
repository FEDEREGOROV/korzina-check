import {parseReceipt,mergeReceipts,recognizeReceipt} from './receipt.js';
import {stores,money,number,round,uid,normalize,escapeHTML as esc,parseNumber,emptyBasket,demoBasket,calculate,parseBasketText,validStoredBasket,csvCell} from './core.js?v=1.3.1';
import {createCatalogUI} from './catalog-ui.js?v=1.3.1';
import {createOpenSourcesUI} from './open-sources-ui.js?v=1.3.1';
import {createRetailerCatalogsUI} from './retailer-catalogs-ui.js?v=1.4.0';
const $=s=>document.querySelector(s);
const icon=name=>`<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const KEY='korzina.v1';
let state={version:1,demo:true,active:'samokat',location:'Москва',baskets:{samokat:demoBasket()},history:[]};
let receiptInfo=null;
let storageOK=true,editing=false,search='',importDraft=[],importChannel='bank',importStore='samokat',importTime='',importRaw='',ocrWorker=null,ocrBusy=false,imageURLs=[],toastTimer;
try {const saved=JSON.parse(localStorage.getItem(KEY)||'null');if(saved?.version===1&&stores.some(s=>s.id===saved.active)&&typeof saved.location==='string'&&Object.values(saved.baskets||{}).every(validStoredBasket))state={...state,...saved,history:Array.isArray(saved.history)?saved.history.slice(0,30):[]};}catch{storageOK=false;}
function basket(){return state.baskets[state.active]||(state.baskets[state.active]=emptyBasket());}
function store(){return stores.find(s=>s.id===state.active);}
function persist(){try{localStorage.setItem(KEY,JSON.stringify(state));storageOK=true;}catch{storageOK=false;}$('#saveStatus').textContent=storageOK?'Сохранено в этом браузере':'Автосохранение недоступно — скачайте CSV';}
function changed(){basket().updatedAt=new Date().toISOString();persist();render();}
function toast(text){$('#toast').textContent=text;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,4200);}
function time(date){try{return new Date(date).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});}catch{return 'время не указано';}}
function realMode(){if(!state.demo)return;state.demo=false;state.baskets={};editing=false;search='';$('#search').value='';}
function stat(label,value,type,symbol){return `<div class="stat"><div><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div><div class="stat-icon ${type}">${symbol}</div></div>`;}
function signed(n){return n>0?'+'+money(n):money(n);}
function render(){
  const b=basket(),c=calculate(b),s=store();
  $('#locationLabel').textContent=state.location;
  $('#storeTabs').innerHTML=stores.map(x=>`<button role="tab" class="store-tab" aria-selected="${x.id===state.active}" data-store="${x.id}"><span class="store-logo ${x.id}">${x.logo}</span>${x.name}</button>`).join('');
  $('#modeNotice').innerHTML=state.demo?'<span class="pill">Пример сравнения</span><span>Цены ниже — демонстрационные, не текущие цены магазинов.</span><button class="text-button" data-action="start">Перейти к своей корзине</button>':`<span class="pill">По вашим данным</span><span>${b.updatedAt?'Последнее изменение: '+esc(time(b.updatedAt)):'Загрузите скриншот корзины.'}</span><button class="text-button" data-action="catalog">${catalogUI.hasCatalog()?'Проверить каталог и цены':'Подключить цены поставщика'}</button>`;
  const coverage=catalogUI.matchingStatus();
  $('#priceCoverage').innerHTML=!state.demo&&b.rows.some(r=>r.direct===null)&&coverage.provider&&!coverage.allowed?`<div class="catalog-unavailable"><strong>${esc(s.name)}: подходящие цены магазина не загружены</strong><p>${esc(coverage.message)} ${esc(coverage.provider)} · записей этой сети: ${coverage.count}.</p><div class="catalog-actions"><button class="button subtle small" data-action="open-sources">Выбрать источник</button><button class="button subtle small" data-action="direct-import">Добавить скриншот магазина</button></div></div>`:'';
  const preview=c.complete;
  $('#stats').innerHTML=stat('Разница в ценах товаров',preview?`${c.markup>0?'+':''}${number(c.markup)}<span class="stat-unit">₽</span>`:'—','peach','≋')+stat('Кешбэк в Т-Банке',preview?`${number(c.bank.cashback)}<span class="stat-unit">₽</span>`:'—','yellow','%')+stat('Ваша выгода',c.ready?`${number(Math.abs(c.saving))}<span class="stat-unit">₽</span>`:'—','',icon('bag'));
  $('#itemCount').textContent=b.rows.length;
  $('#basketSubtitle').textContent=state.demo?'Одинаковые товары и количество':`${s.name} · ${b.sources.bank?'Т-Банк: '+time(b.sources.bank):'Т-Банк: нет скриншота'} · ${b.sources.direct?'магазин: '+time(b.sources.direct):'магазин: нет скриншота'}`;
  $('#directHeading').innerHTML=`<span class="store-logo table-logo ${s.id}" style="width:17px;height:17px;font-size:12px;border-radius:4px;vertical-align:middle;margin-right:3px">${s.logo}</span> ${s.name}`;
  renderRows();renderSummary(c);
  $('#verification').innerHTML=state.demo?'':`<label class="check-label"><input type="checkbox" data-verify="verified" ${b.verified?'checked':''}>Подтверждаю: одинаковый адрес доставки, товары, упаковки и количество; цены проверены и актуальны для сравнения.</label><label class="check-label"><input type="checkbox" data-verify="feesVerified" ${b.feesVerified?'checked':''}>Проверены доставка, сборы, скидки и условия кешбэка в обеих корзинах. <button class="text-button" data-action="fees">Настроить</button></label>`;
  if(!storageOK)$('#saveStatus').textContent='Автосохранение недоступно — скачайте CSV';
}
function renderRows(){
  const b=basket(),visible=b.rows.filter(r=>normalize(r.name+' '+r.size).includes(normalize(search)));
  $('#basketRows').innerHTML=visible.length?visible.map(r=>{
    const diff=r.bank!==null&&r.direct!==null?round((r.bank-r.direct)*r.qty):null;
    return `<tr data-row="${r.id}"><td><div class="product"><div class="product-art ${esc(r.art||'')}" aria-hidden="true">${esc(r.emoji||'🛍️')}</div><div>${editing?`<input class="edit-input name-input" data-row-field="name" aria-label="Название товара" value="${esc(r.name)}"><input class="edit-input name-input" data-row-field="size" aria-label="Упаковка ${esc(r.name)}" placeholder="Упаковка, вес" value="${esc(r.size||'')}">`:`<div class="product-name">${esc(r.name)}</div><div class="product-meta">${esc(r.size||'Проверьте упаковку')}</div>${r.catalogSource?`<div class="product-meta">Источник: ${esc(r.catalogSource.provider)} · ${esc(time(r.catalogSource.observedAt))}</div>`:''}`}</div></div></td><td>${editing?`<input class="edit-input" type="number" min="0.01" step="0.01" data-row-field="qty" aria-label="Количество ${esc(r.name)}" value="${r.qty}">`:`<span class="qty">${number(r.qty)} ${r.unit||'шт'}.</span>`}</td>${['bank','direct'].map(k=>`<td>${editing?`<input class="edit-input" type="number" min="0.01" step="0.01" data-row-field="${k}" aria-label="Цена ${k==='bank'?'Т-Банк':'магазин'} ${esc(r.name)}" value="${r[k]??''}" placeholder="—">`:r[k]===null?'<span class="missing">нет цены</span>':money(r[k])}</td>`).join('')}<td><span class="delta ${diff===0?'zero':diff<0?'negative':''}">${diff===null?'—':diff===0?'одинаково':signed(diff)}</span></td><td><button class="icon-button row-delete" data-delete="${r.id}" aria-label="Удалить ${esc(r.name)}">${icon('trash')}</button></td></tr>`;
  }).join(''):`<tr><td colspan="6"><div class="empty-state">${icon('bag')}${search?'Товаров с таким названием нет.':'Здесь будет ваша корзина.<br>Добавьте скриншот или введите товары.'}${search?'':'<br><button class="button primary" data-action="import">Загрузить скриншот</button>'}</div></td></tr>`;
  const c=calculate(b);
  $('#basketFoot').innerHTML=b.rows.length?`<tr><td>Стоимость товаров</td><td></td><td>${money(c.bank.goods)}${!c.complete?'*':''}</td><td>${money(c.direct.goods)}${!c.complete?'*':''}</td><td class="delta">${c.complete?signed(c.markup):'неполные данные'}</td><td></td></tr>`:'';
  document.querySelectorAll('[data-action="edit"]').forEach(el=>el.textContent=editing?'Готово':'Редактировать цены');
}
function renderSummary(c){
  const b=basket();let title,amount,detail,badge;
  if(!c.ready){
    badge='Пока недостаточно данных';amount='Сначала проверим';
    if(!b.rows.length){title='Где выгоднее заказать?';detail='Загрузите корзину из Т-Банка и те же товары из приложения магазина.';}
    else if(!c.complete){title='Нужны цены с обеих сторон';detail='Добавьте недостающие цены. Неполная корзина не даёт достоверного результата.';}
    else if(c.bank.belowMinimum||c.direct.belowMinimum){title='Не достигнут минимум заказа';detail='Стоимость товаров ниже указанного минимума одной из доставок.';}
    else if(c.bank.invalidDiscount||c.direct.invalidDiscount){title='Проверьте сумму скидки';detail='Скидка не может быть больше стоимости товаров.';}
    else {title='Подтвердите условия';detail='Проверьте товары, адрес, доставку и кешбэк. Затем отметьте два пункта под корзиной.';}
  }else if(Math.abs(c.saving)<.01){badge='Расчёт готов';title='Одинаково по стоимости';amount='0';detail='После доставки, скидок и кешбэка обе корзины стоят одинаково.';}
  else{badge=state.demo?'На демонстрационных данных':'По проверенным вами данным';title=c.saving>0?'Через Т-Банк выгоднее на':'В приложении магазина выгоднее на';amount=number(Math.abs(c.saving));detail=c.saving>0?`Кешбэк перекрывает разницу. Экономия ${number(c.direct.net?Math.abs(c.saving)/c.direct.net*100:0)}% от прямого заказа.`:'Разница в ценах и условиях больше, чем выгода от кешбэка Т-Банка.';}
  $('#resultCard').classList.toggle('pending',!c.ready);
  $('#resultCard').innerHTML=`<div class="result-badge">${icon(c.ready?'check':'info')}${badge}</div><div class="result-title">${title}</div><div class="result-amount">${amount}${c.ready?' <span>₽</span>':''}</div><p class="result-detail">${detail}</p><button class="result-button" data-action="${state.demo?'start':c.ready?'save-comparison':'import'}">${state.demo?'Проверить свою корзину':c.ready?'Сохранить сравнение':'Добавить скриншот'}</button>`;
  const row=(name,a,z,cls='')=>`<div class="calc-row ${cls}"><span>${name}</span><span>${money(a)}</span><span>${money(z)}</span></div>`;
  $('#calculationRows').innerHTML=`<div class="calc-header"><span></span><span>Т-Банк</span><span>${store().name}</span></div>${row('Товары',c.bank.goods,c.direct.goods)}${row('Доставка',b.bank.delivery,b.direct.delivery)}${row('Сборы',b.bank.service,b.direct.service)}${row('Скидки',-c.bank.discount,-c.direct.discount)}${row('К оплате',c.bank.pay,c.direct.pay)}${row('Кешбэк',-c.bank.cashback,-c.direct.cashback,'cashback')}${row('После кешбэка',c.bank.net,c.direct.net,'total')}<p class="inline-note">${!c.complete?'* Суммы предварительные: заполнены не все цены.':c.capBlocks?'Лимит кешбэка Т-Банка не позволяет перекрыть разницу.':Number.isFinite(c.breakEven)?`Для равной стоимости нужен кешбэк Т-Банка от ${number(c.breakEven)}% с учётом указанных условий.`:'На товары с кешбэком нет базы для расчёта.'}</p>`;
}
const modal=$('#modal');
function open(title,html){$('#modalTitle').textContent=title;$('#modalBody').innerHTML=html;$('#modal .modal-top button').disabled=false;if(!modal.open)modal.showModal();modal.scrollTop=0;$('#modalBody').scrollTop=0;}
function close(){if(ocrBusy){toast('Дождитесь окончания распознавания.');return;}modal.close();imageURLs.forEach(URL.revokeObjectURL);imageURLs=[];}
function showImport(channel='bank'){
  receiptInfo=null;importDraft=[];importRaw='';importChannel=channel;importStore=state.active;importTime=new Date().toISOString();
  open('Добавить корзину по скриншоту',`<p class="modal-copy">Загрузите корзину из «Супермаркетов» Т-Банка. Подключённый каталог обновится перед распознаванием. Если каталога нет, добавьте также скриншоты из приложения магазина. Проверьте каждую строку.</p><div class="import-options"><label class="field">Откуда корзина<select id="importChannel"><option value="bank" ${channel==='bank'?'selected':''}>Т-Банк · Супермаркеты</option><option value="direct" ${channel==='direct'?'selected':''}>Приложение магазина</option></select></label><label class="field">Магазин<select id="importStore">${stores.map(s=>`<option value="${s.id}" ${s.id===state.active?'selected':''}>${s.name}</option>`).join('')}</select></label></div><div class="dropzone" id="dropzone">${icon('upload')}<p>Загрузите скриншоты корзины</p><small>PNG, JPG или WebP · до 12 МБ каждый · до 8 файлов<br>Уберите адрес и личные данные, если они закрывают товары.</small><input type="file" id="screenshotFiles" accept="image/png,image/jpeg,image/webp" multiple aria-label="Скриншоты корзины"></div><p class="privacy-note">${icon('shield')}Распознавание выполняется на вашем устройстве. Изображения не отправляются на сервер и не сохраняются после закрытия окна.</p><div id="ocrProgress"></div><div id="imagePreviews" class="screenshot-previews"></div><div class="divider-text">ИЛИ ВСТАВЬТЕ ТЕКСТ</div><label class="field">Список товаров<textarea id="pasteText" placeholder="Молоко 3,2% 900 мл; 129; 1&#10;Яйца С1 10 шт; 179; 2"></textarea><small>Формат: название; цена за упаковку; количество. Также можно вставить распознанный текст с символом ₽.</small></label><div class="modal-actions"><button class="button subtle" data-action="close">Отмена</button><button class="button primary" data-action="parse-text">Разобрать текст</button></div>`);
  const dz=$('#dropzone');dz.addEventListener('dragover',e=>{e.preventDefault();dz.classList.add('drag-over');});dz.addEventListener('dragleave',()=>dz.classList.remove('drag-over'));dz.addEventListener('drop',e=>{e.preventDefault();dz.classList.remove('drag-over');recognizeFiles([...e.dataTransfer.files]);});
}
function readImportOptions(){importChannel=$('#importChannel')?.value||importChannel;importStore=$('#importStore')?.value||importStore;}
function progress(text,value=0){const host=$('#ocrProgress');if(host)host.innerHTML=`<div class="progress-wrap"><p>${esc(text)}</p><progress max="1" value="${Math.max(0,Math.min(1,value))}"></progress></div>`;}
async function prepareImage(file){
  const bitmap=await createImageBitmap(file);if(bitmap.width*bitmap.height>45e6){bitmap.close();throw new Error('Слишком большое разрешение. Разделите длинный скриншот на части.');}
  const scale=Math.min(2,Math.max(1,1400/bitmap.width),3600/bitmap.width,12000/bitmap.height);
  const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();return canvas;
}
async function recognizeFiles(files){
  if(ocrBusy)return;readImportOptions();
  if(!files.length)return;
  if(files.length>8){toast('Добавьте не более 8 скриншотов за один раз.');return;}
  if(files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>12*1024*1024)){toast('Подойдут PNG, JPG, WebP размером до 12 МБ.');return;}
  ocrBusy=true;document.querySelectorAll('#modal button,#modal select,#modal input,#modal textarea').forEach(el=>el.disabled=true);let result='';const receipts=[];
  try{
    if(importChannel==='bank'){progress('Обновляем подключённый каталог…',.01);await catalogUI.beforeImport();}
    if(!window.Tesseract)throw new Error('Не загрузился модуль распознавания. Обновите страницу или используйте вставку текста.');
    progress('Подготавливаем распознавание. При первом запуске это может занять минуту…',.04);
    if(!ocrWorker)ocrWorker=await Tesseract.createWorker('rus+eng',1,{workerPath:new URL('./worker.min.js',import.meta.url).href,corePath:new URL('./',import.meta.url).href,langPath:new URL('./',import.meta.url).href.replace(/\/$/,''),logger:m=>{if(m.status==='recognizing text')progress('Распознаём товары и цены…',m.progress);}});
    await ocrWorker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.AUTO,preserve_interword_spaces:'1',user_defined_dpi:'150'});
    for(let i=0;i<files.length;i++){
      progress(`Скриншот ${i+1} из ${files.length}…`,i/files.length);
      const url=URL.createObjectURL(files[i]);imageURLs.push(url);const img=document.createElement('img');img.src=url;img.alt=`Скриншот ${i+1}`;$('#imagePreviews').append(img);
      const canvas=await prepareImage(files[i]);await ocrWorker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.AUTO,tessedit_char_whitelist:''});const {data}=await ocrWorker.recognize(canvas,{}, {text:true,blocks:true});result+=data.text+'\n';const detailed=await recognizeReceipt(canvas,ocrWorker,p=>progress('Читаем строки скриншота '+(i+1)+'…',p));const parsed=detailed.rows.length?{...detailed,cancelled:/заказ\s+отмен[её]н/i.test(data.text)}:parseReceipt(data,canvas.width,canvas.height);receipts.push(parsed);
    }
    importRaw=result;receiptInfo=mergeReceipts(receipts);ocrBusy=false;review(receiptInfo.rows.length?receiptInfo.rows:parseBasketText(result).rows);
  }catch(error){
    ocrBusy=false;$('#ocrProgress').innerHTML=`<div class="error-box">${esc(error.message||'Не удалось распознать изображение. Попробуйте другой скриншот или введите товары текстом.')}</div>`;document.querySelectorAll('#modal button,#modal select,#modal input,#modal textarea').forEach(el=>el.disabled=false);if(ocrWorker){try{await ocrWorker.terminate();}catch{}ocrWorker=null;}
  }
}
function review(rows){
  importDraft=rows.slice(0,150).map(r=>({...r,id:uid(),target:'new'}));
  const b=state.demo?emptyBasket():state.baskets[importStore]||emptyBasket();const seen=new Set();
  importDraft.forEach(r=>{
    const matches=b.rows.filter(x=>normalize(x.name+' '+(x.size||''))===normalize(r.name)&&x[importChannel]===null&&!seen.has(x.id));
    if(matches.length===1){r.target=matches[0].id;seen.add(r.target);}
  });
  renderReview();
}
function renderReview(){
  const targetBasket=state.demo?emptyBasket():state.baskets[importStore]||emptyBasket();
  open('Проверьте распознанные товары',`<p class="modal-copy">${importChannel==='bank'?'Т-Банк':'Приложение магазина'} · ${stores.find(s=>s.id===importStore).name}. Цена — за упаковку или за 1 кг для весового товара. Суммы строк заказа автоматически разделены на распознанное количество; проверьте результат.</p>${receiptInfo?`<div class="review-note">Распознано: ${importDraft.length} поз. на ${money(importDraft.reduce((sum,r)=>sum+r.price*r.qty,0))} · исключено раскупленных: ${receiptInfo.excluded.length} · убрано повторов: ${receiptInfo.duplicates}. ${receiptInfo.cancelled?"<strong>Заказ отменён. Эти данные подходят для анализа выбранных товаров, но не подтверждают расходы или начисленный кешбэк.</strong>":""}</div>`:""}<div class="review-note">Названия, вес и зачёркнутые цены могут распознаться с ошибкой. При импорте второй корзины выберите соответствующий товар в последнем столбце. Разные упаковки автоматически не объединяются.</div>${!importDraft.length?'<div class="error-box">Товары с ценами не выделены автоматически. Проверьте текст ниже или добавьте строки вручную.</div>':''}<div class="review-wrap"><table class="review-table"><thead><tr><th>Товар и упаковка</th><th>Цена, ₽</th><th>Кол-во</th><th>Соответствует</th><th></th></tr></thead><tbody>${importDraft.map(r=>`<tr data-draft="${r.id}"><td><input data-draft-field="name" aria-label="Распознанное название" value="${esc(r.name)}">${r.lineTotal?`<small>Строка: ${money(r.lineTotal)} · ${number(r.qty)} ${r.unit||"шт"}</small>`:""}</td><td><input type="number" min="0.01" step="0.01" data-draft-field="price" aria-label="Распознанная цена ${esc(r.name)}" value="${r.price===null?'':Number(r.price.toFixed(2))}"></td><td><input type="number" min="0.01" step="0.001" data-draft-field="qty" aria-label="Распознанное количество ${esc(r.name)}" value="${r.qty??1}"></td><td><select data-draft-field="target" aria-label="Соответствие ${esc(r.name)}"><option value="new">Новый товар</option>${targetBasket.rows.filter(x=>x[importChannel]===null).map(x=>`<option value="${x.id}" ${r.target===x.id?'selected':''}>${esc(x.name+' '+(x.size||''))}</option>`).join('')}</select></td><td><button class="icon-button" data-draft-delete="${r.id}" aria-label="Исключить ${esc(r.name)}">${icon('close')}</button></td></tr>`).join('')}</tbody></table></div><button class="text-button" data-action="draft-add">Добавить строку</button><details style="margin-top:20px"><summary style="font-size:13px;color:#7a8a78;cursor:pointer">Полный распознанный текст</summary><label class="field" style="margin-top:12px"><textarea id="rawText">${esc(importRaw)}</textarea></label><button class="button subtle small" data-action="reparse">Разобрать исправленный текст</button></details>${receiptInfo?.cancelled?'<label class="check-label" style="margin-top:18px"><input id="cancelledConfirm" type="checkbox">Понимаю, что заказ отменён. Импортирую выбранные товары для сравнения, а не фактические расходы.</label>':''}<label class="check-label" style="margin-top:20px"><input id="reviewConfirm" type="checkbox">Я проверил названия, цены, упаковки и количество. Повторяющиеся товары со скриншотов удалены.</label><div class="modal-actions"><button class="button subtle" data-action="import">Назад</button><button class="button primary" data-action="apply-import">Добавить ${importDraft.length?importDraft.length+' товаров':'товары'}</button></div>`);
}
function applyImport(){
  if(!$('#reviewConfirm').checked){toast('Подтвердите проверку распознанных данных.');return;}
  if(!importDraft.length||importDraft.some(r=>!r.name.trim()||!(r.price>0)||!(r.qty>0))){toast('Заполните название, положительную цену и количество.');return;}
  const targets=importDraft.filter(r=>r.target!=='new').map(r=>r.target);if(new Set(targets).size!==targets.length){toast('Один товар нельзя сопоставить с двумя строками.');return;}
  const current=state.demo?emptyBasket():state.baskets[importStore]||emptyBasket();
  for(const row of importDraft){const target=current.rows.find(x=>x.id===row.target);if(target&&target.qty!==row.qty){toast(`Количество «${target.name}» различается. Укажите одинаковое количество в обеих корзинах.`);return;}}
  realMode();state.active=importStore;const b=basket();
  for(const row of importDraft){
    const target=b.rows.find(x=>x.id===row.target);
    if(target){target[importChannel]=row.price;if(importChannel==='direct')delete target.catalogSource;}
    else b.rows.push({id:uid(),name:row.name.trim(),size:'',qty:row.qty,bank:null,direct:null,eligible:true,unit:row.unit||'шт',[importChannel]:row.price});
  }
  b.sources[importChannel]=importTime;b.verified=false;b.feesVerified=false;changed();close();toast(importChannel==='bank'&&catalogUI.hasCatalog()&&!catalogUI.canMatch()?'Корзина добавлена. В выбранном источнике нет подходящих цен магазина.':'Товары добавлены. Проверьте условия и цены магазина.');if(importChannel==='bank'&&catalogUI.canMatch())catalogUI.match();
}
function showFees(){
  const b=basket();
  const fields=[['delivery','Доставка, ₽',false],['service','Сборка, пакеты и другие сборы, ₽',false],['discount','Дополнительная скидка на корзину, ₽',false],['rate','Кешбэк, %',false],['cap','Оставшийся лимит кешбэка, ₽',true],['base','База для кешбэка, ₽',true],['exact','Точный кешбэк из приложения, ₽',true],['minimum','Минимальная сумма товаров, ₽',false]];
  open('Условия заказа и кешбэк',`<p class="modal-copy">Перенесите условия из финального экрана обеих корзин. Скидки на товары уже учтены в ценах; здесь укажите только дополнительную скидку на весь заказ.</p><form id="feesForm"><div class="fee-grid">${['bank','direct'].map(k=>`<section class="fee-column"><h3>${k==='bank'?'<span class="bank-square">Т</span> Т-Банк':esc(store().name)}</h3>${fields.map(([id,label,nullable])=>`<label class="field">${label}<input type="number" min="0" ${id==='rate'?'max="100"':''} step="0.01" data-fee="${k}.${id}" ${nullable?'':'required'} value="${b[k][id]??''}" placeholder="${id==='cap'?'Пусто = без ограничения':id==='base'?'Пусто = товары после скидки':id==='exact'?'Пусто = расчёт по проценту':'0'}"></label>`).join('')}</section>`).join('')}</div><p class="inline-note">Точный кешбэк имеет приоритет над процентом и лимитом: укажите сумму, которую действительно обещает приложение с учётом ваших условий. Бонусные баллы магазина учитывайте в рублях только в той сумме, которую реально сможете использовать. По умолчанию доставка и сборы не входят в базу. Дополнительная скидка распределяется пропорционально; если акция считает иначе, укажите точную базу или кешбэк.</p><div class="modal-actions"><button type="button" class="button subtle" data-action="close">Отмена</button><button type="submit" class="button primary">Сохранить условия</button></div></form>`);
  $('#feesForm').addEventListener('submit',e=>{e.preventDefault();const values={bank:{},direct:{}};for(const input of document.querySelectorAll('[data-fee]')){const [k,f]=input.dataset.fee.split('.');const value=parseNumber(input.value);if((value===null&&!['cap','base','exact'].includes(f))||(value!==null&&(value<0||f==='rate'&&value>100))){toast('Проверьте значения условий заказа.');return;}values[k][f]=value;}
    const b=basket();b.bank=values.bank;b.direct=values.direct;b.feesVerified=false;changed();close();toast('Условия сохранены. Подтвердите их под корзиной.');});
}
function showContext(){open('Адрес для сравнения',`<p class="modal-copy">Москва. Установите один и тот же адрес доставки в Т-Банке и приложении магазина. Здесь достаточно удобного названия района: геолокация не используется.</p><form id="contextForm"><label class="field">Район или метка адреса<input id="contextInput" maxlength="120" required value="${esc(state.location)}" placeholder="Москва, мой район"></label><p class="inline-note">Эта метка не подгружает цены. Она помогает не смешивать корзины для разных адресов.</p><div class="modal-actions"><button type="button" class="button subtle" data-action="close">Отмена</button><button type="submit" class="button primary">Сохранить</button></div></form>`);$('#contextForm').addEventListener('submit',e=>{e.preventDefault();const value=$('#contextInput').value.trim();if(!value)return;state.location=value;catalogUI.invalidate();Object.values(state.baskets).forEach(b=>b.verified=false);persist();render();close();});}
function showHelp(){open('Что сравнивает «Корзина»',`<div class="help-block"><p>Один магазин, один адрес, одни и те же товары. Сервис отвечает, выгоднее ли заказать через «Супермаркеты» Т-Банка или напрямую в приложении сети.</p><h3>Откуда берутся цены</h3><p>Из загруженных вами скриншотов и введённых данных. Доступны загрузка JSON-каталога и подключение выданной поставщиком ссылки в локальной версии сайта. Доступ к данным поставщика оформляется отдельно. Пример и цены без подтверждённого канала доставки не заполняют сравнение. Открытая страница магазина может не показывать вашу цену доставки, поэтому мы не выдаём её за цену в приложении.</p><h3>Как сравнить</h3><ol><li>Соберите одинаковую корзину в двух приложениях для одного адреса.</li><li>Загрузите скриншоты с товарами и ценами. Если экран длинный, добавьте несколько изображений, убрав дубли при проверке.</li><li>Проверьте распознанные названия, упаковки, цены за упаковку и количество. Для второй корзины сопоставьте строки вручную.</li><li>Добавьте доставку, сборы, скидки, процент и оставшийся лимит кешбэка. Отметьте проверку условий.</li></ol><h3>Формула</h3><p>Стоимость после кешбэка = товары − дополнительные скидки + доставка + сборы − ожидаемый кешбэк. «К оплате» показывает сумму списания до возврата кешбэка. Расчёт ведётся для всей корзины; если цены отсутствуют, итоговая рекомендация недоступна.</p><h3>Что важно для точности</h3><p>900 мл и 1 л — разные упаковки. Цены для другого адреса, неподтверждённые скидки, зачёркнутые ценники и будущие баллы могут изменить вывод. Кешбэк индивидуален и зависит от условий вашей акции; по умолчанию новые корзины имеют 0% до ввода ваших условий.</p><h3>Ваши данные</h3><p>Скриншоты распознаются локально с помощью Tesseract.js и не загружаются на сервер. Проверенные названия, цены, метка района и история сохраняются в localStorage этого браузера. Пароль банка не нужен. При желании можно очистить локальные данные в настройках браузера.</p><h3>Магазины</h3><p>${stores.map(s=>`<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.name}</a>`).join(' · ')}. Откройте приложение сети и установите тот же адрес доставки.</p><h3>Официальная информация</h3><p><a href="https://www.tbank.ru/gorod/grocery/" target="_blank" rel="noopener noreferrer">Т-Банк: доставка продуктов и индивидуальный кешбэк</a><br><a href="https://www.perekrestok.ru/delivery" target="_blank" rel="noopener noreferrer">Перекрёсток: адрес и стоимость доставки</a><br><a href="https://github.com/naptha/tesseract.js" target="_blank" rel="noopener noreferrer">Tesseract.js: распознавание текста</a></p></div><div class="modal-actions"><button class="button primary" data-action="close">Понятно</button></div>`);}
function showHistory(){const h=state.history;open('История сравнений',h.length?h.map(x=>`<div class="history-card"><div><strong>${esc(stores.find(s=>s.id===x.store)?.name||'Магазин')}</strong><p>${esc(time(x.date))} · ${esc(x.location)} · ${x.items} поз.</p></div><div><strong class="positive">${money(Math.abs(x.saving))}</strong><p>${x.saving>=0?'В пользу Т-Банка':'В пользу магазина'}</p></div></div>`).join('')+'<p class="inline-note">Сохраняются только проверенные сравнения. История доступна в этом браузере.</p>':'<div class="empty-state">'+icon('clock')+'История пока пуста.<br>После проверки корзины нажмите «Сохранить сравнение».</div>');}
function exportCSV(){const b=basket();if(!b.rows.length){toast('Сначала добавьте товары.');return;}const c=calculate(b),rows=[['Режим',state.demo?'Демонстрационные данные':'Пользовательские данные'],['Магазин',store().name],['Адрес-метка',state.location],['Проверено',c.ready?'Да':'Нет'],['Время экспорта',new Date().toISOString()],[],['Товар','Упаковка','Количество','Цена за упаковку Т-Банк','Цена за упаковку магазин','Разница за количество'],...b.rows.map(r=>[r.name,r.size,r.qty,r.bank,r.direct,r.bank!==null&&r.direct!==null?round((r.bank-r.direct)*r.qty):'']),[],['Показатель','Т-Банк','Магазин'],['Товары',c.bank.goods,c.direct.goods],['Доставка',b.bank.delivery,b.direct.delivery],['Сборы',b.bank.service,b.direct.service],['Доп. скидка',c.bank.discount,c.direct.discount],['К оплате',c.bank.pay,c.direct.pay],['Кешбэк',c.bank.cashback,c.direct.cashback],['После кешбэка',c.bank.net,c.direct.net],['Выгода Т-Банка',c.ready?c.saving:'Нет проверенного расчёта']];const blob=new Blob(['\uFEFF'+rows.map(r=>r.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`korzina-${state.active}-${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
const catalogUI=createCatalogUI({open,close,basket,store,baskets:()=>Object.values(state.baskets),location:()=>state.location,setLocation:value=>{if(value!==state.location)for(const b of Object.values(state.baskets)){b.verified=false;if(b!==basket())for(const r of b.rows)if(r.catalogSource){r.direct=null;delete r.catalogSource;}}state.location=value;},demo:()=>state.demo,changed,toast});
const openSourcesUI=createOpenSourcesUI({open,toast,back:catalogUI.show,onCatalog:catalogUI.useExternal});
const retailerCatalogsUI=createRetailerCatalogsUI({open,toast,onCatalog:catalogUI.useExternal});
document.addEventListener('click',e=>{
  const storeButton=e.target.closest('[data-store]');if(storeButton){state.active=storeButton.dataset.store;search='';$('#search').value='';editing=false;persist();render();return;}
  const del=e.target.closest('[data-delete]');if(del){basket().rows=basket().rows.filter(r=>r.id!==del.dataset.delete);basket().verified=false;changed();return;}
  const draftDel=e.target.closest('[data-draft-delete]');if(draftDel){importDraft=importDraft.filter(r=>r.id!==draftDel.dataset.draftDelete);renderReview();return;}
  const action=e.target.closest('[data-action]')?.dataset.action;if(!action)return;
  if(action==='close')close();
  else if(action==='start'){realMode();changed();showImport();}
  else if(action==='import')showImport();
  else if(action==='direct-import')showImport('direct');
  else if(action==='catalog')catalogUI.show();
  else if(action==='open-sources')openSourcesUI.show();
  else if(action==='retailer-catalogs')retailerCatalogsUI.show();
  else if(action==='help')showHelp();
  else if(action==='fees')showFees();
  else if(action==='context')showContext();
  else if(action==='history')showHistory();
  else if(action==='export')exportCSV();
  else if(action==='edit'){editing=!editing;renderRows();}
  else if(action==='add'){realMode();basket().rows.push({id:uid(),name:'Новый товар',size:'',qty:1,bank:null,direct:null,eligible:true});basket().verified=false;editing=true;changed();}
  else if(action==='parse-text'){readImportOptions();const text=$('#pasteText').value;(importChannel==='bank'?catalogUI.beforeImport():Promise.resolve()).then(()=>{importRaw=text;review(parseBasketText(importRaw).rows);}).catch(e=>toast(e.message));}
  else if(action==='reparse'){importRaw=$('#rawText').value;review(parseBasketText(importRaw).rows);}
  else if(action==='draft-add'){importDraft.push({id:uid(),name:'',price:null,qty:1,target:'new'});renderReview();}
  else if(action==='apply-import'){if(receiptInfo?.cancelled&&!$('#cancelledConfirm')?.checked){toast('Подтвердите, что анализируете отменённый заказ.');return;}applyImport();}
  else if(action==='save-comparison'){const c=calculate(basket());if(state.demo||!c.ready){toast('Сначала проверьте собственную корзину.');return;}state.history.unshift({id:uid(),date:new Date().toISOString(),store:state.active,location:state.location,items:basket().rows.length,saving:c.saving,bank:c.bank.net,direct:c.direct.net});state.history=state.history.slice(0,30);persist();toast('Сравнение сохранено в истории.');}
});
document.addEventListener('change',e=>{
  const input=e.target;
  if(input.id==='screenshotFiles'){recognizeFiles([...input.files]);return;}
  if(input.dataset.verify){basket()[input.dataset.verify]=input.checked;persist();renderSummary(calculate(basket()));const c=calculate(basket());$('#stats').innerHTML=stat('Разница в ценах товаров',c.complete?`${c.markup>0?'+':''}${number(c.markup)}<span class="stat-unit">₽</span>`:'—','peach','≋')+stat('Кешбэк в Т-Банке',c.complete?`${number(c.bank.cashback)}<span class="stat-unit">₽</span>`:'—','yellow','%')+stat('Ваша выгода',c.ready?`${number(Math.abs(c.saving))}<span class="stat-unit">₽</span>`:'—','',icon('bag'));return;}
  if(input.dataset.rowField){const r=basket().rows.find(r=>r.id===input.closest('[data-row]').dataset.row),field=input.dataset.rowField;if(['name','size'].includes(field)){r[field]=input.value.trim();if(r.catalogSource){r.direct=null;delete r.catalogSource;}}else{const value=parseNumber(input.value);if(value===null&&field!=='qty')r[field]=null;else if(value>0)r[field]=value;else{toast('Укажите положительное значение.');renderRows();return;}}if(field==='direct')delete r.catalogSource;basket().verified=false;changed();}
  if(input.dataset.draftField){const r=importDraft.find(r=>r.id===input.closest('[data-draft]').dataset.draft),field=input.dataset.draftField;r[field]=['price','qty'].includes(field)?parseNumber(input.value):input.value;}
});
$('#search').addEventListener('input',e=>{search=e.target.value;renderRows();});
modal.addEventListener('cancel',e=>{if(ocrBusy)e.preventDefault();});
modal.addEventListener('click',e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}});
render();

setInterval(()=>{if(!modal.open&&Object.values(state.baskets).some(b=>b.rows.some(r=>r.catalogSource)))render();},60000);
