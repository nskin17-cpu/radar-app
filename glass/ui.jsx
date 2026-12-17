import {useEffect,useLayoutEffect,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {createPortal} from 'react-dom'
import {Glass, Toolbar, SegmentedControl, TabBar, Switch} from 'glisse'
import {CalendarDays, ClipboardList, Boxes, Truck, Menu, RefreshCw, Droplet, Image, Moon, Sun, UsersRound,
  SlidersHorizontal, Search, X, ChevronRight, Copy, PackageOpen, Pencil, FileText, MapPin, WifiOff,
  Check, PanelLeft, Warehouse, ArrowRight} from 'lucide-react'
import {rows,listenOrders,depositLabels} from './orders.js'
import {useOptics} from './optics.js'

const el=id=>document.getElementById(id)
const html=document.documentElement
const branch=RadarConfig.warehouse
const app=el('app'), side=el('sidebar'), page=el('page-crm'), table=el('crmOrdersTable')
const byPage=p=>side.querySelector('[data-page="'+p+'"]')
const segments=[{value:'not_completed',label:'Активные'},{value:'completed',label:'Завершённые'},{value:'all',label:'Все'}]
const nav=[['crm','Заказы',ClipboardList],['clients','Клиенты',UsersRound],['crmstock','Склад',Boxes],['warehouse','Выдача',Truck]]
const metrics=[
  ['month','crmMonthOrders',CalendarDays,'#774ae2'],['not_completed','crmNotCompleted',ClipboardList,'#0875fc'],
  ['assembly','crmAssembly',Boxes,'#e57116'],['tomorrow','crmTomorrow',Truck,'#00877c']
]
const panels={prism:'Призма',lake:'Озеро',wave:'Волна'}
const status=el('crmStatusFilter'), payment=el('crmPaymentFilter'), completion=el('crmCompletionFilter')
const year=el('crmYearFilter'), month=el('crmMonthFilter')
const newButton=el('crmNewOrderBtn')
const mobile=app.querySelector('.mobile-header')
const names={crmYearFilter:'Год',crmMonthFilter:'Месяц',crmStatusFilter:'Статус работы',crmPaymentFilter:'Статус оплаты'}
const media=matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)')
const settingsKey='radar.appearance.v1'
function initial(){
  let stored
  try {stored=JSON.parse(localStorage.getItem(settingsKey))}catch{}
  return {dark:!!stored?.dark,wall:Object.hasOwn(panels,stored?.wall)?stored.wall:'prism',liquid:stored?.liquid??!media.matches}
}
function setSegment(value){
  completion.value=value
  if(value!=='not_completed'||status.value==='completed')status.value='all'
  completion.dispatchEvent(new Event('change'))
}
function slot(parent,id,first=false,tag='div'){
  const node=document.createElement(tag)
  node.id=id
  if(first)parent.prepend(node)
  else parent.append(node)
  return node
}
function prepare(){
  const view={}
  view.mount=slot(document.body,'rgRoot')
  view.controls=slot(newButton.parentElement,'rgDesktop')
  newButton.before(view.controls)
  view.left=slot(mobile,'rgLeft',true)
  view.right=slot(mobile,'rgRight')
  view.dock=slot(app,'rgDock')
  view.dock.dataset.glisseRefraction='off'
  view.side=slot(side,'rgSide')
  side.querySelector('.sidebar-logo').after(view.side)
  view.fold=slot(side.querySelector('.sidebar-logo'),'rgFold')
  view.unfold=slot(app,'rgUnfold')
  view.theme=slot(side.querySelector('.user-info'),'rgTheme')
  if(el("notifBell"))view.theme.before(el("notifBell"))
  const offline=byPage('offlineFiles')
  view.offline=slot(offline,'rgOffline',true)
  byPage('crmdash').after(offline)
  const sections=[...side.querySelectorAll('.nav-section')]
  side.insertBefore(sections[0],sections[2])
  for(const key of ['dashboard','mycompany','competitors','compare'])side.insertBefore(byPage(key),sections[2])
  for(const node of side.querySelectorAll('div.nav-item')){
    node.tabIndex=0
    node.setAttribute('role','button')
    node.addEventListener('keydown',e=>{ if([' ','Enter'].includes(e.key)){e.preventDefault();node.click()} })
  }
  side.addEventListener('click',e=>{
    if(e.target.closest('.nav-item')&&innerWidth<=989)toggleSidebar(false)
  })
  const stats=el('crmMonthOrders').parentElement
  stats.id='rgStats'
  const today=new Date()
  const date=today.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'})
  page.querySelector('.page-desc').textContent=date[0].toUpperCase()+date.slice(1)
  page.querySelector('.page-header>div').append(page.querySelector(':scope > .input-label'))
  const labels=['В '+['январе','феврале','марте','апреле','мае','июне','июле','августе','сентябре','октябре','ноябре','декабре'][today.getMonth()],
    'Активные','К сборке · 3 дня','Выдача завтра']
  view.lenses=metrics.map(([,id,,color],i)=>{
    const card=el(id)
    card.querySelector('.stat-label').textContent=labels[i]
    card.setAttribute('role','button')
    card.tabIndex=0
    card.style.setProperty('--tone',color)
    card.addEventListener('keydown',e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();card.click()}})
    return slot(card,'rgLens'+i,true)
  })
  const frame=table.closest('.table-wrap')
  frame.id='rgPaper'
  table.closest('table').querySelector('thead tr').innerHTML=['Клиент','Период','Получение','Сумма','Статус','Оплата','Залог',''].map(t=>'<th>'+t+'</th>').join('')
  const filters=el('crmSearchInput').parentElement
  filters.id='rgFilters'
  frame.prepend(filters)
  view.segment=slot(filters,'rgSegment',true)
  view.search=slot(filters,'rgSearch')
  view.toggle=slot(filters,'rgToggle')
  const extra=slot(filters,'rgExtra')
  extra.hidden=true
  extra.append(year,month,status,payment)
  for(const [id,title] of Object.entries(names))el(id).setAttribute('aria-label',title)
  el('crmSearchInput').placeholder='Клиент, номер или адрес'
  status.addEventListener('change',()=>{
    if(status.value==='all')return
    const next=status.value==='completed'?'completed':'not_completed'
    if(completion.value!==next||crmQuickFilter!=='all'){
      completion.value=next
      completion.dispatchEvent(new Event('change'))
    }
  })
  return view
}
function Sheet({children,close,title}){
  const ref=useRef(null)
  useLayoutEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  const start=useRef(null)
  return <dialog id="rgOverlay" ref={ref} aria-label={title} onCancel={close}
    onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div className="rg-sheet">
      <div className="rg-caption" onTouchStart={e=>start.current=e.touches[0].clientY}
        onTouchEnd={e=>{if(start.current!==null&&e.changedTouches[0].clientY-start.current>65)close();start.current=null}}>
        <h2>{title}</h2><button className="rg-icon" aria-label="Закрыть" onClick={close}><X size={18}/></button>
      </div>
      <div className="rg-content">{children}</div>
    </div>
  </dialog>
}
function Appearance({prefs,change}){
  return <>
    <div className="rg-walls">{Object.entries(panels).map(([key,title])=>
      <button key={key} aria-pressed={key===prefs.wall} onClick={()=>change({wall:key})}>
        <img alt="" src={'glass/'+key+'.jpg'}/>{title}{key===prefs.wall&&<Check size={16}/>}
      </button>)}</div>
    <div className="rg-line">Жидкое стекло<Switch aria-label="Жидкое стекло" checked={prefs.liquid} onCheckedChange={liquid=>change({liquid})}/></div>
    <div className="rg-line">Тёмная тема<Switch aria-label="Тёмная тема" checked={prefs.dark} onCheckedChange={dark=>change({dark})}/></div>
  </>
}
function Order({order:o,actions,open,close}){
  const editable=radarCanEdit('orders')
  const canPick=radarCanView('assembly')
  const progress=canPick&&window.RadarWarehouse?.checklistUnits(o)
  const launch=fn=>()=>{
    close()
    if(radarCanView('orders')&&branch.includes(o))fn(o.id)
  }
  return <>
    <div className="rg-line rg-id"><span>{o.orderNumber||o.id}</span><b>{crmSL[o.status]}</b></div>
    {actions?<button className="rg-action" onClick={()=>open('detail',o.id)}><ClipboardList/>Состав заказа<ChevronRight/></button>:<>
      <div className="rg-period"><span><small>Получение</small>{crmFormatDate(o.startDate)}</span><ArrowRight size={17}/><span><small>Возврат</small>{crmFormatDate(o.endDate)}</span></div>
      <div className="rg-line rg-location"><MapPin/><span>{o.deliveryType==='pickup'?'Самовывоз · '+branch.names[branch.selected]:o.deliveryAddress||'Адрес не указан'}<small>{[o.companyName,o.clientPhone].filter(Boolean).join(' · ')}</small></span></div>
      {progress?.total>0&&<><div className="rg-line"><b>Сборка</b><span>{progress.done} из {progress.total} {progress.label}</span></div>
        <progress value={progress.done} max={progress.total} aria-label="Собрано"/></>}
      {(o.items||[]).map((item,i)=>{
        const photo=window.RadarDocs?.productPhoto?.(item)
        return <div key={i} className="rg-line rg-product">
          {typeof photo==='string'&&photo.startsWith('data:image/')?<img alt="" src={photo}/>:<Boxes/>}
          <span>{crmGetItemDisplayName(item)}<small>{item.material}</small>{crmItemOwnerBadge(item)&&<small dangerouslySetInnerHTML={{__html:crmItemOwnerBadge(item)}}/>}</span>
          <b>{item.qty} шт.</b>
        </div>
      })}
      <div className="rg-line">Сумма заказа<b>{fN(o.orderAmount)} ₽</b></div>
      <div className="rg-line">Внесено<b>{fN(o.paidAmount)} ₽</b></div>
      <div className="rg-line">Остаток к оплате<b>{fN(o.remainingAmount)} ₽</b></div>
      <div className="rg-line">Залог<b>{o.depositStatus&&o.depositStatus!=='pending'?depositLabels[o.depositStatus]:'—'}</b></div>
    </>}
    {canPick&&<button className="rg-action" onClick={launch(window.radarOpenPicking)}><PackageOpen/>Открыть сборку<ChevronRight/></button>}
    {editable&&<button className="rg-action" onClick={launch(window.crmDuplicateOrder)}><Copy/>Повторить заказ<ChevronRight/></button>}
    <button className="btn rg-primary" onClick={launch(crmOpenDialog)}>{editable?<Pencil size={17}/>:<FileText size={17}/>}{editable?'Редактировать и печатать':'Заказ и документы'}</button>
  </>
}
function Shell({view}){
  const [prefs,setPrefs]=useState(initial)
  const [dialog,setDialog]=useState(null)
  const [extra,setExtra]=useState(false)
  const [collapsed,setCollapsed]=useState(false)
  const [,update]=useState(0)
  const sync=()=>update(n=>n+1)
  const open=(kind,id)=>setDialog({kind,id})
  const close=()=>setDialog(null)
  const change=patch=>setPrefs(p=>({...p,...patch}))
  const active=app.classList.contains('active')
  const current=side.querySelector('.nav-item.active')?.dataset.page
  const allowed=key=>byPage(key).style.display!=='none'&&radarCanView(RADAR_PAGE_AREA[key])
  const tabs=active?nav.filter(([key])=>allowed(key)).map(([value,label,Icon])=>({value,label,icon:<Icon/>})):[]
  const item=active&&dialog?.id&&radarCanView('orders')&&crmBranchOrders().find(o=>String(o.id)===String(dialog.id))
  const {liquid,wall,dark}=prefs
  useOptics(liquid,wall)
  useLayoutEffect(()=>{
    html.dataset.theme=dark?'dark':'light'
    html.dataset.optics=liquid?'liquid':'matte'
    html.dataset.wall=wall
    document.querySelector('meta[name=theme-color]').content=dark?'#132748':'#d6eeff'
    try{localStorage.setItem(settingsKey,JSON.stringify(prefs))}catch{}
  },[prefs])
  useLayoutEffect(()=>{
    app.classList.toggle('rg-folded',collapsed)
    view.dock.style.setProperty('--count',tabs.length||1)
    view.dock.hidden=tabs.length<2
    el('rgExtra').hidden=!extra
    const selected=crmQuickFilter==='all'?completion.value:crmQuickFilter
    metrics.forEach(([key,id])=>{
      el(id).classList.toggle('active',key===selected)
      el(id).setAttribute('aria-pressed',String(key===selected))
    })
    for(const section of side.querySelectorAll('.nav-section')){
      let link=section.nextElementSibling,visible=false
      while(link?.classList.contains('nav-item')){
        visible ||= link.style.display!=='none'
        link=link.nextElementSibling
      }
      section.hidden=!visible
    }
    if(!active&&dialog)close()
  })
  useLayoutEffect(()=>{
    html.classList.add('rg')
    window.RadarGlass={sync,rows}
    listenOrders(table,open)
    if(!table.querySelector('.loading')&&radarCanView('orders'))crmRenderOrders()
    const observer=new MutationObserver(sync)
    observer.observe(app,{attributes:true,attributeFilter:['class']})
    for(const link of side.querySelectorAll('.nav-item'))observer.observe(link,{attributes:true,attributeFilter:['class','style']})
    window.addEventListener('radar-branch',()=>{close();sync()})
    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&side.classList.contains('open'))toggleSidebar(false)})
    // The branch selector in the sidebar uses the same durable IDs as the CRM.
    if(active)sync()
    return ()=>observer.disconnect()
  },[])
  const refresh={label:'Обновить',icon:<RefreshCw/>,onSelect:()=>window.radarRefreshPage?.()}
  const appearance=[
    {label:'Жидкое стекло',icon:<Droplet fill={liquid?'currentColor':'none'}/>,pressed:liquid,onSelect:()=>change({liquid:!liquid})},
    {label:'Оформление',icon:<Image/>,onSelect:()=>open('looks')}
  ]
  const tabValue=crmQuickFilter==='month'?'all':crmQuickFilter!=='all'?'not_completed':completion.value
  const filterCount=Number(status.value!=='all')+Number(payment.value!=='all')+
    Number(month.value!=='')+Number(year.value!==''&&Number(year.value)!==new Date().getFullYear())
  const fold=<button className="rg-icon" aria-label={collapsed?'Показать меню':'Свернуть меню'} onClick={()=>setCollapsed(!collapsed)}><PanelLeft size={18}/></button>
  return <>
    <img alt="" key={wall} id="rgWall" data-glisse-backdrop="" src={'glass/'+wall+'.jpg'}/>
    {createPortal(<Toolbar aria-label="Быстрые действия" items={[[refresh,...appearance]]}/>,view.controls)}
    {createPortal(<Toolbar aria-label="Управление" items={[[{label:'Меню',icon:<Menu/>,onSelect:()=>toggleSidebar()},refresh]]}/>,view.left)}
    {createPortal(<Toolbar aria-label="Вид" items={[appearance]}/>,view.right)}
    {createPortal(fold,view.fold)}{createPortal(fold,view.unfold)}
    {createPortal(<button className="rg-icon" aria-label={dark?'Светлая тема':'Тёмная тема'} onClick={()=>change({dark:!dark})}>{dark?<Sun size={18}/>:<Moon size={18}/>}</button>,view.theme)}
    {createPortal(<WifiOff size={17}/>,view.offline)}
    {createPortal(<label><Warehouse size={18}/><select aria-label="Филиал" id="rgBranch" value={branch.selected} onChange={e=>branch.select(e.target.value)}>
       {Object.entries(branch.names).map(([id,name])=><option key={id} value={id}>{name}</option>)}
    </select></label>,view.side)}
    {tabs.length>1&&createPortal(<TabBar aria-label="Разделы Radar" items={tabs}
      value={tabs.some(t=>t.value===current)?current:null}
      onValueChange={key=>{if(allowed(key)){byPage(key).click();window.scrollTo(0,0)}}}/>,view.dock)}
    {metrics.map(([,id,Icon],i)=>createPortal(<>
      <Glass className="rg-lens" data-glisse-refraction={liquid?undefined:'off'} aria-hidden="true"/>
      <span className="rg-stat-icon"><Icon/></span></>,view.lenses[i],id))}
    {createPortal(<SegmentedControl aria-label="Статус заказов" size="lg" items={segments} value={tabValue} onValueChange={setSegment}/>,view.segment)}
    {createPortal(<Search size={17}/>,view.search)}
    {createPortal(<button className="rg-filter-btn" aria-controls="rgExtra" aria-expanded={extra} aria-label="Фильтры" onClick={()=>setExtra(!extra)}>
      <SlidersHorizontal size={18}/><span>Фильтры</span>{filterCount>0&&<b>{filterCount}</b>}
    </button>,view.toggle)}
    {active&&dialog?.kind==='looks'&&<Sheet title="Оформление" close={close}><Appearance prefs={prefs} change={change}/></Sheet>}
    {item&&<Sheet key={dialog.kind} title={item.clientName||'Заказ'} close={close}>
      <Order order={item} actions={dialog.kind==='actions'} open={open} close={close}/>
    </Sheet>}
  </>
}

// If optional UI resources fail, keep the built-in navigation and form controls.
if(app&&page&&table&&getComputedStyle(html).getPropertyValue('--rg-ready').trim()==='1'){
  const view=prepare()
  createRoot(view.mount).render(<Shell view={view}/>)
}
