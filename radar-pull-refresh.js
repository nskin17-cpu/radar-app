// Жест у обоих краёв списка и кнопка обновления. Работает и в автономной оболочке.
(() => {
  'use strict';
  const threshold = 88;
  const root = document.documentElement;
  const byId = id => document.getElementById(id);
  const offline = !!byId('offlineTitle');
  const hint = document.createElement('div');
  hint.id = 'radar-pull-hint';
  hint.dataset.phase = 'idle';
  hint.setAttribute('role', 'status');
  hint.setAttribute('aria-live', 'polite');
  hint.setAttribute('aria-atomic', 'true');
  hint.innerHTML = `
    <div class="refresh-pill">
      <span class="refresh-lens" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path class="pull" d="M3 11a9 9 0 0 1 15-6l3 3m0-5v5h-5m5 5a9 9 0 0 1-15 6l-3-3m0 5v-5h5"/>
          <path class="refresh-spin" d="M12 3a9 9 0 1 1-9 9"/>
          <path class="done" d="m5 12 4 4 10-10" stroke-width="3"/>
          <path class="error" d="M12 5v9m0 4v.5"/>
        </svg>
      </span>
      <span class="refresh-text"></span>
    </div>`;
  const caption = hint.querySelector('.refresh-text');
  document.body.append(hint);
  const style = document.createElement('style');
  style.textContent = `
    #radar-pull-hint {
      position:fixed;left:0;right:0;top:calc(28px + env(safe-area-inset-top,0px));pointer-events:none;
      z-index:170;display:grid;place-items:center;--sign:-1;
      transition:opacity .2s,transform .33s cubic-bezier(.15,.83,.26,1.22),visibility .32s;
    }
    #radar-pull-hint[data-edge=bottom] {--sign:1;top:auto;bottom:calc(17px + env(safe-area-inset-bottom,0px))}
    #radar-pull-hint[data-phase=idle] {transform:translateY(calc(var(--sign) * 74px)) scale(.82);opacity:0;visibility:hidden}
    #radar-pull-hint[data-phase=pull] {
      opacity:min(1,calc(var(--progress)*2.5));transition:none;
      transform:translateY(calc(74px * var(--sign) * (1 - var(--progress)))) scale(calc(.78 + .22 * var(--progress)));
    }
    #radar-pull-hint .refresh-pill {
      position:relative;display:flex;align-items:center;gap:10px;border-radius:32px;isolation:isolate;overflow:hidden;
      box-shadow:inset 0 1.5px 1.5px #fffe,inset 0 -1px 2px #fff8,0 4px 15px #153d8524,0 12px 40px -6px #00275a36;
      background:linear-gradient(130deg,#ffffff4a,#f8fbff1a),rgb(235 247 255/.78);color:#082047;
      -webkit-backdrop-filter:blur(19px) saturate(170%);backdrop-filter:blur(19px) saturate(170%);
      padding:7px 20px 7px 8px;white-space:nowrap;letter-spacing:-.19px;font:650 13px/1.35 system-ui,sans-serif;
    }
    [data-theme=dark] #radar-pull-hint .refresh-pill {
      color:#fff;background:#132a4acf;box-shadow:inset 0 1px 1px #fff9,inset 0 -1px 2px #fff6,0 6px 21px #07133a3b;
    }
    #radar-pull-hint .refresh-lens {
      position:relative;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;
      color:#0064dd;background:#ffffffd9;box-shadow:inset 0 1px 2px #fff6,0 2px 6px #0f378315;
    }
    #radar-pull-hint:is([data-phase=pull],[data-phase=ready]) .refresh-lens::after {
      position:absolute;content:"";inset:0;border-radius:inherit;background:conic-gradient(#047bff var(--arc),#2c7ee02b 0);
      -webkit-mask:radial-gradient(circle closest-side,transparent calc(100% - 2.5px),#000 calc(100% - 1.5px));
      mask:radial-gradient(circle closest-side,transparent calc(100% - 2.5px),#000 calc(100% - 1.5px));
    }
    #radar-pull-hint:is([data-phase=ready],[data-phase=loading]) .refresh-lens {background:linear-gradient(140deg,#2c9cff,#075ef3);color:white}
    #radar-pull-hint[data-phase=done] .refresh-lens {color:white;background:linear-gradient(145deg,#29c68d,#079f73)}
    #radar-pull-hint[data-phase=error] .refresh-lens {color:white;background:#b8484f}
    #radar-pull-hint svg path {display:none}
    #radar-pull-hint:is([data-phase=pull],[data-phase=ready]) path.pull,
    #radar-pull-hint[data-phase=loading] path.refresh-spin,
    #radar-pull-hint[data-phase=done] path.done,
    #radar-pull-hint[data-phase=error] path.error {display:inline}
    @media(max-width:989px) {
      #radar-pull-hint {top:calc(10px + env(safe-area-inset-top,0px))}
      #radar-pull-hint[data-edge=bottom] {bottom:calc(90px + env(safe-area-inset-bottom,0px))}
    }
    @media(prefers-reduced-motion:no-preference) {
      #radar-pull-hint:is([data-phase=pull],[data-phase=ready]) svg {transform:rotate(calc(var(--progress) * 270deg))}
      #radar-pull-hint[data-phase=loading] svg {animation:radar-refresh-spin .65s linear infinite}
      #radar-pull-hint[data-phase=loading] .refresh-pill::after {
        content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(110deg,transparent 35%,#fff5 50%,transparent 65%);
        animation:radar-refresh-sheen 1s linear infinite;
      }
      #radar-pull-hint[data-phase=done] .refresh-lens {animation:radar-refresh-check .34s cubic-bezier(.2,.8,.25,1.42)}
    }
    @media(max-width:989px) and (prefers-reduced-motion:no-preference) {
      html[data-radar-pull] :is(.main .page.active,body>main) {translate:0 var(--radar-pull-shift,0px)}
      html[data-radar-pull=return] :is(.main .page.active,body>main) {transition:translate .34s cubic-bezier(.2,.85,.3,1)}
    }
    @media(prefers-reduced-motion:reduce) {#radar-pull-hint {transform:none!important;transition:none}}
    @keyframes radar-refresh-spin {to {transform:rotate(360deg)}}
    @keyframes radar-refresh-check {from {transform:scale(.55)}}
    @keyframes radar-refresh-sheen {from {transform:translateX(-96%)}to {transform:translateX(96%)}}
  `;
  document.head.append(style);
  if (navigator.maxTouchPoints || matchMedia('(pointer:coarse)').matches) root.style.overscrollBehaviorY = 'none';

  let start = null;
  let busy = false;
  let hideTimer, returnTimer;
  function show(phase, edge, message, progress = 1) {
    hint.dataset.phase = phase;
    hint.dataset.edge = edge;
    hint.style.setProperty('--progress', progress);
    hint.style.setProperty('--arc', (progress * 360) + 'deg');
    if (caption.textContent !== message) caption.textContent = message;
  }
  function hide() {
    clearTimeout(hideTimer);
    start = null;
    busy = false;
    hint.dataset.phase = 'idle';
    caption.textContent = '';
    if (root.dataset.radarPull === 'pull') {
      root.dataset.radarPull = 'return';
      root.style.removeProperty('--radar-pull-shift');
      returnTimer = setTimeout(() => { delete root.dataset.radarPull; }, 350);
    }
  }
  function blocked() {
    if (document.querySelector('dialog[open], .modal-overlay.active, .sidebar.open, #notifPanel.open, .dropdown.open')) return true;
    const menus = document.querySelectorAll('#rgOverlay:not(:empty), [role=menu]:not([inert]):not([aria-hidden=true])');
    return [...menus].some(el => !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
  }
  function activePage() {
    if (offline) {
      const current = document.querySelector('nav [aria-current=page]')?.hash;
      return current === '#assembly' ? 'warehouse' : current === '#orders' ? 'crm' : null;
    }
    return document.querySelector('#app.active .page.active')?.id.slice('page-'.length);
  }
  function username() {
    return offline ? window.RadarConfig?.readSession()?.username : window.currentUser?.username;
  }

  // radar.js проверяет сессию и права перед открытием страницы. В историю
  // передаём только выбранные фильтры, без поисковых запросов с именами/телефонами.
  const orderFilters = ['crmCompletionFilter', 'crmStatusFilter', 'crmPaymentFilter'];
  function snapshot() {
    const page = activePage();
    const state = {page, user:username(), branch:window.RadarConfig?.warehouse?.selected, edge:hint.dataset.edge, at:Date.now()};
    if (offline) state.offlineMonth = byId('orderMonth').value;
    else if (page === 'warehouse') state.month = byId('whMonth').value;
    else if (page === 'crm') {
      for (const id of [...orderFilters, 'crmYearFilter', 'crmMonthFilter']) state[id] = byId(id).value;
      if (typeof crmQuickFilter !== 'undefined') state.quick = crmQuickFilter;
    }
    return state;
  }
  function restoreFilters(saved) {
    if (offline) {
      const month = byId('orderMonth');
      if ([...month.options].some(o => o.value === saved.offlineMonth)) {
        month.value = saved.offlineMonth;
        month.dispatchEvent(new Event('change'));
      }
    } else if (saved.page === 'warehouse' && /^\d{4}-(0[1-9]|1[0-2])$/.test(saved.month)) {
      window.whSetMonth?.(saved.month);
    } else if (saved.page === 'crm' && typeof crmRenderOrders === 'function') {
      for (const id of orderFilters) {
        const select = byId(id);
        if ([...select.options].some(o => o.value === saved[id])) select.value = saved[id];
      }
      if (/^\d{4}$/.test(saved.crmYearFilter)) crmYearFilter = Number(saved.crmYearFilter);
      if (/^([0-9]|1[01])$/.test(saved.crmMonthFilter)) crmMonthFilter = Number(saved.crmMonthFilter);
      if (['all','month','not_completed','assembly','tomorrow'].includes(saved.quick)) crmQuickFilter = saved.quick;
      crmRenderOrders();
      crmSyncQuickFilterUI();
    }
  }

  function refresh(edge) {
    if (busy || blocked()) return;
    start = null;
    busy = true;
    show('loading', edge, 'Обновляем…');
    const page = activePage();
    const user = username();
    setTimeout(() => {
      if (blocked() || page !== activePage() || user !== username()) return hide();
      if (page && user) {
        try {
          window.history.replaceState({...window.history.state, radarPullPage:snapshot()}, '');
        } catch { /* Запрет history в WebView не должен отключать сам жест. */ }
      }
      location.reload(); // штатный beforeunload защищает очередь неотправленных правок
      // Пользователь мог отклонить перезагрузку в системном диалоге.
      hideTimer = setTimeout(() => {
        const {radarPullPage, ...rest} = window.history.state || {};
        if (radarPullPage?.at) window.history.replaceState(rest, '');
        hide();
      }, 2500);
    }, 420);
  }
  window.radarRefreshPage = () => refresh('top');

  // До DOMContentLoaded сохраняем ссылку на состояние, которое затем забирает radar.js.
  const saved = window.history.state?.radarPullPage;
  let fresh = false;
  if (saved?.at && Date.now() - saved.at < 60000) {
    const sameView = () => saved.user === username() && saved.page === activePage() &&
      saved.branch === window.RadarConfig?.warehouse?.selected;
    window.addEventListener('radar-orders-cache', () => { fresh = true; }, {once:true});
    window.addEventListener('pageshow', event => {
      if (event.persisted || !sameView() || !saved.user) return;
      if (offline) {
        // Автономная выдача берёт раздел из history, но повторять анимацию не нужно.
        window.history.replaceState({...window.history.state, radarPullPage:{page:saved.page,user:saved.user}}, '');
      }
      restoreFilters(saved);
      if (blocked() || start || busy) return;
      const isOrders = saved.page === 'warehouse' || saved.page === 'crm';
      const edge = saved.edge === 'bottom' ? 'bottom' : 'top';
      const finish = (phase, message) => {
        if (!sameView() || blocked()) return hide();
        show(phase, edge, message);
        hideTimer = setTimeout(hide, 1250);
      };
      if (offline || !navigator.onLine) return finish('error', navigator.onLine ? 'Автономный режим' : 'Нет связи');
      if (!isOrders) return finish('done', 'Страница перезагружена');
      if (fresh) return finish('done', 'Заказы обновлены');
      busy = true;
      show('loading', edge, 'Обновляем…');
      const controller = new AbortController();
      const complete = ok => {
        controller.abort();
        clearTimeout(timeout);
        finish(ok ? 'done' : 'error', ok ? 'Заказы обновлены' : 'Обновление не подтверждено');
      };
      const timeout = setTimeout(() => complete(false), 8000);
      window.addEventListener('radar-orders-cache', () => complete(true), {signal:controller.signal});
      window.addEventListener('offline', () => complete(false), {signal:controller.signal});
    }, {once:true});
  }
  window.addEventListener('pageshow', event => { if (event.persisted) hide(); });

  document.addEventListener('touchstart', event => {
    if (busy) return;
    hide();
    if (event.touches.length !== 1 || blocked()) return;
    const target = event.target;
    if (!target.closest('.main, .mobile-header, main, .login-screen') ||
        target.closest('input,textarea,select,button,a,label,summary,[contenteditable=true],[role=button],[role=menu],[role=listbox],.dropdown,.crm-item-drop,.crm-client-picker-dropdown,#rgOverlay,#rgDock')) return;
    const scroller = document.scrollingElement;
    let top = window.scrollY <= 1;
    let bottom = window.scrollY + window.innerHeight >= scroller.scrollHeight - 1;
    for (let el = target; el && el !== scroller && (top || bottom); el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 1 || !/^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) continue;
      top = top && el.scrollTop <= 1;
      bottom = bottom && el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    }
    if (top || bottom) start = {x:event.touches[0].clientX, y:event.touches[0].clientY, top, bottom};
  }, {passive:true});

  document.addEventListener('touchmove', event => {
    if (!start) return;
    if (event.touches.length !== 1 || !event.cancelable || blocked()) return hide();
    const finger = event.touches[0];
    const dy = finger.clientY - start.y;
    const distance = Math.abs(dy);
    const dx = Math.abs(finger.clientX - start.x);
    if (!start.edge && Math.max(distance, dx) < 5) return;
    const edge = dy < 0 ? 'bottom' : 'top';
    if (!start[edge] || dx > distance || (start.edge && start.edge !== edge)) return hide();
    event.preventDefault();
    start.edge = edge;
    start.ready = distance >= threshold;
    const ratio = distance / threshold;
    clearTimeout(returnTimer);
    root.dataset.radarPull = 'pull';
    root.style.setProperty('--radar-pull-shift', (edge === 'top' ? 1 : -1) * Math.min(89, ratio * 66) + 'px');
    show(start.ready ? 'ready' : 'pull', edge,
      start.ready ? 'Отпустите для обновления' : dy < 0 ? 'Потяните вверх' : 'Потяните вниз', Math.min(1, ratio));
  }, {passive:false});

  function cancel() { if (start) hide(); }
  window.addEventListener('blur', cancel);
  document.addEventListener('touchcancel', cancel);
  document.addEventListener('touchend', event => {
    if (!start) return;
    if (!start.ready || event.touches.length || blocked()) return hide();
    if (event.cancelable) event.preventDefault();
    refresh(start.edge);
  }, {passive:false});
})();
