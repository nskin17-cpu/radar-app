// The existing CRM binds its status, payment and deposit handlers to these selects.
// Render one responsive row for both screen sizes. Do not copy orders into UI state.
const fmt = new Intl.DateTimeFormat('ru-RU',{day:'numeric', month:'short'})
const shortDate = v => {
  const d=crmParseDateLocal(v)
  return d ? fmt.format(d).replace(/\.$/,'') : '—'
}
export const depositLabels = {pending:'Залог',deposited:'Внесён',returned:'Вернули',returned_comp:'Компенс.'}
const titles={status:'Статус работы',payment:'Статус оплаты',deposit:'Залог'}
function badge(field,labels,value,id) {
  const options=Object.entries(labels)
  const n=options.findIndex(([key])=>key===value)
  return `<label class="rg-badge rg-${field} rg-n${n}" title="${titles[field]}">
    <i></i>${esc(labels[value]||'—')}
    <select aria-label="${titles[field]}" data-crm-${field}="${esc(id)}">
      ${n<0?'<option value="" selected disabled>—</option>':''}
      ${options.map(([key,label])=>`<option value="${key}" ${key===value?'selected':''}>${esc(label)}</option>`).join('')}
    </select></label>`
}
export function rows(orders,deposits){
  let month=''
  return orders.map((o,index)=>{
    const d=crmParseDateLocal(o.startDate)
    const group=d ? d.getFullYear()+'-'+d.getMonth() : ''
    const header=group!==month ? `<tr class="rg-month"><td colspan="8">${esc(crmMonthTitle(o.startDate))}</td></tr>` : ''
    month=group
    const name=String(o.clientName||'Без имени')
    const initials=name.match(/[а-яёa-z0-9]+/gi)?.slice(0,2).map(word=>word[0]).join('').toUpperCase()||'–'
    const paid=crmPaidStatuses.has(o.paymentStatus)
    const remain=Number(o.remainingAmount||0)
    const delivery=o.deliveryType==='pickup'?'Самовывоз':'Доставка'
    const address=o.deliveryType==='pickup'?RadarConfig.warehouse.names[RadarConfig.warehouse.selected]:(o.deliveryAddress||'Адрес не указан')
    return `${header}<tr class="rg-order" data-order="${esc(o.id)}">
      <td class="rg-customer"><button type="button" class="rg-open" title="№ ${index+1} · Состав заказа" aria-label="Состав заказа ${esc(o.orderNumber||o.id)}">
        <span class="rg-avatar tone${(name.charCodeAt(0)+name.length)%6}">${esc(initials)}</span>
        <span><b>${esc(name)}</b><small>${esc(o.orderNumber||o.id)} ${crmOrderOwnerBadges(o)}</small></span>
      </button></td>
      <td class="rg-dates"><b>${shortDate(o.startDate)} – ${shortDate(o.endDate)}</b><small>${esc(o.clientPhone||'')}</small></td>
      <td class="rg-address"><b>${delivery}</b><small title="${esc(address)}">${esc(address)}</small></td>
      <td class="rg-cost"><b>${fN(o.orderAmount)} ₽</b><small>${remain>0?'Остаток '+fN(remain)+' ₽':paid?'Оплачено полностью':''}</small></td>
      <td class="rg-work">${badge('status',crmSL,o.status,o.id)}</td>
      <td class="rg-pay">${badge('payment',crmPL,o.paymentStatus,o.id)}</td>
      <td class="rg-pledge">${badge('deposit',deposits,o.depositStatus||'pending',o.id)}</td>
      <td class="rg-more"><button type="button" title="Действия с заказом" aria-label="Действия с заказом ${esc(o.orderNumber||o.id)}">•••</button></td>
    </tr>`
  }).join('')
}

export function listenOrders(table,open){
  let hold, held=null
  const stop=()=>clearTimeout(hold)
  table.addEventListener('pointerdown',event=>{
    held=null
    const row=event.target.closest('.rg-order')
    if(!row||!event.isPrimary||event.button!==0||event.target.closest('label,.rg-more'))return
    const {clientX,clientY}=event
    stop()
    hold=setTimeout(()=>{
      if(row.isConnected){ held=row; open('actions',row.dataset.order) }
    },520)
    table.onpointermove=e=>{ if(Math.hypot(e.clientX-clientX,e.clientY-clientY)>9)stop() }
  })
  for(const type of ['pointerup','pointercancel','scroll','blur'])window.addEventListener(type,stop,{passive:true})
  table.addEventListener('click',event=>{
    const row=event.target.closest('.rg-order')
    if(!row||row===held||event.target.closest('select,label'))return
    open(event.target.closest('.rg-more')?'actions':'detail',row.dataset.order)
  })
}
