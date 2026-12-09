/**
 * Radar NR — надёжный слой данных поверх Supabase.
 *
 * Главный принцип: НИ ОДНО изменение не может пропасть молча.
 *
 * Как это устроено:
 *  1. Заказу присваивается id на клиенте — сервер больше не нужен, чтобы узнать «кто это».
 *  2. Любое изменение СНАЧАЛА синхронно пишется в localStorage (outbox — журнал упреждающей
 *     записи). С этого момента данные переживут закрытие вкладки, перезагрузку и разряд батареи.
 *  3. Только потом outbox отправляется в Supabase. Запись считается успешной, когда Supabase
 *     ВЕРНУЛ строку (select после upsert) — не когда «запрос ушёл».
 *  4. Пока подтверждения нет, операция остаётся в очереди и повторяется с нарастающей паузой,
 *     в том числе после восстановления сети и после следующего запуска приложения.
 *  5. Все записи идемпотентны (upsert по id), поэтому повтор никогда не плодит дубли.
 */
(function () {
  'use strict';

  var CFG = window.RadarConfig;
  var listeners = [];
  var client = null;
  var columnCache = {};       // { orders: Set(колонки), ... }
  var flushing = false;
  var flushTimer = null;
  var lastStatus = { state: 'idle', pending: 0, at: null, error: null };

  // ── Supabase client (singleton — старый код создавал новый клиент на каждый запрос) ───────
  //
  // Токен сессии уходит заголовком x-radar-token. После закрытия базы (RLS)
  // именно он решает, что видно и что можно менять: политики читают его прямо
  // в Postgres, поэтому подделать доступ из браузера нельзя.
  var SESSION_TOKEN_KEY = 'radar.session.token.v1';
  function getSessionToken() {
    try { return localStorage.getItem(SESSION_TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function setSessionToken(token) {
    try {
      if (token) localStorage.setItem(SESSION_TOKEN_KEY, token);
      else localStorage.removeItem(SESSION_TOKEN_KEY);
    } catch (e) { }
    resetClient();   // пересоздаём клиент, чтобы заголовок применился
  }

  function sb() {
    if (client) return client;
    var url = window.SUPABASE_URL;
    var key = window.SUPABASE_ANON_KEY;
    if (!url || !key) return null;
    if (!window.supabase || !window.supabase.createClient) return null;
    var headers = {};
    var token = getSessionToken();
    if (token) headers['x-radar-token'] = token;
    client = window.supabase.createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 1 } },
      global: { headers: headers }
    });
    return client;
  }
  function resetClient() { client = null; columnCache = {}; }

  // ── Утилиты ──────────────────────────────────────────────────────────────────────────────
  function num(v, dflt) { var n = Number(v); return Number.isFinite(n) ? n : (dflt || 0); }
  function str(v) { return v == null ? '' : String(v); }
  function nowIso() { return new Date().toISOString(); }
  function lsGet(key, dflt) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : dflt; }
    catch (e) { return dflt; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { console.error('[store] localStorage переполнен:', e); return false; }
  }

  /** id заказа генерируется на клиенте — совместим со старым форматом O<epoch_ms>. */
  function makeOrderId() {
    return 'O' + Date.now() + Math.floor(Math.random() * 900 + 100);
  }

  /**
   * Человекочитаемый номер заказа. Выводится детерминированно из даты создания и id,
   * поэтому одинаково работает и для новых, и для 472 исторических заказов —
   * последовательность в БД не нужна.
   */
  function makeOrderNumber(order) {
    var src = order.createdAt || order.startDate || nowIso();
    var d = new Date(src);
    if (Number.isNaN(d.getTime())) d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var tail = str(order.id).replace(/\D/g, '').slice(-4).padStart(4, '0') || '0000';
    return 'NR-' + y + m + '-' + tail;
  }

  // ── Единая модель заказа ─────────────────────────────────────────────────────────────────
  function normalizeItem(i) {
    var it = {
      name: str(i && i.name).trim(),
      category: str(i && i.category).trim(),
      qty: Math.max(0, num(i && i.qty, 0)),
      price: Math.max(0, num(i && i.price, 0)),
      setup: !(i && i.setup === false)
    };
    // Владелец позиции — снимок на момент сохранения заказа, а не ссылка на склад.
    // Если товар позже выкупят у партнёра, взаиморасчёты по прошлым заказам
    // не должны задним числом обнулиться. Пустое поле = наш товар.
    var partnerId = str(i && (i.partnerId != null ? i.partnerId : i.partner_id)).trim();
    for (var field of ['stockId', 'catalogVariant', 'documentName', 'material']) {
      if (i && i[field]) it[field] = str(i[field]);
    }
    if (partnerId) {
      it.ownerType = 'partner';
      it.partnerId = partnerId;
    }
    return it;
  }

  /** Приводит запись из любого источника (Supabase, Sheets, форма, кэш) к канонической модели. */
  function normalizeOrder(raw) {
    var o = raw || {};
    var items = o.items;
    if (typeof items === 'string') { try { items = JSON.parse(items); } catch (e) { items = []; } }
    if (!Array.isArray(items)) items = [];
    items = items.map(normalizeItem);

    var orderAmount = num(o.orderAmount != null ? o.orderAmount : o.order_amount, 0);
    var paidRaw = o.paidAmount != null ? o.paidAmount : o.paid_amount;
    var remainingRaw = o.remainingAmount != null ? o.remainingAmount : o.remaining_amount;
    var remaining = Math.max(0, num(remainingRaw, 0));
    var paid = paidRaw != null ? Math.max(0, num(paidRaw, 0)) : Math.max(0, orderAmount - remaining);

    var changeLog = o.changeLog || o.change_log || [];
    if (typeof changeLog === 'string') { try { changeLog = JSON.parse(changeLog); } catch (e) { changeLog = []; } }
    if (!Array.isArray(changeLog)) changeLog = [];

    // Складское состояние (доска «Сборка → Выдача → Возврат»)
    var whState = o.wh;
    if (typeof whState === 'string') { try { whState = JSON.parse(whState); } catch (e) { whState = null; } }
    if (!whState || typeof whState !== 'object' || Array.isArray(whState)) whState = null;
    // В БД упаковка использует существующую JSON-колонку wh. В модели заказа
    // она отдельна: отметки склада и упаковку могут менять разные сотрудники.
    const packaging = window.RadarPackaging.normalize(items, o.packaging ?? whState?.packaging);
    if (whState && 'packaging' in whState) {
      whState = {...whState};
      delete whState.packaging;
      if (!Object.keys(whState).length) whState = null;
    }

    var order = {
      id: str(o.id),
      branchId: str(o.branchId || o.warehouse_branch) || 'rostov',
      orderNumber: str(o.orderNumber || o.order_number),
      createdAt: str(o.createdAt || o.created_at) || null,
      updatedAt: str(o.updatedAt || o.updated_at) || null,

      status: str(o.status) || 'preparing',
      paymentStatus: str(o.paymentStatus || o.payment_status) || 'pending_confirmation',

      clientId: str(o.clientId || o.client_id),
      clientName: str(o.clientName || o.client_name),
      clientPhone: str(o.clientPhone || o.client_phone),
      companyName: str(o.companyName || o.company_name),

      startDate: str(o.startDate || o.start_date).slice(0, 10),
      endDate: str(o.endDate || o.end_date).slice(0, 10),

      items: items,
      packaging: packaging,

      deliveryType: str(o.deliveryType || o.delivery_type) || 'pickup',
      deliveryZone: str(o.deliveryZone || o.delivery_zone) || 'city',
      deliveryKm: Math.max(0, num(o.deliveryKm != null ? o.deliveryKm : o.delivery_km, 0)),
      deliveryAddress: str(o.deliveryAddress || o.delivery_address),
      deliveryCost: num(o.deliveryCost != null ? o.deliveryCost : o.delivery_cost, 0),

      setupRequired: str(o.setupRequired || o.setup_required) || 'no',
      setupCost: num(o.setupCost != null ? o.setupCost : o.setup_cost, 0),
      carryFloor: str(o.carryFloor || o.carry_floor) || 'no',

      extraChargeAmount: num(o.extraChargeAmount != null ? o.extraChargeAmount : o.extra_charge_amount, 0),
      extraChargeNote: str(o.extraChargeNote || o.extra_charge_note),

      discount: num(o.discount, 0),
      itemsTotal: num(o.itemsTotal != null ? o.itemsTotal : o.items_total, 0),
      orderAmount: orderAmount,
      budgetAmount: num(o.budgetAmount != null ? o.budgetAmount : o.budget_amount, 0),

      depositAmount: num(o.depositAmount != null ? o.depositAmount : o.deposit_amount, 0),
      depositStatus: str(o.depositStatus || o.deposit_status) || 'pending',
      compensationAmount: num(o.compensationAmount != null ? o.compensationAmount : o.compensation_amount, 0),
      compensationNote: str(o.compensationNote || o.compensation_note),

      paidAmount: paid,
      remainingAmount: Math.max(0, orderAmount - paid),

      comment: str(o.comment),
      changeLog: changeLog,
      wh: whState
    };
    if (!order.orderNumber) order.orderNumber = makeOrderNumber(order);
    return order;
  }

  var ORDER_COLUMN_MAP = {
    id: 'id',
    branchId: 'warehouse_branch',
    orderNumber: 'order_number',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    status: 'status',
    paymentStatus: 'payment_status',
    clientId: 'client_id',
    clientName: 'client_name',
    clientPhone: 'client_phone',
    companyName: 'company_name',
    startDate: 'start_date',
    endDate: 'end_date',
    items: 'items',
    deliveryType: 'delivery_type',
    deliveryZone: 'delivery_zone',
    deliveryKm: 'delivery_km',
    deliveryAddress: 'delivery_address',
    deliveryCost: 'delivery_cost',
    setupRequired: 'setup_required',
    setupCost: 'setup_cost',
    carryFloor: 'carry_floor',
    extraChargeAmount: 'extra_charge_amount',
    extraChargeNote: 'extra_charge_note',
    discount: 'discount',
    itemsTotal: 'items_total',
    orderAmount: 'order_amount',
    budgetAmount: 'budget_amount',
    depositAmount: 'deposit_amount',
    depositStatus: 'deposit_status',
    compensationAmount: 'compensation_amount',
    compensationNote: 'compensation_note',
    paidAmount: 'paid_amount',
    remainingAmount: 'remaining_amount',
    comment: 'comment',
    changeLog: 'change_log',
    wh: 'wh',
    packaging: 'wh'
  };

  /** Пустые даты нельзя слать в колонку типа date — PostgREST ответит ошибкой 22007. */
  function dateOrNull(v) { return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; }

  function orderToRow(order) {
    var row = {};
    Object.keys(ORDER_COLUMN_MAP).forEach(function (key) {
      if (key === 'createdAt' || key === 'updatedAt' || key === 'packaging') return;
      row[ORDER_COLUMN_MAP[key]] = order[key];
    });
    if (order.packaging && Object.keys(order.packaging).length) row.wh = {...order.wh, packaging:order.packaging};
    row.start_date = dateOrNull(order.startDate);
    row.end_date = dateOrNull(order.endDate);
    row.updated_at = nowIso();
    if (order.createdAt) row.created_at = order.createdAt;
    return row;
  }

  /**
   * Отбрасывает колонки, которых физически нет в таблице.
   * Благодаря этому приложение работает и до применения SQL-миграции, и после неё —
   * просто до миграции новые поля не сохраняются, и об этом честно пишется в консоль.
   */
  function filterToExistingColumns(table, row) {
    var known = columnCache[table];
    if (table === 'orders' && row.warehouse_branch && row.warehouse_branch !== 'rostov' && known && !known.has('warehouse_branch')) throw new Error('База не поддерживает филиалы заказов');
    if (table === 'orders' && row.wh?.packaging && known && !known.has('wh')) throw new Error('База не поддерживает сохранение упаковки заказа');
    if (!known) return row;
    var out = {};
    var dropped = [];
    Object.keys(row).forEach(function (k) {
      if (known.has(k)) out[k] = row[k];
      else if (row[k] !== undefined && row[k] !== null && row[k] !== '' && row[k] !== 0) dropped.push(k);
    });
    if (dropped.length) console.warn('[store] в таблице ' + table + ' нет колонок: ' + dropped.join(', ') + ' — примените миграции из папки sql/');
    return out;
  }

  async function loadColumns(table) {
    if (columnCache[table]) return columnCache[table];
    var s = sb();
    if (!s) return null;
    var res = await s.from(table).select('*').limit(1);
    if (res.error || !res.data || !res.data.length) return null;
    columnCache[table] = new Set(Object.keys(res.data[0]));
    return columnCache[table];
  }

  // ── История изменений ────────────────────────────────────────────────────────────────────
  var TRACKED_FIELDS = {
    clientName: 'Клиент', clientPhone: 'Телефон', companyName: 'Компания',
    startDate: 'Дата получения', endDate: 'Дата возврата',
    branchId: 'Филиал выдачи',
    status: 'Статус работы', paymentStatus: 'Статус оплаты',
    deliveryType: 'Тип получения', deliveryZone: 'Зона доставки', deliveryKm: 'Км за город',
    deliveryAddress: 'Адрес', deliveryCost: 'Доставка ₽', setupCost: 'Сетап ₽',
    carryFloor: 'Пронос', extraChargeAmount: 'Доп. услуга ₽', extraChargeNote: 'Причина доп. услуги',
    discount: 'Скидка %', orderAmount: 'Общая сумма ₽', budgetAmount: 'Бюджет ₽',
    depositAmount: 'Залог ₽', depositStatus: 'Статус залога',
    compensationAmount: 'Компенсация ₽', compensationNote: 'Описание компенсации',
    paidAmount: 'Внесено ₽', comment: 'Комментарий'
  };
  var MAX_LOG = 200;

  function itemsSignature(items) {
    return (items || []).map(function (i) { return i.name + '|' + i.category + '|' + i.qty + '|' + i.price + '|' + (i.setup ? 1 : 0); }).join('~');
  }

  function buildChangeLog(prev, next, user) {
    var entries = [];
    var at = nowIso();
    var who = str(user) || 'system';
    if (!prev) {
      entries.push({ at: at, user: who, field: '_created', label: 'Заказ создан', from: null, to: null });
      return entries;
    }
    Object.keys(TRACKED_FIELDS).forEach(function (key) {
      var a = prev[key], b = next[key];
      if (typeof a === 'number' || typeof b === 'number') { a = num(a, 0); b = num(b, 0); }
      else { a = str(a); b = str(b); }
      if (a !== b) entries.push({ at: at, user: who, field: key, label: TRACKED_FIELDS[key], from: a, to: b });
    });
    if (itemsSignature(prev.items) !== itemsSignature(next.items)) {
      entries.push({
        at: at, user: who, field: 'items', label: 'Состав заказа',
        from: (prev.items || []).length + ' поз.', to: (next.items || []).length + ' поз.'
      });
    }
    return entries;
  }

  // ── Outbox: журнал упреждающей записи ────────────────────────────────────────────────────
  function readOutbox() {
    var v = lsGet(CFG.outbox.storageKey, null);
    return Array.isArray(v) ? v : [];
  }
  function writeOutbox(ops) { return lsSet(CFG.outbox.storageKey, ops); }

  /**
   * Кладёт операцию в очередь. Синхронно и надёжно — возвращает true, только если
   * запись в localStorage действительно прошла.
   *
   * Операции для одной и той же сущности схлопываются: при автосохранении важно
   * последнее состояние, а не каждое нажатие клавиши.
   */
  function enqueue(kind, op, id, payload, edits) {
    const all = readOutbox();
    const replaced = all.filter(x => x.kind === kind && x.entityId === id && x.state !== 'sending');
    const ops = all.filter(x => !replaced.includes(x));
    if (ops.length >= CFG.outbox.maxOps) {
      setStatus('error', 'Очередь сохранения заполнена. Подключитесь к сети и повторите.');
      return false;
    }
    // Пока новый заказ не отправлен, правки должны остаться частью его создания.
    if (edits && replaced.length) {
      if (replaced.some(x => !x.edits)) {
        edits = null;
        op = replaced[0].op === 'update' ? 'update' : 'upsert';
      } else {
        const packagingChanges = {};
        for (const entry of replaced) {
          if (!entry.edits.fields.includes('packaging')) continue;
          // Старые записи очереди сохраняли целиком все применимые виды упаковки.
          const previousChanges = entry.edits.packagingChanges ?? Object.fromEntries(
            window.RadarPackaging.actRows(entry.payload.items, entry.payload.packaging).map(row => [row.key, row.qty])
          );
          Object.assign(packagingChanges, previousChanges);
        }
        if (Object.keys(packagingChanges).length) {
          edits.packagingChanges = Object.assign(packagingChanges, edits.packagingChanges);
        }
        edits.fields = [...new Set(replaced.flatMap(x => x.edits.fields).concat(edits.fields))];
        edits.log = replaced.flatMap(x => x.edits.log).concat(edits.log).slice(-MAX_LOG);
      }
    }
    ops.push({
      opId: kind + ':' + id + ':' + Date.now() + ':' + Math.floor(Math.random() * 1000),
      kind: kind, op: op, entityId: id, payload: payload, edits: edits || null,
      createdAt: nowIso(), tries: 0, nextAttemptAt: 0, lastError: null, state: 'pending'
    });
    var ok = writeOutbox(ops);
    if (ok) emit();
    else setStatus('error', 'Не удалось записать изменения. Освободите место в браузере и повторите.');
    return ok;
  }

  function removeOp(opId) {
    writeOutbox(readOutbox().filter(function (x) { return x.opId !== opId; }));
  }
  function updateOp(opId, patch) {
    var ops = readOutbox().map(function (x) { return x.opId === opId ? Object.assign({}, x, patch) : x; });
    writeOutbox(ops);
  }
  function pendingCount() { return readOutbox().length; }

  // ── Статус сохранения ────────────────────────────────────────────────────────────────────
  function onStatus(fn) { listeners.push(fn); fn(lastStatus); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }
  function setStatus(state, error) {
    lastStatus = { state: state, pending: pendingCount(), at: nowIso(), error: error || null };
    listeners.forEach(function (fn) { try { fn(lastStatus); } catch (e) { } });
  }
  function emit() {
    var pending = pendingCount();
    if (pending === 0) { setStatus(lastStatus.state === 'error' ? 'saved' : (lastStatus.state === 'saving' ? 'saved' : lastStatus.state), null); return; }
    if (!navigator.onLine) { setStatus('offline'); return; }
    if (lastStatus.state !== 'error') setStatus('saving');
    else setStatus('error', lastStatus.error);
  }

  // ── Отправка очереди ─────────────────────────────────────────────────────────────────────
  function remapChecklist(wh, before, after) {
    if (!wh || !wh.checklist) return wh;
    // Старые чек-листы используют номера строк. Переносим отметку только
    // при однозначном совпадении изделия и его количества.
    const key = item => JSON.stringify([item.stockId || '', item.name, item.category, item.catalogVariant || '', item.partnerId || '', item.qty]);
    const oldKeys = before.map(key), newKeys = after.map(key);
    if (JSON.stringify(oldKeys) === JSON.stringify(newKeys)) return wh;
    const checklist = {};
    newKeys.forEach((value, i) => {
      const old = oldKeys.indexOf(value);
      if (old >= 0 && old === oldKeys.lastIndexOf(value) && i === newKeys.lastIndexOf(value) && wh.checklist[old]) checklist[i] = true;
    });
    return Object.assign({}, wh, { checklist });
  }

  function applyOrderEdits(current, entry) {
    const order = {...current};
    const fields = entry.edits.fields;
    for (const key of fields) order[key] = entry.payload[key];
    if (fields.includes('items') || fields.includes('wh')) {
      const checklistItems = fields.includes('wh') ? entry.payload.items : current.items;
      order.wh = remapChecklist(order.wh, checklistItems, order.items);
    }
    if (fields.includes('items') || fields.includes('packaging')) {
      const packaging = entry.edits.packagingChanges
        ? {...current.packaging, ...entry.edits.packagingChanges}
        : order.packaging;
      order.packaging = window.RadarPackaging.normalize(order.items, packaging);
    }
    const signature = x => JSON.stringify([x.at, x.user, x.field, x.label, x.from, x.to]);
    const known = new Set(current.changeLog.map(signature));
    const additions = entry.edits.log.filter(x => !known.has(signature(x)));
    if (additions.length) order.changeLog = current.changeLog.concat(additions).slice(-MAX_LOG);
    return order;
  }

  // Объединяем правки разных полей и дополняем журнал. Проверка версии
  // защищает промежуток между чтением и записью, в том числе при повторе.
  async function sendOrderEdits(db, entry) {
    const id = entry.entityId;
    const latest = await db.from('orders').select('*').eq('id', id).maybeSingle();
    if (latest.error) throw new Error(latest.error.message);
    if (!latest.data) throw new Error('Заказ удалён или недоступен');
    const current = normalizeOrder(latest.data);
    const next = applyOrderEdits(current, entry);
    const row = orderToRow(next);
    const patch = {};
    for (const field of entry.edits.fields) patch[ORDER_COLUMN_MAP[field]] = row[ORDER_COLUMN_MAP[field]];
    if (next.wh !== current.wh || JSON.stringify(next.packaging) !== JSON.stringify(current.packaging)) patch.wh = row.wh;
    if (next.changeLog !== current.changeLog) patch.change_log = next.changeLog;
    const values = filterToExistingColumns('orders', patch);
    if (!Object.keys(values).length) return;
    if ('updated_at' in latest.data) values.updated_at = nowIso();
    let query = db.from('orders').update(values).eq('id', id);
    if ('updated_at' in latest.data) query = latest.data.updated_at == null ?
      query.is('updated_at', null) : query.eq('updated_at', latest.data.updated_at);
    const result = await query.select('id');
    if (result.error) throw new Error(result.error.message);
    if (!result.data?.length) throw new Error('Заказ изменился. Повторяем сохранение.');
  }

  async function sendOp(entry) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен (нет URL или ключа)');

    if (entry.kind === 'order') {
      if (entry.op === 'delete') {
        var del = await s.from('orders').delete().eq('id', entry.entityId).select('id');
        if (del.error) throw new Error(del.error.message);
        return true; // удаление уже удалённой строки — тоже успех (идемпотентно)
      }
      await loadColumns('orders');
      if (entry.edits) return sendOrderEdits(s, entry);
      var row = filterToExistingColumns('orders', orderToRow(entry.payload));
      // Складской допуск: только UPDATE существующей строки (см. saveOrder)
      if (entry.op === 'update') {
        delete row.id;
        var ures = await s.from('orders').update(row).eq('id', entry.entityId).select('id,updated_at');
        if (ures.error) throw new Error(ures.error.message);
        if (!ures.data || !ures.data.length) throw new Error('Supabase не подтвердил запись (заказ удалён или нет прав)');
        return true;
      }
      var res = await s.from('orders').upsert(row, { onConflict: 'id' }).select('id,updated_at');
      if (res.error) {
        // PGRST204 — колонки нет в схеме. Запоминаем и пробуем ещё раз без неё.
        var m = /column "?([a-z_]+)"? of relation|Could not find the '([a-z_]+)' column/i.exec(res.error.message || '');
        var bad = m && (m[1] || m[2]);
        if (bad && columnCache.orders) {
          columnCache.orders.delete(bad);
          var retryRow = filterToExistingColumns('orders', orderToRow(entry.payload));
          var res2 = await s.from('orders').upsert(retryRow, { onConflict: 'id' }).select('id,updated_at');
          if (res2.error) throw new Error(res2.error.message);
          if (!res2.data || !res2.data.length) throw new Error('Supabase не подтвердил запись');
          return true;
        }
        throw new Error(res.error.message);
      }
      // Главная проверка: строка вернулась из базы — значит запись реально применена.
      if (!res.data || !res.data.length) throw new Error('Supabase не подтвердил запись');
      return true;
    }

    if (entry.kind === 'client') {
      if (entry.op === 'delete') {
        var dc = await s.from('clients').delete().eq('id', entry.entityId).select('id');
        if (dc.error) throw new Error(dc.error.message);
        return true;
      }
      await loadColumns('clients');
      var crow = filterToExistingColumns('clients', clientToRow(entry.payload));
      var cres = await s.from('clients').upsert(crow, { onConflict: 'id' }).select('id');
      if (cres.error) throw new Error(cres.error.message);
      if (!cres.data || !cres.data.length) throw new Error('Supabase не подтвердил запись клиента');
      return true;
    }

    throw new Error('Неизвестный тип операции: ' + entry.kind);
  }

  function backoffMs(tries) {
    var base = CFG.autosave.retryBaseMs * Math.pow(2, Math.max(0, tries - 1));
    return Math.min(base, CFG.autosave.retryMaxMs);
  }

  async function flush(opts) {
    opts = opts || {};
    if (flushing) return;
    var ops = readOutbox();
    if (!ops.length) { emit(); return; }
    if (!navigator.onLine) { setStatus('offline'); scheduleFlush(5000); return; }

    flushing = true;
    setStatus('saving');
    var failed = null;
    try {
      const blocked = new Set();
      for (var i = 0; i < ops.length; i++) {
        var entry = ops[i];
        const key = entry.kind + ':' + entry.entityId;
        if (blocked.has(key) || !readOutbox().some(x => x.opId === entry.opId)) continue;
        if (!opts.force && entry.nextAttemptAt && Date.now() < entry.nextAttemptAt) { blocked.add(key); continue; }
        updateOp(entry.opId, { state: 'sending' });
        try {
          await sendOp(entry);
          removeOp(entry.opId);
        } catch (e) {
          var tries = (entry.tries || 0) + 1;
          updateOp(entry.opId, {
            state: 'pending', tries: tries,
            nextAttemptAt: Date.now() + backoffMs(tries),
            lastError: e && e.message ? e.message : String(e)
          });
          blocked.add(key);
          failed = e;
        }
      }
    } finally {
      flushing = false;
    }

    var left = pendingCount();
    if (left === 0) setStatus('saved');
    else if (failed) { setStatus('error', failed.message || String(failed)); scheduleFlush(backoffMs(1)); }
    else scheduleFlush(2000);
  }

  function scheduleFlush(ms) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(function () { flush(); }, ms || 0);
  }

  // ── Публичное API: заказы ────────────────────────────────────────────────────────────────

  /**
   * Сохраняет заказ. Возвращает { id, order, queued:true } СРАЗУ после того,
   * как данные легли в localStorage. Отправка в Supabase идёт следом,
   * её результат приходит подписчикам onStatus.
   */
  function saveOrder(input, opts) {
    opts = opts || {};
    var order = normalizeOrder(input);
    if (!order.id) order.id = makeOrderId();
    if (!order.createdAt) order.createdAt = nowIso();
    if (!order.orderNumber) order.orderNumber = makeOrderNumber(order);
    order.updatedAt = nowIso();

    var prev = opts.previous ? normalizeOrder(opts.previous) : null;
    const fields = prev ? Object.keys(ORDER_COLUMN_MAP).filter(key =>
      !['id','createdAt','updatedAt','changeLog'].includes(key) &&
      JSON.stringify(prev[key]) !== JSON.stringify(order[key])) : [];
    if (prev && fields.includes('items')) order.wh = remapChecklist(order.wh, prev.items, order.items);
    var changes = buildChangeLog(prev, order, opts.user);
    // Явные записи журнала (складские события: собрано, выдано, возврат, комментарий)
    if (Array.isArray(opts.extraLog) && opts.extraLog.length) changes = changes.concat(opts.extraLog);
    if (changes.length) {
      order.changeLog = (prev && prev.changeLog ? prev.changeLog : (order.changeLog || [])).concat(changes).slice(-MAX_LOG);
    }

    // updateOnly — для складского допуска: RLS разрешает ему только UPDATE,
    // а upsert (INSERT … ON CONFLICT) сервер отклонил бы целиком.
    const edits = prev ? {fields, log: changes} : null;
    if (fields.includes('packaging')) {
      edits.packagingChanges = {};
      for (const key of Object.keys({...prev.packaging, ...order.packaging})) {
        if (prev.packaging[key] !== order.packaging[key]) edits.packagingChanges[key] = order.packaging[key] ?? null;
      }
    }
    var stored = enqueue('order', opts.updateOnly ? 'update' : 'upsert', order.id, order, edits);
    if (!stored) {
      return { id: order.id, order: order, queued: false };
    }
    updateOrdersCache(order);
    scheduleFlush(0);
    return { id: order.id, order: order, queued: true };
  }

  function deleteOrder(id) {
    if (!id) return { queued: false };
    if (!enqueue('order', 'delete', id, { id: id })) return { queued: false };
    removeFromOrdersCache(id);
    scheduleFlush(0);
    return { queued: true };
  }

  function saveClient(input) {
    var c = normalizeClient(input);
    if (!c.id) c.id = 'CL' + Date.now() + Math.floor(Math.random() * 900 + 100);
    if (!enqueue('client', 'upsert', c.id, c)) return { id: c.id, client: c, queued: false };
    scheduleFlush(0);
    return { id: c.id, client: c, queued: true };
  }
  function deleteClient(id) {
    if (!id) return { queued: false };
    if (!enqueue('client', 'delete', id, { id: id })) return { queued: false };
    scheduleFlush(0);
    return { queued: true };
  }

  function normalizeClient(c) {
    c = c || {};
    return {
      id: str(c.id),
      name: str(c.name || c.clientName).trim(),
      company: str(c.company || c.companyName).trim(),
      phone: str(c.phone || c.clientPhone).trim(),
      proDiscount: num(c.proDiscount != null ? c.proDiscount : c.pro_discount, 0),
      city: str(c.city).trim() || 'Ростов-на-Дону',
      comment: str(c.comment).trim(),
      totalOrders: num(c.totalOrders != null ? c.totalOrders : c.total_orders, 0),
      totalTurnover: num(c.totalTurnover != null ? c.totalTurnover : c.total_turnover, 0),
      totalRevenue: num(c.totalRevenue != null ? c.totalRevenue : c.total_revenue, 0)
    };
  }
  function clientToRow(c) {
    return {
      id: c.id, name: c.name, company: c.company || null, phone: c.phone || null,
      pro_discount: num(c.proDiscount, 0), city: c.city || null, comment: c.comment || null,
      total_orders: num(c.totalOrders, 0), total_turnover: num(c.totalTurnover, 0),
      total_revenue: num(c.totalRevenue, 0), updated_at: nowIso()
    };
  }

  // ── Кэш для мгновенного старта и работы офлайн ───────────────────────────────────────────
  function readOrdersSnapshot() {
    var value = lsGet(CFG.cache.ordersKey, null);
    // Legacy arrays have no owner. Only a successful server read can establish one.
    if (Array.isArray(value)) return {orders: value, owner: null};
    if (!value || !Array.isArray(value.orders) || value.owner !== CFG.readSession?.()?.username) return null;
    return value;
  }
  function getOrdersCache() {
    var snapshot = readOrdersSnapshot();
    return snapshot ? snapshot.orders.map(normalizeOrder) : [];
  }
  function setOrdersCache(list) {
    var snapshot = readOrdersSnapshot();
    if (snapshot && snapshot.owner) lsSet(CFG.cache.ordersKey, Object.assign({}, snapshot, {orders:list}));
    else {
      var username = CFG.readSession?.()?.username;
      if (!snapshot && username) lsSet(CFG.cache.ordersKey, {owner:username, at:null, orders:list});
      else lsSet(CFG.cache.ordersKey, list);
    }
  }
  function cacheServerOrders(list, username) {
    if (!username) {
      if (!CFG.readSession) setOrdersCache(list);
      return;
    }
    if (CFG.readSession()?.username !== username) return;
    if (!lsSet(CFG.cache.ordersKey, {owner:username, at:Date.now(), orders:list})) {
      window.showToast?.('Не удалось обновить копию заказов на устройстве', 'error');
    }
    window.dispatchEvent(new Event('radar-orders-cache'));
  }
  function updateOrdersCache(order) {
    var list = getOrdersCache();
    var ix = list.findIndex(function (o) { return o.id === order.id; });
    if (ix >= 0) list[ix] = order; else list.push(order);
    setOrdersCache(list);
  }
  function removeFromOrdersCache(id) {
    setOrdersCache(getOrdersCache().filter(function (o) { return o.id !== id; }));
  }

  /**
   * Накладывает ещё не отправленные операции поверх данных с сервера.
   * Без этого свежий заказ, который лежит в очереди, «пропал бы» из списка
   * сразу после перезагрузки — ровно тот симптом, из-за которого всё затевалось.
   */
  function applyPendingOps(orders) {
    var byId = {};
    orders.forEach(function (o) { byId[o.id] = o; });
    readOutbox().forEach(function (entry) {
      if (entry.kind !== 'order') return;
      if (entry.op === 'delete') delete byId[entry.entityId];
      else if (entry.edits && byId[entry.entityId]) byId[entry.entityId] = applyOrderEdits(normalizeOrder(byId[entry.entityId]), entry);
      else byId[entry.entityId] = normalizeOrder(entry.payload);
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  // ── Чтение ───────────────────────────────────────────────────────────────────────────────
  async function fetchAll(table, select, order) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен');
    var out = [];
    var page = 1000;
    for (var from = 0; ; from += page) {
      var q = s.from(table).select(select || '*').range(from, from + page - 1);
      if (order) q = q.order(order.column, { ascending: !!order.ascending });
      var res = await q;
      if (res.error) throw new Error(res.error.message);
      var rows = res.data || [];
      out = out.concat(rows);
      if (rows.length < page) break;
    }
    return out;
  }

  async function loadOrders() {
    var username = CFG.readSession?.()?.username;
    try {
      var rows = await fetchAll('orders', '*', { column: 'start_date', ascending: true });
      if (rows.length && !columnCache.orders) columnCache.orders = new Set(Object.keys(rows[0]));
      var orders = rows.map(normalizeOrder);
      cacheServerOrders(orders, username);
      return { orders: applyPendingOps(orders), fromCache: false };
    } catch (e) {
      console.warn('[store] заказы читаем из локального кэша:', e.message);
      return { orders: applyPendingOps(getOrdersCache()), fromCache: true, error: e.message };
    }
  }

  async function loadClients() {
    try {
      var rows = await fetchAll('clients', '*');
      var clients = rows.map(normalizeClient);
      lsSet(CFG.cache.clientsKey, clients);
      return { clients: clients, fromCache: false };
    } catch (e) {
      return { clients: lsGet(CFG.cache.clientsKey, []) || [], fromCache: true, error: e.message };
    }
  }

  async function loadStock() {
    try {
      var rows = await fetchAll('stock', '*');
      if (rows.length && !columnCache.stock) columnCache.stock = new Set(Object.keys(rows[0]));
      var stock = rows.map(function (s) {
        var partnerId = str(s.partner_id);
        return {
          id: str(s.id), name: str(s.name), category: str(s.category),
          material: str(s.material), documentName: str(s.document_name), catalogVariant: str(s.catalog_variant),
          price: num(s.price, 0), setupRate: num(s.setup_rate, 0),
          branchQuantities: s.branch_quantities || {},
          qty: num(s.qty, 0), unit: str(s.unit) || 'шт',
          ownerType: partnerId ? 'partner' : (str(s.owner_type) || 'own'),
          partnerId: partnerId
        };
      });
      lsSet(CFG.cache.stockKey, stock);
      return { stock: stock, fromCache: false };
    } catch (e) {
      return { stock: lsGet(CFG.cache.stockKey, []) || [], fromCache: true, error: e.message };
    }
  }

  async function loadCategories() {
    try {
      var rows = await fetchAll('categories', '*');
      var cats = rows.map(function (c) { return { id: str(c.id), name: str(c.name), setupRate: num(c.setup_rate, 0) }; });
      lsSet(CFG.cache.categoriesKey, cats);
      return { categories: cats, fromCache: false };
    } catch (e) {
      return { categories: lsGet(CFG.cache.categoriesKey, []) || [], fromCache: true, error: e.message };
    }
  }

  async function loadPricing() {
    try {
      var rows = await fetchAll('pricing_config', '*');
      var cfg = {};
      rows.forEach(function (r) { cfg[str(r.key)] = num(r.value, 0); });
      lsSet(CFG.cache.pricingKey, cfg);
      return { pricing: cfg, fromCache: false };
    } catch (e) {
      return { pricing: lsGet(CFG.cache.pricingKey, {}) || {}, fromCache: true, error: e.message };
    }
  }

  async function saveStockItem(item) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен');
    var partnerId = str(item.partnerId);
    var row = {
      name: str(item.name), category: str(item.category), price: num(item.price, 0),
      setup_rate: num(item.setupRate, 0), unit: str(item.unit) || 'шт',
      owner_type: partnerId ? 'partner' : 'own',
      partner_id: partnerId || null
    };
    if (item.qty !== undefined) row.qty = num(item.qty, 0);
    if (item.branchQuantitiesWrite) row.branch_quantities = item.branchQuantitiesWrite;
    if (item.id) row.id = item.id;
    if (item.material !== undefined) row.material = str(item.material);
    if (item.documentName !== undefined) row.document_name = str(item.documentName);
    // Пока sql/partners-1-system.sql не применён, колонок владельца ещё нет —
    // отбрасываем их, чтобы склад продолжал сохраняться как раньше.
    var columns = await loadColumns('stock');
    if (row.branch_quantities && columns && !columns.has('branch_quantities')) throw new Error('Требуется обновление базы для филиалов');
    if (columns && ((row.material && !columns.has('material')) || (row.document_name && !columns.has('document_name')))) {
      throw new Error('Для материала и названия в PDF требуется обновление каталога в базе.');
    }
    row = filterToExistingColumns('stock', row);
    var query;
    if (item.id) {
      delete row.id;
      query = s.from('stock').update(row).eq('id',item.id);
      if (item.expectedQty !== undefined) query = query.eq('qty',item.expectedQty);
      if (item.expectedBranchQuantities) query = query.eq('branch_quantities',JSON.stringify(item.expectedBranchQuantities));
    } else {
      query = s.from('stock').insert(row);
    }
    var res = await query.select('*');
    if (res.error) throw new Error(res.error.message);
    if (!res.data || !res.data.length) throw new Error('Позиция изменилась или недоступна. Обновите склад и повторите.');
    return res.data[0];
  }
  async function transferStock(item, from, to, quantity) {
    const db = sb();
    if (!db) throw new Error('Supabase не настроен');
    const branches = CFG.warehouse;
    if (from === to || !Object.hasOwn(branches.names,from) || !Object.hasOwn(branches.names,to) ||
        !Number.isFinite(quantity) || quantity <= 0 || quantity > branches.quantity(item,from)) {
      throw new Error('Проверьте филиалы и количество');
    }
    const other = {...item.branchQuantities};
    let primary = Number(item.qty) || 0;
    for (const [key,delta] of [[from,-quantity],[to,quantity]]) {
      if (key === 'rostov') primary += delta;
      else other[key] = branches.quantity(item,key) + delta;
    }
    // Оба остатка меняются одной записью, только если они всё ещё совпадают
    // с показанными при открытии карточки.
    const result = await db.from('stock').update({qty:primary, branch_quantities:other})
      .eq('id',item.id).eq('qty',item.qty).eq('branch_quantities',JSON.stringify(item.branchQuantities || {})).select('id');
    if (result.error) throw new Error(result.error.message);
    if (!result.data?.length) throw new Error('Остаток уже изменился. Обновите склад и повторите.');
    const cached = lsGet(CFG.cache.stockKey, []) || [];
    const index = cached.findIndex(row => row.id === item.id);
    if (index >= 0) {
      cached[index] = {...cached[index], qty:primary, branchQuantities:other};
      lsSet(CFG.cache.stockKey,cached);
    }
  }
  async function deleteStockItem(id) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен');
    var res = await s.from('stock').delete().eq('id', id).select('id');
    if (res.error) throw new Error(res.error.message);
    return true;
  }
  // ── Партнёрские (комиссионные) товары ────────────────────────────────────────────────────
  // Тонкий слой доступа: вся логика распределения прибыли живёт в radar-partners.js,
  // здесь только чтение/запись. Через outbox эти сущности не идут — их правят
  // на рабочем месте, а не в поле, поэтому офлайн-очередь тут была бы лишней сложностью.
  //
  // Если sql/partners-1-system.sql ещё не применён, таблиц нет: чтение отдаёт
  // пустой список и флаг missing, приложение продолжает работать без раздела.
  function partnersMissing(err) {
    var m = String((err && err.message) || err || '').toLowerCase();
    return m.indexOf('does not exist') !== -1 || m.indexOf('schema cache') !== -1 || m.indexOf('not find the table') !== -1;
  }

  function normalizePartner(p) {
    p = p || {};
    var scheme = str(p.settlementScheme || p.settlement_scheme) || 'auto';
    return {
      id: str(p.id),
      name: str(p.name),
      company: str(p.company),
      phone: str(p.phone),
      clientId: str(p.clientId || p.client_id),
      clientName: str(p.clientName || p.client_name),
      serviceFeePct: num(p.serviceFeePct != null ? p.serviceFeePct : p.service_fee_pct, 0),
      partnerSharePct: num(p.partnerSharePct != null ? p.partnerSharePct : p.partner_share_pct, 0),
      settlementScheme: scheme === 'service_fee' || scheme === 'revenue_share' ? scheme : 'auto',
      code: str(p.code),
      color: str(p.color) || '#7C5CFF',
      active: p.active !== false,
      note: str(p.note)
    };
  }

  function partnerToRow(p) {
    return {
      id: str(p.id), name: str(p.name), company: str(p.company) || null, phone: str(p.phone) || null,
      client_id: str(p.clientId) || null, client_name: str(p.clientName) || null,
      service_fee_pct: num(p.serviceFeePct, 0), partner_share_pct: num(p.partnerSharePct, 0),
      settlement_scheme: str(p.settlementScheme) || 'auto',
      code: str(p.code) || null, color: str(p.color) || '#7C5CFF',
      active: p.active !== false, note: str(p.note) || null
    };
  }

  async function partnerRead(table, build, order) {
    var s = sb();
    if (!s) return { rows: [], missing: false, error: 'Supabase не настроен' };
    var q = s.from(table).select('*');
    if (order) q = q.order(order.col, { ascending: order.asc !== false });
    var res = await q;
    if (res.error) return { rows: [], missing: partnersMissing(res.error), error: res.error.message };
    return { rows: (res.data || []).map(build), missing: false };
  }

  async function partnerWrite(table, row) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен');
    var res = await s.from(table).upsert(row, { onConflict: 'id' }).select('*');
    if (res.error) throw new Error(partnersMissing(res.error) ? 'Раздел партнёров не установлен: примените sql/partners-1-system.sql' : res.error.message);
    return (res.data || [])[0];
  }

  async function partnerDelete(table, id) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен');
    var res = await s.from(table).delete().eq('id', str(id));
    if (res.error) throw new Error(res.error.message);
    return true;
  }

  async function loadPartners() {
    var r = await partnerRead('partners', normalizePartner, { col: 'name' });
    return { partners: r.rows, missing: r.missing, error: r.error };
  }

  async function loadPartnerSettlements() {
    var r = await partnerRead('partner_settlements', function (x) {
      var items = x.items;
      if (typeof items === 'string') { try { items = JSON.parse(items); } catch (e) { items = []; } }
      return {
        id: str(x.id), orderId: str(x.order_id), partnerId: str(x.partner_id),
        scheme: str(x.scheme),
        partnerGross: num(x.partner_gross, 0), partnerNet: num(x.partner_net, 0),
        discountPct: num(x.discount_pct, 0),
        serviceFeePct: num(x.service_fee_pct, 0), serviceFeeAmount: num(x.service_fee_amount, 0),
        partnerSharePct: num(x.partner_share_pct, 0),
        partnerIncome: num(x.partner_income, 0), companyIncome: num(x.company_income, 0),
        ownItemsTotal: num(x.own_items_total, 0),
        status: str(x.status) || 'accrued', comment: str(x.comment),
        items: Array.isArray(items) ? items : [],
        calculatedAt: str(x.calculated_at) || null
      };
    });
    return { settlements: r.rows, missing: r.missing, error: r.error };
  }

  async function savePartnerSettlement(x) {
    return partnerWrite('partner_settlements', {
      id: str(x.id), order_id: str(x.orderId), partner_id: str(x.partnerId),
      scheme: str(x.scheme),
      partner_gross: num(x.partnerGross, 0), partner_net: num(x.partnerNet, 0),
      discount_pct: num(x.discountPct, 0),
      service_fee_pct: num(x.serviceFeePct, 0), service_fee_amount: num(x.serviceFeeAmount, 0),
      partner_share_pct: num(x.partnerSharePct, 0),
      partner_income: num(x.partnerIncome, 0), company_income: num(x.companyIncome, 0),
      own_items_total: num(x.ownItemsTotal, 0),
      status: str(x.status) || 'accrued', comment: str(x.comment) || null,
      items: Array.isArray(x.items) ? x.items : [],
      calculated_at: nowIso()
    });
  }

  async function loadPartnerExpenseTypes() {
    var r = await partnerRead('partner_expense_types', function (x) {
      return { id: str(x.id), name: str(x.name), sort: num(x.sort, 100), active: x.active !== false };
    }, { col: 'sort' });
    return { types: r.rows, missing: r.missing, error: r.error };
  }

  async function loadPartnerExpenses() {
    var r = await partnerRead('partner_expenses', function (x) {
      return {
        id: str(x.id), partnerId: str(x.partner_id), orderId: str(x.order_id),
        typeId: str(x.type_id) || 'other', amount: num(x.amount, 0),
        comment: str(x.comment), employee: str(x.employee),
        spentAt: str(x.spent_at).slice(0, 10),
        billableTo: str(x.billable_to) || 'partner'
      };
    }, { col: 'spent_at', asc: false });
    return { expenses: r.rows, missing: r.missing, error: r.error };
  }

  async function savePartnerExpense(x) {
    return partnerWrite('partner_expenses', {
      id: str(x.id), partner_id: str(x.partnerId), order_id: str(x.orderId) || null,
      type_id: str(x.typeId) || 'other', amount: num(x.amount, 0),
      comment: str(x.comment) || null, employee: str(x.employee) || null,
      spent_at: dateOrNull(str(x.spentAt).slice(0, 10)),
      billable_to: str(x.billableTo) || 'partner'
    });
  }

  async function loadPartnerPayouts() {
    var r = await partnerRead('partner_payouts', function (x) {
      return {
        id: str(x.id), partnerId: str(x.partner_id), amount: num(x.amount, 0),
        paidAt: str(x.paid_at).slice(0, 10), method: str(x.method),
        comment: str(x.comment), employee: str(x.employee)
      };
    }, { col: 'paid_at', asc: false });
    return { payouts: r.rows, missing: r.missing, error: r.error };
  }

  async function savePartnerPayout(x) {
    return partnerWrite('partner_payouts', {
      id: str(x.id), partner_id: str(x.partnerId), amount: num(x.amount, 0),
      paid_at: dateOrNull(str(x.paidAt).slice(0, 10)), method: str(x.method) || null,
      comment: str(x.comment) || null, employee: str(x.employee) || null
    });
  }

  async function saveCategory(cat) {
    var s = sb();
    if (!s) throw new Error('Supabase не настроен');
    var row = { id: str(cat.id) || str(cat.name), name: str(cat.name), setup_rate: num(cat.setupRate, 0) };
    var res = await s.from('categories').upsert(row, { onConflict: 'id' }).select('*');
    if (res.error) throw new Error(res.error.message);
    if (!res.data || !res.data.length) throw new Error('Supabase не подтвердил запись категории');
    return res.data[0];
  }

  // ── Возврат данных в Google Sheets, когда синхронизацию снова включат ────────────────────
  /**
   * Выгружает всё, что накопилось в Supabase, обратно в Google Sheets.
   * apiFn — функция вида api(action, data), т.е. существующий мост к Apps Script.
   * Ничего не удаляет: только upsert, поэтому запускать можно сколько угодно раз.
   */
  async function exportToGoogleSheets(apiFn, onProgress) {
    if (typeof apiFn !== 'function') return { success: false, error: 'Нужна функция api(action, data)' };
    var report = { orders: 0, clients: 0, stock: 0, failed: [] };
    var report_ = function (msg) { if (onProgress) try { onProgress(msg); } catch (e) { } };

    var od = await loadOrders();
    var existing = [];
    try {
      var g = await apiFn('getOrders');
      if (g && g.success && Array.isArray(g.orders)) existing = g.orders.map(function (o) { return String(o.id); });
    } catch (e) { }
    var existingSet = new Set(existing);

    for (var i = 0; i < od.orders.length; i++) {
      var o = od.orders[i];
      try {
        var action = existingSet.has(o.id) ? 'updateOrder' : 'addOrder';
        var r = await apiFn(action, { order: o });
        if (r && r.success) report.orders++; else report.failed.push('order:' + o.id);
      } catch (e) { report.failed.push('order:' + o.id); }
      if (i % 25 === 0) report_('Заказы: ' + i + '/' + od.orders.length);
    }

    var cd = await loadClients();
    for (var j = 0; j < cd.clients.length; j++) {
      var c = cd.clients[j];
      try {
        var rc = await apiFn('updateClient', { client: c });
        if (rc && rc.success) report.clients++; else report.failed.push('client:' + c.id);
      } catch (e) { report.failed.push('client:' + c.id); }
    }

    var sd = await loadStock();
    for (var k = 0; k < sd.stock.length; k++) {
      var st = sd.stock[k];
      try {
        var rs = await apiFn('updateStockItem', { item: st });
        if (rs && rs.success) report.stock++; else report.failed.push('stock:' + st.name);
      } catch (e) { report.failed.push('stock:' + st.name); }
    }

    return { success: report.failed.length === 0, report: report };
  }

  /**
   * Переносит из Google Sheets только те заказы, которых нет в Supabase.
   *
   * Нужен при переходе на Supabase как на единственный источник: в таблице
   * накопились заказы, которые фоновое дублирование в своё время не доставило,
   * и без переноса они исчезли бы из приложения.
   *
   * Строго добавление: существующие записи не трогаются, ничего не удаляется.
   */
  async function importMissingOrdersFromGoogle(apiFn) {
    var s = sb();
    if (!s) return { success: false, error: 'Supabase не настроен' };
    if (typeof apiFn !== 'function') return { success: false, error: 'Нужна функция api(action, data)' };

    var res = await apiFn('getOrders');
    if (!res || !res.success || !Array.isArray(res.orders)) {
      return { success: false, error: 'Не удалось прочитать заказы из Google Sheets' };
    }
    var existing = await fetchAll('orders', 'id');
    var have = new Set(existing.map(function (r) { return String(r.id); }));

    var candidates = res.orders.filter(function (o) {
      return o && o.id && !have.has(String(o.id)) && String(o.clientName || o.client_name || '').trim();
    });
    var skippedEmpty = res.orders.filter(function (o) {
      return o && o.id && !have.has(String(o.id)) && !String(o.clientName || o.client_name || '').trim();
    }).map(function (o) { return String(o.id); });

    await loadColumns('orders');
    var imported = [], failed = [];
    for (var i = 0; i < candidates.length; i++) {
      var order = normalizeOrder(candidates[i]);
      try {
        var row = filterToExistingColumns('orders', orderToRow(order));
        var up = await s.from('orders').insert(row).select('id');
        if (up.error) throw new Error(up.error.message);
        imported.push({ id: order.id, client: order.clientName, amount: order.orderAmount, items: order.items.length });
      } catch (e) {
        failed.push({ id: order.id, error: e.message });
      }
    }
    return {
      success: failed.length === 0,
      inSheets: res.orders.length, inSupabase: have.size,
      imported: imported, failed: failed, skippedEmpty: skippedEmpty
    };
  }

  // ── Пользователи и вход ──────────────────────────────────────────────────────────────────
  // Таблица users в Supabase. Пароли хранятся как SHA-256(логин:пароль).
  // Это разграничение АВТОРСТВА (кто что менял), а не защита данных:
  // публичный anon-ключ по-прежнему даёт полный доступ к базе — см. отчёт аудита.
  async function sha256Hex(text) {
    var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  /**
   * Вход.
   *
   * Сначала пробуем защищённый путь: RPC app_login проверяет bcrypt-пароль
   * внутри базы и выдаёт токен сессии. Если функции ещё нет (SQL-миграция
   * безопасности не применена) — работаем по-старому, сверяя SHA-256 в таблице.
   * Так приложение живёт и до, и после закрытия базы.
   */
  async function authLogin(username, password) {
    var s = sb();
    if (!s) return { success: false, reason: 'no-connection', error: 'Supabase не настроен' };

    try {
      var rpc = await s.rpc('app_login', { p_username: username, p_password: password });
      if (!rpc.error && rpc.data) {
        if (rpc.data.error) {
          // Логина нет в защищённой таблице — пробуем прежний путь входа
          if (rpc.data.code === 'not-found') return legacyAuthLogin(username, password);
          return { success: false, reason: 'bad-credentials', error: rpc.data.error };
        }
        setSessionToken(rpc.data.token);
        return {
          success: true, secured: true,
          user: {
            username: rpc.data.username, role: rpc.data.role || 'user',
            perms: rpc.data.perms || null, roleLabel: rpc.data.roleLabel || null
          }
        };
      }
      // Функции нет — база ещё не закрыта, идём прежним путём.
      if (rpc.error && !/does not exist|not find the function|schema cache/i.test(rpc.error.message || '')) {
        return { success: false, reason: 'no-connection', error: rpc.error.message };
      }
    } catch (e) { /* сеть — упадём в путь ниже и вернём no-connection */ }

    return legacyAuthLogin(username, password);
  }

  async function legacyAuthLogin(username, password) {
    var s = sb();
    if (!s) return { success: false, reason: 'no-connection', error: 'Supabase не настроен' };
    try {
      var res = await s.from('users').select('*').eq('username', username).limit(1);
      if (res.error) return { success: false, reason: 'no-connection', error: res.error.message };
      if (!res.data || !res.data.length) {
        var cnt = await s.from('users').select('id', { count: 'exact', head: true });
        return { success: false, reason: (cnt.count || 0) === 0 ? 'no-users' : 'not-found' };
      }
      var row = res.data[0];
      var hash = await sha256Hex(username + ':' + password);
      if (hash !== row.password_hash) return { success: false, reason: 'bad-credentials', error: 'Неверный логин или пароль' };
      return {
        success: true,
        user: {
          username: row.username,
          role: row.role || 'user',
          perms: row.perms && typeof row.perms === 'object' ? row.perms : null,
          roleLabel: row.role_label || null
        }
      };
    } catch (e) {
      return { success: false, reason: 'no-connection', error: e.message };
    }
  }

  /** true, если ответ означает «функции ещё нет» (миграция безопасности не применена). */
  function rpcMissing(err) {
    return !!err && /does not exist|not find the function|schema cache/i.test(err.message || '');
  }

  /**
   * Проверка и продление серверной сессии при запуске.
   * Возвращает:
   *   { alive: true, user }  — токен жив, продлён ещё на 14 дней, user — свежие права;
   *   { alive: false }       — сервер токен не признал (истёк, смена пароля) — нужен вход;
   *   { alive: null }        — неизвестно (офлайн, нет токена, миграция не применена) —
   *                            работаем по сохранённой сессии, никого не выкидываем.
   */
  async function authRefresh() {
    var s = sb();
    if (!s || !getSessionToken()) return { alive: null };
    try {
      var rpc = await s.rpc('app_session_refresh');
      if (rpc.error) return { alive: null };   // сеть или функции ещё нет — не выкидываем
      if (rpc.data && rpc.data.ok) {
        return {
          alive: true,
          user: {
            username: rpc.data.username, role: rpc.data.role || 'user',
            perms: rpc.data.perms || null, roleLabel: rpc.data.roleLabel || null
          }
        };
      }
      if (rpc.data && rpc.data.code === 'no-session') {
        setSessionToken('');
        return { alive: false };
      }
      return { alive: null };
    } catch (e) { return { alive: null }; }
  }

  async function listUsers() {
    var s = sb();
    if (!s) return { error: 'Supabase не настроен', users: [] };
    var rpc = await s.rpc('app_list_users');
    if (!rpc.error) {
      return {
        secured: true,
        users: (rpc.data || []).map(function (u) {
          return {
            id: str(u.id), username: str(u.username), role: str(u.role) || 'user',
            createdAt: str(u.created_at) || null,
            perms: u.perms && typeof u.perms === 'object' ? u.perms : null,
            roleLabel: str(u.role_label) || null
          };
        })
      };
    }
    if (!rpcMissing(rpc.error)) return { error: rpc.error.message, users: [] };
    var res = await s.from('users').select('*').order('username');
    if (res.error) return { error: res.error.message, users: [] };
    return {
      users: (res.data || []).map(function (u) {
        return {
          id: str(u.id), username: str(u.username), role: str(u.role) || 'user',
          createdAt: str(u.created_at) || null,
          perms: u.perms && typeof u.perms === 'object' ? u.perms : null,
          roleLabel: str(u.role_label) || null
        };
      })
    };
  }

  /**
   * Права и роль пользователя. Если колонок perms/role_label ещё нет
   * (SQL-миграция не применена) — говорим об этом прямо, а не молча глотаем.
   */
  async function setUserPerms(username, opts) {
    var s = sb();
    if (!s) return { error: 'Supabase не настроен' };
    var rpc = await s.rpc('app_set_perms', {
      p_username: str(username), p_role: opts.role === 'admin' ? 'admin' : 'user',
      p_perms: opts.perms || null, p_role_label: opts.roleLabel || null
    });
    if (!rpc.error) return rpc.data && rpc.data.error ? { error: rpc.data.error } : { ok: true };
    if (!rpcMissing(rpc.error)) return { error: rpc.error.message };
    var patch = {
      role: opts.role === 'admin' ? 'admin' : 'user',
      perms: opts.perms || null,
      role_label: opts.roleLabel || null
    };
    var res = await s.from('users').update(patch).eq('username', str(username)).select('id');
    if (res.error) {
      if (/perms|role_label/i.test(res.error.message)) {
        return { error: 'Примените sql/migration-2026-07-users-perms.sql в Supabase — колонок прав ещё нет' };
      }
      return { error: res.error.message };
    }
    if (!res.data || !res.data.length) return { error: 'Пользователь не найден' };
    return { ok: true };
  }

  async function saveUser(input) {
    var s = sb();
    if (!s) return { error: 'Supabase не настроен' };
    var username = str(input.username).trim();
    if (!username) return { error: 'Пустой логин' };
    var rpc = await s.rpc('app_create_user', {
      p_username: username, p_password: str(input.password),
      p_role: input.role === 'admin' ? 'admin' : 'user',
      p_perms: input.perms || null, p_role_label: input.roleLabel || null
    });
    if (!rpc.error) return rpc.data && rpc.data.error ? { error: rpc.data.error } : { ok: true, secured: true };
    if (!rpcMissing(rpc.error)) return { error: rpc.error.message };
    var row = {
      username: username,
      password_hash: await sha256Hex(username + ':' + str(input.password)),
      role: input.role === 'admin' ? 'admin' : 'user'
    };
    if (input.perms !== undefined) row.perms = input.perms;
    if (input.roleLabel !== undefined) row.role_label = input.roleLabel;
    var res = await s.from('users').upsert(row, { onConflict: 'username' }).select('id');
    if (res.error && /perms|role_label/i.test(res.error.message)) {
      // Миграция прав ещё не применена — создаём без допусков, но предупреждаем.
      delete row.perms; delete row.role_label;
      res = await s.from('users').upsert(row, { onConflict: 'username' }).select('id');
      if (!res.error && res.data && res.data.length) {
        return { id: res.data[0].id, warning: 'Пользователь создан, но допуски не сохранены: примените sql/migration-2026-07-users-perms.sql' };
      }
    }
    if (res.error) return { error: res.error.message };
    if (!res.data || !res.data.length) return { error: 'Supabase не подтвердил запись' };
    return { id: res.data[0].id };
  }

  async function setUserPassword(username, password) {
    var s = sb();
    if (!s) return { error: 'Supabase не настроен' };
    var rpc = await s.rpc('app_set_password', { p_username: str(username), p_password: str(password) });
    if (!rpc.error) return rpc.data && rpc.data.error ? { error: rpc.data.error } : { ok: true };
    if (!rpcMissing(rpc.error)) return { error: rpc.error.message };
    var hash = await sha256Hex(str(username) + ':' + str(password));
    var res = await s.from('users').update({ password_hash: hash }).eq('username', str(username)).select('id');
    if (res.error) return { error: res.error.message };
    if (!res.data || !res.data.length) return { error: 'Пользователь не найден' };
    return { ok: true };
  }

  async function deleteUser(id, username) {
    var s = sb();
    if (!s) return { error: 'Supabase не настроен' };
    if (username) {
      var rpc = await s.rpc('app_delete_user', { p_username: str(username) });
      if (!rpc.error) return rpc.data && rpc.data.error ? { error: rpc.data.error } : { ok: true };
      if (!rpcMissing(rpc.error)) return { error: rpc.error.message };
    }
    var res = await s.from('users').delete().eq('id', str(id)).select('id');
    if (res.error) return { error: res.error.message };
    return { ok: true };
  }

  /**
   * Зеркалирование аккаунта после успешного входа через Google Apps Script:
   * со второго раза этот же логин работает напрямую через Supabase,
   * и историю изменений он подписывает так же.
   */
  async function mirrorUser(username, password, role) {
    try { await saveUser({ username: username, password: password, role: role }); } catch (e) { }
  }

  // ── Автозапуск очереди ───────────────────────────────────────────────────────────────────
  window.addEventListener('online', function () { setStatus('saving'); flush({ force: true }); });
  window.addEventListener('offline', function () { setStatus('offline'); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && pendingCount()) flush({ force: true });
  });
  window.addEventListener('pageshow', function () { if (pendingCount()) flush({ force: true }); });

  // Последний рубеж: пользователь закрывает вкладку с неотправленными изменениями.
  window.addEventListener('beforeunload', function (e) {
    if (!pendingCount()) return;
    e.preventDefault();
    e.returnValue = 'Есть изменения, которые ещё не отправлены на сервер.';
    return e.returnValue;
  });

  window.RadarStore = {
    // инфраструктура
    sb: sb, resetClient: resetClient, loadColumns: loadColumns,
    // модель
    normalizeOrder: normalizeOrder, normalizeClient: normalizeClient,
    makeOrderId: makeOrderId, makeOrderNumber: makeOrderNumber,
    buildChangeLog: buildChangeLog, orderToRow: orderToRow,
    // запись
    saveOrder: saveOrder, deleteOrder: deleteOrder,
    saveClient: saveClient, deleteClient: deleteClient,
    transferStock: transferStock, saveStockItem: saveStockItem, deleteStockItem: deleteStockItem, saveCategory: saveCategory,
    // партнёрские товары и взаиморасчёты
    normalizePartner: normalizePartner,
    loadPartners: loadPartners,
    savePartner: function (p) { return partnerWrite('partners', partnerToRow(p)); },
    deletePartner: function (id) { return partnerDelete('partners', id); },
    loadPartnerSettlements: loadPartnerSettlements, savePartnerSettlement: savePartnerSettlement,
    deletePartnerSettlement: function (id) { return partnerDelete('partner_settlements', id); },
    loadPartnerExpenseTypes: loadPartnerExpenseTypes,
    loadPartnerExpenses: loadPartnerExpenses, savePartnerExpense: savePartnerExpense,
    deletePartnerExpense: function (id) { return partnerDelete('partner_expenses', id); },
    loadPartnerPayouts: loadPartnerPayouts, savePartnerPayout: savePartnerPayout,
    deletePartnerPayout: function (id) { return partnerDelete('partner_payouts', id); },
    // чтение
    loadOrders: loadOrders, loadClients: loadClients, loadStock: loadStock,
    loadCategories: loadCategories, loadPricing: loadPricing,
    cacheServerOrders: cacheServerOrders, getOrdersCache: getOrdersCache, applyPendingOps: applyPendingOps,
    // очередь
    flush: flush, pendingCount: pendingCount, readOutbox: readOutbox,
    onStatus: onStatus, getStatus: function () { return lastStatus; },
    clearOutbox: function () { writeOutbox([]); emit(); },
    // пользователи и вход
    authLogin: authLogin, authRefresh: authRefresh, listUsers: listUsers, saveUser: saveUser,
    getSessionToken: getSessionToken, setSessionToken: setSessionToken,
    authLogout: async function () {
      var s = sb();
      if (s && getSessionToken()) { try { await s.rpc('app_logout'); } catch (e) { } }
      setSessionToken('');
    },
    // Есть ли колонка у таблицы заказов (null — нет связи, неизвестно).
    // Доска склада так проверяет, применена ли миграция security-5.
    hasOrdersColumn: async function (col) {
      var known = await loadColumns('orders');
      return known ? known.has(col) : null;
    },
    // Уведомления: тонкая обвязка над RPC (вся логика — в базе,
    // см. sql/notifications-1-system.sql)
    notifRpc: async function (fn, args) {
      var s = sb();
      if (!s) return { error: 'Supabase не настроен' };
      try {
        var r = await s.rpc(fn, args || {});
        if (r.error) return { error: r.error.message, missing: rpcMissing(r.error) };
        return r.data || {};
      } catch (e) { return { error: e && e.message || String(e) }; }
    },
    isSecured: async function () {
      var s = sb();
      if (!s) return false;
      var r = await s.rpc('app_can', { area: 'orders', need: 'view' });
      return !r.error;
    },
    setUserPassword: setUserPassword, deleteUser: deleteUser, mirrorUser: mirrorUser,
    setUserPerms: setUserPerms,
    // обмен с Google Sheets
    exportToGoogleSheets: exportToGoogleSheets,
    importMissingOrdersFromGoogle: importMissingOrdersFromGoogle
  };
})();
