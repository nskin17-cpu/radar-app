// ── SAVE BUTTON GUARD (prevents double-click, shows spinner) ──
function withSaveGuard(btn,asyncFn){
  if(!btn||btn.disabled)return;
  const orig=btn.innerHTML;
  btn.disabled=true;
  btn.style.opacity='0.6';
  btn.style.pointerEvents='none';
  btn.innerHTML='<span class="spinner" style="width:14px;height:14px;border-width:2px;display:inline-block;vertical-align:middle;margin-right:6px"></span>Сохранение...';
  asyncFn().catch(e=>{console.error(e);showToast('Ошибка: '+e.message,'error')}).finally(()=>{
    btn.innerHTML=orig;
    btn.disabled=false;
    btn.style.opacity='';
    btn.style.pointerEvents='';
  });
}
// ========== CRM MODULE ==========
let crmOrders=[],crmStock=[],crmCategories=[],crmCategoriesData=[],crmActiveStockCategory='',crmQuickFilter='all',crmYearFilter=new Date().getFullYear(),crmMonthFilter='',crmClients=[],crmClientsYears=[new Date().getFullYear()],crmClientsAllYears=false,crmClientAnalyticsOpen=false,crmStockAnalyticsOpen=false,crmClientProfileState={id:'',openCats:{}};
let crmStockOpenGroups={};
let crmOrderDialogDirty=false,crmOrderDialogInit=false,crmLegacyModeAtOpen=false,crmOrderInputsBound=false;
let crmClientDropdownOpen=false;
const crmPricingDefaults={
  deliveryBaseCity:7200,
  deliveryPerKm:110,
  setupMin:2500,
  setupChairNepalMetal:80,
  setupChairNepal:105,
  setupChairModern:60,
  setupChairModernWood:50,
  setupChairModernCushion:70,
  setupChairLoren:125,
  setupGlass:55,
  setupPlate:45
};
let crmPricing={...crmPricingDefaults};
function crmParseDateLocal(v){
  if(!v)return null;
  const s=String(v).slice(0,10);
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(m){
    const y=Number(m[1]),mo=Number(m[2]),d=Number(m[3]);
    return new Date(y,mo-1,d);
  }
  const dt=new Date(v);
  return Number.isNaN(dt.getTime())?null:dt;
}
function crmFormatDate(v){
  const s=String(v||'').slice(0,10);
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(m)return `${m[3]}.${m[2]}`;
  const dt=crmParseDateLocal(v);
  if(!dt)return '—';
  const dd=String(dt.getDate()).padStart(2,'0');
  const mm=String(dt.getMonth()+1).padStart(2,'0');
  return `${dd}.${mm}`;
}
function crmMonthTitle(v){
  const d=crmParseDateLocal(v);
  if(!d)return 'Без даты';
  return new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric'}).format(d);
}
function crmIsLegacyYearOrder(){
  const start=document.getElementById('crmStartDate')?.value||'';
  const y=Number(String(start).slice(0,4));
  return y===2023||y===2024;
}
function crmSyncLegacyMode(){
  const legacy=crmIsLegacyYearOrder();
  const amount=document.getElementById('crmAmount');
  const itemsTotal=document.getElementById('crmItemsTotal');
  const deliveryCost=document.getElementById('crmDeliveryCost');
  const setupCost=document.getElementById('crmSetupCost');
  if(amount){
    amount.readOnly=false;
    amount.style.background='var(--blue-dim)';
    amount.style.color='var(--blue)';
  }
  if(itemsTotal){
    itemsTotal.readOnly=false;
    itemsTotal.style.background='var(--surface2)';
  }
  if(deliveryCost){
    deliveryCost.style.background='var(--surface)';
  }
  if(setupCost){
    setupCost.style.background='var(--surface)';
  }
}
/** Заказы прошлых лет ведутся без цен: пересчитываем подписи строк состава. */
function crmRefreshRowsForYearMode(){
  const legacy=crmIsLegacyYearOrder();
  const list=document.getElementById('crmItemsList');
  if(!list)return;
  Array.from(list.children).forEach(row=>{
    const nameInp=row.querySelector('[data-name]');
    if(!nameInp)return;
    const s=crmStock.find(x=>x.name===nameInp.value.trim());
    if(s)nameInp.dataset.itemPrice=legacy?0:(Number(s.price)||0);
    else if(legacy)nameInp.dataset.itemPrice=0;
    crmSyncItemRowMeta(row);
  });
}
function crmSyncDateRange(fixEnd=true){
  const start=document.getElementById('crmStartDate');
  const end=document.getElementById('crmEndDate');
  if(!start||!end)return;
  end.min=start.value||'';
  if(fixEnd&&start.value&&end.value&&end.value<start.value)end.value=start.value;
}
function crmApplyPricingConfig(raw){
  if(!raw||typeof raw!=='object')return;
  const n={...crmPricingDefaults};
  Object.keys(n).forEach(k=>{
    const v=Number(raw[k]);
    if(Number.isFinite(v)&&v>=0)n[k]=v;
  });
  crmPricing=n;
}
function crmExtractPricingConfig(resp){
  if(!resp||!resp.success)return null;
  if(resp.config&&typeof resp.config==='object')return resp.config;
  if(Array.isArray(resp.rows)){
    const cfg={};
    resp.rows.forEach(r=>{
      const key=r?.key||r?.name||r?.param;
      const value=r?.value??r?.val??r?.amount;
      if(key!=null)cfg[String(key)]=value;
    });
    return cfg;
  }
  return null;
}
function crmConfirmFullDepositReturn(status, amount){
  return status!=='returned' || !(amount>0) ||
    confirm('Отметить полный возврат залога и снять компенсацию '+fN(amount)+' ₽?');
}
function crmSyncDepositUI(fromManager=false){
  const status=document.getElementById('crmDepositStatus')?.value||'pending';
  const cf=document.getElementById('crmCompensationFields');
  const select=document.getElementById('crmDepositStatus');
  const amount=document.getElementById('crmCompensationAmount');
  if(fromManager && status==='returned' && Number(amount.value)>0){
    if(!crmConfirmFullDepositReturn(status,Number(amount.value))){
      select.value=select.dataset.previous;
      return;
    }
    amount.value='0';
    document.getElementById('crmCompensationNote').value='';
  }
  select.dataset.previous=status;
  if(cf)cf.style.display=status==='returned_comp'||Number(amount.value)>0?'block':'none';
}
// Сохраняем составной адрес в существующем текстовом поле заказа. Старые
// адреса без разметки сохраняются дословно, пока менеджер их не отредактирует.
function crmAddressFields(){
  return ['crmAddressCity','crmAddress','crmAddressVenue'].map(id=>document.getElementById(id));
}
function crmSetAddress(value=''){
  value=String(value||'');
  const fields=crmAddressFields();
  const [city,street,venue]=fields;
  city.value=''; street.value=value; venue.value='';
  if(value.split('\n').every(line=>/^(Город|Адрес|Заведение): /.test(line))){
    const labels=['Город','Адрес','Заведение'];
    fields.forEach((input,i)=>{
      const prefix=labels[i]+': ';
      input.value=value.split('\n').find(line=>line.startsWith(prefix))?.slice(prefix.length)||'';
    });
  }else{
    const old=/^((?:г\.\s*|город\s+)[^,]+|Ростов-на-Дону|Краснодар),\s*(.+)$/iu.exec(value);
    if(old){city.value=old[1];street.value=old[2]}
  }
  fields.forEach(input=>{input.dataset.initial=input.value});
  street.dataset.original=value;
}
function crmDeliveryAddress(){
  const fields=crmAddressFields();
  if(fields.every(input=>input.value===input.dataset.initial))return fields[1].dataset.original||'';
  const labels=['Город','Адрес','Заведение'];
  return fields.map((input,i)=>input.value.trim()?labels[i]+': '+input.value.trim():'').filter(Boolean).join('\n');
}
function crmCheckAddress(notify=false){
  const delivery=document.getElementById('crmDeliveryType').value==='delivery';
  const [city,street]=crmAddressFields();
  const missing=delivery && (!city.value.trim()?city:!street.value.trim()?street:null);
  const message=missing===city?'Укажите город доставки.':missing===street?'Укажите улицу и дом для доставки.':'';
  document.getElementById('crmAddressNotice').textContent=message;
  if(notify && missing){
    showToast(message,'error');
    missing.focus();
  }
  return !missing;
}
function crmSyncDeliveryControls(autoFocus=false){
  const type=document.getElementById('crmDeliveryType')?.value||'pickup';
  const zone=document.getElementById('crmDeliveryZone')?.value||'city';
  const block=document.getElementById('crmDeliveryOptions');
  const km=document.getElementById('crmDeliveryKm');
  if(block)block.style.display=type==='delivery'?'grid':'none';
  document.getElementById('crmDeliveryAddressFields').hidden=type!=='delivery';
  crmCheckAddress();
  if(km)km.disabled=!(type==='delivery'&&zone==='outside');
  if(autoFocus&&type==='delivery'&&zone==='outside')setTimeout(()=>km?.focus(),50);
}
// Расчёты живут в RadarPricing (radar-pricing.js) — здесь только тонкие обёртки,
// чтобы форма, список заказов и PDF считали по одним и тем же правилам.
function crmCalcDeliveryCost(){
  return RadarPricing.calcDelivery({
    deliveryType:document.getElementById('crmDeliveryType')?.value||'pickup',
    deliveryZone:document.getElementById('crmDeliveryZone')?.value||'city',
    deliveryKm:Number(document.getElementById('crmDeliveryKm')?.value||0)
  },crmPricing);
}
function crmItemSetupRate(name,category,explicitRate){
  return RadarPricing.setupRateFor(name,category,crmPricing,explicitRate);
}
function crmCalcSetupCost(){
  return RadarPricing.calcSetup(crmGetItems(),crmPricing);
}
function crmApplyZeroClearBehavior(scope){
  scope.querySelectorAll('input[type="number"]').forEach(inp=>{
    if(inp.dataset.zeroClear==='off')return;
    if(inp.dataset.zeroClearBound==='1')return;
    inp.dataset.zeroClearBound='1';
    inp.addEventListener('focus',()=>{
      if(inp.value==='0'){
        inp.value='';
        setTimeout(()=>{try{inp.select();}catch{}},0);
      }
    });
    inp.addEventListener('input',()=>{
      if(/^0\d+$/.test(inp.value))inp.value=String(Number(inp.value));
    });
  });
}
function crmPositionClientDropdown(){
  const dropdown=document.getElementById('crmClientDropdown');
  const input=document.getElementById('crmClient');
  if(!dropdown||!input)return;
  const rect=input.getBoundingClientRect();
  if(window.innerWidth<=768){
    dropdown.style.top=`${Math.round(rect.bottom+6)}px`;
  }else{
    dropdown.style.top='calc(100% + 6px)';
  }
}
function crmRenderClientDropdown(query=''){
  const dropdown=document.getElementById('crmClientDropdown');
  if(!dropdown)return;
  document.getElementById('crmClient')?.removeAttribute('aria-activedescendant');
  const q=String(query||'').toLowerCase().trim();
  const matches=crmClients
    .filter(c=>!q||[c.name,c.company,c.phone].join(' ').toLowerCase().includes(q))
    .slice(0,30);
  if(!matches.length){
    dropdown.innerHTML='<div style="padding:10px 12px;font-size:12px;color:var(--text3)">Ничего не найдено</div>';
    return;
  }
  dropdown.innerHTML=matches.map((c,i)=>`<button type="button" class="crm-client-option" id="crmClientOption${i}" role="option" aria-selected="false" tabindex="-1" data-name="${esc(c.name)}"><strong>${esc(c.name)}</strong><span>${esc(c.company||'—')} ${c.phone?`· ${esc(c.phone)}`:''}</span></button>`).join('');
  dropdown.scrollTop=0;
}
function crmOpenClientDropdown(forceAll){
  const input=document.getElementById('crmClient');
  const dropdown=document.getElementById('crmClientDropdown');
  const toggle=document.getElementById('crmClientToggle');
  if(!input||input.disabled||!dropdown)return;
  crmPositionClientDropdown();
  crmRenderClientDropdown(forceAll?'':input.value);
  dropdown.style.display='block';
  crmClientDropdownOpen=true;
  input.setAttribute('aria-expanded','true');
  toggle?.setAttribute('aria-expanded','true');
  if(toggle)toggle.textContent='▲';
}
function crmCloseClientDropdown(){
  if(!crmClientDropdownOpen)return;
  const input=document.getElementById('crmClient');
  const dropdown=document.getElementById('crmClientDropdown');
  const toggle=document.getElementById('crmClientToggle');
  if(dropdown)dropdown.style.display='none';
  crmClientDropdownOpen=false;
  input?.removeAttribute('aria-activedescendant');
  input?.setAttribute('aria-expanded','false');
  toggle?.setAttribute('aria-expanded','false');
  if(toggle)toggle.textContent='▼';
}
function crmToggleClientDropdown(){
  if(crmClientDropdownOpen)crmCloseClientDropdown();
  else{
    document.getElementById('crmClient')?.focus({preventScroll:true});
    crmOpenClientDropdown(true);
  }
}
function crmPickClient(name){
  const input=document.getElementById('crmClient');
  if(!input||input.disabled)return;
  input.value=name;
  crmCloseClientDropdown();
  input.dispatchEvent(new Event('change',{bubbles:true}));
}
function crmClientPickerKey(e){
  if(e.isComposing)return;
  if(e.key==='Escape'&&crmClientDropdownOpen){
    e.preventDefault();
    e.stopPropagation(); // Первый Escape закрывает только список, не окно заказа.
    crmCloseClientDropdown();
    return;
  }
  if(e.key==='Tab'){crmCloseClientDropdown();return}
  if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
  const dropdown=document.getElementById('crmClientDropdown');
  if(e.key==='Enter'){
    const option=dropdown.querySelector('[aria-selected="true"]');
    if(crmClientDropdownOpen&&option){
      e.preventDefault();
      crmPickClient(option.dataset.name);
    }
    return;
  }
  e.preventDefault();
  if(!crmClientDropdownOpen)crmOpenClientDropdown(false);
  const options=Array.from(dropdown.querySelectorAll('.crm-client-option'));
  if(!options.length)return;
  const i=options.findIndex(option=>option.classList.contains('active'));
  const next=e.key==='ArrowDown'?(i+1)%options.length:(i<=0?options.length-1:i-1);
  options.forEach((option,index)=>{
    option.classList.toggle('active',index===next);
    option.setAttribute('aria-selected',String(index===next));
  });
  e.currentTarget.setAttribute('aria-activedescendant',options[next].id);
  options[next].scrollIntoView({block:'nearest'});
}
function crmBindDialogInputs(){
  if(crmOrderInputsBound)return;
  const m=document.getElementById('crmOrderModal');
  if(!m)return;
  crmOrderInputsBound=true;
  document.getElementById('crmDeliveryAddressFields').addEventListener('input',()=>crmCheckAddress());
  m.addEventListener('input',()=>{if(!crmOrderDialogInit)crmOrderDialogDirty=true});
  m.addEventListener('change',()=>{if(!crmOrderDialogInit)crmOrderDialogDirty=true});
  crmApplyZeroClearBehavior(m);
  const start=document.getElementById('crmStartDate');
  const end=document.getElementById('crmEndDate');
  start?.addEventListener('focus',()=>{try{start.showPicker?.()}catch{}});
  end?.addEventListener('focus',()=>{try{end.showPicker?.()}catch{}});
  document.getElementById('crmDeliveryType')?.addEventListener('change',()=>{const dc=document.getElementById('crmDeliveryCost');if(dc)dc.dataset.manual='';crmSyncDeliveryControls();crmCalcTotal()});
  document.getElementById('crmDeliveryZone')?.addEventListener('change',()=>{const dc=document.getElementById('crmDeliveryCost');if(dc)dc.dataset.manual='';crmSyncDeliveryControls(true);crmCalcTotal()});
  document.getElementById('crmDeliveryKm')?.addEventListener('input',()=>{const dc=document.getElementById('crmDeliveryCost');if(dc)dc.dataset.manual='';crmCalcTotal();});
  document.getElementById('crmDeliveryCost')?.addEventListener('input',e=>{e.target.dataset.manual='1';crmCalcTotal();});
  document.getElementById('crmSetupCost')?.addEventListener('input',e=>{e.target.dataset.manual='1';crmCalcTotal();});
  document.getElementById('crmDiscount')?.addEventListener('input',()=>{crmClearDerivedManual('discount');crmCalcTotal()});
  document.getElementById('crmExtraChargeAmount')?.addEventListener('input',()=>{crmClearDerivedManual('extra');crmCalcTotal()});
  document.getElementById('crmItemsTotal')?.addEventListener('input',e=>{e.target.dataset.manual='1';crmCalcTotal()});
  document.getElementById('crmAmount')?.addEventListener('input',e=>{e.target.dataset.manual='1';crmSyncPaidAndRemaining();crmScheduleAutosave()});
  document.getElementById('crmBudget')?.addEventListener('input',e=>{e.target.dataset.manual='1';crmScheduleAutosave()});
  document.getElementById('crmComment')?.addEventListener('input',()=>crmSyncCommentBlock(false));
  document.getElementById('crmPaidAmount')?.addEventListener('input',()=>{crmSyncPaidAndRemaining();crmScheduleAutosave()});
  document.getElementById('crmPayment')?.addEventListener('change',({target})=>{
    const paid=document.getElementById('crmPaidAmount');
    if(target.value==='prepaid'){
      const amount=crmPrepayment(Number(document.getElementById('crmAmount').value),Number(paid.value));
      if(amount==null){target.value=target.dataset.previous;return}
      paid.value=amount;
    }
    target.dataset.previous=target.value;
    crmSyncPaidAndRemaining();
  });
  // Автосохранение на любое изменение формы, включая текстовые поля и селекты.
  m.addEventListener('input',()=>crmScheduleAutosave());
  m.addEventListener('change',()=>crmScheduleAutosave());
  const clientInput=document.getElementById('crmClient');
  const clientDropdown=document.getElementById('crmClientDropdown');
  clientInput?.addEventListener('focus',()=>crmOpenClientDropdown(false));
  clientInput?.addEventListener('input',e=>crmOpenClientDropdown(false));
  clientInput?.addEventListener('keydown',crmClientPickerKey);
  clientInput?.addEventListener('change',e=>crmClientApplyToOrder(e.target.value));
  // Не переводим фокус на кнопку до click. На телефоне сохраняем прокрутку списка.
  const clientPicker=clientInput?.closest('.crm-client-picker');
  clientPicker?.addEventListener('mousedown',e=>{
    if(e.target.closest('.crm-client-option,#crmClientToggle'))e.preventDefault();
  });
  clientDropdown?.addEventListener('click',e=>{
    const option=e.target.closest('.crm-client-option');
    if(option)crmPickClient(option.dataset.name);
  });
  clientPicker?.addEventListener('focusout',e=>{
    if(!e.currentTarget.contains(e.relatedTarget))crmCloseClientDropdown();
  });
  window.addEventListener('resize',crmPositionClientDropdown);
}
function crmHandleStartDateChange(){
  crmSyncDateRange(true);
  const prevLegacy=crmLegacyModeAtOpen;
  const nowLegacy=crmIsLegacyYearOrder();
  crmSyncLegacyMode();
  if(prevLegacy!==nowLegacy)crmRefreshRowsForYearMode();
  crmLegacyModeAtOpen=nowLegacy;
  crmSyncDeliveryControls();
  crmCalcTotal();
}
function crmCanCloseOrderDialog(){
  if(!document.getElementById('crmOrderModal')?.classList.contains('active'))return true;
  if(!crmOrderDialogDirty)return true;
  showToast('Есть несохранённые изменения. Нажмите Отмена или Сохранить.','error');
  return false;
}
function crmCancelOrderDialog(){
  // «Отмена» отменяет только незаписанный черновик. Всё, что уже успело уйти
  // в очередь автосохранения, остаётся сохранённым — иначе кнопка молча
  // удаляла бы данные, которые пользователь считает записанными.
  clearTimeout(crmAutosaveTimer);
  crmAutosaveEnabled=false;
  crmOrderDialogDirty=false;
  crmClearDraft();
  closeModal('crmOrderModal',true);
}
async function crmFillSetupRates(){
  const toUpdate=crmStock.filter(s=>!Number(s.setupRate));
  if(!toUpdate.length)return;
  for(const s of toUpdate){
    const rate=crmItemSetupRate(s.name,s.category);
    if(!rate)continue;
    s.setupRate=rate;
    await api('updateStockItem',{item:{...s,qty:undefined}});
    sbBackup('upsertStockItem',s);
  }
}
let crmInitDone=false;
async function crmInit(){
  // Сначала показываем локальный кэш — приложение открывается мгновенно и работает
  // даже без сети; затем поверх ложатся свежие данные.
  const cached=RadarStore.applyPendingOps(RadarStore.getOrdersCache());
  if(cached.length&&!crmOrders.length){crmOrders=cached;crmRenderAll()}
  // Неотправленные изменения прошлой сессии уходят на сервер до того,
  // как мы прочитаем данные, — иначе свежий заказ мог бы «пропасть» из списка.
  if(RadarStore.pendingCount())await RadarStore.flush({force:true});

  const[r1,r2,r3,r4,r5]=await Promise.all([api('getOrders'),api('getStock'),api('getPricingConfig'),api('getCategories'),api('getClients')]);
  if(r1.success)crmOrders=(r1.orders||[]).map(crmNormalize);
  else showToast('Не удалось загрузить заказы: '+(r1.error||'нет связи'),'error');
  if(r1.fromCache)showToast('Заказы показаны из локальной копии — нет связи с Supabase','info');
  if(r2.success)crmStock=r2.stock||[];
  if(r4?.success&&(r4.categories||[]).length){
    crmCategoriesData=r4.categories||[];
  }
  // Merge categories from sheet + stock (so new stock categories always appear)
  const catFromSheet=crmCategoriesData.map(c=>c.name);
  const catFromStock=crmStock.map(s=>s.category).filter(Boolean);
  crmCategories=[...new Set([...catFromSheet,...catFromStock])].sort();
  // Add missing stock categories to crmCategoriesData for setupRate lookup
  crmCategories.forEach(name=>{
    if(!crmCategoriesData.some(c=>c.name===name)){
      const stockItem=crmStock.find(s=>s.category===name);
      crmCategoriesData.push({id:name,name,setupRate:Number(stockItem?.setupRate||0)});
    }
  });
  if(r5?.success&&Array.isArray(r5.clients))crmClients=crmDedupClients(r5.clients);
  else crmClients=[];
  crmApplyPricingConfig(crmExtractPricingConfig(r3));
  crmRenderAll();
  crmFillSetupRates();
  crmInitDone=true;
  crmOfferDraftRecovery();
}

/**
 * Если прошлая сессия оборвалась на середине заполнения формы,
 * предлагаем вернуться к черновику вместо того, чтобы молча его потерять.
 */
function crmOfferDraftRecovery(){
  const d=crmReadDraft();
  if(!d)return;
  const f=d.form||{};
  const alreadySaved=f.id&&crmOrders.some(o=>o.id===f.id);
  if(alreadySaved){crmClearDraft();return}
  const when=new Date(d.at).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const who=f.clientName||'без клиента';
  if(confirm(`Найден незаконченный заказ (${who}, ${when}). Открыть его?`))crmRestoreDraft(d);
  else crmClearDraft();
}
function crmRestoreDraft(d){
  crmOpenDialog('');
  const f=d.form||{};
  const set=(id,v)=>{const el=document.getElementById(id);if(el&&v!=null&&v!=='')el.value=v};
  crmOrderDialogInit=true;
  set('crmOrderBranch',f.branchId||'rostov');set('crmClient',f.clientName);set('crmPhone',f.clientPhone);set('crmCompany',f.companyName);
  set('crmStartDate',f.startDate);set('crmEndDate',f.endDate);crmSetAddress(f.deliveryAddress);
  set('crmStatus',f.status);set('crmPayment',f.paymentStatus);set('crmDeliveryType',f.deliveryType);
  set('crmDeliveryZone',f.deliveryZone);set('crmDeliveryKm',f.deliveryKm);set('crmCarryFloor',f.carryFloor);
  set('crmDiscount',f.discount);set('crmDeposit',f.depositAmount);set('crmComment',f.comment);
  set('crmExtraChargeAmount',f.extraChargeAmount);set('crmExtraChargeNote',f.extraChargeNote);
  document.getElementById('crmItemsList').innerHTML='';
  (f.items||[]).filter(i=>i.name).forEach(i=>crmAddItemRow(i));
  if(!(f.items||[]).filter(i=>i.name).length)crmAddItemRow();
  crmSetPackagingFields(crmGetItems(),f.packaging||{});
  crmSyncDeliveryControls();
  crmOrderDialogInit=false;
  crmCalcTotal();
  showToast('Черновик восстановлен','success');
}
// Единая модель заказа живёт в RadarStore. Прежняя версия этой функции теряла
// deliveryZone, deliveryKm, extraChargeAmount и extraChargeNote: они сохранялись,
// но при следующей загрузке обнулялись, потому что нормализация о них не знала.
function crmNormalize(o){return RadarStore.normalizeOrder(o)}
function crmNormalizeClient(c){
  return{
    id:String(c?.id||''),
    name:String(c?.name||c?.clientName||'').trim(),
    company:String(c?.company||c?.companyName||'').trim(),
    phone:String(c?.phone||c?.clientPhone||'').trim(),
    proDiscount:Number(c?.proDiscount||c?.pro_discount||0)||0,
    city:String(c?.city||'Ростов-на-Дону').trim(),
    comment:String(c?.comment||'').trim()
  };
}
function crmClientKey(name){
  return String(name||'').toLowerCase().replace(/\s+/g,' ').trim();
}
function crmDedupClients(list){
  const out=[];
  const byName={};
  (list||[]).forEach((raw,ix)=>{
    const c=crmNormalizeClient(raw);
    const key=crmClientKey(c.name);
    if(!key)return;
    const found=byName[key];
    if(found==null){
      if(!c.id)c.id='LOCAL_'+ix;
      byName[key]=out.length;
      out.push(c);
      return;
    }
    const cur=out[found];
    if(!cur.phone&&c.phone)cur.phone=c.phone;
    if(!cur.company&&c.company)cur.company=c.company;
    if((Number(cur.proDiscount)||0)<(Number(c.proDiscount)||0))cur.proDiscount=Number(c.proDiscount)||0;
  });
  return out.sort((a,b)=>a.name.localeCompare(b.name,'ru'));
}
function crmDeriveClientsFromOrders(){
  const map={};
  crmOrders.forEach((o,ix)=>{
    const name=String(o.clientName||'').trim();
    if(!name)return;
    const key=name.toLowerCase();
    if(!map[key])map[key]={id:`LOCAL_${ix}`,name,company:String(o.companyName||'').trim(),phone:String(o.clientPhone||'').trim(),proDiscount:Number(o.discount||0)||0};
    if(!map[key].phone&&o.clientPhone)map[key].phone=String(o.clientPhone).trim();
    if(!map[key].company&&o.companyName)map[key].company=String(o.companyName).trim();
    map[key].proDiscount=Math.max(map[key].proDiscount,Number(o.discount||0)||0);
  });
  return Object.values(map).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
}
function crmCleanItemName(name){
  return String(name||'').replace(/\s*[—-]\s*\d[\d\s]*\s*₽\s*$/,'').trim();
}
function crmGetItemDisplayName(item){
  const name=crmCleanItemName(item?.name||'');
  const category=String(item?.category||'').trim();
  return name||category||'—';
}
function crmRenderAll(){crmRenderOrders();crmRenderStats();crmRenderClients();crmRenderStock();crmRenderDash();crmSyncQuickFilterUI()}
function crmSyncQuickFilterUI(){
  const map={month:'crmMonthOrders',not_completed:'crmNotCompleted',assembly:'crmAssembly',tomorrow:'crmTomorrow'};
  Object.entries(map).forEach(([key,id])=>document.getElementById(id)?.classList.toggle('active',crmQuickFilter===key));
  window.RadarGlass?.sync();
}
function crmFilteredOrders(){
  const s=document.getElementById('crmSearchInput')?.value.toLowerCase()||'';
  const cf=document.getElementById('crmCompletionFilter')?.value||'not_completed';
  const sf=document.getElementById('crmStatusFilter')?.value||'all';
  const pf=document.getElementById('crmPaymentFilter')?.value||'all';
  return crmBranchOrders().filter(o=>{
    const d0=crmParseDateLocal(o.startDate);if(!d0)return false;
    const oy=d0.getFullYear();
    if(crmYearFilter&&oy!==crmYearFilter)return false;
    if(crmMonthFilter!==''&&d0.getMonth()!==Number(crmMonthFilter))return false;
    if(crmQuickFilter==='month'){const now=new Date();const d=crmParseDateLocal(o.startDate);return d&&d.getMonth()===now.getMonth()&&d.getFullYear()===now.getFullYear()}
    if(crmQuickFilter==='assembly'){const now=new Date();now.setHours(0,0,0,0);const lim=new Date(now);lim.setDate(lim.getDate()+3);const d=crmParseDateLocal(o.startDate);return d&&o.status!=='completed'&&d>=now&&d<=lim}
    if(crmQuickFilter==='tomorrow'){const t=new Date();t.setDate(t.getDate()+1);t.setHours(0,0,0,0);const d=crmParseDateLocal(o.startDate);if(!d)return false;d.setHours(0,0,0,0);return d.getTime()===t.getTime()&&o.status!=='completed'}
    if(crmQuickFilter==='not_completed')return o.status!=='completed';
    if(cf==='completed')return o.status==='completed';
    if(cf==='not_completed')return o.status!=='completed';
    return true;
  }).filter(o=>sf==='all'||o.status===sf)
  .filter(o=>pf==='all'||o.paymentStatus===pf)
  .filter(o=>{if(!s)return true;return[o.orderNumber,o.id,o.clientName,o.clientPhone,o.deliveryAddress,o.deliveryCity,o.deliveryVenue].join(' ').toLowerCase().includes(s)})
  .sort((a,b)=>(crmParseDateLocal(a.startDate)?.getTime()||0)-(crmParseDateLocal(b.startDate)?.getTime()||0));
}
const crmSL={preparing:'Подготовка',assembly:'Сборка',in_progress:'В работе',completed:'Выполнен'};
const crmPL={pending_confirmation:'На подтверждении',confirmed:'Подтвержден',prepaid:'Предоплата',paid:'Оплачен',paid_cash:'Оплачен наличными'};
const crmPaidStatuses=new Set(['paid','paid_cash']);
/**
 * Годы в фильтре списка заказов — из самих заказов, а не из жёсткого списка.
 * Раньше <option> были вписаны в index.html (2023–2026), и заказ на 2027-й год
 * сохранялся, но показать его было нечем: год отсутствовал в фильтре.
 *
 * Текущий год есть в списке всегда — даже когда заказов на него ещё нет.
 */
function crmFillYearFilterOptions(){
  const sel=document.getElementById('crmYearFilter');
  if(!sel)return;
  const nowY=new Date().getFullYear();
  const years=[...new Set([nowY,...crmBranchOrders().map(o=>crmParseDateLocal(o.startDate)?.getFullYear()).filter(Boolean)])]
    .filter(y=>y>2020).sort((a,b)=>b-a);
  // Выбранный год мог исчезнуть (удалили последний заказ того года) — возвращаемся к текущему.
  if(!years.includes(crmYearFilter))crmYearFilter=nowY;
  const html=years.map(y=>`<option value="${y}">${y}</option>`).join('');
  if(sel.innerHTML!==html)sel.innerHTML=html;
  sel.value=String(crmYearFilter);
}
const CRM_MONTHS=['Январь','Февраль','Март','Апрель','Май','Июнь',
                 'Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
/**
 * Месяцы в фильтре списка заказов.
 *
 * Показываем все двенадцать, а не только те, где есть заказы: список тогда
 * не прыгает при смене года, и пустой месяц видно сразу — это ответ «заказов
 * нет», а не «месяц куда-то делся».
 */
function crmFillMonthFilterOptions(){
  const sel=document.getElementById('crmMonthFilter');
  if(!sel)return;
  const html='<option value="">Все месяцы</option>'+
    CRM_MONTHS.map((m,i)=>`<option value="${i}">${m}</option>`).join('');
  if(sel.innerHTML!==html)sel.innerHTML=html;
  sel.value=crmMonthFilter===''?'':String(crmMonthFilter);
}
function crmPrepayment(total,paid){
  if(paid>0 && paid<total)return paid;
  if(!(total>0)){showToast('Сначала укажите сумму заказа','error');return null}
  const value=prompt('Сколько клиент фактически внёс из '+fN(total)+' ₽?');
  if(value==null)return null;
  const amount=Number(value.trim().replace(/\s/g,'').replace(',','.'));
  if(amount>0 && amount<total)return amount;
  showToast('Предоплата должна быть больше нуля и меньше суммы заказа','error');
  return null;
}
function crmRenderOrders(){
  const t=document.getElementById('crmOrdersTable');if(!t)return;
  crmFillYearFilterOptions();
  crmFillMonthFilterOptions();
  const orders=crmFilteredOrders();
  if(window.RadarGlass)crmSyncQuickFilterUI();
  if(!orders.length){t.innerHTML='<tr><td colspan="10" style="text-align:center;color:var(--text3);padding:30px">Нет заказов</td></tr>';return}
  const isMobile=window.innerWidth<=768;
  const depositBg={pending:'',deposited:'#e0edff',returned:'#dff6e8',returned_comp:'#ffe5ef'};
  const depositLbl={pending:'Залог',deposited:'Внесён',returned:'Вернули',returned_comp:'Компенс.'};
  let prevMonthKey='';
  let rowIndex=0;
  t.innerHTML=window.RadarGlass ? window.RadarGlass.rows(orders,depositLbl) : orders.map(o=>{
    rowIndex++;
    const d=crmParseDateLocal(o.startDate);
    const monthKey=d?`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`:'na';
    const sep=monthKey!==prevMonthKey?`<tr class="crm-month-sep"><td colspan="10"><span>${esc(crmMonthTitle(o.startDate))}</span></td></tr>`:'';
    prevMonthKey=monthKey;
    const remain=Number(o.remainingAmount||0);
    const showRemain=remain>0&&!crmPaidStatuses.has(o.paymentStatus);
    const deliveryCell=o.deliveryType==='pickup'?'Самовывоз':(esc(o.deliveryAddress)||'Доставка, адрес не указан');
    const itemsList=(o.items||[]).length
      ? `<div class="crm-items-mobile-list" style="display:flex;flex-direction:column;gap:3px;white-space:normal">${(o.items||[]).map(i=>`<div>• ${esc(crmGetItemDisplayName(i))} ×${esc(i.qty)}${crmItemOwnerBadge(i)}</div>`).join('')}</div>`
      : '—';
    if(isMobile){
      return `${sep}<tr class="crm-order-mobile-card"><td colspan="10">
      <div class="crm-om-head">
        <div class="crm-om-client"><span class="crm-om-num">#${rowIndex}</span><strong>${esc(o.clientName)}</strong>${crmOrderOwnerBadges(o)}<span>${esc(o.clientPhone||'')}</span>${showRemain?`<span class="badge badge-amber">Остаток: ${fN(remain)}₽</span>`:''}</div>
        <div class="crm-om-actions"><button onclick="crmToggleItems('${o.id}')" class="crm-om-toggle" title="Показать изделия">↓</button><button class="btn btn-sm btn-secondary" onclick="crmOpenDialog('${o.id}')" style="padding:4px 8px;font-size:11px">✎</button></div>
      </div>
      <div class="crm-om-line"><span>Период</span><strong>${crmFormatDate(o.startDate)} — ${crmFormatDate(o.endDate)}</strong></div>
      <div class="crm-om-line"><span>Сумма</span><strong>${fN(o.orderAmount)}₽</strong></div>
      <div class="crm-om-line"><span>Доставка</span><strong>${deliveryCell}</strong></div>
      <div class="crm-om-grid">
        <div><span>Статус работы</span><select data-crm-status="${o.id}" style="padding:4px 28px 4px 6px;font-size:11px;border:0.5px solid var(--border2);border-radius:6px;background:${o.status==='completed'?'#dff6e8':o.status==='in_progress'?'#e0edff':o.status==='assembly'?'#fff4d6':'#ffead4'};width:100%">${Object.entries(crmSL).map(([v,l])=>`<option value="${v}" ${o.status===v?'selected':''}>${l}</option>`).join('')}</select></div>
        <div><span>Статус оплаты</span><select data-crm-payment="${o.id}" style="padding:4px 28px 4px 6px;font-size:11px;border:0.5px solid var(--border2);border-radius:6px;background:${o.paymentStatus==='paid'?'#dff6e8':o.paymentStatus==='paid_cash'?'#ffe5ef':o.paymentStatus==='prepaid'?'#f0e6ff':'#ffead4'};width:100%">${Object.entries(crmPL).map(([v,l])=>`<option value="${v}" ${o.paymentStatus===v?'selected':''}>${l}</option>`).join('')}</select></div>
      </div>
      <div class="crm-om-line"><span>Залог</span><select data-crm-deposit="${o.id}" style="padding:3px 28px 3px 6px;font-size:11px;border:0.5px solid var(--border2);border-radius:6px;background:${depositBg[o.depositStatus]||''};min-width:120px">${Object.entries(depositLbl).map(([v,l])=>`<option value="${v}" ${o.depositStatus===v?'selected':''}>${l}</option>`).join('')}</select></div>
    </td></tr><tr id="crmItemsRow-${o.id}" style="display:none"><td colspan="10" style="padding:6px 10px 8px 12px;font-size:11px;color:var(--text2);background:var(--surface2)">${itemsList}</td></tr>`;
    }
    return `${sep}<tr>
    <td>${rowIndex}</td><td><strong>${esc(o.clientName)}</strong>${crmOrderOwnerBadges(o)}<br><span style="color:var(--text2);font-size:11px">${esc(o.clientPhone)}</span>${showRemain?`<br><span class="badge badge-amber" style="margin-top:4px">Остаток: ${fN(remain)}₽</span>`:''}<div class="crm-delivery-mobile">${deliveryCell}</div></td>
    <td><button onclick="crmToggleItems('${o.id}')" style="background:none;border:none;cursor:pointer;font-size:14px;color:var(--text2);padding:2px 4px" title="Показать изделия">↓</button></td>
    <td class="crm-delivery-cell" style="font-size:11px">${deliveryCell}</td>
    <td class="mono" style="font-size:11px">${crmFormatDate(o.startDate)} — ${crmFormatDate(o.endDate)}</td>
    <td class="mono">${fN(o.orderAmount)}₽</td>
    <td><select data-crm-status="${o.id}" style="padding:4px 28px 4px 6px;font-size:11px;border:0.5px solid var(--border2);border-radius:6px;background:${o.status==='completed'?'#dff6e8':o.status==='in_progress'?'#e0edff':o.status==='assembly'?'#fff4d6':'#ffead4'};max-width:110px">${Object.entries(crmSL).map(([v,l])=>`<option value="${v}" ${o.status===v?'selected':''}>${l}</option>`).join('')}</select></td>
    <td><select data-crm-payment="${o.id}" style="padding:4px 28px 4px 6px;font-size:11px;border:0.5px solid var(--border2);border-radius:6px;background:${o.paymentStatus==='paid'?'#dff6e8':o.paymentStatus==='paid_cash'?'#ffe5ef':o.paymentStatus==='prepaid'?'#f0e6ff':'#ffead4'};max-width:130px">${Object.entries(crmPL).map(([v,l])=>`<option value="${v}" ${o.paymentStatus===v?'selected':''}>${l}</option>`).join('')}</select></td>
    <td><select data-crm-deposit="${o.id}" style="padding:3px 28px 3px 6px;font-size:11px;border:0.5px solid var(--border2);border-radius:6px;background:${depositBg[o.depositStatus]||''};max-width:100px">${Object.entries(depositLbl).map(([v,l])=>`<option value="${v}" ${o.depositStatus===v?'selected':''}>${l}</option>`).join('')}</select></td>
    <td><button class="btn btn-sm btn-secondary" onclick="crmOpenDialog('${o.id}')" style="padding:4px 8px;font-size:11px">✎</button></td>
  </tr><tr id="crmItemsRow-${o.id}" style="display:none"><td colspan="10" style="padding:4px 10px 8px 24px;font-size:11px;color:var(--text2);background:var(--surface2)">${itemsList}</td></tr>`;
  }).join('');
  // Быстрые правки прямо из списка.
  // Раньше здесь уходил частичный объект ({id, status}) — и на сервере рисковал
  // затереть остальные поля. Теперь патч всегда накладывается на полный заказ.
  const quickPatch=async(id,patch,message)=>{
    if(!radarCanEdit('orders')){showToast('Нет прав на изменение заказов','error');crmRenderOrders();return}
    const o=crmOrders.find(x=>x.id===id);
    if(!o)return;
    const next={...o,...patch};
    const result=RadarStore.saveOrder(next,{previous:o,user:currentUser?.username});
    if(!result.queued){showToast(RadarStore.getStatus().error,'error');crmRenderOrders();return false}
    const ix=crmOrders.findIndex(x=>x.id===id);
    if(ix>=0)crmOrders[ix]=result.order;
    crmRenderAll();
    await RadarStore.flush({force:true});
    if(message)showToast(RadarStore.getStatus().pending>0?message+' (отправка продолжается)':message,'success');
    return true;
  };
  // Допуск view: статусы в списке видны, но менять их нельзя
  if(!radarCanEdit('orders'))t.querySelectorAll('select').forEach(s=>s.disabled=true);
  t.querySelectorAll('[data-crm-status]').forEach(sel=>sel.addEventListener('change',e=>{
    quickPatch(sel.dataset.crmStatus,{status:e.target.value},'Статус обновлён');
  }));
  t.querySelectorAll('[data-crm-payment]').forEach(sel=>sel.addEventListener('change',e=>{
    const id=sel.dataset.crmPayment,p=e.target.value;
    const o=crmOrders.find(x=>x.id===id);if(!o)return;
    const patch={paymentStatus:p};
    if(crmPaidStatuses.has(p)){patch.paidAmount=Number(o.orderAmount||0);patch.remainingAmount=0}
    if(p==='prepaid'){
      const paid=crmPrepayment(Number(o.orderAmount),Number(o.paidAmount));
      if(paid==null){sel.value=o.paymentStatus;return}
      patch.paidAmount=paid;
      patch.remainingAmount=o.orderAmount-paid;
    }
    quickPatch(id,patch,'Оплата обновлена');
  }));
  t.querySelectorAll('[data-crm-deposit]').forEach(sel=>sel.addEventListener('change',e=>{
    const id=sel.dataset.crmDeposit,v=e.target.value;
    const order=crmOrders.find(o=>o.id===id);
    if(!order)return;
    if(!crmConfirmFullDepositReturn(v,order.compensationAmount)){sel.value=order.depositStatus;return}
    const patch={depositStatus:v};
    if(v==='returned' && order.compensationAmount>0){patch.compensationAmount=0;patch.compensationNote=''}
    quickPatch(id,patch,v==='returned_comp'?null:'Статус залога обновлён')
      .then(saved=>{if(saved && v==='returned_comp')crmOpenDialog(id)});
  }))}
function crmRenderStats(){
  const orders=crmBranchOrders();
  const now=new Date(),cm=now.getMonth(),cy=now.getFullYear();
  const mo=orders.filter(o=>{const d=crmParseDateLocal(o.startDate);return d&&d.getMonth()===cm&&d.getFullYear()===cy});
  const nc=orders.filter(o=>o.status!=='completed');
  document.getElementById('crmTotalOrders').textContent=mo.length;
  document.getElementById('crmActiveOrders').textContent=nc.length;
  const now2=new Date();now2.setHours(0,0,0,0);const lim=new Date(now2);lim.setDate(lim.getDate()+3);
  document.getElementById('crmAssemblyOrders').textContent=orders.filter(o=>{const d=crmParseDateLocal(o.startDate);return d&&o.status!=='completed'&&d>=now2&&d<=lim}).length;
  const tm=new Date();tm.setDate(tm.getDate()+1);tm.setHours(0,0,0,0);
  document.getElementById('crmTomorrowOrders').textContent=orders.filter(o=>{const d=crmParseDateLocal(o.startDate);if(!d)return false;d.setHours(0,0,0,0);return d.getTime()===tm.getTime()&&o.status!=='completed'}).length;
}
function crmClientMetrics(c,years,allYears){
  const name=String(c.name||'').trim().toLowerCase();
  let ordersCount=0,turnover=0,revenueNoLog=0;
  const yearSet=new Set((years||[]).map(Number).filter(Boolean));
  crmOrders.forEach(o=>{
    if(!crmPaidStatuses.has(o.paymentStatus))return;
    const d=crmParseDateLocal(o.startDate);if(!d)return;
    if(!allYears&&yearSet.size&&!yearSet.has(d.getFullYear()))return;
    if(String(o.clientName||'').trim().toLowerCase()!==name)return;
    const amount=Number(o.orderAmount||0);
    ordersCount++;
    turnover+=amount;
    revenueNoLog+=Math.max(0,amount-Number(o.deliveryCost||0)-Number(o.setupCost||0));
  });
  return{ordersCount,turnover,revenueNoLog};
}
function crmGetClientYears(){
  const nowY=new Date().getFullYear();
  return [...new Set([nowY,...crmOrders.map(o=>crmParseDateLocal(o.startDate)?.getFullYear()).filter(Boolean)])].sort((a,b)=>b-a);
}
function crmGetSelectedMultiNumbers(id){
  const el=document.getElementById(id);
  if(!el)return[];
  return Array.from(el.selectedOptions).map(o=>Number(o.value)).filter(Boolean);
}
function crmClientSelectedYears(selectId,allTimeId){
  if(document.getElementById(allTimeId)?.checked)return[];
  return crmGetSelectedMultiNumbers(selectId);
}
function crmGetPaidClientOrders(selectedYears,allTime){
  return crmOrders.filter(o=>{
    if(!crmPaidStatuses.has(o.paymentStatus))return false;
    const d=crmParseDateLocal(o.startDate);
    if(!d)return false;
    if(allTime)return true;
    if(!selectedYears.length)return d.getFullYear()===new Date().getFullYear();
    return selectedYears.includes(d.getFullYear());
  });
}
function crmAggregateClientsForPeriod(selectedYears,allTime){
  const known={};
  crmClients.forEach(c=>{known[crmClientKey(c.name)]={name:c.name,company:c.company||''};});
  const stats={};
  crmGetPaidClientOrders(selectedYears,allTime).forEach(o=>{
    const key=crmClientKey(o.clientName);
    if(!key)return;
    if(!stats[key]){
      const meta=known[key]||{name:String(o.clientName||'').trim(),company:String(o.companyName||'').trim()};
      stats[key]={name:meta.name,company:meta.company,orders:0,turnover:0,revenue:0,avg:0};
    }
    const amount=Number(o.orderAmount||0);
    stats[key].orders+=1;
    stats[key].turnover+=amount;
    stats[key].revenue+=Math.max(0,amount-Number(o.deliveryCost||0)-Number(o.setupCost||0));
  });
  return Object.values(stats).map(r=>({...r,avg:r.orders?Math.round(r.turnover/r.orders):0}));
}
function crmClientMetricValue(row,metric){
  if(metric==='revenue')return row.revenue;
  if(metric==='orders')return row.orders;
  if(metric==='avg')return row.avg;
  return row.turnover;
}
function crmClientMetricLabel(metric){
  if(metric==='revenue')return 'Выручка';
  if(metric==='orders')return 'Количество заказов';
  if(metric==='avg')return 'Средний чек';
  return 'Оборот';
}
function crmClientSelectedSortMetrics(){
  const metrics=[];
  if(document.getElementById('crmClientsDashMetricTurnover')?.checked)metrics.push('turnover');
  if(document.getElementById('crmClientsDashMetricRevenue')?.checked)metrics.push('revenue');
  if(document.getElementById('crmClientsDashMetricOrders')?.checked)metrics.push('orders');
  if(document.getElementById('crmClientsDashMetricAvg')?.checked)metrics.push('avg');
  return metrics;
}
function crmClientCombinedScore(row,allRows,metrics){
  return metrics.reduce((sum,metric)=>{
    const max=Math.max(...allRows.map(r=>crmClientMetricValue(r,metric)),1);
    return sum+(crmClientMetricValue(row,metric)/max);
  },0);
}
function crmFormatClientPeriod(years,allTime){
  if(allTime)return 'Все время';
  if(!years.length)return String(new Date().getFullYear());
  if(years.length===1)return String(years[0]);
  return years.slice().sort((a,b)=>a-b).join(', ');
}
function crmFillClientDashboardControls(){
  const years=crmGetClientYears();
  const topYears=document.getElementById('crmClientsDashYears');
  const trendYears=document.getElementById('crmClientTrendYears');
  const nowY=new Date().getFullYear();
  if(topYears){
    const prev=new Set(Array.from(topYears.selectedOptions).map(o=>Number(o.value)));
    topYears.innerHTML=years.map(y=>`<option value="${y}" ${prev.has(y)||(!prev.size&&y===nowY)?'selected':''}>${y}</option>`).join('');
  }
  if(trendYears){
    const prevTrend=new Set(Array.from(trendYears.selectedOptions).map(o=>Number(o.value)));
    trendYears.innerHTML=years.map(y=>`<option value="${y}" ${prevTrend.has(y)||(!prevTrend.size&&y===nowY)?'selected':''}>${y}</option>`).join('');
  }
  const trendQuery=(document.getElementById('crmClientTrendSearch')?.value||'').toLowerCase().trim();
  const compareQuery=(document.getElementById('crmClientTrendCompareSearch')?.value||'').toLowerCase().trim();
  const trendList=crmClients.filter(c=>!trendQuery||[c.name,c.company,c.phone].join(' ').toLowerCase().includes(trendQuery));
  const compareList=crmClients.filter(c=>!compareQuery||[c.name,c.company,c.phone].join(' ').toLowerCase().includes(compareQuery));
  const clientOptions='<option value="">Выберите клиента</option>'+trendList.map(c=>`<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  const compareOptions='<option value="">Выберите клиента</option>'+compareList.map(c=>`<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  const trendClient=document.getElementById('crmClientTrendTarget');
  const compareClient=document.getElementById('crmClientTrendCompareTarget');
  if(trendClient){
    const cur=trendClient.value;
    trendClient.innerHTML=clientOptions;
    trendClient.value=trendList.some(c=>c.name===cur)?cur:'';
  }
  if(compareClient){
    const cur2=compareClient.value;
    compareClient.innerHTML=compareOptions;
    compareClient.value=compareList.some(c=>c.name===cur2)?cur2:'';
  }
}
function crmRenderClientTrendChart(canvasId,titleId,clientName,selectedYears,allTime,metricChecks,instanceKey){
  const canvas=document.getElementById(canvasId);
  if(window[instanceKey])window[instanceKey].destroy();
  const titleEl=document.getElementById(titleId);
  if(titleEl)titleEl.textContent=clientName?`Динамика клиента — ${clientName}`:'Динамика клиента';
  if(!canvas||!clientName)return;
  const rows=crmGetPaidClientOrders(selectedYears,allTime).filter(o=>crmClientKey(o.clientName)===crmClientKey(clientName));
  const monthMap={};
  rows.forEach(o=>{
    const d=crmParseDateLocal(o.startDate);if(!d)return;
    const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
    if(!monthMap[key])monthMap[key]={turnover:0,revenue:0,orders:0,avg:0};
    const amount=Number(o.orderAmount||0);
    monthMap[key].orders+=1;
    monthMap[key].turnover+=amount;
    monthMap[key].revenue+=Math.max(0,amount-Number(o.deliveryCost||0)-Number(o.setupCost||0));
  });
  const labels=Object.keys(monthMap).sort();
  labels.forEach(k=>{const row=monthMap[k];row.avg=row.orders?Math.round(row.turnover/row.orders):0;});
  if(!labels.length)return;
  const labelFmt=labels.map(k=>{
    const parts=k.split('-');
    return new Intl.DateTimeFormat('ru-RU',{month:'short',year:'numeric'}).format(new Date(Number(parts[0]),Number(parts[1])-1,1));
  });
  const datasets=[];
  if(metricChecks.turnover)datasets.push({label:'Оборот',data:labels.map(k=>monthMap[k].turnover),borderColor:'#007aff',backgroundColor:'rgba(0,122,255,0.12)',tension:.28,pointRadius:3,fill:false});
  if(metricChecks.revenue)datasets.push({label:'Выручка',data:labels.map(k=>monthMap[k].revenue),borderColor:'#34c759',backgroundColor:'rgba(52,199,89,0.12)',tension:.28,pointRadius:3,fill:false});
  if(metricChecks.orders)datasets.push({label:'Заказы',data:labels.map(k=>monthMap[k].orders),borderColor:'#ff9500',backgroundColor:'rgba(255,149,0,0.12)',tension:.28,pointRadius:3,fill:false,yAxisID:'y1'});
  if(metricChecks.avg)datasets.push({label:'Средний чек',data:labels.map(k=>monthMap[k].avg),borderColor:'#af52de',backgroundColor:'rgba(175,82,222,0.12)',tension:.28,pointRadius:3,fill:false});
  if(!datasets.length)return;
  window[instanceKey]=new Chart(canvas,{
    type:'line',
    data:{labels:labelFmt,datasets},
    options:{
      responsive:true,maintainAspectRatio:false,
      interaction:{mode:'index',intersect:false},
      plugins:{
        legend:{display:true,labels:{boxWidth:10,color:'#86868b'}},
        tooltip:{callbacks:{afterBody:(items)=>{
          const idx=items[0]?.dataIndex;
          if(idx==null)return '';
          const row=monthMap[labels[idx]];
          return [`Оборот: ${fN(Math.round(row.turnover))}₽`,`Выручка: ${fN(Math.round(row.revenue))}₽`,`Заказов: ${row.orders}`,`Средний чек: ${row.avg?fN(row.avg)+'₽':'—'}`];
        }}}
      },
      scales:{
        y:{ticks:{callback:v=>fN(v)+'₽'}},
        y1:{display:metricChecks.orders,position:'right',grid:{drawOnChartArea:false},ticks:{precision:0}}
      }
    }
  });
}
function crmToggleClientAnalytics(force){
  crmClientAnalyticsOpen=typeof force==='boolean'?force:!crmClientAnalyticsOpen;
  const panel=document.getElementById('crmClientAnalyticsPanel');
  const btn=document.getElementById('crmClientAnalyticsToggle');
  if(panel)panel.style.display=crmClientAnalyticsOpen?'block':'none';
  if(btn)btn.textContent=crmClientAnalyticsOpen?'Скрыть анализ клиентов':'Открыть анализ клиентов';
  if(crmClientAnalyticsOpen)crmRenderClientAnalytics();
}
function crmFillClientsYearOptions(){
  const sel=document.getElementById('crmClientsYear');if(!sel)return;
  const allEl=document.getElementById('crmClientsYearAll');
  const nowY=new Date().getFullYear();
  const years=[...new Set([nowY,...crmOrders.map(o=>crmParseDateLocal(o.startDate)?.getFullYear()).filter(Boolean)])].sort((a,b)=>b-a);
  crmClientsYears=(crmClientsYears||[]).map(Number).filter(y=>years.includes(y));
  if(!crmClientsYears.length&&!crmClientsAllYears)crmClientsYears=[years[0]||nowY];
  sel.innerHTML=years.map(y=>`<option value="${y}" ${crmClientsYears.includes(y)?'selected':''}>${y}</option>`).join('');
  sel.disabled=crmClientsAllYears;
  if(allEl)allEl.checked=crmClientsAllYears;
}
function crmFillClientSelect(selectedName=''){
  const input=document.getElementById('crmClient');if(!input)return;
  input.value=String(selectedName||'').trim();
  if(crmClientDropdownOpen)crmRenderClientDropdown(input.value);
}
function crmClientApplyToOrder(name){
  const c=crmClients.find(x=>x.name===name);if(!c)return;
  const phone=document.getElementById('crmPhone');
  const company=document.getElementById('crmCompany');
  const discount=document.getElementById('crmDiscount');
  if(phone)phone.value=c.phone||'';
  if(company)company.value=c.company||'';
  if(discount)discount.value=Number(c.proDiscount||0);
  crmCalcTotal();
}
// На телефоне показатели нужны лишь при открытии карточки или отчёта.
const crmCompactClients=window.matchMedia('(max-width: 989px)');
function crmRenderClientReports(){
  if(crmCompactClients.matches&&document.getElementById('crmClientsReportToggle')?.getAttribute('aria-expanded')!=='true')return;
  crmFillClientDashboardControls();
  crmRenderClientsDashboard();
  if(crmClientAnalyticsOpen)crmRenderClientAnalytics();
}
function crmToggleClientReports(button){
  const open=button.getAttribute('aria-expanded')!=='true';
  button.setAttribute('aria-expanded',String(open));
  if(open)crmRenderClientReports();
}
function crmRenderClients(){
  if(!document.getElementById('crmClientsTable'))return;
  crmClients=crmDedupClients(crmClients);
  crmFillClientsYearOptions();
  crmFillClientSelect(document.getElementById('crmClient')?.value||'');
  crmRenderClientDirectory();
  crmRenderClientReports();
}
function crmRenderClientDirectory(){
  const t=document.getElementById('crmClientsTable');if(!t)return;
  const q=(document.getElementById('crmClientsSearch')?.value||'').toLowerCase().trim();
  const list=crmClients.filter(c=>!q||[c.name,c.company,c.phone].join(' ').toLowerCase().includes(q));
  if(!list.length){t.innerHTML=`<tr><td colspan="11" style="text-align:center;color:var(--text3);padding:26px">${q?'Клиенты не найдены':'Клиентов пока нет'}</td></tr>`;return}
  if(crmCompactClients.matches){
    t.innerHTML=list.map(c=>`<tr><td class="crm-client-compact">
      <button type="button" class="crm-client-open" data-id="${esc(c.id)}" onclick="crmOpenClientProfile(this.dataset.id)" aria-haspopup="dialog">
        <span>${esc(c.name)}${c.company?`<small>${esc(c.company)}</small>`:''}</span>
        <span class="crm-client-more" aria-hidden="true">•••</span>
      </button>
    </td></tr>`).join('');
    return;
  }
  t.innerHTML=list.map((c,idx)=>{
    const m=crmClientMetrics(c,crmClientsYears,crmClientsAllYears);
    const avgCheck=m.ordersCount?Math.round(m.turnover/m.ordersCount):0;
    const cityBadge=c.city==='Краснодар'?'badge-green':'badge-blue';
    return`<tr>
      <td class="mono">${idx+1}</td>
      <td class="crm-client-link" style="font-weight:600;cursor:pointer" onclick="crmOpenClientProfile('${esc(c.id)}')" title="${c.comment?esc(c.comment):'Открыть карточку клиента'}">${esc(c.name)}${c.comment?'<div style="font-size:11px;font-weight:400;color:var(--text3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px">'+esc(c.comment)+'</div>':''}</td>
      <td><span class="badge ${cityBadge}">${esc(c.city||'Ростов-на-Дону')}</span></td>
      <td>${esc(c.company||'—')}</td>
      <td>${esc(c.phone||'—')}</td>
      <td class="mono">${Number(c.proDiscount||0)}%</td>
      <td class="mono">${m.ordersCount}</td>
      <td class="mono">${fN(Math.round(m.turnover))}₽</td>
      <td class="mono">${fN(Math.round(m.revenueNoLog))}₽</td>
      <td class="mono">${avgCheck?fN(avgCheck)+'₽':'—'}</td>
      <td><button class="btn btn-sm btn-secondary" onclick="crmOpenClientModal('${esc(c.id)}')" style="padding:4px 8px;font-size:11px">✎</button></td>
    </tr>`
  }).join('');
}
function crmRenderClientsDashboard(){
  const yearsEl=document.getElementById('crmClientsDashYears');
  const topEl=document.getElementById('crmClientsDashTopN');
  const allTimeEl=document.getElementById('crmClientsDashAllTime');
  const statsEl=document.getElementById('crmClientsDashStats');
  const tableEl=document.getElementById('crmClientsTopTable');
  const chartEl=document.getElementById('crmClientsTopChart');
  if(!yearsEl||!topEl||!tableEl||!statsEl||!chartEl)return;

  yearsEl.disabled=!!allTimeEl?.checked;
  const selectedYears=crmClientSelectedYears('crmClientsDashYears','crmClientsDashAllTime');
  const allTime=!!allTimeEl?.checked;
  const topN=Math.max(1,Number(topEl.value)||10);
  let metrics=crmClientSelectedSortMetrics();
  if(!metrics.length){
    const fallback=document.getElementById('crmClientsDashMetricTurnover');
    if(fallback)fallback.checked=true;
    metrics=['turnover'];
  }
  const allRows=crmAggregateClientsForPeriod(selectedYears,allTime);
  const metricLabel=metrics.length===1?crmClientMetricLabel(metrics[0]):'Комбинированный рейтинг';
  const rows=allRows.slice().sort((a,b)=>{
    const diff=crmClientCombinedScore(b,allRows,metrics)-crmClientCombinedScore(a,allRows,metrics);
    return diff||b.turnover-a.turnover||b.revenue-a.revenue||b.orders-a.orders;
  }).slice(0,topN);
  const ordersTotal=allRows.reduce((s,r)=>s+r.orders,0);
  const turnoverTotal=allRows.reduce((s,r)=>s+r.turnover,0);
  const revenueTotal=allRows.reduce((s,r)=>s+r.revenue,0);
  const avgTotal=ordersTotal?Math.round(turnoverTotal/ordersTotal):0;
  const leader=rows[0];
  statsEl.innerHTML=`<div class="stat-card"><div class="stat-label">Период</div><div class="stat-value dark" style="font-size:16px">${esc(crmFormatClientPeriod(selectedYears,allTime))}</div></div><div class="stat-card"><div class="stat-label">Сортировка</div><div class="stat-value dark" style="font-size:14px">${esc(metricLabel)}</div></div><div class="stat-card"><div class="stat-label">Клиентов</div><div class="stat-value dark">${allRows.length}</div></div><div class="stat-card"><div class="stat-label">Заказов</div><div class="stat-value blue">${fN(ordersTotal)}</div></div><div class="stat-card"><div class="stat-label">Оборот</div><div class="stat-value green">${fN(Math.round(turnoverTotal))}₽</div></div><div class="stat-card"><div class="stat-label">Выручка</div><div class="stat-value purple">${fN(Math.round(revenueTotal))}₽</div></div><div class="stat-card"><div class="stat-label">Средний чек</div><div class="stat-value amber">${avgTotal?fN(avgTotal)+'₽':'—'}</div></div><div class="stat-card"><div class="stat-label">Лидер</div><div class="stat-value dark" style="font-size:14px">${leader?esc(leader.name):'—'}</div></div>`;
  if(!rows.length){
    if(window.crmClientsTopChartInst)window.crmClientsTopChartInst.destroy();
    tableEl.innerHTML='<tr><td colspan="7" style="text-align:center;color:var(--text3);padding:20px">Нет оплаченных заказов за выбранный период</td></tr>';
    return;
  }
  tableEl.innerHTML=rows.map((r,idx)=>`<tr><td class="mono">${idx+1}</td><td style="font-weight:600">${esc(r.name)}</td><td>${esc(r.company||'—')}</td><td class="mono" data-label="Заказов">${r.orders}</td><td class="mono" data-label="Оборот">${fN(Math.round(r.turnover))}₽</td><td class="mono" data-label="Выручка">${fN(Math.round(r.revenue))}₽</td><td class="mono" data-label="Средний чек">${r.avg?fN(r.avg)+'₽':'—'}</td></tr>`).join('');
  if(window.crmClientsTopChartInst)window.crmClientsTopChartInst.destroy();
  const chartValues=rows.map(r=>metrics.length===1?crmClientMetricValue(r,metrics[0]):Math.round(crmClientCombinedScore(r,allRows,metrics)*100));
  window.crmClientsTopChartInst=new Chart(chartEl,{
    type:'bar',
    data:{labels:rows.map(r=>r.name),datasets:[{data:chartValues,backgroundColor:'rgba(0,122,255,0.45)',borderColor:'#007aff',borderWidth:1,borderRadius:6}]},
    options:{
      responsive:true,maintainAspectRatio:false,indexAxis:'y',
      plugins:{legend:{display:false},tooltip:{callbacks:{label:(ctx)=>{
        const r=rows[ctx.dataIndex];
        if(metrics.length===1){
          return `${crmClientMetricLabel(metrics[0])}: ${metrics[0]==='orders'?r.orders:fN(Math.round(crmClientMetricValue(r,metrics[0])))+(metrics[0]==='orders'?'':'₽')}`;
        }
        return `Комбинированный рейтинг: ${Math.round(crmClientCombinedScore(r,allRows,metrics)*100)} баллов`;
      },afterBody:(items)=>{
        const r=rows[items[0].dataIndex];
        return [`Оборот: ${fN(Math.round(r.turnover))}₽`,`Выручка: ${fN(Math.round(r.revenue))}₽`,`Заказов: ${r.orders}`,`Средний чек: ${r.avg?fN(r.avg)+'₽':'—'}`];
      }}}},
      scales:{x:{ticks:{callback:v=>metrics.length===1?(metrics[0]==='orders'?v:fN(v)+'₽'):`${v} б.`}},y:{grid:{display:false}}}
    }
  });
}
function crmRenderClientAnalytics(){
  const targetEl=document.getElementById('crmClientTrendTarget');
  const compareToggle=document.getElementById('crmClientTrendCompare');
  const compareTargetEl=document.getElementById('crmClientTrendCompareTarget');
  const compareCard=document.getElementById('crmClientTrendCompareCard');
  const compareWrap=document.getElementById('crmClientTrendCompareWrap');
  if(!targetEl||!compareToggle||!compareTargetEl||!compareCard||!compareWrap)return;
  const years=crmClientSelectedYears('crmClientTrendYears','crmClientTrendAllTime');
  const allTime=!!document.getElementById('crmClientTrendAllTime')?.checked;
  document.getElementById('crmClientTrendYears').disabled=allTime;
  compareWrap.style.display=compareToggle.checked?'flex':'none';
  compareCard.style.display=compareToggle.checked&&compareTargetEl.value?'block':'none';
  const metricChecks={
    turnover:!!document.getElementById('crmTrendMetricTurnover')?.checked,
    revenue:!!document.getElementById('crmTrendMetricRevenue')?.checked,
    orders:!!document.getElementById('crmTrendMetricOrders')?.checked,
    avg:!!document.getElementById('crmTrendMetricAvg')?.checked
  };
  if(!metricChecks.turnover&&!metricChecks.revenue&&!metricChecks.orders&&!metricChecks.avg){
    document.getElementById('crmTrendMetricTurnover').checked=true;
    metricChecks.turnover=true;
  }
  document.getElementById('crmClientTrendCompareTitle').textContent=compareTargetEl.value?`Сравнение клиента — ${compareTargetEl.value}`:'Сравнение клиента';
  crmRenderClientTrendChart('crmClientTrendChart','crmClientTrendTitle',targetEl.value,years,allTime,metricChecks,'crmClientTrendChartInst');
  if(compareToggle.checked&&compareTargetEl.value){
    crmRenderClientTrendChart('crmClientTrendCompareChart','crmClientTrendCompareTitle',compareTargetEl.value,years,allTime,metricChecks,'crmClientTrendCompareChartInst');
  }else if(window.crmClientTrendCompareChartInst){
    window.crmClientTrendCompareChartInst.destroy();
  }
}
function crmClientProfileYears(){
  return crmClientSelectedYears('crmClientProfileYears','crmClientProfileAllTime');
}
function crmGetClientProfileOrders(clientName,years,allTime){
  return crmGetPaidClientOrders(years,allTime).filter(o=>crmClientKey(o.clientName)===crmClientKey(clientName));
}
function crmToggleClientProfileCategory(encoded){
  const key=decodeURIComponent(encoded);
  crmClientProfileState.openCats[key]=!crmClientProfileState.openCats[key];
  if(crmClientProfileState.id)crmRenderClientProfile(crmClientProfileState.id);
}
function crmRenderClientProfile(id){
  const c=crmClients.find(x=>x.id===id);if(!c)return;
  crmClientProfileState.id=id;
  const currentYear=new Date().getFullYear();
  const allTime=!!document.getElementById('crmClientProfileAllTime')?.checked;
  const years=allTime?[]:(crmClientProfileYears().length?crmClientProfileYears():[currentYear]);
  const my=crmGetClientProfileOrders(c.name,years,allTime);
  const periodLabel=crmFormatClientPeriod(years,allTime);
  const totalPeriodOrders=crmGetPaidClientOrders(years,allTime);
  const totalPeriodRevenue=totalPeriodOrders.reduce((s,o)=>s+Math.max(0,Number(o.orderAmount||0)-Number(o.deliveryCost||0)-Number(o.setupCost||0)),0);
  const myTurnover=my.reduce((s,o)=>s+Number(o.orderAmount||0),0);
  const myRevenue=my.reduce((s,o)=>s+Math.max(0,Number(o.orderAmount||0)-Number(o.deliveryCost||0)-Number(o.setupCost||0)),0);
  const sharePct=totalPeriodRevenue?Math.round(myRevenue/totalPeriodRevenue*1000)/10:0;
  const avgCheck=my.length?Math.round(myTurnover/my.length):0;
  const catStats={};
  const itemStats={};
  my.forEach(o=>{
    (o.items||[]).forEach(i=>{
      const cat=String(i.category||'Без категории').trim()||'Без категории';
      const name=String(i.name||'').trim()||'Без названия';
      const qty=Math.max(0,Number(i.qty||0));
      const amount=Math.max(0,Number(i.price||0)*qty);
      if(!catStats[cat])catStats[cat]={qty:0,amount:0,items:{}};
      catStats[cat].qty+=qty;
      catStats[cat].amount+=amount;
      if(!catStats[cat].items[name])catStats[cat].items[name]={qty:0,amount:0};
      catStats[cat].items[name].qty+=qty;
      catStats[cat].items[name].amount+=amount;
      if(!itemStats[name])itemStats[name]={qty:0,amount:0,category:cat};
      itemStats[name].qty+=qty;
      itemStats[name].amount+=amount;
    });
  });
  const topItems=Object.entries(itemStats).sort((a,b)=>b[1].qty-a[1].qty||b[1].amount-a[1].amount).slice(0,3);
  const cats=Object.entries(catStats).sort((a,b)=>b[1].qty-a[1].qty||b[1].amount-a[1].amount);
  const yearsOptions=crmGetClientYears().map(y=>`<option value="${y}" ${years.includes(y)?'selected':''}>${y}</option>`).join('');
  document.getElementById('crmClientProfileTitle').innerHTML=`<span>Карточка клиента — </span>${esc(c.name)}`;
  const phone=String(c.phone||'').replace(/[^\d+]/g,'');
  document.getElementById('crmClientProfileBody').innerHTML=`
    <div class="crm-profile-contact">
      ${c.company?`<strong>${esc(c.company)}</strong>`:''}
      ${phone?`<a href="tel:${phone}">${esc(c.phone)}</a>`:esc(c.phone)}
      <div>${esc(c.city)} · Проф. скидка ${Number(c.proDiscount||0)}%</div>
      ${c.comment?`<div class="crm-profile-note">${esc(c.comment)}</div>`:''}
      ${radarCanEdit('clients')?`<button type="button" class="btn btn-sm btn-secondary" onclick="closeModal('crmClientProfileModal');crmOpenClientModal(crmClientProfileState.id)">Редактировать</button>`:''}
    </div>
    <div class="crm-profile-period" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;align-items:flex-start">
      <select id="crmClientProfileYears" aria-label="Годы для расчёта показателей" multiple size="4" style="min-width:220px">${yearsOptions}</select>
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text2);padding:10px 12px;border:0.5px solid var(--border);border-radius:var(--radius-sm);background:var(--surface2)">
        <input type="checkbox" id="crmClientProfileAllTime" style="width:14px;height:14px" ${allTime?'checked':''}>
        Все время
      </label>
      <div style="font-size:11px;color:var(--text3);align-self:center">Период: ${esc(periodLabel)}</div>
    </div>
    <div class="stats-grid" style="margin-bottom:12px">
      <div class="stat-card"><div class="stat-label">Оплаченных заказов</div><div class="stat-value dark">${my.length}</div></div>
      <div class="stat-card"><div class="stat-label">Оборот</div><div class="stat-value blue">${fN(Math.round(myTurnover))}₽</div></div>
      <div class="stat-card"><div class="stat-label">Выручка</div><div class="stat-value green">${fN(Math.round(myRevenue))}₽</div></div>
      <div class="stat-card"><div class="stat-label">Средний чек</div><div class="stat-value purple">${avgCheck?fN(avgCheck)+'₽':'—'}</div></div>
      <div class="stat-card"><div class="stat-label">Доля в выручке периода</div><div class="stat-value amber">${sharePct}%</div></div>
    </div>
    <div class="crm-profile-products" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
      <div class="table-wrap" style="padding:12px">
        <div style="font-size:10px;color:var(--text3);letter-spacing:.5px;text-transform:uppercase;font-weight:700;margin-bottom:8px">Топ 3 изделия</div>
        ${topItems.length?topItems.map(([n,v],i)=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:0.5px solid var(--border)"><span style="font-size:12px">${i+1}. ${esc(n)}</span><span class="mono">${v.qty} шт · ${fN(Math.round(v.amount))}₽</span></div>`).join(''):'<div style="color:var(--text2);font-size:12px">Нет данных</div>'}
      </div>
      <div class="chart-card">
        <div class="chart-title">Категории клиента</div>
        <div class="chart-container" style="height:240px"><canvas id="crmClientProfileCategoryChart"></canvas></div>
      </div>
    </div>
    <div class="table-wrap" style="padding:12px">
      <div style="font-size:10px;color:var(--text3);letter-spacing:.5px;text-transform:uppercase;font-weight:700;margin-bottom:8px">Категории и изделия</div>
      ${cats.length?cats.map(([cat,val],idx)=>{
        const open=!!crmClientProfileState.openCats[cat];
        const itemsRows=Object.entries(val.items).sort((a,b)=>b[1].qty-a[1].qty||b[1].amount-a[1].amount);
        return `<div style="border-bottom:0.5px solid var(--border);padding:6px 0">
          <button onclick="crmToggleClientProfileCategory('${encodeURIComponent(cat)}')" style="width:100%;display:flex;justify-content:space-between;gap:8px;background:none;border:none;padding:0;cursor:pointer;text-align:left">
            <span style="font-size:12px;font-weight:600">${idx+1}. ${esc(cat)}</span>
            <span class="mono" style="font-size:11px">${val.qty} шт · ${fN(Math.round(val.amount))}₽ ${open?'↑':'↓'}</span>
          </button>
          ${open?`<div style="margin-top:8px;padding-left:10px">${itemsRows.map(([name,item])=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;color:var(--text2)"><span style="font-size:12px">${esc(name)}</span><span class="mono" style="font-size:11px">${item.qty} шт · ${fN(Math.round(item.amount))}₽</span></div>`).join('')}</div>`:''}
        </div>`;
      }).join(''):'<div style="color:var(--text2);font-size:12px">Нет данных</div>'}
    </div>`;
  document.getElementById('crmClientProfileYears')?.addEventListener('change',()=>crmRenderClientProfile(id));
  document.getElementById('crmClientProfileAllTime')?.addEventListener('change',()=>crmRenderClientProfile(id));
  if(document.getElementById('crmClientProfileYears'))document.getElementById('crmClientProfileYears').disabled=allTime;
  const chartCanvas=document.getElementById('crmClientProfileCategoryChart');
  if(window.crmClientProfileCategoryChartInst)window.crmClientProfileCategoryChartInst.destroy();
  if(chartCanvas&&cats.length){
    const palette=['#007aff','#34c759','#ff9500','#af52de','#ff3b30','#5ac8fa','#ff9f40','#7f8c8d'];
    window.crmClientProfileCategoryChartInst=new Chart(chartCanvas,{
      type:'doughnut',
      data:{labels:cats.map(([cat])=>cat),datasets:[{data:cats.map(([,v])=>v.qty),backgroundColor:cats.map((_,i)=>palette[i%palette.length]),borderWidth:0}]},
      options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom',labels:{boxWidth:10,color:'#86868b'}},tooltip:{callbacks:{label:(ctx)=>`${ctx.label}: ${ctx.raw} шт`}}}}
    });
  }
}
function crmOpenClientProfile(id){
  if(!radarCanView('clients')||!crmClients.some(c=>c.id===id))return;
  crmClientProfileState.id=id;
  crmClientProfileState.openCats={};
  crmRenderClientProfile(id);
  openModal('crmClientProfileModal');
  document.querySelector('#crmClientProfileModal .modal').scrollTop=0;
}
function crmOpenClientModal(id=''){
  const c=id?crmClients.find(x=>x.id===id):null;
  const modal=document.getElementById('crmClientModal');
  const discountInput=document.getElementById('crmClientDiscountInput');
  document.getElementById('crmClientModalTitle').textContent=c?'Редактировать клиента':'Новый клиент';
  document.getElementById('crmClientId').value=c?.id||'';
  document.getElementById('crmClientNameInput').value=c?.name||'';
  document.getElementById('crmClientCompanyInput').value=c?.company||'';
  document.getElementById('crmClientPhoneInput').value=c?.phone||'';
  const cityInput=document.getElementById('crmClientCityInput');
  if(cityInput)cityInput.value=c?.city||'Ростов-на-Дону';
  const commentInput=document.getElementById('crmClientCommentInput');
  if(commentInput)commentInput.value=c?.comment||'';
  if(discountInput){
    discountInput.value=c?.proDiscount||0;
    if(!discountInput.dataset.clientZeroBound){
      discountInput.dataset.clientZeroBound='1';
      discountInput.addEventListener('focus',()=>{
        if(discountInput.value==='0'){
          discountInput.value='';
          requestAnimationFrame(()=>{try{discountInput.select();}catch{}});
        }
      });
      discountInput.addEventListener('click',()=>{
        if(discountInput.value==='0'){
          discountInput.value='';
          requestAnimationFrame(()=>{try{discountInput.select();}catch{}});
        }
      });
      discountInput.addEventListener('input',()=>{
        discountInput.value=discountInput.value.replace(/[^\d]/g,'');
        if(/^0\d+$/.test(discountInput.value))discountInput.value=String(Number(discountInput.value));
      });
    }
  }
  document.getElementById('crmClientDeleteBtn').style.display=c?'inline-block':'none';
  if(modal)crmApplyZeroClearBehavior(modal);
  openModal('crmClientModal');
}
var _crmSavingClient=false;
async function crmSaveClient(){
  if(!radarCanEdit('clients')){showToast('Нет прав на изменение клиентов','error');return}
  if(_crmSavingClient)return;
  const saveBtn=document.querySelector('#crmClientModal .modal-actions .btn:not(.btn-secondary)');
  const id=document.getElementById('crmClientId').value;
  const client=crmNormalizeClient({
    id,
    name:document.getElementById('crmClientNameInput').value,
    company:document.getElementById('crmClientCompanyInput').value,
    phone:document.getElementById('crmClientPhoneInput').value,
    proDiscount:document.getElementById('crmClientDiscountInput').value,
    city:document.getElementById('crmClientCityInput')?.value||'Ростов-на-Дону',
    comment:document.getElementById('crmClientCommentInput')?.value||''
  });
  if(!client.name){showToast('Укажите имя клиента','error');return}
  _crmSavingClient=true;
  if(saveBtn){saveBtn.disabled=true;saveBtn._origText=saveBtn.textContent;saveBtn.textContent='⏳ Сохранение...';}
  try{
    let r={success:false};
    if(id)r=await api('updateClient',{client});
    else r=await api('addClient',{client});
    if(r.success){
      if(!id)client.id=r.id||('C_'+Date.now());
      if(id){const i=crmClients.findIndex(x=>x.id===id);if(i>=0)crmClients[i]=client;}
      else crmClients.push(client);
      crmClients.sort((a,b)=>a.name.localeCompare(b.name,'ru'));
      sbBackup('upsertClient',client);
      closeModal('crmClientModal');
      crmRenderClients();
      showToast('Сохранено','success');
    }else{
      showToast('Не удалось сохранить (проверьте лист Clients в Apps Script)','error');
    }
  }catch(e){showToast('Ошибка сохранения','error')}
  finally{_crmSavingClient=false;if(saveBtn){saveBtn.disabled=false;saveBtn.textContent=saveBtn._origText||'Сохранить';}}
}
async function crmDeleteClient(){
  if(!radarCanEdit('clients')){showToast('Нет прав на изменение клиентов','error');return}
  const id=document.getElementById('crmClientId').value;
  if(!id||!confirm('Удалить клиента?'))return;
  const r=await api('deleteClient',{id});
  if(r.success){
    crmClients=crmClients.filter(c=>c.id!==id);
    sbBackup('deleteClient',{id});
    closeModal('crmClientModal');
    crmRenderClients();
    showToast('Удалено','success');
  }else showToast('Не удалось удалить','error');
}
/**
 * Пересчёт показателей клиентов.
 *
 * Раньше эта функция вызывалась после КАЖДОГО сохранения заказа и делала три вещи:
 * recalcClientsStats в Apps Script (~5 c), getClients (~8 c) и 119 последовательных
 * upsert'ов в Supabase. Итого до 20–30 секунд, в течение которых заказ ещё нигде
 * не был зафиксирован надёжно. Теперь статистика считается локально из уже
 * загруженных заказов — мгновенно и без сети.
 */
function crmSyncClientsToSupabase(){
  crmClients=RadarGateway.recalcClientStats(crmClients,crmOrders);
  return Promise.resolve();
}
function crmSetQuickFilter(f){crmQuickFilter=crmQuickFilter===f?'all':f;crmRenderOrders();crmSyncQuickFilterUI()}
function crmGetMultiValues(id){
  const el=document.getElementById(id);
  if(!el)return[];
  return Array.from(el.selectedOptions).map(o=>String(o.value));
}
function crmSetMultiOptions(id,options,selectedValues,defaultValue){
  const el=document.getElementById(id);
  if(!el)return;
  const selected=new Set((selectedValues||[]).map(String));
  el.innerHTML=options.map(o=>`<option value="${esc(o.value)}" ${selected.has(String(o.value))?'selected':''}>${esc(o.label)}</option>`).join('');
  if(defaultValue!==undefined&&defaultValue!==null&&!el.selectedOptions.length&&el.options.length){
    const val=defaultValue!=null?String(defaultValue):String(el.options[0].value);
    const target=Array.from(el.options).find(o=>String(o.value)===val)||el.options[0];
    if(target)target.selected=true;
  }
}
function crmGetStockYears(){
  const curYear=new Date().getFullYear();
  return [...new Set([curYear,...crmBranchOrders().filter(o=>crmPaidStatuses.has(o.paymentStatus)).map(o=>crmParseDateLocal(o.startDate)?.getFullYear()).filter(Boolean)])].sort((a,b)=>b-a);
}
function crmGetStockFactRows(){
  const rows=[];
  crmBranchOrders().forEach((o,ix)=>{
    if(!crmPaidStatuses.has(o.paymentStatus))return;
    const d=crmParseDateLocal(o.startDate);
    if(!d)return;
    const orderId=o.id||`ROW_${ix}`;
    const year=d.getFullYear();
    const month=d.getMonth();
    const monthKey=`${year}-${String(month+1).padStart(2,'0')}`;
    const monthLabel=new Intl.DateTimeFormat('ru-RU',{month:'short',year:'numeric'}).format(new Date(year,month,1));
    (Array.isArray(o.items)?o.items:[]).forEach(it=>{
      if(!it||typeof it!=='object')return;
      const category=String(it.category||'').trim()||'Без категории';
      const name=String(it.name||'').trim();
      const qty=Math.max(0,Number(it.qty||0));
      const amount=Math.max(0,Number(it.price||0))*qty;
      if(!qty||(!name&&category==='Без категории'))return;
      rows.push({orderId,year,month,monthKey,monthLabel,category,name,qty,amount});
    });
  });
  return rows;
}
function crmGetSelectedYearsState(selectId,allTimeId){
  const allTime=!!document.getElementById(allTimeId)?.checked;
  const years=crmGetMultiValues(selectId).map(Number).filter(Boolean);
  const fallbackYear=new Date().getFullYear();
  return {allTime,years:allTime?[]:(years.length?years:[fallbackYear])};
}
function crmFillStockDashboardControls(){
  const years=crmGetStockYears();
  crmSetMultiOptions('crmStockTopYears',years.map(y=>({value:y,label:y})),crmGetMultiValues('crmStockTopYears'),new Date().getFullYear());
  crmSetMultiOptions('crmStockAnalysisYears',years.map(y=>({value:y,label:y})),crmGetMultiValues('crmStockAnalysisYears'),new Date().getFullYear());

  const factRows=crmGetStockFactRows();
  const categories=[...new Set(factRows.map(r=>r.category).filter(Boolean))].sort();
  const selectedCategory=document.getElementById('crmStockAnalysisCategory')?.value||'';
  const categoryEl=document.getElementById('crmStockAnalysisCategory');
  if(categoryEl){
    categoryEl.innerHTML=`<option value="">Выберите категорию</option>${categories.map(c=>`<option value="${esc(c)}" ${selectedCategory===c?'selected':''}>${esc(c)}</option>`).join('')}`;
  }
  const itemRows=selectedCategory?factRows.filter(r=>r.category===selectedCategory):factRows;
  const items=[...new Set(itemRows.map(r=>r.name).filter(Boolean))].sort();
  const selectedItem=document.getElementById('crmStockAnalysisItem')?.value||'';
  const itemEl=document.getElementById('crmStockAnalysisItem');
  if(itemEl){
    itemEl.innerHTML=`<option value="">Выберите изделие</option>${items.map(i=>`<option value="${esc(i)}" ${selectedItem===i?'selected':''}>${esc(i)}</option>`).join('')}`;
    if(selectedItem && !items.includes(selectedItem))itemEl.value='';
  }
}
function crmAggregateStockForPeriod(mode,years,allTime){
  const rows=crmGetStockFactRows().filter(r=>allTime||!years.length||years.includes(r.year));
  const grouped={};
  rows.forEach(r=>{
    const key=mode==='category'?r.category:r.name;
    if(!key)return;
    if(!grouped[key])grouped[key]={name:key,category:mode==='item'?r.category:'',qty:0,amount:0,orders:new Set()};
    grouped[key].qty+=r.qty;
    grouped[key].amount+=r.amount;
    grouped[key].orders.add(r.orderId);
  });
  return Object.values(grouped).map(r=>({...r,ordersCount:r.orders.size})).sort((a,b)=>b.qty-a.qty||b.amount-a.amount||b.ordersCount-a.ordersCount);
}
function crmToggleStockAnalytics(force){
  crmStockAnalyticsOpen=typeof force==='boolean'?force:!crmStockAnalyticsOpen;
  const panel=document.getElementById('crmStockAnalyticsPanel');
  const btn=document.getElementById('crmStockAnalyticsToggle');
  if(panel)panel.style.display=crmStockAnalyticsOpen?'block':'none';
  if(btn)btn.textContent=crmStockAnalyticsOpen?'Скрыть анализ склада':'Открыть анализ склада';
  if(crmStockAnalyticsOpen)crmRenderStockAnalysis();
}
function crmRenderStockTopDashboard(){
  const tableBody=document.getElementById('crmStockTopTable');
  if(!tableBody)return;
  try{
    crmFillStockDashboardControls();
    const mode=document.getElementById('crmStockTopMode')?.value||'item';
    const metric=document.getElementById('crmStockTopMetric')?.value||'qty';
    const limitVal=document.getElementById('crmStockTopN')?.value||'5';
    const {years,allTime}=crmGetSelectedYearsState('crmStockTopYears','crmStockTopAllTime');
    const rows=crmAggregateStockForPeriod(mode,years,allTime).sort((a,b)=>(metric==='amount'?b.amount-a.amount:b.qty-a.qty)||b.amount-a.amount||b.ordersCount-a.ordersCount);
    const topRows=limitVal==='all'?rows:rows.slice(0,Number(limitVal)||5);
    const periodLabel=allTime?'Все время':years.join(', ');
    const statsEl=document.getElementById('crmStockTopStats');
    if(statsEl){
      const totalQty=rows.reduce((s,r)=>s+r.qty,0);
      const totalAmount=rows.reduce((s,r)=>s+r.amount,0);
      const leader=topRows[0];
      statsEl.innerHTML=`<div class="stat-card"><div class="stat-label">Период</div><div class="stat-value dark" style="font-size:16px">${esc(periodLabel)}</div></div><div class="stat-card"><div class="stat-label">Режим</div><div class="stat-value dark" style="font-size:16px">${mode==='category'?'Категории':'Изделия'}</div></div><div class="stat-card"><div class="stat-label">Единиц</div><div class="stat-value blue">${fN(totalQty)}</div></div><div class="stat-card"><div class="stat-label">Сумма аренды</div><div class="stat-value green">${fN(totalAmount)}₽</div></div><div class="stat-card"><div class="stat-label">Позиции в рейтинге</div><div class="stat-value purple">${fN(topRows.length)}</div></div><div class="stat-card"><div class="stat-label">Лидер</div><div class="stat-value dark" style="font-size:14px">${leader?esc(leader.name):'—'}</div></div>`;
    }
    if(!topRows.length){
      if(window.crmStockTopChartInst)window.crmStockTopChartInst.destroy();
      tableBody.innerHTML='<tr><td colspan="4" style="text-align:center;color:var(--text3);padding:18px">Нет данных по оплаченных заказам</td></tr>';
      return;
    }
    tableBody.innerHTML=topRows.map((r,i)=>`<tr><td>${i+1}</td><td><strong>${esc(r.name)}</strong>${mode==='item'&&r.category?`<div style="font-size:11px;color:var(--text3)">${esc(r.category)}</div>`:''}</td><td class="mono">${fN(r.qty)}</td><td class="mono">${fN(r.amount)}₽</td></tr>`).join('');

    if(window.crmStockTopChartInst)window.crmStockTopChartInst.destroy();
    const topCanvas=document.getElementById('crmStockTopChart');
    if(topCanvas){
      window.crmStockTopChartInst=new Chart(topCanvas,{
        type:'bar',
        data:{
          labels:topRows.map(r=>r.name),
          datasets:[{
            label:metric==='amount'?'Сумма аренды':'Количество единиц',
            data:topRows.map(r=>metric==='amount'?r.amount:r.qty),
            backgroundColor:topRows.map((_,i)=>`hsla(${(i*31)%360},70%,58%,0.72)`),
            borderColor:topRows.map((_,i)=>`hsl(${(i*31)%360},70%,46%)`),
            borderWidth:1,
            borderRadius:6
          }]
        },
        options:{
          responsive:true,
          maintainAspectRatio:false,
          indexAxis:'y',
          plugins:{
            legend:{display:false},
            tooltip:{callbacks:{label:(ctx)=>metric==='amount'?`${fN(ctx.parsed.x)}₽`:`${fN(ctx.parsed.x)} шт.`}}
          },
          scales:{x:{ticks:{callback:v=>metric==='amount'?`${fN(v)}₽`:fN(v)}}}
        }
      });
    }
  }catch(err){
    console.error('crmRenderStockTopDashboard failed',err);
    tableBody.innerHTML='<tr><td colspan="4" style="text-align:center;color:var(--red);padding:18px">Не удалось построить дашборд склада</td></tr>';
  }
}
function crmRenderStockAnalysis(){
  const panel=document.getElementById('crmStockAnalyticsPanel');
  if(!panel||!crmStockAnalyticsOpen)return;
  try{
    crmFillStockDashboardControls();
    const category=document.getElementById('crmStockAnalysisCategory')?.value||'';
    const item=document.getElementById('crmStockAnalysisItem')?.value||'';
    const {years,allTime}=crmGetSelectedYearsState('crmStockAnalysisYears','crmStockAnalysisAllTime');
    const showQty=!!document.getElementById('crmStockMetricQty')?.checked;
    const showAmount=!!document.getElementById('crmStockMetricAmount')?.checked;
    const showOrders=!!document.getElementById('crmStockMetricOrders')?.checked;
    const title=document.getElementById('crmStockAnalysisTitle');
    const canvas=document.getElementById('crmStockAnalysisChart');
    if(window.crmStockAnalysisChartInst)window.crmStockAnalysisChartInst.destroy();
    if(!canvas)return;

    if(title){
      const scope=item?item:(category?category:'Выберите категорию или изделие');
      title.textContent=`Анализ склада: ${scope}`;
    }
    if(!category&&!item){
      const ctx=canvas.getContext('2d');
      ctx.clearRect(0,0,canvas.width,canvas.height);
      return;
    }

    const baseRows=crmGetStockFactRows().filter(r=>(allTime||!years.length||years.includes(r.year))&&(!category||r.category===category)&&(!item||r.name===item));
    const monthly={};
    baseRows.forEach(r=>{
      if(!monthly[r.monthKey])monthly[r.monthKey]={label:r.monthLabel,qty:0,amount:0,orders:new Set()};
      monthly[r.monthKey].qty+=r.qty;
      monthly[r.monthKey].amount+=r.amount;
      monthly[r.monthKey].orders.add(r.orderId);
    });
    const labels=Object.keys(monthly).sort();
    const datasets=[];
    if(showQty)datasets.push({label:'Количество единиц',data:labels.map(k=>monthly[k].qty),borderColor:'#007aff',backgroundColor:'rgba(0,122,255,0.12)',tension:.28,pointRadius:3,fill:false,yAxisID:'y'});
    if(showAmount)datasets.push({label:'Сумма аренды',data:labels.map(k=>monthly[k].amount),borderColor:'#34c759',backgroundColor:'rgba(52,199,89,0.12)',tension:.28,pointRadius:3,fill:false,yAxisID:'y1'});
    if(showOrders)datasets.push({label:'Количество заказов',data:labels.map(k=>monthly[k].orders.size),borderColor:'#af52de',backgroundColor:'rgba(175,82,222,0.12)',tension:.28,pointRadius:3,fill:false,yAxisID:'y'});

    if(!datasets.length||!labels.length){
      const ctx=canvas.getContext('2d');
      ctx.clearRect(0,0,canvas.width,canvas.height);
      return;
    }

    window.crmStockAnalysisChartInst=new Chart(canvas,{
      type:'line',
      data:{labels:labels.map(k=>monthly[k].label),datasets},
      options:{
        responsive:true,
        maintainAspectRatio:false,
        interaction:{mode:'index',intersect:false},
        plugins:{
          legend:{display:true},
          tooltip:{
            callbacks:{
              afterBody:(items)=>{
                const idx=items[0]?.dataIndex??0;
                const bucket=monthly[labels[idx]];
                if(!bucket)return '';
                return [`Единиц: ${fN(bucket.qty)}`,`Сумма аренды: ${fN(bucket.amount)}₽`,`Заказов: ${fN(bucket.orders.size)}`];
              },
              label:(ctx)=>{
                if(ctx.dataset.label==='Сумма аренды')return `${ctx.dataset.label}: ${fN(ctx.parsed.y)}₽`;
                return `${ctx.dataset.label}: ${fN(ctx.parsed.y)}`;
              }
            }
          }
        },
        scales:{
          y:{beginAtZero:true,ticks:{callback:v=>fN(v)}},
          y1:{beginAtZero:true,position:'right',grid:{drawOnChartArea:false},ticks:{callback:v=>`${fN(v)}₽`}}
        }
      }
    });
  }catch(err){
    console.error('crmRenderStockAnalysis failed',err);
  }
}
const warehouse = RadarConfig.warehouse;
function crmBranchOrders(){return crmOrders.filter(order=>warehouse.includes(order))}
function crmBranchStock(){
  return document.getElementById('crmWholeCatalog')?.checked ? crmStock : crmStock.filter(s=>warehouse.quantity(s)>0);
}
function crmStockBranchNote(item){
  const stocked=Object.entries(warehouse.names).filter(([id])=>warehouse.quantity(item,id)>0);
  if(stocked.length<2)return '';
  const unit=esc(item.unit||'шт');
  const balances=stocked.map(([id,label])=>
    `<span>${esc(label)} — ${warehouse.quantity(item,id)} ${unit}</span>`
  ).join('');
  return `<div class="stock-branch-note"><span class="badge badge-blue">На обоих складах</span>${balances}</div>`;
}
function crmRefreshBranchSelectors(){
  document.querySelectorAll('[data-warehouse-branch]').forEach(select=>{
    warehouse.options(select);
    select.onchange=()=>warehouse.select(select.value);
  });
}
crmRefreshBranchSelectors();
window.addEventListener('radar-branch',()=>{
  crmRefreshBranchSelectors();
  crmStockSel.clear();
  crmActiveStockCategory='';
  crmRenderOrders();
  crmRenderStats();
  crmRenderStock();
});
function crmSetStockCat(cat){crmActiveStockCategory=cat;crmRenderStock()}
/* ── Маркировка партнёрских (комиссионных) товаров ──────────────────────────
   Бейдж внутренний: показывает короткий код партнёра, название компании — только
   в подсказке. В смету, акт и КП он не попадает, там берутся name/qty/price. */
function crmOwnerBadge(partnerId,opts){
  try{return window.RadarPartners?window.RadarPartners.badge(partnerId,opts):''}catch(e){return ''}
}
function crmItemOwnerBadge(item){
  try{return window.RadarPartners?window.RadarPartners.itemBadge(item):''}catch(e){return ''}
}
function crmOrderOwnerBadges(order){
  try{return window.RadarPartners?window.RadarPartners.orderBadges(order):''}catch(e){return ''}
}

function crmRenderStock(){
  crmRenderStockTopDashboard();
  crmToggleStockAnalytics(crmStockAnalyticsOpen);
  const inventory=crmBranchStock();
  // Category tabs
  const tabs=document.getElementById('crmStockCatTabs');
  const isMobile=window.innerWidth<=768;
  if(tabs){
    const allCats=[...new Set(inventory.map(s=>s.category).filter(Boolean))].sort();
    if(isMobile){
      const current=crmActiveStockCategory||'Все категории';
      tabs.innerHTML=`<details class="stock-cat-mobile-dd"><summary>${esc(current)}</summary><div class="stock-cat-mobile-list"><button type="button" class="filter-btn${crmActiveStockCategory===''?' active':''}" data-stock-cat="">Все</button>${allCats.map(c=>`<button type="button" class="filter-btn${crmActiveStockCategory===c?' active':''}" data-stock-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div></details>`;
      tabs.querySelectorAll('[data-stock-cat]').forEach(btn=>btn.addEventListener('click',e=>{
        e.preventDefault();
        const cat=e.currentTarget.getAttribute('data-stock-cat')||'';
        const details=tabs.querySelector('.stock-cat-mobile-dd');
        if(details)details.open=false;
        crmSetStockCat(cat);
      }));
    }else{
      tabs.innerHTML='<button class="filter-btn'+(crmActiveStockCategory===''?' active':'')+'" onclick="crmSetStockCat(\'\')">Все</button>'+
        allCats.map(c=>`<button class="filter-btn${crmActiveStockCategory===c?' active':''}" onclick="crmSetStockCat('${esc(c)}')">${esc(c)}</button>`).join('');
    }
  }
  const grpEl=document.getElementById('crmStockGroups');if(!grpEl)return;
  const statsEl=document.getElementById('crmStockStats');
  const q=(document.getElementById('crmStockSearch')?.value||'').toLowerCase();
  let items=inventory.filter(s=>!q||[s.name,s.category].join(' ').toLowerCase().includes(q));
  if(crmActiveStockCategory)items=items.filter(s=>s.category===crmActiveStockCategory);
  if(statsEl){
    const cats=[...new Set(inventory.map(s=>s.category).filter(Boolean))];
    statsEl.innerHTML=`<div class="stat-card"><div class="stat-label">Позиций</div><div class="stat-value dark">${inventory.length}</div></div><div class="stat-card"><div class="stat-label">Категорий</div><div class="stat-value blue">${cats.length}</div></div>`;
  }
  if(!items.length){
    const message=!inventory.length&&!q&&!crmActiveStockCategory
      ? 'На складе «'+warehouse.names[warehouse.selected]+'» пока нет остатков.'
      : 'Ничего не найдено';
    grpEl.innerHTML='<div class="empty-state"><div class="empty-icon">📦</div><div class="empty-text">'+esc(message)+'</div></div>';
    crmStockFoundIds=[];
    crmUpdateStockSelBar();
    crmRenderPricingSection();
    return;
  }
  const grouped={};
  items.slice().sort(crmByName).forEach(s=>{const c=s.category||'Без категории';if(!grouped[c])grouped[c]=[];grouped[c].push(s)});
  // Категории и изделия внутри — по алфавиту: искать глазами в списке
  // на сотни позиций иначе невозможно.
  const groupedEntries=Object.entries(grouped).sort((a,b)=>a[0].localeCompare(b[0],'ru'));
  // Режим выбора: перед названием появляется галочка, действие — внизу экрана
  const pick=crmStockSelectMode;
  crmStockFoundIds=items.map(s=>s.id).filter(Boolean);
  const cbCell=s=>pick?`<td style="width:30px"><input type="checkbox" data-stock-pick="${esc(s.id)}" ${crmStockSel.has(s.id)?'checked':''} style="width:17px;height:17px;accent-color:var(--accent)"></td>`:'';
  const cbHead=pick?'<th style="width:30px"></th>':'';
  const cols=pick?6:5;
  if(isMobile){
    grpEl.innerHTML=groupedEntries.map(([cat,its],idx)=>{
      const isOpen=crmStockOpenGroups[cat]!==undefined?crmStockOpenGroups[cat]:idx===0;
      const rows=its.map(s=>`<tr>
        ${cbCell(s)}
        <td style="font-weight:500">${esc(s.name)}${crmOwnerBadge(s.partnerId)}${crmStockBranchNote(s)}</td>
        <td class="mono">${fN(s.price)}₽</td>
        <td class="mono">${Number(s.setupRate)>0?fN(s.setupRate)+'₽':'—'}</td>
        <td><span class="badge ${warehouse.quantity(s)>20?'badge-green':warehouse.quantity(s)>5?'badge-amber':'badge-red'}">${warehouse.quantity(s)} ${esc(s.unit||'шт')}</span></td>
        <td style="width:32px"><button class="btn-icon" onclick="crmOpenStockModal('${esc(s.id)}')">✎</button></td>
      </tr>`).join('');
      return `<details class="stock-mobile-group" data-stock-group="${esc(cat)}" ${isOpen?'open':''}><summary><span>${esc(cat)}</span><span>${its.length} поз.</span></summary><div class="table-wrap"><table><thead><tr>${cbHead}<th>Название</th><th>Цена</th><th>Сетап</th><th>Кол-во</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
    }).join('');
    grpEl.querySelectorAll('.stock-mobile-group').forEach(el=>el.addEventListener('toggle',()=>{crmStockOpenGroups[el.getAttribute('data-stock-group')||'']=el.open}));
  }else{
    let rows='';
    groupedEntries.forEach(([cat,its])=>{
      rows+=`<tr class="crm-month-sep"><td colspan="${cols}"><span>${esc(cat)} · ${its.length} поз.</span></td></tr>`;
      rows+=its.map(s=>`<tr>
        ${cbCell(s)}
        <td style="font-weight:500">${esc(s.name)}${crmOwnerBadge(s.partnerId)}${crmStockBranchNote(s)}</td>
        <td class="mono">${fN(s.price)}₽</td>
        <td class="mono">${Number(s.setupRate)>0?fN(s.setupRate)+'₽':'—'}</td>
        <td><span class="badge ${warehouse.quantity(s)>20?'badge-green':warehouse.quantity(s)>5?'badge-amber':'badge-red'}">${warehouse.quantity(s)} ${esc(s.unit||'шт')}</span></td>
        <td style="width:32px"><button class="btn-icon" onclick="crmOpenStockModal('${esc(s.id)}')">✎</button></td>
      </tr>`).join('');
    });
    grpEl.innerHTML=`<div class="table-wrap"><table><thead><tr>${cbHead}<th>Название</th><th>Цена аренды</th><th>Сетап за ед.</th><th>Кол-во</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  if(pick){
    grpEl.querySelectorAll('[data-stock-pick]').forEach(cb=>cb.addEventListener('change',()=>{
      const id=cb.getAttribute('data-stock-pick');
      if(cb.checked)crmStockSel.add(id);else crmStockSel.delete(id);
      crmUpdateStockSelBar();
    }));
  }
  crmUpdateStockSelBar();
  crmRenderPricingSection();
}

/* ── Массовое изменение цен на складе ──────────────────────────────────────
   Правка по одной позиции не годится, когда дорожает целая категория.
   Отмечаем нужные позиции галочками (или «все найденные» — тогда набор
   задают поиск и вкладка категории) и меняем цены одним действием:
   поставить одинаковую, изменить на процент или на сумму. Перед записью
   показываем «было → станет», потому что отменить массовую правку нечем. */
let crmStockSelectMode=false;
let crmStockSel=new Set();
let crmStockFoundIds=[];

function crmToggleStockSelect(force){
  if(!radarCanEdit('stock')){showToast('Нет прав на изменение склада','error');return}
  crmStockSelectMode=typeof force==='boolean'?force:!crmStockSelectMode;
  if(!crmStockSelectMode)crmStockSel.clear();
  const btn=document.getElementById('crmBulkPriceBtn');
  if(btn)btn.textContent=crmStockSelectMode?'Отменить выбор':'Изменить цены';
  crmRenderStock();
}
function crmStockSelectAllFound(){
  const all=crmStockFoundIds.every(id=>crmStockSel.has(id));
  if(all)crmStockFoundIds.forEach(id=>crmStockSel.delete(id));
  else crmStockFoundIds.forEach(id=>crmStockSel.add(id));
  crmRenderStock();
}
function crmUpdateStockSelBar(){
  const bar=document.getElementById('crmStockSelBar');
  if(!bar)return;
  bar.style.display=crmStockSelectMode?'':'none';
  if(!crmStockSelectMode)return;
  const n=crmStockSel.size;
  const allBtn=document.getElementById('crmStockSelAllBtn');
  if(allBtn)allBtn.textContent=crmStockFoundIds.length&&crmStockFoundIds.every(id=>crmStockSel.has(id))?'Снять все':'Выбрать все найденные';
  const cnt=document.getElementById('crmStockSelCount');
  if(cnt)cnt.textContent=n?`Выбрано: ${n}`:'Ничего не выбрано';
  const go=document.getElementById('crmStockSelApply');
  if(go)go.disabled=!n;
}
/** Позиции, к которым применится изменение. */
function crmBulkTargets(){
  return crmStock.filter(s=>crmStockSel.has(s.id));
}
function crmNewPriceFor(oldPrice,mode,value,round){
  const p=Number(oldPrice)||0,v=Number(value)||0;
  let next=p;
  if(mode==='set')next=v;
  else if(mode==='percent')next=p*(1+v/100);
  else if(mode==='amount')next=p+v;
  if(round==='10')next=Math.round(next/10)*10;
  else if(round==='50')next=Math.round(next/50)*50;
  else next=Math.round(next);
  return Math.max(0,next);
}
function crmOpenBulkPrice(){
  if(!radarCanEdit('stock')){showToast('Нет прав на изменение склада','error');return}
  if(!crmStockSel.size){showToast('Сначала отметьте позиции','error');return}
  document.getElementById('crmBulkMode').value='set';
  document.getElementById('crmBulkValue').value='';
  document.getElementById('crmBulkRound').value='1';
  crmBulkPreview();
  openModal('crmBulkPriceModal');
}
function crmBulkPreview(){
  const mode=document.getElementById('crmBulkMode')?.value||'set';
  const value=document.getElementById('crmBulkValue')?.value||'';
  const round=document.getElementById('crmBulkRound')?.value||'1';
  const hint=document.getElementById('crmBulkValueHint');
  if(hint)hint.textContent={set:'Новая цена, ₽',percent:'На сколько процентов (минус — удешевление)',amount:'На сколько рублей (минус — удешевление)'}[mode];
  const roundRow=document.getElementById('crmBulkRoundRow');
  if(roundRow)roundRow.style.display=mode==='set'?'none':'';
  const box=document.getElementById('crmBulkPreview');
  if(!box)return;
  const targets=crmBulkTargets();
  const filled=String(value).trim()!=='';
  const rows=targets.slice(0,12).map(s=>{
    const next=filled?crmNewPriceFor(s.price,mode,value,round):Number(s.price)||0;
    const same=next===(Number(s.price)||0);
    return `<div class="crm-bulk-row"><span>${esc(s.name)}</span><b>${fN(s.price)} ₽ → <span style="color:${same?'var(--text3)':'var(--green)'}">${fN(next)} ₽</span></b></div>`;
  }).join('');
  box.innerHTML=(rows||'<div class="wh-empty">Ничего не выбрано</div>')+
    (targets.length>12?`<div class="crm-bulk-more">и ещё ${targets.length-12} поз.</div>`:'');
}
let _crmBulkRunning=false;
async function crmApplyBulkPrice(){
  if(_crmBulkRunning)return;
  if(!radarCanEdit('stock')){showToast('Нет прав на изменение склада','error');return}
  const mode=document.getElementById('crmBulkMode').value;
  const raw=document.getElementById('crmBulkValue').value;
  const round=document.getElementById('crmBulkRound').value;
  if(String(raw).trim()===''){showToast('Укажите значение','error');return}
  const targets=crmBulkTargets();
  if(!targets.length){showToast('Ничего не выбрано','error');return}
  const changes=targets.map(s=>({item:s,next:crmNewPriceFor(s.price,mode,raw,round)}))
                       .filter(c=>c.next!==(Number(c.item.price)||0));
  if(!changes.length){showToast('Цены и так такие — менять нечего','info');return}
  if(!confirm(`Изменить цену у ${changes.length} поз.?\n\nНапример: ${changes[0].item.name}\n${fN(changes[0].item.price)} ₽ → ${fN(changes[0].next)} ₽`))return;

  _crmBulkRunning=true;
  const btn=document.getElementById('crmBulkApplyBtn');
  const done=[],failed=[];
  try{
    // По 4 запроса за раз: быстрее, чем по одному, и не заваливает Supabase
    for(let i=0;i<changes.length;i+=4){
      const part=changes.slice(i,i+4);
      if(btn)btn.textContent=`Сохраняем ${Math.min(i+part.length,changes.length)} из ${changes.length}…`;
      const res=await Promise.allSettled(part.map(c=>api('updateStockItem',{item:{
        id:c.item.id,name:c.item.name,category:c.item.category,
        price:c.next,setupRate:Number(c.item.setupRate)||0,
        partnerId:c.item.partnerId,unit:c.item.unit||'шт'
      }})));
      res.forEach((r,ix)=>{
        const okRes=r.status==='fulfilled'&&r.value&&r.value.success!==false;
        if(okRes){part[ix].item.price=part[ix].next;done.push(part[ix])}
        else failed.push({c:part[ix],err:(r.reason?.message)||r.value?.error||'ошибка сети'});
      });
    }
  }finally{
    _crmBulkRunning=false;
    if(btn)btn.textContent='Применить';
  }
  crmRenderStock();
  if(failed.length){
    showToast(`Изменено ${done.length}, не удалось ${failed.length}: ${failed[0].err}`,'error');
  }else{
    showToast(`Цены обновлены: ${done.length} поз.`,'success');
    closeModal('crmBulkPriceModal',true);
    crmToggleStockSelect(false);
  }
  // Свежий склад с сервера — чтобы в списке было ровно то, что в базе
  const r=await api('getStock');
  if(r&&r.success){crmStock=r.stock||crmStock;crmRenderStock()}
}
function crmRenderPricingSection(){
  const el=document.getElementById('crmPricingSection');if(!el)return;
  const catRows=crmCategoriesData.map(c=>`<tr>
    <td style="font-weight:500">${esc(c.name)}</td>
    <td class="mono">${c.setupRate>0?fN(c.setupRate)+' ₽/ед.':'—'}</td>
    <td style="width:32px"><button class="btn-icon" onclick="crmOpenCatRateModal('${esc(c.id)}')">✎</button></td>
  </tr>`).join('');
  const minSetup=crmPricing.setupMin||2500;
  el.innerHTML=`<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:24px">
    <div class="form-card">
      <div class="modal-section" style="margin-bottom:12px">Сетап по категориям</div>
      ${catRows?`<div class="table-wrap"><table style="width:100%"><thead><tr><th>Категория</th><th>Ставка за ед.</th><th></th></tr></thead><tbody>${catRows}</tbody></table></div>`:'<div style="color:var(--text2);font-size:13px">Нет данных — запустите createCategoriesSheet в Apps Script</div>'}
    </div>
    <div class="form-card">
      <div class="modal-section" style="margin-bottom:12px">Доставка и минимум</div>
      <div style="display:grid;gap:0">
        <div style="display:flex;justify-content:space-between;padding:9px 0;border-bottom:0.5px solid var(--border)"><span style="color:var(--text2);font-size:13px">В пределах города</span><span class="mono" style="font-weight:600">${fN(crmPricing.deliveryBaseCity)} ₽</span></div>
        <div style="display:flex;justify-content:space-between;padding:9px 0;border-bottom:0.5px solid var(--border)"><span style="color:var(--text2);font-size:13px">За каждый км (за городом)</span><span class="mono" style="font-weight:600">${fN(crmPricing.deliveryPerKm)} ₽/км</span></div>
        <div style="display:flex;justify-content:space-between;padding:9px 0"><span style="color:var(--text2);font-size:13px">Минимум сетапа</span><span class="mono" style="font-weight:600">${fN(minSetup)} ₽</span></div>
      </div>
    </div>
  </div>`;
}
function crmOpenCatRateModal(id){
  const cat=crmCategoriesData.find(c=>c.id===id);if(!cat)return;
  document.getElementById('crmCatRateId').value=cat.id;
  document.getElementById('crmCatRateName').textContent=cat.name;
  document.getElementById('crmCatRateVal').value=cat.setupRate||0;
  openModal('crmCatRateModal');
  crmApplyZeroClearBehavior(document.getElementById('crmCatRateModal'));
}
var _crmSavingCatRate=false;
async function crmSaveCatRate(){
  if(!radarCanEdit('stock')){showToast('Нет прав на изменение склада','error');return}
  if(_crmSavingCatRate)return;
  const saveBtn=document.querySelector('#crmCatRateModal .modal-actions .btn:not(.btn-secondary)');
  const id=document.getElementById('crmCatRateId').value;
  const rate=Number(document.getElementById('crmCatRateVal').value)||0;
  const cat=crmCategoriesData.find(c=>c.id===id);if(!cat)return;
  _crmSavingCatRate=true;
  if(saveBtn){saveBtn.disabled=true;saveBtn._origText=saveBtn.textContent;saveBtn.textContent='⏳ Сохранение...';}
  try{
    const r=await api('updateCategory',{category:{id,name:cat.name,setupRate:rate}});
    if(r.success){
      cat.setupRate=rate;
      sbBackup('upsertCategory',cat);
      showToast('Сохранено','success');
      closeModal('crmCatRateModal');
      crmRenderPricingSection();
    }else{showToast('Ошибка сохранения','error')}
  }catch(e){showToast('Ошибка сохранения','error')}
  finally{_crmSavingCatRate=false;if(saveBtn){saveBtn.disabled=false;saveBtn.textContent=saveBtn._origText||'Сохранить';}}
}

function crmOpenStockModal(id){
  const m=document.getElementById('crmStockModal');if(!m)return;
  const s=id?crmStock.find(x=>x.id===id):null;
  document.getElementById('crmStockModalTitle').textContent=s?'Редактировать позицию':'Добавить позицию';
  document.getElementById('crmStockId').value=s?.id||'';
  // Populate category select
  const catSel=document.getElementById('crmStockCat');
  if(catSel){
    const catList=crmCategoriesData.length?crmCategoriesData:crmCategories.map(n=>({id:n,name:n,setupRate:0}));
    catSel.innerHTML='<option value="">Выберите категорию</option>'+
      catList.map(c=>`<option value="${esc(c.name)}" data-rate="${c.setupRate||0}" ${s?.category===c.name?'selected':''}>${esc(c.name)}</option>`).join('');
    if(!catSel.dataset.bound){
      catSel.dataset.bound='1';
      catSel.addEventListener('change',()=>{
        const opt=catSel.selectedOptions[0];
        const rate=Number(opt?.dataset.rate||0);
        const rateEl=document.getElementById('crmStockSetupRate');
        if(rateEl&&!document.getElementById('crmStockId').value)rateEl.value=rate;
        const nc=document.getElementById('crmStockNewCat');if(nc&&catSel.value)nc.value='';
      });
    }
  }
  const newCatEl=document.getElementById('crmStockNewCat');if(newCatEl)newCatEl.value='';
  document.getElementById('crmStockName').value=s?.name||'';
  document.getElementById('crmStockMaterial').value=s?.material||'';
  document.getElementById('crmStockDocumentName').value=s?.documentName||'';
  document.getElementById('crmStockPrice').value=s?.price||0;
  document.getElementById('crmStockSetupRate').value=s?.setupRate||0;
  const branch=warehouse.selected;
  m.dataset.branch=branch;
  m._stockBefore=s ? {...s} : null;
  document.getElementById('crmStockQtyLabel').textContent='Количество · '+warehouse.names[branch];
  document.getElementById('crmStockQty').value=s?warehouse.quantity(s,branch):0;
  const transfer=document.getElementById('crmBranchTransfer');
  transfer.hidden=!s || !radarCanEdit('stock') || !warehouse.quantity(s,branch);
  transfer.open=false;
  const target=Object.keys(warehouse.names).find(key=>key!==branch);
  document.getElementById('crmTransferRoute').textContent=warehouse.names[branch]+' → '+warehouse.names[target];
  document.getElementById('crmTransferQty').value='';
  document.getElementById('crmStockUnit').value=s?.unit||'шт';
  document.getElementById('crmStockDeleteBtn').style.display=s?'inline-block':'none';
  try{window.RadarPartnersUI&&window.RadarPartnersUI.fillStockOwner(s?.partnerId||'')}catch(e){}
  openModal('crmStockModal');
  crmApplyZeroClearBehavior(m);
}
var _crmSavingStock=false;
async function crmSaveStockItem(){
  if(!radarCanEdit('stock')){showToast('Нет прав на изменение склада','error');return}
  if(_crmSavingStock)return;
  const saveBtn=document.querySelector('#crmStockModal .btn-primary');
  const id=document.getElementById('crmStockId').value;
  const item={
    id,
    category:(document.getElementById('crmStockNewCat')?.value.trim()||document.getElementById('crmStockCat').value.trim()),
    name:document.getElementById('crmStockName').value.trim(),
    material:document.getElementById('crmStockMaterial').value.trim(),
    documentName:document.getElementById('crmStockDocumentName').value.trim(),
    price:Number(document.getElementById('crmStockPrice').value)||0,
    setupRate:Number(document.getElementById('crmStockSetupRate').value)||0,
    unit:document.getElementById('crmStockUnit').value.trim()||'шт',
    partnerId:(()=>{try{return window.RadarPartnersUI?window.RadarPartnersUI.stockOwnerValue():''}catch(e){return ''}})()
  };
  const modal=document.getElementById('crmStockModal'), branch=modal.dataset.branch;
  const before=modal._stockBefore;
  const quantity=Number(document.getElementById('crmStockQty').value);
  if(!Number.isFinite(quantity)||quantity<0){showToast('Проверьте количество','error');return}
  if(!before || quantity!==warehouse.quantity(before,branch)){
    if(branch==='rostov'){
      item.qty=quantity;
      if(before)item.expectedQty=before.qty;
    }else{
      item.branchQuantitiesWrite={...before?.branchQuantities,[branch]:quantity};
      if(before)item.expectedBranchQuantities=before.branchQuantities||{};
      else item.qty=0;
    }
  }
  item.ownerType=item.partnerId?'partner':'own';
  if(!item.category||!item.name){showToast('Заполните категорию и название','error');return}
  _crmSavingStock=true;
  if(saveBtn){saveBtn.disabled=true;saveBtn._origText=saveBtn.textContent;saveBtn.textContent='⏳ Сохранение...';}
  try{
    let r;
    if(id){item.id=id;r=await api('updateStockItem',{item})}
    else{r=await api('addStockItem',{item})}
    if(r.success){
      if(!id&&r.id)item.id=r.id;
      sbBackup('upsertStockItem',item);
      // Auto-add new category if not in list
      if(item.category&&!crmCategories.includes(item.category)){
        crmCategories.push(item.category);
        crmCategories.sort();
        crmCategoriesData.push({id:item.category,name:item.category,setupRate:item.setupRate||0});
        api('addCategory',{category:{name:item.category,setupRate:item.setupRate||0}});
      }
      showToast(id?'Обновлено':'Добавлено','success');
      closeModal('crmStockModal');
      const r2=await api('getStock');
      if(r2.success)crmStock=r2.stock||[];
      crmRenderStock();
    }else{showToast(r.error||'Ошибка сохранения','error')}
  }catch(e){showToast(e.message||'Ошибка сохранения','error')}
  finally{_crmSavingStock=false;if(saveBtn){saveBtn.disabled=false;saveBtn.textContent=saveBtn._origText||'Сохранить';}}
}
async function crmTransferStock(){
  const modal=document.getElementById('crmStockModal'), before=modal._stockBefore;
  const button=document.getElementById('crmTransferBtn');
  if(!before||button.disabled||!radarCanEdit('stock'))return;
  const from=modal.dataset.branch, to=Object.keys(warehouse.names).find(id=>id!==from);
  const count=Number(document.getElementById('crmTransferQty').value);
  if(!Number.isFinite(count)||count<=0||count>warehouse.quantity(before,from)){
    showToast('Введите количество в пределах остатка филиала','error');return;
  }
  if(!confirm('Подтвердить получение '+count+' '+before.unit+' «'+before.name+'» в филиале '+warehouse.names[to]+'?'))return;
  button.disabled=true;
  try{
    await RadarStore.transferStock(before,from,to,count);
    closeModal('crmStockModal');
    const updated=await api('getStock');
    if(updated.success)crmStock=updated.stock;
    crmRenderStock();showToast('Перемещение учтено','success');
  }catch(e){showToast(e.message,'error')}finally{button.disabled=false}
}
async function crmDeleteStockItem(){
  if(!radarCanEdit('stock')){showToast('Нет прав на изменение склада','error');return}
  const id=document.getElementById('crmStockId').value;
  const item=crmStock.find(s=>s.id===id);
  if(!id||!confirm('Удалить изделие из общего каталога и обоих складов?'))return;
  const r=await api('deleteStockItem',{id});
  if(r.success){
    if(item)sbBackup('deleteStockItem',{id,name:item.name,category:item.category});
    showToast('Удалено','success');
    closeModal('crmStockModal');
    crmStock=crmStock.filter(s=>s.id!==id);
    crmRenderStock();
  }else{showToast('Ошибка удаления','error')}
}
// CRM Dialog
window.crmDuplicateOrder=function(id){
  if(!radarCanEdit('orders')){showToast('Нет прав на создание заказов','error');return false}
  const source=crmBranchOrders().find(o=>o.id===id);
  if(!source){showToast('Заказ не найден в выбранном филиале','error');return false}
  if(!crmCanCloseOrderDialog())return false;
  crmOpenDialog('',source);
  return true;
};

// Копируем только поля для новой аренды. Цены, владелец и ставка сетапа
// берутся из текущего каталога. Для архивного изделия сохраняем его цену.
function crmPrefillDuplicate(source){
  const set=(id,v)=>{if(v!=null&&v!=='')document.getElementById(id).value=v};
  crmFillClientSelect(source.clientName);
  set('crmPhone',source.clientPhone);
  set('crmCompany',source.companyName);
  set('crmStartDate',source.startDate);
  set('crmEndDate',source.endDate);
  set('crmDeliveryType',source.deliveryType);
  set('crmDeliveryZone',source.deliveryZone);
  set('crmDeliveryKm',source.deliveryKm);
  set('crmCarryFloor',source.carryFloor);
  set('crmDiscount',source.discount);
  if(source.deliveryType==='delivery')crmSetAddress(source.deliveryAddress);
  crmLegacyModeAtOpen=crmIsLegacyYearOrder();
  crmSyncDateRange(true);
  crmSyncLegacyMode();
  const items=(source.items||[]).filter(i=>i.name);
  for(const item of items){
    const stock=(item.stockId&&crmStock.find(s=>s.id===item.stockId))||
      crmStock.find(s=>s.name===item.name&&(!item.category||s.category===item.category));
    const product=stock||item;
    crmAddItemRow({name:product.name,category:product.category,price:product.price,
      qty:item.qty,setup:item.setup});
  }
  if(!items.length)crmAddItemRow();
  crmSetPackagingFields(crmGetItems(),{});
  crmCalcTotal();
}

function crmOpenDialog(id,template=null){
  const m=document.getElementById('crmOrderModal');
  if(id&&!crmOrders.some(o=>o.id===id))return;
  clearTimeout(crmAutosaveTimer);
  crmBindDialogInputs();
  warehouse.options(document.getElementById('crmOrderBranch'),id?(crmOrders.find(o=>o.id===id)?.branchId||'rostov'):warehouse.selected);
  crmOrderDialogInit=true;
  crmOrderDialogDirty=false;
  document.getElementById('crmDialogTitle').textContent=id?'Редактировать заказ':template?'Копия заказа':'Новый заказ';
  document.getElementById('crmDeleteBtn').style.display=id?'inline-block':'none';
  document.getElementById('crmEstimateProBtn').style.display=id?'inline-block':'none';
  document.getElementById('crmEstimateBtn').style.display=id?'inline-block':'none';
  document.getElementById('crmActBtn').style.display=id?'inline-block':'none';
  const canShare=id&&navigator.share;
  ['crmShareProBtn','crmShareEstBtn','crmShareActBtn'].forEach(sid=>{const b=document.getElementById(sid);if(b)b.style.display=canShare?'inline-block':'none'});
  document.getElementById('crmItemsList').innerHTML='';
  if(id){
    const o=crmOrders.find(x=>x.id===id);if(!o)return;
    document.getElementById('crmOrderId').value=o.id;
    crmFillClientSelect(o.clientName||'');
    document.getElementById('crmClient').value=o.clientName||'';
    document.getElementById('crmPhone').value=o.clientPhone;
    document.getElementById('crmCompany').value=o.companyName||'';
    document.getElementById('crmStartDate').value=o.startDate;
    document.getElementById('crmEndDate').value=o.endDate;
    document.getElementById('crmAmount').value=o.orderAmount;
    document.getElementById('crmBudget').value=o.budgetAmount;
    document.getElementById('crmDeposit').value=o.depositAmount;
    document.getElementById('crmStatus').value=o.status;
    document.getElementById('crmPayment').value=o.paymentStatus;
    document.getElementById('crmDeliveryType').value=o.deliveryType;
    document.getElementById('crmDeliveryZone').value=o.deliveryZone||'city';
    document.getElementById('crmDeliveryKm').value=o.deliveryKm||0;
    crmSetAddress(o.deliveryAddress);
    document.getElementById('crmDeliveryCost').value=o.deliveryCost||0;
    document.getElementById('crmSetupCost').value=o.setupCost||0;
    document.getElementById('crmDiscount').value=o.discount||0;
    document.getElementById('crmPaidAmount').value=o.paidAmount||0;
    document.getElementById('crmRemaining').value=o.remainingAmount||0;
    document.getElementById('crmComment').value=o.comment;
    (o.items||[]).forEach(i=>crmAddItemRow(i));
    crmSetPackagingFields(crmGetItems(),o.packaging||{});
    crmLegacyModeAtOpen=crmIsLegacyYearOrder();
    crmSyncLegacyMode();
    crmSyncDateRange(true);
    document.getElementById('crmCarryFloor').value=o.carryFloor||'no';
    document.getElementById('crmDepositStatus').value=o.depositStatus||'pending';
    document.getElementById('crmCompensationAmount').value=o.compensationAmount||0;
    document.getElementById('crmCompensationNote').value=o.compensationNote||'';
    document.getElementById('crmExtraChargeAmount').value=o.extraChargeAmount||0;
    document.getElementById('crmExtraChargeNote').value=o.extraChargeNote||'';
    if(Number(o.extraChargeAmount||0)>0){document.getElementById('crmExtraChargeFields').style.display='block';}
    crmSyncDepositUI();
    const amEl=document.getElementById('crmAmount');if(amEl)amEl.dataset.manual='1';
    const dcEl=document.getElementById('crmDeliveryCost');if(dcEl)dcEl.dataset.manual='1';
    const scEl=document.getElementById('crmSetupCost');if(scEl)scEl.dataset.manual='1';
    setTimeout(()=>{
      if(document.getElementById('crmOrderId').value!==id||!m.classList.contains('active')||crmOrderDialogDirty)return;
      crmCalcTotal();
      const itEl2=document.getElementById('crmItemsTotal');if(itEl2)itEl2.dataset.manual='1';
    },100);
  }else{
    document.getElementById('crmOrderId').value='';
    document.getElementById('crmStatus').value='preparing';
    document.getElementById('crmPayment').value='pending_confirmation';
    crmFillClientSelect('');
    crmSetAddress();
    ['crmPhone','crmCompany','crmComment'].forEach(id=>document.getElementById(id).value='');
    document.getElementById('crmClient').value='';
    document.getElementById('crmAmount').value='';document.getElementById('crmAmount').dataset.manual='';document.getElementById('crmBudget').value='';document.getElementById('crmBudget').dataset.manual='';document.getElementById('crmDeposit').value='';
    document.getElementById('crmDeliveryCost').value='0';document.getElementById('crmSetupCost').value='0';document.getElementById('crmDiscount').value='0';document.getElementById('crmPaidAmount').value='0';document.getElementById('crmRemaining').value='0';if(document.getElementById('crmItemsTotal')){document.getElementById('crmItemsTotal').value='';document.getElementById('crmItemsTotal').dataset.manual='';}if(document.getElementById('crmDiscountAmount'))document.getElementById('crmDiscountAmount').value='';
    document.getElementById('crmDeliveryType').value='delivery';
    document.getElementById('crmDeliveryZone').value='city';
    document.getElementById('crmDeliveryKm').value='0';
    const td=new Date();document.getElementById('crmStartDate').value=td.toISOString().slice(0,10);
    td.setDate(td.getDate()+1);document.getElementById('crmEndDate').value=td.toISOString().slice(0,10);
    crmLegacyModeAtOpen=crmIsLegacyYearOrder();
    crmSyncDateRange(true);
    crmSyncLegacyMode();
    crmSyncDeliveryControls();
    document.getElementById('crmCarryFloor').value='no';
    document.getElementById('crmDepositStatus').value='pending';
    document.getElementById('crmCompensationAmount').value='0';
    document.getElementById('crmCompensationNote').value='';
    document.getElementById('crmExtraChargeAmount').value='0';
    document.getElementById('crmExtraChargeNote').value='';
    document.getElementById('crmExtraChargeFields').style.display='none';
    crmSyncDepositUI();
    const dcEl2=document.getElementById('crmDeliveryCost');if(dcEl2)dcEl2.dataset.manual='';
    const scEl2=document.getElementById('crmSetupCost');if(scEl2)scEl2.dataset.manual='';
    if(template)crmPrefillDuplicate(template);
    else{
      crmAddItemRow();
      crmSetPackagingFields([], {});
    }
  }
  crmSyncDeliveryControls();
  document.getElementById('crmPayment').dataset.previous=document.getElementById('crmPayment').value;
  crmSyncPaidAndRemaining();
  crmCloseClientDropdown();
  crmPositionClientDropdown();
  crmRenderOrderMeta(id?crmOrders.find(x=>x.id===id):null);
  if(template){
    const meta=document.getElementById('crmOrderMeta');
    meta.textContent='Проверьте даты и состав. Копия появится в заказах после нажатия «Сохранить».';
    meta.style.display='block';
  }
  crmSyncCommentBlock(true);
  crmFormAtLastSave=id?crmCollectOrder():null;
  crmOrderDialogInit=false;
  // Готовая копия уже содержит клиента. Не создаём заказ до явного сохранения.
  crmAutosaveEnabled=!template;
  crmApplyOrderDialogPerms();
  try{window.RadarPartnersUI&&window.RadarPartnersUI.renderOrderBlock()}catch(e){}
  openModal('crmOrderModal');
  m.querySelector('.modal').scrollTop=0;
}

/**
 * Режим «только просмотр» для окна заказа (допуск orders=view):
 * поля заблокированы, сохранить/удалить/добавить нельзя, документы — можно.
 */
function crmApplyOrderDialogPerms(){
  const ro=!radarCanEdit('orders');
  const m=document.getElementById('crmOrderModal');
  if(!m)return;
  m.classList.toggle('is-readonly',ro);
  m.querySelectorAll('input,select,textarea').forEach(el=>{
    if(el.type==='hidden')return;
    el.disabled=ro;
  });
  m.querySelectorAll('[data-qty-step],.rg-item-remove').forEach(button=>{button.disabled=ro});
  const hideIf=(id,cond)=>{const el=document.getElementById(id);if(el&&cond)el.style.display='none'};
  if(ro){
    hideIf('crmDeleteBtn',true);
    hideIf('crmAddItemBtn',true);
    m.querySelectorAll('.modal-actions .btn').forEach(b=>{
      if(b.textContent.includes('Сохранить'))b.style.display='none';
    });
  }else{
    const add=document.getElementById('crmAddItemBtn');
    if(add)add.style.display='';
    m.querySelectorAll('.modal-actions .btn').forEach(b=>{b.style.display=''});
  }
  if(ro)crmAutosaveEnabled=false;
}

/**
 * Свёрнутый комментарий.
 * Раскрывается сам, если текст уже есть, — иначе его легко не заметить.
 * В свёрнутом виде показывает начало текста, чтобы не открывать ради проверки.
 */
function crmSyncCommentBlock(openIfFilled){
  const box=document.getElementById('crmCommentBlock');
  const hint=document.getElementById('crmCommentHint');
  const ta=document.getElementById('crmComment');
  if(!box||!ta)return;
  const text=String(ta.value||'').trim();
  if(openIfFilled)box.open=!!text;
  if(hint)hint.textContent=text?(text.length>34?text.slice(0,34)+'…':text):'не заполнен';
  box.classList.toggle('is-filled',!!text);
}

/** Шапка окна заказа: номер, даты создания/изменения, история правок. */
function crmRenderOrderMeta(order){
  const box=document.getElementById('crmOrderMeta');
  if(!box)return;
  if(!order){box.innerHTML='';box.style.display='none';return}
  box.style.display='block';
  const fmt=v=>{
    if(!v)return '—';
    const d=new Date(v);
    return Number.isNaN(d.getTime())?'—':d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});
  };
  const log=(order.changeLog||[]).slice().reverse().slice(0,20);
  const logHtml=log.length
    ? log.map(e=>`<div class="crm-log-row"><span>${esc(fmt(e.at))}</span><strong>${esc(e.label||e.field)}</strong>${e.from!=null&&e.to!=null?`<span>${esc(String(e.from).slice(0,40))} → ${esc(String(e.to).slice(0,40))}</span>`:''}<span class="crm-log-user">${esc(e.user||'')}</span></div>`).join('')
    : '<div class="crm-log-row"><span>Изменений пока не записано</span></div>';
  box.innerHTML=`
    <div class="crm-order-meta-line">
      <span class="crm-order-num">${esc(order.orderNumber||order.id)}</span>
      <span>Создан: ${esc(fmt(order.createdAt))}</span>
      <span>Изменён: ${esc(fmt(order.updatedAt))}</span>
      <a href="#" onclick="event.preventDefault();var l=document.getElementById('crmOrderLog');l.style.display=l.style.display==='none'?'block':'none'">История изменений (${log.length})</a>
    </div>
    <div id="crmOrderLog" class="crm-order-log" style="display:none">${logHtml}</div>`;
}
/**
 * Выбор изделия в строке заказа.
 *
 * Раньше это был <select>: сначала выбери категорию, потом крути список на
 * сотни позиций. Теперь — поле с поиском: пишешь часть названия и видишь
 * совпадения по всему складу; выбор сам проставляет категорию, цену и ставку
 * сетапа. Поле остаётся обычным input, поэтому произвольное название (как в
 * старых заказах, которых уже нет в каталоге) по-прежнему допустимо.
 *
 * Данные выбранной позиции живут в data-атрибутах самого поля
 * (data-price, data-setup-rate) — их читают расчёт сумм и сохранение.
 */
const crmByName=(a,b)=>String(a?.name||'').localeCompare(String(b?.name||''),'ru');
const CRM_PICK_LIMIT=80;

/** Позиции склада под запрос: сначала выбранная категория, потом остальные. */
function crmItemMatches(query,cat){
  const q=String(query||'').trim().toLowerCase();
  const hit=s=>!q||String(s.name||'').toLowerCase().includes(q);
  const inCat=cat?crmStock.filter(s=>s.category===cat&&hit(s)).sort(crmByName):[];
  // Ищем и за пределами категории: искомое часто лежит в соседней
  const rest=(q||!cat)?crmStock.filter(s=>(!cat||s.category!==cat)&&hit(s)).sort(crmByName):[];
  return inCat.concat(rest).slice(0,CRM_PICK_LIMIT);
}

/**
 * Цена и ставка сетапа в подписях строки — из data-атрибутов поля
 * (data-item-price, data-item-rate; их же читает crmGetItems).
 * Галочку «Сетап» здесь НЕ трогаем: она меняется только при смене изделия
 * (crmSetupFlagForRate), иначе набор текста в поиске снимал бы её насовсем
 * и сетап молча выпадал бы из суммы заказа.
 */
function crmSyncItemRowMeta(row){
  const inp=row.querySelector('[data-name]');
  if(!inp)return;
  const legacy=crmIsLegacyYearOrder();
  const price=legacy?0:Number(inp.dataset.itemPrice||0);
  const priceSpan=row.querySelector('span[data-price]');
  if(priceSpan)priceSpan.textContent=legacy?'':(price?price+'₽':'');
  const rate=Number(inp.dataset.itemRate||0);
  const rateSpan=row.querySelector('[data-rate-display]');
  if(rateSpan)rateSpan.textContent=rate>0?' '+rate+'₽':'';
  crmSyncItemOwner(row);
}

/**
 * Владелец изделия в строке заказа. Держим id партнёра в data-атрибуте поля:
 * при сохранении он уходит в позицию заказа снимком, чтобы смена владельца
 * на складе не переписывала задним числом уже посчитанные взаиморасчёты.
 */
function crmSyncItemOwner(row){
  const inp=row.querySelector('[data-name]');
  const box=row.querySelector('[data-owner-badge]');
  if(!inp)return;
  const name=String(inp.value||'').trim();
  const image=row.querySelector('.rg-item-photo');
  if(image){
    const product=row._documentItem||crmStock.find(s=>s.name===name);
    const uri=name&&window.RadarDocs?.productPhoto?.(product||{name});
    const hasPhoto=typeof uri==='string'&&uri.startsWith('data:image/');
    image.hidden=!hasPhoto;
    row.classList.toggle('has-photo',hasPhoto);
    if(!hasPhoto)image.removeAttribute('src');
    else if(image.getAttribute('src')!==uri)image.src=uri;
  }
  let pid=String(inp.dataset.itemPartner||'');
  // Снимок из сохранённого заказа переживает смену владельца на складе;
  // пересчитываем, только когда в строке поменяли изделие.
  if(inp.dataset.itemPartnerName!==name){
    const s=crmStock.find(x=>x.name===name);
    pid=s&&s.partnerId?String(s.partnerId):'';
    inp.dataset.itemPartner=pid;
    inp.dataset.itemPartnerName=name;
  }
  if(box){
    box.innerHTML=crmOwnerBadge(pid);
    // Место под бейдж резервируем здесь: у поля инлайновый padding, и правило
    // из таблицы стилей ему проигрывает — длинное название уезжало под бейдж.
    inp.style.paddingRight=box.firstChild?'34px':'8px';
  }
}

/** Сетап включён, если у выбранного изделия есть ставка. */
function crmSetupFlagForRate(row){
  const cb=row.querySelector('[data-setup]');
  if(cb)cb.checked=Number(row.querySelector('[data-name]')?.dataset.itemRate||0)>0;
}

function crmRenderItemDrop(row){
  const inp=row.querySelector('[data-name]');
  const drop=row.querySelector('[data-item-drop]');
  const cat=row.querySelector('[data-cat]')?.value||'';
  if(!inp||!drop)return;
  const legacy=crmIsLegacyYearOrder();
  const list=crmItemMatches(inp.dataset.typed||'',cat);
  row._picks=list;
  drop.innerHTML=list.length
    ? list.map((s,i)=>`<button type="button" class="crm-item-option" data-pick-idx="${i}">
        <strong>${esc(s.name)}${crmOwnerBadge(s.partnerId)}</strong>
        <span>${esc(s.category||'без категории')}${legacy?'':' · '+fN(s.price)+'₽'} · на складе ${warehouse.quantity(s,document.getElementById('crmOrderBranch').value)}</span>
      </button>`).join('')
    : '<div class="crm-item-none">Ничего не найдено — можно вписать название вручную</div>';
}

function crmPickItem(row,s){
  if(!s)return;
  const inp=row.querySelector('[data-name]');
  const catSel=row.querySelector('[data-cat]');
  const legacy=crmIsLegacyYearOrder();
  inp.value=s.name;
  row._documentItem=null;
  inp.dataset.typed='';
  inp.dataset.itemPrice=legacy?0:(Number(s.price)||0);
  inp.dataset.itemRate=Number(s.setupRate)||0;
  if(s.category&&catSel&&catSel.value!==s.category){
    if(![...catSel.options].some(o=>o.value===s.category))catSel.add(new Option(s.category,s.category));
    catSel.value=s.category;
  }
  crmSyncItemRowMeta(row);
  crmSetupFlagForRate(row);
  crmOrderDialogDirty=true;
  crmClearDerivedManual('items');
  crmCalcTotal();
}

function crmBindItemPicker(row){
  const inp=row.querySelector('[data-name]');
  const drop=row.querySelector('[data-item-drop]');
  if(!inp||!drop)return;
  const open=()=>{crmRenderItemDrop(row);drop.style.display=''};
  const close=()=>{drop.style.display='none'};
  inp.addEventListener('focus',()=>{inp.dataset.typed='';open()});
  inp.addEventListener('input',()=>{
    inp.dataset.typed=inp.value;
    row._documentItem=null;
    // Вписали руками — цену из прошлого выбора не тащим
    const exact=crmStock.find(s=>s.name===inp.value.trim());
    inp.dataset.itemPrice=exact?(crmIsLegacyYearOrder()?0:Number(exact.price)||0):0;
    inp.dataset.itemRate=exact?Number(exact.setupRate)||0:0;
    crmOrderDialogDirty=true;
    crmSyncItemRowMeta(row);
    if(exact)crmSetupFlagForRate(row);   // вписали название целиком — как выбор из списка
    crmClearDerivedManual('items');
    crmCalcTotal();
    open();
  });
  inp.addEventListener('keydown',e=>{
    if(e.key==='Escape'){close();inp.blur()}
    else if(e.key==='Enter'){e.preventDefault();crmPickItem(row,row._picks?.[0]);close()}
  });
  inp.addEventListener('blur',()=>setTimeout(close,180));
  // pointerdown срабатывает раньше blur — иначе список закрылся бы до выбора
  drop.addEventListener('pointerdown',e=>{
    const btn=e.target.closest('[data-pick-idx]');
    if(!btn)return;
    e.preventDefault();
    crmPickItem(row,row._picks?.[Number(btn.dataset.pickIdx)]);
    close();
  });
}

function crmAddItemRow(item={name:'',qty:'1',category:'',price:0,setup:true}){
  if(!crmOrderDialogInit)crmOrderDialogDirty=true;
  const list=document.getElementById('crmItemsList');
  const row=document.createElement('div');
  if(item.stockId||item.documentName||item.material||item.catalogVariant)row._documentItem=item;
  row.style.cssText='display:grid;grid-template-columns:1fr 1.4fr 60px auto 60px 24px;gap:6px;margin-bottom:6px;align-items:center';
  const legacy=crmIsLegacyYearOrder();
  const catOpts=crmCategories.slice().sort((a,b)=>String(a).localeCompare(String(b),'ru'))
    .map(c=>`<option value="${esc(c)}" ${item.category===c?'selected':''}>${esc(c)}</option>`).join('');
  const stockItem=item.name?crmStock.find(s=>s.name===item.name):null;
  const initPrice=legacy?0:(Number(item.price)||Number(stockItem?.price)||0);
  const initRate=Number(stockItem?.setupRate)||0;
  const setupChecked=item.setup!==false?'checked':'';
  row.innerHTML=`<select data-cat aria-label="Категория изделия" style="padding:6px 24px 6px 8px;font-size:12px;border:0.5px solid var(--border2);border-radius:var(--radius-sm)"><option value="">Категория</option>${catOpts}</select><div class="crm-item-pick"><input type="text" data-name aria-label="Изделие" value="${esc(item.name||'')}" placeholder="Изделие — начните вводить" autocomplete="off" data-item-price="${initPrice}" data-item-rate="${initRate}" style="width:100%;padding:6px 8px;font-size:12px;border:0.5px solid var(--border2);border-radius:var(--radius-sm)"><span class="pt-row-badge" data-owner-badge></span><div class="crm-item-drop" data-item-drop style="display:none"></div></div><input type="number" data-qty aria-label="Количество, шт." inputmode="numeric" value="${esc(String(item.qty||1))}" min="1" style="padding:6px;font-size:12px;border:0.5px solid var(--border2);border-radius:var(--radius-sm)"><label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--text2);cursor:pointer;white-space:nowrap"><input type="checkbox" data-setup ${setupChecked} style="width:14px;height:14px;cursor:pointer;accent-color:var(--blue);flex-shrink:0">Сетап<span data-rate-display style="color:var(--blue);font-size:10px;font-weight:600">${initRate>0?' '+initRate+'₽':''}</span></label><span data-price style="font-size:11px;color:var(--text2)">${initPrice?initPrice+'₽':''}</span><button type="button" class="rg-item-remove" aria-label="Удалить изделие" style="border:0;background:none;cursor:pointer;text-align:center;color:var(--red)">✕</button>`;
  const catSel=row.querySelector('[data-cat]'),nameInp=row.querySelector('[data-name]'),qtyInp=row.querySelector('[data-qty]');
  const remove=row.querySelector('.rg-item-remove');
  remove.addEventListener('click',()=>{
    if(!radarCanEdit('orders'))return;
    crmOrderDialogDirty=true;
    row.remove();
    crmClearDerivedManual('items');
    crmCalcTotal();
  });
  if(document.documentElement.classList.contains('rg')){
    // Количество остаётся прямым потомком строки для crmGetItems и расчёта сумм.
    const photo=document.createElement('img');
    photo.className='rg-item-photo';
    photo.alt='';
    photo.hidden=true;
    photo.decoding='async';
    row.appendChild(photo);
    for(const step of [-1,1]){
      const button=document.createElement('button');
      button.type='button';
      button.dataset.qtyStep=String(step);
      button.textContent=step<0?'−':'+';
      button.setAttribute('aria-label',step<0?'Уменьшить количество':'Увеличить количество');
      button.addEventListener('click',()=>{
        if(qtyInp.disabled||!radarCanEdit('orders'))return;
        const qty=Number(qtyInp.value);
        if(step<0&&qty<=1)return;
        qtyInp.value=String(Math.max(1,qty+step));
        qtyInp.dispatchEvent(new Event('input',{bubbles:true}));
      });
      if(step<0)qtyInp.before(button);else qtyInp.after(button);
    }
  }
  if(item.category && catSel.value!==item.category)catSel.add(new Option(item.category,item.category,true,true));
  if(item.qty===0)qtyInp.value='0';
  catSel.addEventListener('change',()=>{
    // Смена категории больше не подставляет молча первое изделие: если текущее
    // в новую категорию не входит — очищаем и открываем список.
    const cur=nameInp.value.trim();
    const stillOk=!cur||crmStock.some(s=>s.name===cur&&s.category===catSel.value);
    if(!stillOk){row._documentItem=null;nameInp.value='';nameInp.dataset.itemPrice=0;nameInp.dataset.itemRate=0;nameInp.dataset.typed=''}
    crmSyncItemRowMeta(row);
    crmClearDerivedManual('items');
    crmCalcTotal();
    if(!stillOk)nameInp.focus();
  });
  // Любое изменение состава возвращает производные суммы в автоматический режим.
  qtyInp.addEventListener('input',()=>{crmClearDerivedManual('items');crmCalcTotal()});
  list.appendChild(row);
  crmBindItemPicker(row);
  row.querySelector('[data-setup]')?.addEventListener('change',()=>{crmClearDerivedManual('items');crmCalcTotal()});
  crmApplyZeroClearBehavior(row);
  if(item.partnerId){
    nameInp.dataset.itemPartner=String(item.partnerId);
    nameInp.dataset.itemPartnerName=String(item.name||'');
  }
  crmSyncItemOwner(row);
  if(!crmOrderDialogInit)crmCalcTotal();
}
/** Значение поля, если пользователь правил его вручную; иначе null (считаем автоматически). */
function crmManual(id){
  const el=document.getElementById(id);
  return el&&el.dataset.manual==='1'?Number(el.value||0):null;
}

/**
 * Снимает пометку «правил вручную» с производных сумм.
 *
 * Логика такая: открытый без правок старый заказ сохраняет свои суммы как есть
 * (пересчёт молча переписал бы историю). Но как только меняется то, из чего сумма
 * складывается — состав, доставка, скидка, — соответствующие итоги снова считаются
 * автоматически. Отсюда требование «суммы пересчитываются после любого изменения».
 */
function crmClearDerivedManual(scope){
  const clear=ids=>ids.forEach(id=>{const el=document.getElementById(id);if(el)el.dataset.manual=''});
  if(scope==='items')clear(['crmSetupCost','crmItemsTotal','crmAmount','crmBudget']);
  else if(scope==='delivery')clear(['crmDeliveryCost','crmAmount','crmBudget']);
  else if(scope==='discount')clear(['crmItemsTotal','crmAmount']);
  else if(scope==='extra')clear(['crmAmount']);
}

function crmPackagingInputValues(){
  const values={};
  document.querySelectorAll('#crmPackagingFields [data-packaging]').forEach(input=>{
    values[input.dataset.packaging]=input.value;
  });
  return values;
}

// Временные числа живут только в открытой форме. При удалении последнего
// подходящего изделия его упаковку забываем, при правке количества — сохраняем.
let crmPackagingDraftValues={};
function crmSetPackagingFields(items, saved){
  const block=document.getElementById('crmPackagingBlock');
  const grid=document.getElementById('crmPackagingFields');
  const fields=RadarPackaging.fields(items);
  const keys=fields.map(field=>field.key).join(' ');
  if(saved!==undefined){
    block.open=false;
    crmPackagingDraftValues={...saved};
  }else{
    const values={...crmPackagingDraftValues,...crmPackagingInputValues()};
    const namedItems=items.filter(item=>item.name).map(item=>({...item,qty:1}));
    crmPackagingDraftValues=Object.fromEntries(RadarPackaging.fields(namedItems)
      .filter(field=>Object.hasOwn(values,field.key))
      .map(field=>[field.key,values[field.key]]));
  }
  if(saved===undefined && grid.dataset.keys===keys)return;
  grid.dataset.keys=keys;
  block.hidden=fields.length===0;
  grid.innerHTML=fields.map(({key,label})=>`
    <div class="input-group">
      <label class="input-label" for="crmPack-${key}">${esc(label)}, шт.</label>
      <input id="crmPack-${key}" data-packaging="${key}" type="number" inputmode="numeric" min="0" step="1" max="9007199254740991" placeholder="—" value="${esc(String(crmPackagingDraftValues[key]??''))}">
    </div>`).join('');
}

function crmValidPackaging(report){
  const invalid=document.querySelector('#crmPackagingFields input:invalid');
  if(invalid && report){
    document.getElementById('crmPackagingBlock').open=true;
    invalid.reportValidity();
  }
  return !invalid;
}

/**
 * Снимок формы заказа в канонической модели.
 * Одна точка чтения DOM — её используют и расчёт, и автосохранение, и PDF,
 * поэтому «в форме одно, в смете другое» стало невозможным.
 */
function crmReadForm(){
  const g=id=>document.getElementById(id);
  const val=id=>g(id)?.value??'';
  const manual={};
  const dc=crmManual('crmDeliveryCost'); if(dc!=null)manual.deliveryCost=dc;
  const sc=crmManual('crmSetupCost');    if(sc!=null)manual.setupCost=sc;
  const it=crmManual('crmItemsTotal');   if(it!=null)manual.itemsTotal=it;
  const am=crmManual('crmAmount');       if(am!=null)manual.orderAmount=am;
  const bu=crmManual('crmBudget');       if(bu!=null)manual.budgetAmount=bu;
  const items=crmGetItems(true);
  return{
    id:val('crmOrderId'),
    branchId:val('crmOrderBranch')||warehouse.selected,
    clientName:val('crmClient').trim(),
    clientPhone:val('crmPhone'),
    companyName:val('crmCompany'),
    startDate:val('crmStartDate'),
    endDate:val('crmEndDate'),
    status:val('crmStatus')||'preparing',
    paymentStatus:val('crmPayment')||'pending_confirmation',
    deliveryType:val('crmDeliveryType')||'pickup',
    deliveryZone:val('crmDeliveryZone')||'city',
    deliveryKm:Number(val('crmDeliveryKm'))||0,
    deliveryAddress:crmDeliveryAddress(),
    carryFloor:val('crmCarryFloor')||'no',
    discount:Number(val('crmDiscount'))||0,
    extraChargeAmount:Number(val('crmExtraChargeAmount'))||0,
    extraChargeNote:val('crmExtraChargeNote'),
    depositAmount:Number(val('crmDeposit'))||0,
    depositStatus:val('crmDepositStatus')||'pending',
    compensationAmount:Number(val('crmCompensationAmount'))||0,
    compensationNote:val('crmCompensationNote'),
    paidAmount:Number(val('crmPaidAmount'))||0,
    comment:val('crmComment'),
    items,
    packaging:RadarPackaging.normalize(items,crmPackagingInputValues()),
    _manual:manual
  };
}

/** Полный заказ для сохранения: форма + пересчитанные итоги. */
function crmCollectOrder(){
  const form=crmReadForm();
  const legacy=crmIsLegacyYearOrder();
  // Для заказов 2023–2024 цены в справочнике нулевые: пересчёт затёр бы
  // исторические суммы, поэтому берём их из формы как есть.
  const calc=legacy
    ? null
    : RadarPricing.calcOrder({...form,pricing:crmPricing,manual:form._manual});
  const order={...form};
  delete order._manual;
  order.items=form.items.filter(i=>i.name);
  if(calc){
    order.itemsTotal=calc.itemsTotal;
    order.deliveryCost=calc.deliveryCost;
    order.setupCost=calc.setupCost;
    order.budgetAmount=calc.budgetAmount;
    order.orderAmount=calc.orderAmount;
    order.paidAmount=calc.paidAmount;
    order.remainingAmount=calc.remainingAmount;
    order.setupRequired=calc.setupRequired;
  }else{
    order.itemsTotal=Number(document.getElementById('crmItemsTotal')?.value||0);
    order.deliveryCost=Number(document.getElementById('crmDeliveryCost')?.value||0);
    order.setupCost=Number(document.getElementById('crmSetupCost')?.value||0);
    order.budgetAmount=Number(document.getElementById('crmBudget')?.value||0);
    order.orderAmount=Number(document.getElementById('crmAmount')?.value||0);
    const paid=crmPaidStatuses.has(order.paymentStatus)?order.orderAmount:order.paidAmount;
    order.paidAmount=Math.min(paid,order.orderAmount);
    order.remainingAmount=Math.max(0,order.orderAmount-order.paidAmount);
    order.setupRequired=order.setupCost>0?'yes':'no';
  }
  return order;
}

/**
 * Пересчёт формы. Вызывается на любое изменение — суммы всегда актуальны,
 * перезагрузка страницы для этого не нужна.
 */
function crmCalcTotal(){
  const form=crmReadForm();
  crmSetPackagingFields(form.items);
  if(crmIsLegacyYearOrder()){crmScheduleAutosave();return}
  const calc=RadarPricing.calcOrder({...form,pricing:crmPricing,manual:form._manual});
  const paint=(id,value)=>{
    const el=document.getElementById(id);
    if(el&&el.dataset.manual!=='1')el.value=value;
  };
  paint('crmDeliveryCost',calc.deliveryCost);
  paint('crmSetupCost',calc.setupCost);
  paint('crmBudget',calc.budgetAmount);
  paint('crmItemsTotal',calc.itemsTotal);
  paint('crmAmount',calc.orderAmount);
  const da=document.getElementById('crmDiscountAmount');
  if(da)da.value=calc.discountAmount;
  const paidEl=document.getElementById('crmPaidAmount');
  const remEl=document.getElementById('crmRemaining');
  if(paidEl)paidEl.value=calc.paidAmount;
  if(remEl)remEl.value=calc.remainingAmount;
  crmRenderItemLineTotals(calc);
  try{window.RadarPartnersUI&&window.RadarPartnersUI.renderOrderBlock()}catch(e){}
  crmScheduleAutosave();
}

/**
 * Подсказка суммы по каждой строке — видно, из чего складывается итог.
 * Неоплачиваемые строки (изделия партнёра в его собственном заказе) показываем
 * нулём: клиент за них не платит. Реальная цена никуда не делась — она видна
 * в подсказке и по ней считается сервисный сбор.
 */
function crmRenderItemLineTotals(calc){
  const rows=document.getElementById('crmItemsList')?.querySelectorAll('[data-qty]')||[];
  rows.forEach((q,ix)=>{
    const span=q.parentElement.querySelector('span[data-price]');
    const line=calc.items[ix];
    if(!span||!line)return;
    if(line.billable===false){
      span.textContent='0₽';
      span.style.color='var(--text3)';
      span.title=`Изделие партнёра${crmItemPartnerName(q.parentElement)} — в сумму заказа и в документы клиента не входит. Собственная цена ${fN(line.price)}₽ × ${line.qty}, по ней считается сервисный сбор.`;
      return;
    }
    span.style.color='';
    span.textContent=line.lineTotal?fN(line.lineTotal)+'₽':'';
    span.title=line.price?`${fN(line.price)}₽ × ${line.qty}`:'';
  });
}
/** Имя партнёра строки — для подсказки. Пустая строка, если владелец не определён. */
function crmItemPartnerName(row){
  try{
    const pid=row.querySelector('[data-name]')?.dataset.itemPartner||'';
    const p=pid&&RadarPartners.partnerById(pid);
    return p?' '+(p.company||p.name):'';
  }catch(e){return ''}
}
function crmSyncPaidAndRemaining(){
  const amountEl=document.getElementById('crmAmount');
  const paidEl=document.getElementById('crmPaidAmount');
  const remainingEl=document.getElementById('crmRemaining');
  const paymentEl=document.getElementById('crmPayment');
  if(!amountEl||!paidEl||!remainingEl)return;
  const total=Math.max(0,Number(amountEl.value||0));
  const status=paymentEl?.value||'pending_confirmation';
  let paid=Math.max(0,Number(paidEl.value||0));
  if(crmPaidStatuses.has(status))paid=total;
  if(paid>total)paid=total;
  paidEl.value=paid;
  remainingEl.value=Math.max(0,total-paid);
}
/**
 * Позиции заказа из формы.
 * includeEmpty=true — сохраняет соответствие «строка формы ↔ элемент массива»,
 * это нужно, чтобы подписывать суммы напротив каждой строки.
 */
function crmGetItems(includeEmpty){
  const items=[];
  document.getElementById('crmItemsList')?.querySelectorAll('[data-qty]').forEach(q=>{
    const row=q.parentElement;
    const nameInp=row.querySelector('[data-name]');
    const cat=row.querySelector('[data-cat]')?.value||'';
    const name=crmCleanItemName(nameInp?.value||'');
    // ВАЖНО: ключи именно itemPrice/itemRate (атрибуты data-item-price,
    // data-item-rate). Здесь читались dataset.price и dataset.setupRate —
    // таких атрибутов у поля нет, поэтому цена строки ВСЕГДА выходила нулём,
    // а спасал только запасной поиск по складу ниже. Позиция, которой в
    // справочнике нет (переименовали, удалили, старое название), давала 0 —
    // и «Сумма со скидкой» показывала ноль при непустом составе заказа.
    let price=Number(nameInp?.dataset.itemPrice||0);
    let setupRate=Number(nameInp?.dataset.itemRate||0);
    let partnerId=String(nameInp?.dataset.itemPartner||'');
    let stockItem;
    if(name){
      stockItem=crmStock.find(s=>s.name===name&&(!cat||s.category===cat));
      if(!price&&stockItem)price=Number(stockItem.price)||0;
      if(!setupRate&&stockItem)setupRate=Number(stockItem.setupRate)||0;
      if(!partnerId&&stockItem)partnerId=String(stockItem.partnerId||'');
    }
    if(!name&&!includeEmpty)return;
    const snapshot=row._documentItem;
    const keep=snapshot && crmCleanItemName(snapshot.name)===name && (snapshot.category||'')===cat;
    const doc=keep?snapshot:stockItem;
    items.push({
      name,category:cat,
      ...(doc?{stockId:keep?doc.stockId:doc.id,catalogVariant:doc.catalogVariant,documentName:doc.documentName||name,material:doc.material}:{}),
      qty:Math.max(0,Number(q.value||0)),
      price,setupRate,
      setup:row.querySelector('[data-setup]')?.checked!==false,
      partnerId,ownerType:partnerId?'partner':'own'
    });
  });
  return items;
}
// ── СОХРАНЕНИЕ ЗАКАЗА ────────────────────────────────────────────────────────
// Ключевое изменение: id заказа выдаёт клиент, а не сервер, и данные сначала
// ложатся в локальный журнал (RadarStore.saveOrder), и только потом уходят в
// Supabase. Поэтому «сохранил и сразу вышел из приложения» больше не теряет
// заказ: очередь доедет сама — после возврата связи или при следующем запуске.

let crmAutosaveTimer=null;
let crmAutosaveEnabled=false;
let crmFormAtLastSave=null;

// Пока форма открыта, состав и упаковку могут обновить на другом устройстве.
// Менеджер правит каждый вид упаковки отдельно, в том числе очищает количество.
function crmMergeOrderContents(form,saved){
  if(!saved || crmFormAtLastSave?.id!==form.id)return {items:form.items,packaging:form.packaging};
  const baseline=crmFormAtLastSave;
  const items=JSON.stringify(form.items)===JSON.stringify(baseline.items)?saved.items:form.items;
  const packaging={...saved.packaging};
  for(const key of new Set([...Object.keys(baseline.packaging||{}),...Object.keys(form.packaging||{})])){
    const qty=form.packaging?.[key];
    if(qty===baseline.packaging?.[key])continue;
    if(qty==null)delete packaging[key];
    else packaging[key]=qty;
  }
  return {items,packaging:RadarPackaging.normalize(items,packaging)};
}

/**
 * Записывает текущее состояние формы. Возвращает id заказа.
 * silent=true — фоновое автосохранение, без тостов и закрытия окна.
 */
function crmPersistOrder(opts={}){
  if(!radarCanEdit('orders'))return null;
  if(!crmValidPackaging(!opts.silent))return null;
  const form=crmCollectOrder();
  if(!form.clientName)return null;
  const isNew=!form.id;
  if(isNew)form.id=RadarStore.makeOrderId();
  const previous=isNew?null:crmOrders.find(o=>o.id===form.id)||null;
  // Форма знает только свои поля. Всё остальное принадлежит заказу и обязано
  // пережить сохранение: складское состояние (wh) — работа кладовщика, номер и
  // дата создания — идентичность заказа, clientId — связь с карточкой клиента.
  // Без этого слияния правка менеджера (в том числе фоновое автосохранение)
  // стирала доску склада и перенумеровывала заказ текущим месяцем.
  const order={...previous,...form,...crmMergeOrderContents(form,previous)};
  if(previous && crmFormAtLastSave?.id===form.id){
    // Если список обновился, открытая форма всё ещё показывает прежние значения.
    for(const key of Object.keys(form)){
      if(key!=='items' && key!=='packaging' && JSON.stringify(form[key])===JSON.stringify(crmFormAtLastSave[key]))order[key]=previous[key];
    }
  }

  // Открытие заказа не должно порождать запись: если ничего не изменилось,
  // автосохранению нечего делать.
  if(opts.skipIfUnchanged && previous && Object.keys(form).every(key=>
    JSON.stringify(order[key])===JSON.stringify(previous[key]))){
    return previous.id;
  }

  const res=RadarStore.saveOrder(order,{previous,user:currentUser?.username});
  if(!res.queued){
    showToast(RadarStore.getStatus().error,'error');
    return null;
  }
  // Локальное состояние синхронизируем сразу: список и статистика не ждут сервер.
  const saved=res.order;
  crmFormAtLastSave={...form,id:saved.id};
  const idx=crmOrders.findIndex(o=>o.id===saved.id);
  if(idx>=0)crmOrders[idx]=saved; else crmOrders.push(saved);
  const idEl=document.getElementById('crmOrderId');
  if(idEl&&!idEl.value)idEl.value=saved.id;
  if(!opts.silent)crmRenderAll();
  crmClearDraft();
  return saved.id;
}

/** Автосохранение: любое изменение формы попадает в очередь через паузу. */
function crmScheduleAutosave(){
  if(!crmAutosaveEnabled)return;
  if(!radarCanEdit('orders'))return;
  if(!RadarConfig.autosave.enabled)return;
  if(crmOrderDialogInit)return;
  crmSaveDraft();
  clearTimeout(crmAutosaveTimer);
  crmAutosaveTimer=setTimeout(()=>{
    if(!document.getElementById('crmOrderModal')?.classList.contains('active'))return;
    const id=crmPersistOrder({silent:true,skipIfUnchanged:true});
    if(id){
      crmOrderDialogDirty=false;
      crmRenderOrders();
      crmRenderStats();
    }
  },RadarConfig.autosave.debounceMs);
}

/**
 * Черновик формы. Спасает то, что ещё нельзя отправить на сервер —
 * например, заказ без выбранного клиента, брошенный на середине.
 */
function crmSaveDraft(){
  try{
    const form=crmReadForm();
    if(!form.clientName&&!form.items.some(i=>i.name))return;
    localStorage.setItem(RadarConfig.cache.draftKey,JSON.stringify({at:Date.now(),form}));
  }catch(e){}
}
function crmClearDraft(){try{localStorage.removeItem(RadarConfig.cache.draftKey)}catch(e){}}
function crmReadDraft(){
  try{
    const raw=localStorage.getItem(RadarConfig.cache.draftKey);
    if(!raw)return null;
    const d=JSON.parse(raw);
    if(!d||!d.form)return null;
    if(Date.now()-(d.at||0)>7*24*3600*1000)return null;
    return d;
  }catch(e){return null}
}

var _crmSaving=false;
async function crmSaveOrder(){
  if(!radarCanEdit('orders')){showToast('Нет прав на изменение заказов','error');return}
  if(_crmSaving)return;
  const form=crmReadForm();
  if(!form.clientName){showToast('Укажите клиента','error');return}
  if(!crmCheckAddress(true))return;
  // Незнакомый клиент — теперь предупреждение, а не отказ:
  // блокировать сохранение заполненного заказа опаснее, чем принять нового клиента.
  if(!crmClients.some(c=>c.name===form.clientName)){
    showToast('Клиента нет в базе — заказ сохранён, клиента добавьте в разделе «Клиенты»','info');
  }
  const id=form.id;
  if(id){
    const prevItems=(crmOrders.find(x=>x.id===id)?.items||[]).filter(i=>i.name);
    const nowItems=form.items.filter(i=>i.name);
    if(prevItems.length>0&&nowItems.length===0&&!confirm('Список изделий пустой — изделия не выбраны. Сохранить без изделий?'))return;
  }

  _crmSaving=true;
  try{
    const savedId=crmPersistOrder();
    if(!savedId)return;
    crmOrderDialogDirty=false;
    closeModal('crmOrderModal',true);
    // Ждём подтверждения от Supabase, чтобы сказать правду о результате.
    await RadarStore.flush({force:true});
    const st=RadarStore.getStatus();
    if(st.pending>0){
      showToast(navigator.onLine
        ? 'Заказ сохранён локально, отправка продолжается'
        : 'Нет сети — заказ сохранён локально и уйдёт после подключения','info');
    }else{
      showToast(id?'Обновлено':'Заказ создан','success');
      // Взаиморасчёты пишутся только после подтверждения заказа сервером:
      // иначе ссылка на несуществующий заказ не прошла бы по внешнему ключу.
      const savedOrder=crmOrders.find(x=>x.id===savedId);
      if(savedOrder&&window.RadarPartners)window.RadarPartners.syncOrder(savedOrder);
    }
  }catch(e){
    showToast('Ошибка сохранения: '+(e?.message||e),'error');
  }finally{_crmSaving=false}
}

async function crmDeleteOrder(){
  if(!radarCanEdit('orders')){showToast('Нет прав на изменение заказов','error');return}
  const id=document.getElementById('crmOrderId').value;
  if(!id||!confirm('Удалить заказ?'))return;
  if(!RadarStore.deleteOrder(id).queued){showToast(RadarStore.getStatus().error,'error');return}
  crmOrders=crmOrders.filter(o=>o.id!==id);
  crmOrderDialogDirty=false;
  crmClearDraft();
  closeModal('crmOrderModal',true);
  crmRenderAll();
  await RadarStore.flush({force:true});
  showToast(RadarStore.getStatus().pending>0?'Удаление уйдёт на сервер после подключения':'Удалено','success');
}

// ── PDF DOCUMENTS ────────────────────────────────────────────────────────────
function crmFmtN(n){return Math.round(Number(n)||0).toLocaleString('ru-RU');}
function crmFmtDate(s){
  if(!s)return'—';
  const d=new Date(s+'T12:00:00');
  return d.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
}
function crmFmtDateShort(s){
  if(!s)return'—';
  const d=new Date(s+'T12:00:00');
  return d.toLocaleDateString('ru-RU',{day:'numeric',month:'long'});
}
function crmGetPdfOrderData(){
  const amEl=document.getElementById('crmAmount');
  const itEl=document.getElementById('crmItemsTotal');
  const id=document.getElementById('crmOrderId').value;
  const items=crmGetItems();
  const contents=crmMergeOrderContents({id,items,packaging:RadarPackaging.normalize(items,crmPackagingInputValues())},
    crmOrders.find(order=>order.id===id));
  return{
    orderId:id||'NEW',
    clientName:document.getElementById('crmClient').value||'—',
    clientPhone:document.getElementById('crmPhone').value||'',
    startDate:document.getElementById('crmStartDate').value,
    endDate:document.getElementById('crmEndDate').value,
    deliveryType:document.getElementById('crmDeliveryType').value,
    deliveryAddress:crmDeliveryAddress(),
    branchId:document.getElementById('crmOrderBranch').value,
    setupCost:Number(document.getElementById('crmSetupCost').value)||0,
    deliveryCost:Number(document.getElementById('crmDeliveryCost').value)||0,
    discountPct:Number(document.getElementById('crmDiscount').value)||0,
    depositAmt:Number(document.getElementById('crmDeposit').value)||0,
    carryFloor:document.getElementById('crmCarryFloor')?.value||'no',
    deliveryZone:document.getElementById('crmDeliveryZone')?.value||'city',
    deliveryKm:Number(document.getElementById('crmDeliveryKm')?.value)||0,
    companyName:document.getElementById('crmCompany').value||'',
    ...contents,
    manualOrderAmount:(amEl&&amEl.dataset.manual==='1')?Number(amEl.value)||0:null,
    manualItemsTotal:(itEl&&itEl.dataset.manual==='1')?Number(itEl.value)||0:null,
    extraChargeAmount:Number(document.getElementById('crmExtraChargeAmount')?.value||0),
    extraChargeNote:document.getElementById('crmExtraChargeNote')?.value||'',
  };
}
function crmRenderAndSavePDF(htmlStr,filename,cb,openInTab){
  const archive=RadarOffline.capture(filename,document.getElementById('crmOrderId').value);
  const container=document.createElement('div');
  container.style.cssText='position:fixed;left:-9999px;top:0;z-index:-999;background:#fff;';
  container.innerHTML=htmlStr;
  const docRoot=container.firstElementChild;
  const isMobile=window.matchMedia&&window.matchMedia('(max-width: 768px)').matches;
  if(docRoot){
    docRoot.style.setProperty('-webkit-text-size-adjust','100%');
    docRoot.style.setProperty('text-size-adjust','100%');
    if(isMobile){
      // Mobile Safari tends to enlarge text in offscreen render; pre-scale keeps PDF typography consistent.
      docRoot.style.transform='scale(0.9)';
      docRoot.style.transformOrigin='top left';
    }
  }
  document.body.appendChild(container);
  crmRenderPdfFromContainer(container,isMobile).then(pdf=>{
    document.body.removeChild(container);
    if(cb)cb(pdf);
    const blob=pdf.output('blob');
    archive(blob);
    if(openInTab){const url=URL.createObjectURL(blob);window.open(url,'_blank');}
    else{pdf.save(filename);showToast('PDF скачан','success');}
  }).catch(()=>{showToast('Ошибка генерации PDF','error');if(document.body.contains(container))document.body.removeChild(container);});
}
async function crmRenderPdfFromContainer(container,isMobile){
  const {jsPDF}=window.jspdf;
  const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4'});
  const pdfW=pdf.internal.pageSize.getWidth(),pdfH=pdf.internal.pageSize.getHeight();
  const pageNodes=container.querySelectorAll('[data-pdf-page]');
  if(pageNodes.length){
    for(let i=0;i<pageNodes.length;i++){
      const canvas=await html2canvas(pageNodes[i],{scale:isMobile?1.8:2,useCORS:true,logging:false,backgroundColor:'#ffffff',windowWidth:1200});
      if(i>0)pdf.addPage();
      const ratio=pdfW/canvas.width;
      const pageH=canvas.height*ratio;
      pdf.addImage(canvas.toDataURL('image/jpeg',0.97),'JPEG',0,0,pdfW,Math.min(pageH,pdfH));
    }
    return pdf;
  }
  const canvas=await html2canvas(container.firstElementChild,{scale:isMobile?1.8:2,useCORS:true,logging:false,backgroundColor:'#ffffff',windowWidth:1200});
  const ratio=pdfW/canvas.width,totalH=canvas.height*ratio;
  let offset=0;
  while(offset<totalH){if(offset>0)pdf.addPage();pdf.addImage(canvas.toDataURL('image/jpeg',0.97),'JPEG',0,-offset,pdfW,totalH);offset+=pdfH;}
  return pdf;
}
function crmApplyEstimatePdfLink(pdf){
  if(!pdf||typeof pdf.link!=='function')return;
  const totalPages=typeof pdf.getNumberOfPages==='function'?pdf.getNumberOfPages():1;
  pdf.setPage(totalPages);
  // Large clickable area covering bottom half of last page where "Условия работы" block lands.
  pdf.link(10, 180, 190, 100, { url:'https://nandrent.ru/uslovia' });
}
/**
 * Позиции для клиентского документа в растровом движке.
 * Тот же отбор, что и в RadarDocs: изделия партнёра в его собственном заказе
 * клиент не оплачивает и в смете/акте не видит.
 */
function crmDocumentCaptionHTML(item){
  const label=esc(item.documentName||crmGetItemDisplayName(item));
  const setup=RadarDocs.itemSetupStatus(item);
  const caption=item.material?label+'<div style="font-size:10px;font-weight:400;color:#626a70">Материал: '+esc(item.material)+'</div>':label;
  return caption+`<div style="font:600 11px sans-serif;color:${setup.color}">${esc(setup.text)}</div>`;
}
function crmDocItems(d){
  try{return window.RadarPartners?RadarPartners.billableItems(d.items,d):d.items}
  catch(e){return d.items}
}
function crmClientMetaHTML(name,company,phone,companySize){
  const studio=company?`<span style="display:inline-block;max-width:100%;overflow-wrap:anywhere;font-size:${companySize}px;color:#888">${esc(company)}</span>`:'';
  const identity=[esc(name),studio].filter(Boolean).join(', ');
  return [identity,esc(phone)].filter(Boolean).join('<br>');
}
function crmDocServices(d){
  const info=RadarDocs.deliveryInfo(d,d.items);
  const statusText=status=>`<strong style="color:${status.color}">${esc(status.text)}</strong>`;
  return {deliveryTitle:info.title,
    deliveryMeta:esc(info.address).replace(/\n/g,'<br>')+(info.note?'<br><small>'+esc(info.note)+'</small>':''),
    setupMeta:statusText(RadarDocs.setupStatus(d.items)),carryMeta:statusText(RadarDocs.carryStatus(d))};
}
function crmBuildEstimateHTML(d,withDiscount){
  d={...d,items:crmDocItems(d)};
  const isMobile=window.matchMedia&&window.matchMedia('(max-width: 768px)').matches;
  const{orderId,clientName,clientPhone,companyName,startDate,endDate,deliveryType,deliveryAddress,setupCost,deliveryCost,discountPct,depositAmt,carryFloor,deliveryZone,deliveryKm,items,manualOrderAmount,manualItemsTotal,extraChargeAmount,extraChargeNote}=d;
  const calcItemsTotal=items.reduce((s,i)=>s+Math.round(Number(i.price)*Number(i.qty)),0);
  const itemsTotal=calcItemsTotal;
  const extraCharge=Number(extraChargeAmount||0);
  const discountAmt=withDiscount?Math.round(itemsTotal*discountPct/100):0;
  const itemsAfterDiscount=(withDiscount&&manualItemsTotal!=null)?manualItemsTotal:(itemsTotal-discountAmt);
  const grandTotal=(withDiscount&&manualOrderAmount!=null)?manualOrderAmount:(itemsAfterDiscount+deliveryCost+setupCost+extraCharge);
  const prepay=Math.round(grandTotal*0.5);
  const {deliveryTitle,deliveryMeta,setupMeta,carryMeta}=crmDocServices(d);
  const docSubtitle=withDiscount?'Для профессионала':'Стандарт';
  const P='padding:10px 16px 10px 0;border-bottom:1px solid #ebebeb;';
  const PL='padding:10px 16px 10px 24px;border-bottom:1px solid #ebebeb;';
  const PR='border-right:1px solid #ebebeb;';
  const ML=(label,val)=>`<div style="font-size:8.5px;letter-spacing:2px;text-transform:uppercase;color:#aaa;font-family:sans-serif;margin-bottom:4px">${label}</div><div style="font-size:14px;font-weight:400;color:#1a1a1a;font-family:sans-serif;line-height:1.45">${val}</div>`;

  const iName=`font-size:${isMobile?'10.6px':'14px'};color:#1a1a1a;font-family:sans-serif;margin-bottom:${isMobile?'1px':'3px'}`;
  const iDetail=`font-size:${isMobile?'9.1px':'12.5px'};color:#888;font-family:sans-serif`;
  const iRow=`padding:${isMobile?'3px':'7px'} 0;border-bottom:1px solid #f0f0f0`;
  const deliveryRow=deliveryCost>0?`<div style="${iRow}"><div style="${iName};color:#888;font-style:italic">Доставка в обе стороны</div><div style="${iDetail}">Сумма: ${crmFmtN(deliveryCost)} ₽</div></div>`:'';
  const setupRow=setupCost>0?`<div style="padding:7px 0"><div style="${iName};color:#888;font-style:italic">Сетап</div><div style="${iDetail}">Сумма: ${crmFmtN(setupCost)} ₽</div></div>`:'';
  const extraChargeRow=extraCharge>0?`<div style="padding:7px 0"><div style="${iName};color:#888;font-style:italic">${esc(extraChargeNote||'Доп. услуга')}</div><div style="${iDetail}">Сумма: ${crmFmtN(extraCharge)} ₽</div></div>`:'';

  const totRow=(label,val,color='#888',size='12px',weight='400')=>`<div style="display:flex;justify-content:space-between;align-items:baseline;padding:3px 0;font-family:sans-serif;font-size:${size};color:${color};font-weight:${weight}"><span>${label}</span><span style="white-space:nowrap;font-variant-numeric:tabular-nums;min-width:80px;text-align:right;color:${color}">${val}</span></div>`;
  let totalsBlock=`<div style="margin-top:16px;border-top:2px solid #1a1a1a;padding-top:14px;display:flex;justify-content:center"><div style="width:400px">`;
  totalsBlock+=`<div style="font-size:9px;letter-spacing:3px;text-transform:uppercase;color:#aaa;font-family:sans-serif;margin-bottom:10px">Итог</div>`;
  totalsBlock+=totRow('Сумма товаров',crmFmtN(itemsTotal)+' ₽');
  if(withDiscount&&discountAmt>0){
    totalsBlock+=totRow(`<span style="color:#777">Профессиональная скидка</span> ${esc(String(discountPct))}%`,'− '+crmFmtN(discountAmt)+' ₽',RadarDocs.serviceColors.included,'12px','600');
    totalsBlock+=totRow('Товары со скидкой',crmFmtN(itemsAfterDiscount)+' ₽');
  }
  if(deliveryCost>0)totalsBlock+=totRow('Доставка в обе стороны',crmFmtN(deliveryCost)+' ₽');
  if(setupCost>0)totalsBlock+=totRow('Сетап',crmFmtN(setupCost)+' ₽');
  if(extraCharge>0)totalsBlock+=totRow(esc(extraChargeNote||'Доп. услуга'),crmFmtN(extraCharge)+' ₽');
  totalsBlock+=`<hr style="border:none;border-top:1px solid #ccc;margin:8px 0">`;
  totalsBlock+=totRow('Итого к оплате <span style="font-size:10px;color:#888;font-weight:500;margin-left:6px">без учета залога</span>',crmFmtN(grandTotal)+' ₽','#1a1a1a','16px','700');
  totalsBlock+=`</div></div>`;

  const discountInfo=`<div style="font:600 14px sans-serif;color:#1a1a1a">Профессиональная скидка <span style="color:${RadarDocs.serviceColors.included}">${esc(String(discountPct))}%</span></div>
    <div style="font:12px sans-serif;color:#1a1a1a">Ваша экономия — <span style="color:${RadarDocs.serviceColors.included}">${crmFmtN(discountAmt)} ₽</span></div>`;

  // meta rows — always: клиент, период, доставка, сетап, залог, пронос, [скидка, исполнитель]
  const depositBlock=depositAmt>0?`<div style="${P}${PR}">${ML('Залог',`${crmFmtN(depositAmt)} ₽`)}</div><div style="${PL}">${ML('Пронос / Подъём на этаж',carryMeta)}</div>`
    :`<div style="${P}${PR}">${ML('Пронос / Подъём на этаж',carryMeta)}</div><div style="${PL}"></div>`;
  const executor='Компания NANDRENT<br>тел. +7 (966) 866-86-66';
  const lastRow=withDiscount&&discountPct>0
    ?`<div style="${P}${PR};border-bottom:none">${discountInfo}</div><div style="${PL};border-bottom:none">${ML('Исполнитель',executor)}</div>`
    :`<div style="${P}${PR};border-bottom:none">${ML('Исполнитель',executor)}</div><div style="${PL};border-bottom:none"></div>`;

  const pi=(label,val)=>`<div style="font-family:sans-serif;font-size:${isMobile?'12.4px':'12px'};color:#333;line-height:${isMobile?'1.6':'1.6'}"><span style="font-size:${isMobile?'9px':'8px'};letter-spacing:1.5px;text-transform:uppercase;color:#bbb;display:block;margin-bottom:2px">${label}</span>${val}</div>`;
  const depositPayBlock=depositAmt>0?pi('Залог',`<strong>${crmFmtN(depositAmt)} ₽</strong><br>Возвращается после возврата и проверки изделий на складе.`):'';
  const payGrid=depositAmt>0
    ?`<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">${pi('Предоплата',`Для бронирования изделий необходимо внести предоплату 50 % — <strong>${crmFmtN(prepay)} ₽</strong><br>Остаток — не позднее чем за 2 дня до получения`)}${depositPayBlock}${pi('Способы оплаты',`Безналичный расчёт по счёту или СБП<br>Счёт на оплату пришлём по запросу`)}</div>`
    :`<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">${pi('Предоплата',`Для бронирования изделий необходимо внести предоплату 50 % — <strong>${crmFmtN(prepay)} ₽</strong><br>Остаток — не позднее чем за 2 дня до получения`)}${pi('Способы оплаты',`Безналичный расчёт по счёту или СБП<br>Счёт на оплату пришлём по запросу`)}</div>`;
  const pageShell=(inner)=>`<div data-pdf-page="1" style="width:794px;min-height:1123px;background:#fff;font-family:Georgia,serif"><div style="margin:0 60px;padding:44px 0 40px;min-height:1039px">${inner}</div></div>`;
  const headerBlock=`<div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1a1a1a;padding-bottom:18px;margin-bottom:22px">
    <div><div>${RadarDocs.COMPANY.wordmark}</div><div style="font-size:8.5px;letter-spacing:3px;color:#999;text-transform:uppercase;font-family:sans-serif;margin-top:3px">Аренда посуды и мебели</div></div>
    <div style="text-align:right;font-family:sans-serif"><div>${RadarDocs.COMPANY.estimateWordmark}</div><div style="font-size:10.5px;color:#666;margin-top:3px">${docSubtitle}</div></div>
  </div>`;
  const metaBlock=`<div style="display:grid;grid-template-columns:1fr 1fr;margin-bottom:20px">
    <div style="${P}${PR}">${ML('Клиент',crmClientMetaHTML(clientName,companyName,clientPhone,12))}</div>
    <div style="${PL}">${ML('Период аренды','Получение — '+crmFmtDate(startDate)+'<br>Возврат — '+crmFmtDate(endDate))}</div>
    <div style="${P}${PR}">${ML(deliveryTitle,deliveryMeta)}</div>
    <div style="${PL}">${ML('Сетап',setupMeta)}</div>
    ${depositBlock}
    ${lastRow}
  </div>`;
  const itemsTitle=(label)=>`<div style="font-size:${isMobile?'7.9px':'9px'};letter-spacing:${isMobile?'2px':'3px'};text-transform:uppercase;color:#aaa;font-family:sans-serif;margin-bottom:${isMobile?'3px':'8px'}">${label}</div>`;
  const paymentBlock=`<div style="margin-top:20px;padding:${isMobile?'22px 22px':'16px 20px'};background:#f8f8f8;border-left:3px solid #1a1a1a">
    <div style="font-family:sans-serif;font-size:${isMobile?'10px':'9px'};letter-spacing:2px;text-transform:uppercase;color:#888;margin-bottom:${isMobile?'13px':'10px'}">Условия оплаты</div>
    ${payGrid}
  </div>`;
  const importantBlock=`<div style="margin-top:12px;padding:${isMobile?'6px 10px':'12px 14px'};border:1px solid #d8d8d8;border-left:3px solid #8a8a8a;background:#f7f7f7;font-family:sans-serif;font-size:${isMobile?'8.2px':'10.5px'};color:#4f4f4f;line-height:${isMobile?'1.28':'1.5'}"><strong style="color:#2f2f2f">Важно:</strong> при отмене всего заказа или части позиций менее чем за 2 дня до получения удерживается полная стоимость аренды.</div>`;
  const termsBlock=`<div style="margin-top:10px;padding:${isMobile?'12px 14px':'10px 12px'};border:1px solid #e3e7ef;background:#fafbfd;border-radius:8px;display:flex;justify-content:space-between;align-items:center;gap:12px;font-family:sans-serif">
    <div>
      <div style="font-size:${isMobile?'9px':'8px'};letter-spacing:1.8px;text-transform:uppercase;color:#9aa3b2;margin-bottom:3px">Условия работы</div>
      <div style="font-size:${isMobile?'11.2px':'10.5px'};color:#5b6472;line-height:1.4">Подробные условия аренды, оплаты и отмены заказа доступны на сайте.</div>
    </div>
    <div style="white-space:nowrap;font-size:${isMobile?'11.2px':'10.5px'};color:#3478f6;font-weight:600">nandrent.ru/uslovia</div>
  </div>`;
  const footerBlock=`<div style="margin-top:18px;padding-top:10px;border-top:1px solid #d9d9d9;display:flex;justify-content:space-between;align-items:center"><span style="font-size:9px;letter-spacing:3px;color:#9b9b9b;font-family:sans-serif;text-transform:uppercase">NANDRENT</span><span style="font-size:10px;color:#555;font-family:sans-serif;font-weight:600">Спасибо за заказ</span></div>`;
  const bottomSection=`${totalsBlock}${paymentBlock}${importantBlock}${termsBlock}${footerBlock}`;

  // Dynamic pagination: split items across pages so nothing gets cut
  const itemRowH=(isMobile?34:48)+(items.some(i=>i.material)?14:0);
  const headerMetaH=isMobile?290:310;
  const bottomH=isMobile?440:500;
  const titleH=35;
  const pageH=1039;
  // Build individual item HTML rows
  const allItemRows=RadarPricing.estimateLines(items,withDiscount?discountPct:0).map(i=>{
    const iDisplay=crmDocumentCaptionHTML(i);
    return`<div style="${iRow}"><div style="${iName}">${iDisplay}</div><div style="${iDetail}">Кол-во: ${i.qty} шт. &nbsp;|&nbsp; Цена: ${i.unitPrice.toLocaleString('ru-RU',{maximumFractionDigits:2})} ₽ &nbsp;|&nbsp; Сумма: ${crmFmtN(i.unitTotal)} ₽</div></div>`;
  });
  if(deliveryCost>0)allItemRows.push(deliveryRow);
  if(setupCost>0)allItemRows.push(setupRow);
  if(extraCharge>0)allItemRows.push(extraChargeRow);
  const totalItems=allItemRows.length;
  // How many items fit on first page (with header+meta) and subsequent pages
  const firstPageItemSlots=Math.floor((pageH-headerMetaH-titleH)/itemRowH);
  const fullPageItemSlots=Math.floor((pageH-titleH)/itemRowH);
  // Check if everything fits on one page
  const allOnOnePage=(headerMetaH+titleH+(totalItems*itemRowH)+bottomH)<=pageH;
  if(allOnOnePage){
    const itemsBlock=itemsTitle('Состав заказа')+`<div>${allItemRows.join('')}</div>`;
    return pageShell(`${headerBlock}${metaBlock}${itemsBlock}${bottomSection}`);
  }
  // Multi-page: split items
  const pages=[];
  let idx=0;
  // First page: header + meta + first chunk of items
  const firstChunk=allItemRows.slice(idx,idx+firstPageItemSlots);
  idx+=firstChunk.length;
  pages.push(pageShell(`${headerBlock}${metaBlock}${itemsTitle('Состав заказа')}<div>${firstChunk.join('')}</div>`));
  // Middle pages: more items
  while(idx<totalItems){
    const remaining=totalItems-idx;
    const fitsWithBottom=(remaining*itemRowH+titleH+bottomH)<=pageH;
    if(fitsWithBottom){
      // Last page: remaining items + bottom section
      const lastChunk=allItemRows.slice(idx);
      idx+=lastChunk.length;
      pages.push(pageShell(`${itemsTitle('Состав заказа (продолжение)')}<div>${lastChunk.join('')}</div>${bottomSection}`));
    }else{
      const chunk=allItemRows.slice(idx,idx+fullPageItemSlots);
      idx+=chunk.length;
      pages.push(pageShell(`${itemsTitle('Состав заказа (продолжение)')}<div>${chunk.join('')}</div>`));
    }
  }
  // If items ended exactly on a page boundary, add bottom section on new page
  if(!pages[pages.length-1].includes('Условия оплаты')){
    pages.push(pageShell(bottomSection));
  }
  return pages.join('');
}
function crmBuildActHTML(d){
  const packaging=RadarPackaging.actRows(d.items,d.packaging);
  d={...d,items:crmDocItems(d)};
  const{orderId,clientName,clientPhone,companyName,startDate,endDate,deliveryType,deliveryAddress,setupCost,depositAmt,carryFloor,deliveryZone,deliveryKm,items}=d;
  const {deliveryTitle,deliveryMeta,setupMeta,carryMeta}=crmDocServices(d);
  const P='padding:10px 16px 10px 0;border-bottom:1px solid #ebebeb;';
  const PL='padding:10px 16px 10px 24px;border-bottom:1px solid #ebebeb;';
  const PR='border-right:1px solid #ebebeb;';
  const ML=(label,val)=>`<div style="font-size:8.5px;letter-spacing:2px;text-transform:uppercase;color:#aaa;font-family:sans-serif;margin-bottom:4px">${label}</div><div style="font-size:12px;font-weight:400;color:#1a1a1a;font-family:sans-serif;line-height:1.45">${val}</div>`;

  const aName='font-size:14px;color:#1a1a1a;font-family:sans-serif;margin-bottom:3px';
  const aDetail='font-size:12.5px;color:#888;font-family:sans-serif';
  const aRow='padding:9px 0;border-bottom:1px solid #f0f0f0';
  const itemsRowsHTML=items.map(i=>{const aDisplay=crmDocumentCaptionHTML(i);return`<div style="${aRow}"><div style="${aName}">${aDisplay}</div><div style="${aDetail}">Получено: ${i.qty} шт. &nbsp;|&nbsp; Возвращено: ___ шт.</div></div>`}).join('');
  const sectionHeading='font:9px sans-serif;letter-spacing:3px;text-transform:uppercase;color:#aaa;margin-bottom:8px';
  const packingRow='display:grid;grid-template-columns:1fr 90px 130px;gap:12px;padding:4px 0;border-bottom:1px solid #eee';
  const packagingHTML=packaging.length?`
    <div style="font:600 12px sans-serif;margin:8px 0 16px">Всего изделий &nbsp; ${crmFmtN(items.reduce((sum,i)=>sum+Number(i.qty||0),0))} шт.</div>
    <div style="${sectionHeading}">Упаковка к возврату</div>
    <div style="font:11.5px sans-serif;color:#555">
      <div style="${packingRow};font-size:10px;color:#888"><span>Вид упаковки</span><span style="text-align:right">Получено</span><span style="text-align:right">Возвращено</span></div>
      ${packaging.map(row=>`<div style="${packingRow}"><span>${esc(row.label)}</span><span style="text-align:right">${row.qty==null?'__________':crmFmtN(row.qty)} шт.</span><span style="text-align:right">__________ шт.</span></div>`).join('')}
    </div>`:'';

  const sigLine=(label)=>`<div style="display:flex;align-items:flex-end;gap:14px;margin-bottom:32px;font-family:sans-serif;font-size:12px;color:#333">
    <span style="white-space:nowrap">${label}</span>
    <span style="white-space:nowrap">Клиент</span><span style="flex:1;border-bottom:1px solid #1a1a1a;min-width:100px"></span>
    <span style="white-space:nowrap">Исполнитель</span><span style="flex:1;border-bottom:1px solid #1a1a1a;min-width:100px"></span>
  </div>`;

  return`<div style="width:794px;background:#fff;font-family:Georgia,serif"><div style="margin:0 60px;padding:44px 0 40px">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #1a1a1a;padding-bottom:18px;margin-bottom:22px">
    <div><div>${RadarDocs.COMPANY.wordmark}</div><div style="font-size:8.5px;letter-spacing:3px;color:#999;text-transform:uppercase;font-family:sans-serif;margin-top:3px">Аренда посуды и мебели</div></div>
    <div style="text-align:right;font-family:sans-serif"><div style="font-size:16px;font-weight:700;color:#1a1a1a;letter-spacing:1px;text-transform:uppercase">Акт передачи</div></div>
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;margin-bottom:20px">
    <div style="${P}${PR}">${ML('Исполнитель','Компания NANDRENT<br>тел. +7 (966) 866-86-66')}</div>
    <div style="${PL}">${ML('Клиент',crmClientMetaHTML(clientName,companyName,clientPhone,11))}</div>
    <div style="${P}${PR}">${ML('Период аренды','Получение — '+crmFmtDate(startDate)+'<br>Возврат — '+crmFmtDate(endDate))}</div>
    <div style="${PL}">${ML(deliveryTitle,deliveryMeta)}</div>
    <div style="${P}${PR}">${ML('Сетап',setupMeta)}</div>
    <div style="${PL}">${ML('Пронос / Подъём на этаж',carryMeta)}</div>
    <div style="${P}${PR};border-bottom:none">${ML('Залог принят',depositAmt>0?`${crmFmtN(depositAmt)} ₽`:'—')}</div>
    <div style="${PL};border-bottom:none"></div>
  </div>
  <div style="${sectionHeading}">Состав заказа</div>
  <div>${itemsRowsHTML}</div>
  ${packagingHTML}
  <div style="margin-top:40px;font-family:sans-serif;font-size:12px;color:#333">
    ${sigLine('«Получено» подтверждаю:')}
    ${sigLine('«Возвращено» подтверждаю:')}
    <div style="display:flex;align-items:flex-end;gap:14px"><span style="white-space:nowrap">С условиями ознакомлен/а. Услуга оказана в полном объёме</span><span style="flex:1;border-bottom:1px solid #1a1a1a;min-width:80px"></span></div>
  </div>
  <div style="margin-top:20px;padding-top:12px;border-top:1px solid #e3e3e3;display:flex;justify-content:space-between;align-items:center"><span style="font-size:9px;letter-spacing:3px;color:#b0b0b0;font-family:sans-serif;text-transform:uppercase">NANDRENT</span><span style="font-size:10px;color:#6a6a6a;font-family:sans-serif;font-weight:600">Залог возвращается после возврата и проверки изделий на складе.</span></div>
</div></div>`;
}
// ── ДОКУМЕНТЫ ────────────────────────────────────────────────────────────────
// Документы строятся из той же модели заказа и того же расчёта, что и форма,
// поэтому смета не может разойтись с тем, что видно на экране.

/** Заказ и расчёт для документа: из открытой формы либо из сохранённого заказа. */
function crmDocContext(withDiscount){
  const order=crmCollectOrder();
  const saved=order.id?crmOrders.find(o=>o.id===order.id):null;
  const full=RadarStore.normalizeOrder({...saved,...order,...crmMergeOrderContents(order,saved)});
  // Ручные суммы уважаем только в смете со скидкой (см. RadarPricing.calcEstimate).
  full.itemsTotalManual=crmManual('crmItemsTotal');
  full.orderAmountManual=crmManual('crmAmount');
  const calc=RadarPricing.calcEstimate(full,crmPricing,withDiscount);
  return{order:full,calc};
}

/** Растровый движок остаётся запасным: RadarConfig.documents.engine='legacy'. */
function crmUseLegacyDocs(){
  return RadarConfig.documents.engine==='legacy'||!RadarDocs.ready();
}
function crmWarnIfPdfNotReady(){
  if(RadarConfig.documents.engine==='pdfmake'&&!RadarDocs.ready()){
    showToast('pdfmake не загрузился — документ собран прежним способом','info');
  }
}

function crmPrepareDocument(){
  if(!radarCanEdit('orders'))return true;
  if(!crmValidPackaging(true))return false;
  if(!crmCheckAddress(true))return false;
  const saved=crmOrders.find(o=>o.id===document.getElementById('crmOrderId').value);
  if(saved && !crmOrderDialogDirty && saved.deliveryAddress===crmDeliveryAddress())return true;
  if(!document.getElementById('crmClient').value.trim()){showToast('Укажите клиента','error');return false}
  // Системное окно PDF на телефоне может приостановить таймер автосохранения.
  if(!crmPersistOrder({silent:true,skipIfUnchanged:true}))return false;
  clearTimeout(crmAutosaveTimer);
  crmOrderDialogDirty=false;
  return true;
}
async function crmGenerateEstimatePDF(withDiscount){
  if(!crmPrepareDocument())return;
  crmWarnIfPdfNotReady();
  try{
    if(crmUseLegacyDocs()){
      const d=crmGetPdfOrderData();
      const fname=withDiscount?`Смета_профессионал_${d.orderId}.pdf`:`Смета_${d.orderId}.pdf`;
      crmRenderAndSavePDF(crmBuildEstimateHTML(d,withDiscount),fname,crmApplyEstimatePdfLink);
      return;
    }
    const{order,calc}=crmDocContext(withDiscount);
    await RadarDocs.download('estimate',order,calc,{withDiscount});
    showToast('Смета сформирована','success');
  }catch(e){showToast('Ошибка генерации PDF: '+(e?.message||e),'error')}
}
async function crmGenerateActPDF(){
  if(!crmPrepareDocument())return;
  crmWarnIfPdfNotReady();
  try{
    if(crmUseLegacyDocs()){
      const d=crmGetPdfOrderData();
      crmRenderAndSavePDF(crmBuildActHTML(d),`Акт_${d.orderId}.pdf`);
      return;
    }
    const{order,calc}=crmDocContext(false);
    await RadarDocs.download('act',order,calc);
    showToast('Акт сформирован','success');
  }catch(e){showToast('Ошибка генерации акта: '+(e?.message||e),'error')}
}
async function crmDownloadAllPDF(){
  if(!crmPrepareDocument())return;
  crmWarnIfPdfNotReady();
  try{
    if(crmUseLegacyDocs()){
      const d=crmGetPdfOrderData();
      crmRenderAndSavePDF(crmBuildEstimateHTML(d,true),`Смета_профессионал_${d.orderId}.pdf`,crmApplyEstimatePdfLink,true);
      setTimeout(()=>crmRenderAndSavePDF(crmBuildEstimateHTML(d,false),`Смета_${d.orderId}.pdf`,crmApplyEstimatePdfLink,true),1200);
      setTimeout(()=>crmRenderAndSavePDF(crmBuildActHTML(d),`Акт_${d.orderId}.pdf`,null,true),2400);
      return;
    }
    const pro=crmDocContext(true),std=crmDocContext(false);
    await Promise.all([
      RadarDocs.open('estimate',pro.order,pro.calc,{withDiscount:true}),
      RadarDocs.open('estimate',std.order,std.calc,{withDiscount:false}),
      RadarDocs.open('act',std.order,std.calc)
    ]);
  }catch(e){showToast('Ошибка генерации документов: '+(e?.message||e),'error')}
}
async function crmSharePDF(type){
  if(!crmPrepareDocument())return;
  crmWarnIfPdfNotReady();
  showToast('Готовим документ…','info');
  try{
    const withDiscount=type==='pro';
    if(crmUseLegacyDocs())return crmSharePDFLegacy(type);
    const{order,calc}=crmDocContext(withDiscount);
    const kind=type==='act'?'act':'estimate';
    const res=await RadarDocs.share(kind,order,calc,{withDiscount});
    showToast(res.shared?'Отправлено':'Скачано (отправка не поддерживается)',res.shared?'success':'info');
  }catch(e){
    if(e&&e.name==='AbortError')return; // пользователь закрыл системное окно «Поделиться»
    showToast('Ошибка генерации PDF: '+(e?.message||e),'error');
  }
}
function crmSharePDFLegacy(type){
  const d=crmGetPdfOrderData();
  const isMobile=window.matchMedia&&window.matchMedia('(max-width: 768px)').matches;
  let html,fname;
  if(type==='pro'){html=crmBuildEstimateHTML(d,true);fname=`Смета_профессионал_${d.orderId}.pdf`}
  else if(type==='std'){html=crmBuildEstimateHTML(d,false);fname=`Смета_${d.orderId}.pdf`}
  else{html=crmBuildActHTML(d);fname=`Акт_${d.orderId}.pdf`}
  const archive=RadarOffline.capture(fname,d.orderId);
  const container=document.createElement('div');
  container.style.cssText='position:fixed;left:-9999px;top:0;z-index:-999;background:#fff;';
  container.innerHTML=html;
  document.body.appendChild(container);
  crmRenderPdfFromContainer(container,isMobile).then(pdf=>{
    document.body.removeChild(container);
    if(type!=='act')crmApplyEstimatePdfLink(pdf);
    const blob=pdf.output('blob');
    archive(blob);
    const file=new File([blob],fname,{type:'application/pdf'});
    if(navigator.share&&navigator.canShare&&navigator.canShare({files:[file]})){
      navigator.share({files:[file]}).then(()=>showToast('Отправлено','success')).catch(()=>{});
    }else{pdf.save(fname);showToast('Скачано (отправка не поддерживается)','info')}
  }).catch(()=>{showToast('Ошибка генерации PDF','error');if(document.body.contains(container))document.body.removeChild(container)});
}
// CRM Dashboard
function crmRenderDash(){
  const ysel=document.getElementById('crmDashYear'),msel=document.getElementById('crmDashMonth');
  if(!ysel||!msel)return;
  const now=new Date(),cy=now.getFullYear(),cm=now.getMonth();
  const years=[...new Set([cy,...crmOrders.map(o=>crmParseDateLocal(o.startDate)?.getFullYear()).filter(Boolean)])].filter(y=>y>2020).sort((a,b)=>b-a);
  // Всегда обновляем список годов (могли добавиться новые заказы)
  const prevYear=ysel.value;
  ysel.innerHTML=years.map(y=>`<option value="${y}">${y}</option>`).join('');
  if(!ysel.dataset.init){ysel.value=cy;ysel.dataset.init='1';
  ysel.addEventListener('change',crmRenderDash);msel.addEventListener('change',crmRenderDash);
  document.getElementById('crmCompareYear')?.addEventListener('change',crmRenderDash);
  const mLabels=Array.from({length:12},(_,m)=>new Intl.DateTimeFormat('ru-RU',{month:'long'}).format(new Date(cy,m,1)));
  msel.innerHTML=mLabels.map((l,m)=>`<option value="${m}">${l}</option>`).join('');msel.value=cm}
  else{ysel.value=prevYear||cy}
  const cmpSel=document.getElementById('crmCompareYear');
  if(cmpSel){
    const selected=Number(cmpSel.value);
    cmpSel.innerHTML=ysel.innerHTML;
    cmpSel.value=String(years.includes(selected)?selected:cy);
  }
  const sy=Number(ysel.value),sm=Number(msel.value);
  const mOrders=crmOrders.filter(o=>{const d=crmParseDateLocal(o.startDate);return d&&d.getMonth()===sm&&d.getFullYear()===sy});
  const yOrders=crmOrders.filter(o=>crmParseDateLocal(o.startDate)?.getFullYear()===sy);
  const mPaid=mOrders.filter(o=>crmPaidStatuses.has(o.paymentStatus));
  const yPaid=yOrders.filter(o=>crmPaidStatuses.has(o.paymentStatus));
  const mRev=mPaid.reduce((s,o)=>s+o.orderAmount,0);
  const yRev=yPaid.reduce((s,o)=>s+o.orderAmount,0);
  document.getElementById('crmMonthRevenue').textContent=fN(mRev)+'₽';
  document.getElementById('crmMonthAvg').textContent=mPaid.length?fN(Math.round(mRev/mPaid.length))+'₽':'0 ₽';
  document.getElementById('crmMonthCount').textContent=mOrders.length;
  document.getElementById('crmYearRevenue').textContent=fN(yRev)+'₽';
  document.getElementById('crmYearAvg').textContent=yPaid.length?fN(Math.round(yRev/yPaid.length))+'₽':'0 ₽';
  // Compensation stats
  const mComp=mOrders.filter(o=>Number(o.compensationAmount)>0);
  const yComp=yOrders.filter(o=>Number(o.compensationAmount)>0);
  const mCompSum=mComp.reduce((s,o)=>s+Number(o.compensationAmount),0);
  const yCompSum=yComp.reduce((s,o)=>s+Number(o.compensationAmount),0);
  const mCompEl=document.getElementById('crmMonthComp');
  const yCompEl=document.getElementById('crmYearComp');
  if(mCompEl)mCompEl.textContent=mCompSum?fN(mCompSum)+'₽':'0 ₽';
  if(yCompEl){
    yCompEl.textContent=yCompSum?fN(yCompSum)+'₽':'0 ₽';
    yCompEl.style.cursor=yCompSum?'pointer':'default';
    const det=document.getElementById('crmCompensationDetails');
    const tb=document.getElementById('crmCompTable');
    if(det&&tb){
      if(!yCompSum)det.style.display='none';
      yCompEl.onclick=yCompSum?()=>{det.style.display=det.style.display==='none'?'block':'none'}:null;
      tb.innerHTML=yComp.sort((a,b)=>(crmParseDateLocal(a.startDate)?.getTime()||0)-(crmParseDateLocal(b.startDate)?.getTime()||0))
        .map(o=>`<tr><td>${o.startDate||'—'}</td><td>${esc(o.clientName||'—')}</td><td class="mono" style="color:var(--red)">${fN(Number(o.compensationAmount))}₽</td><td>${esc(o.compensationNote||'—')}</td></tr>`).join('');
    }
  }
  // Charts
  const monthly=Array.from({length:12},(_,m)=>({m,rev:0,cnt:0,paidCnt:0}));
  yOrders.forEach(o=>{const m=crmParseDateLocal(o.startDate)?.getMonth();if(m==null)return;monthly[m].cnt++;if(crmPaidStatuses.has(o.paymentStatus)){monthly[m].rev+=o.orderAmount;monthly[m].paidCnt++}});
  const mNames=['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
  const revChart=document.getElementById('crmChartRevenue');
  const ordChart=document.getElementById('crmChartOrders');
  if(window.crmChart1)window.crmChart1.destroy();if(window.crmChart2)window.crmChart2.destroy();if(window.crmChart3)window.crmChart3.destroy();if(window.crmChart4)window.crmChart4.destroy();if(window.crmCmpChart1)window.crmCmpChart1.destroy();if(window.crmCmpChart2)window.crmCmpChart2.destroy();if(window.crmCmpChart3)window.crmCmpChart3.destroy();
  if(revChart){window.crmChart1=new Chart(revChart,{type:'line',data:{labels:mNames,datasets:[{data:monthly.map(m=>m.rev),borderColor:'#007aff',tension:.3,pointRadius:3,fill:false}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>fN(v)+'₽'}}}}})}
  if(ordChart){window.crmChart2=new Chart(ordChart,{type:'bar',data:{labels:mNames,datasets:[{data:monthly.map(m=>m.cnt),backgroundColor:'rgba(52,199,89,0.5)',borderColor:'#34c759',borderWidth:1,borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}}}})}
  const avgChart=document.getElementById('crmChartAvg');
  const avgData=monthly.map(m=>m.paidCnt?Math.round(m.rev/m.paidCnt):0);
  if(avgChart){window.crmChart3=new Chart(avgChart,{type:'line',data:{labels:mNames,datasets:[{data:avgData,borderColor:'#af52de',tension:.3,pointRadius:3,fill:false}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>fN(v)+'₽'}}}}})}
  const idxChart=document.getElementById('crmChartIndex');
  const maxRev=Math.max(...monthly.map(m=>m.rev),1);const maxCnt=Math.max(...monthly.map(m=>m.cnt),1);const maxAvg=Math.max(...avgData,1);
  const indexData=monthly.map((m,i)=>{const r=m.rev/maxRev*100;const c=m.cnt/maxCnt*100;const a=avgData[i]/maxAvg*100;return Math.round((r+c+a)/3)});
  if(idxChart){window.crmChart4=new Chart(idxChart,{type:'bar',data:{labels:mNames,datasets:[{data:indexData,backgroundColor:indexData.map((v,i)=>{const mx=Math.max(...indexData);return v===mx?'rgba(52,199,89,0.7)':'rgba(0,122,255,0.4)'}),borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{max:100,ticks:{callback:v=>v+'%'}}}}})}
  const summary=document.getElementById('crmIndexSummary');
  if(summary){const maxIdx=Math.max(...indexData);const minIdx=Math.min(...indexData.filter(v=>v>0));const bestM=indexData.indexOf(maxIdx);const worstM=indexData.indexOf(minIdx>0?minIdx:0);summary.textContent=maxIdx>0?`Лучший месяц: ${mNames[bestM]} (${maxIdx}%). ${minIdx>0?'Слабый: '+mNames[worstM]+' ('+minIdx+'%)':''}`:'Нет данных'}

  // Year compare dashboard
  const cmpYear=Number(cmpSel?.value||sy);
  const cmpYears=years.filter(y=>y<=cmpYear).sort((a,b)=>a-b);
  const byYear=cmpYears.map(y=>{
    const list=crmOrders.filter(o=>crmParseDateLocal(o.startDate)?.getFullYear()===y);
    const paid=list.filter(o=>crmPaidStatuses.has(o.paymentStatus));
    const rev=paid.reduce((s,o)=>s+o.orderAmount,0);
    const avg=paid.length?Math.round(rev/paid.length):0;
    const comp=list.reduce((s,o)=>s+Number(o.compensationAmount||0),0);
    return{year:y,count:list.length,paidCount:paid.length,rev,avg,comp};
  });
  const yl=byYear.map(x=>String(x.year));
  const rc=document.getElementById('crmCompareRevenue');
  const oc=document.getElementById('crmCompareOrders');
  const ac=document.getElementById('crmCompareAvg');
  if(rc){window.crmCmpChart1=new Chart(rc,{type:'bar',data:{labels:yl,datasets:[{data:byYear.map(x=>x.rev),backgroundColor:'rgba(0,122,255,0.45)',borderColor:'#007aff',borderWidth:1,borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>fN(v)+'₽'}}}}})}
  if(oc){window.crmCmpChart2=new Chart(oc,{type:'bar',data:{labels:yl,datasets:[{data:byYear.map(x=>x.count),backgroundColor:'rgba(52,199,89,0.45)',borderColor:'#34c759',borderWidth:1,borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}}}})}
  if(ac){window.crmCmpChart3=new Chart(ac,{type:'line',data:{labels:yl,datasets:[{data:byYear.map(x=>x.avg),borderColor:'#af52de',tension:.25,pointRadius:3,fill:false}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v=>fN(v)+'₽'}}}}})}
  const tt=document.getElementById('crmCompareTable');
  if(tt){
    if(!byYear.length){tt.innerHTML='<tr><td colspan="7" style="text-align:center;color:var(--text3);padding:16px">Нет данных</td></tr>'}
    else{
      tt.innerHTML=byYear.map((x,i)=>{const p=byYear[i-1];const d=p&&p.rev>0?Math.round(((x.rev-p.rev)/p.rev)*100):null;return`<tr><td>${x.year}</td><td>${x.count}</td><td>${x.paidCount}</td><td class="mono">${fN(x.rev)}₽</td><td class="mono">${x.avg?fN(x.avg)+'₽':'—'}</td><td class="mono" style="color:${x.comp?'var(--red)':'var(--text3)'}">${x.comp?fN(x.comp)+'₽':'—'}</td><td class="mono" style="color:${d==null?'var(--text3)':d>=0?'var(--green)':'var(--red)'}">${d==null?'—':(d>0?'+':'')+d+'%'}</td></tr>`}).join('');
    }
  }
}
function crmToggleItems(id){
  const row=document.getElementById('crmItemsRow-'+id);
  if(!row)return;
  const btn=document.querySelector(`button[onclick="crmToggleItems('${id}')"]`);
  const isOpen=row.style.display!=='none';
  row.style.display=isOpen?'none':'';
  if(btn)btn.textContent=isOpen?'↓':'↑';
}
// CRM filter events
document.getElementById('crmSearchInput')?.addEventListener('input',()=>crmRenderOrders());
document.getElementById('crmCompletionFilter')?.addEventListener('change',()=>{crmQuickFilter='all';crmRenderOrders()});
document.getElementById('crmStatusFilter')?.addEventListener('change',()=>crmRenderOrders());
document.getElementById('crmPaymentFilter')?.addEventListener('change',()=>crmRenderOrders());
document.addEventListener('click',e=>{
  const picker=document.querySelector('.crm-client-picker');
  if(!picker||picker.contains(e.target))return;
  crmCloseClientDropdown();
});
crmCompactClients.addEventListener('change',()=>{crmRenderClientDirectory();crmRenderClientReports()});
document.getElementById('crmClientsSearch')?.addEventListener('input',crmRenderClientDirectory);
document.getElementById('crmClientsYear')?.addEventListener('change',e=>{crmClientsYears=Array.from(e.target.selectedOptions).map(o=>Number(o.value)).filter(Boolean);crmRenderClients()});
document.getElementById('crmClientsYearAll')?.addEventListener('change',e=>{crmClientsAllYears=!!e.target.checked;crmRenderClients()});
document.getElementById('crmClientsDashYears')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientsDashAllTime')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientsDashTopN')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientsDashMetricTurnover')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientsDashMetricRevenue')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientsDashMetricOrders')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientsDashMetricAvg')?.addEventListener('change',()=>crmRenderClientsDashboard());
document.getElementById('crmClientTrendTarget')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmClientTrendSearch')?.addEventListener('input',()=>{crmFillClientDashboardControls();crmRenderClientAnalytics()});
document.getElementById('crmClientTrendYears')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmClientTrendAllTime')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmClientTrendCompare')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmClientTrendCompareTarget')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmClientTrendCompareSearch')?.addEventListener('input',()=>{crmFillClientDashboardControls();crmRenderClientAnalytics()});
document.getElementById('crmTrendMetricTurnover')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmTrendMetricRevenue')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmTrendMetricOrders')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmTrendMetricAvg')?.addEventListener('change',()=>crmRenderClientAnalytics());
document.getElementById('crmStockSearch')?.addEventListener('input',()=>crmRenderStock());
document.getElementById('crmStockTopMode')?.addEventListener('change',()=>crmRenderStockTopDashboard());
document.getElementById('crmStockTopYears')?.addEventListener('change',()=>crmRenderStockTopDashboard());
document.getElementById('crmStockTopAllTime')?.addEventListener('change',()=>crmRenderStockTopDashboard());
document.getElementById('crmStockTopMetric')?.addEventListener('change',()=>crmRenderStockTopDashboard());
document.getElementById('crmStockTopN')?.addEventListener('change',()=>crmRenderStockTopDashboard());
document.getElementById('crmStockAnalysisCategory')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockAnalysisItem')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockAnalysisYears')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockAnalysisAllTime')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockMetricQty')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockMetricAmount')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockMetricOrders')?.addEventListener('change',()=>crmRenderStockAnalysis());
document.getElementById('crmStockModal')?.addEventListener('click',e=>{if(e.target===document.getElementById('crmStockModal'))closeModal('crmStockModal')});
document.getElementById('crmClientModal')?.addEventListener('click',e=>{if(e.target===document.getElementById('crmClientModal'))closeModal('crmClientModal')});
document.getElementById('crmClientProfileModal')?.addEventListener('click',e=>{if(e.target===document.getElementById('crmClientProfileModal'))closeModal('crmClientProfileModal')});
document.getElementById('crmYearFilter')?.addEventListener('change',e=>{crmYearFilter=Number(e.target.value)||0;crmRenderOrders()});
document.getElementById('crmMonthFilter')?.addEventListener('change',e=>{crmMonthFilter=e.target.value===''?'':Number(e.target.value);crmRenderOrders()});
document.getElementById('crmStartDate')?.addEventListener('change',crmHandleStartDateChange);
document.getElementById('crmEndDate')?.addEventListener('change',()=>{crmSyncDateRange(true)});
window.canCloseModal=(id)=>id==='crmOrderModal'?crmCanCloseOrderDialog():true;
// Init CRM on page switch
const origSwitchPage=switchPage;
switchPage=function(p){origSwitchPage(p);if(p==='crm'||p==='clients'||p==='crmstock'||p==='crmdash'){if(!crmOrders.length&&!crmStock.length)crmInit();else crmRenderAll()}}
