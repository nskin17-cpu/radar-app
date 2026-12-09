// Виды возвратной упаковки определяет состав заказа, количество указывает менеджер.
(function () {
  'use strict';

  const boxes = {key:'boxes', label:'Транспортировочные коробки'};
  const bags = {key:'chairBags', label:'Транспортировочные сумки для стульев'};
  const covers = {key:'chairCovers', label:'Транспортировочные чехлы для стульев'};
  const backs = {key:'lorenBackCovers', label:'Транспортировочные чехлы на спинки «Лорен»'};
  const boxed = /(?:^| )(?:бокал|фужер|тарелк|тарелок|прибор|вилк|ложк|нож(?:и|ей|а)?(?: |$)|канделябр|светильник)/;
  const chair = /^(?:стул(?:а|ов)?|стулья|стульев|лорен|леон|непал|модерн)(?: |$)/;
  const loren = /(?:^| )лорен(?: |$)/;
  const accessory = /^(?:чехл|чехол|сумк|коробк|упаковк|подушк|сидушк|спинк|основ[аы])/;
  function words(value) {
    return String(value || '').toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9]+/g,' ').trim();
  }

  function fields(items) {
    let hasBoxes = false, hasChairs = false, hasLoren = false;
    for (const item of items || []) {
      if (!item || !(Number(item.qty) > 0)) continue;
      const name = words(item.name);
      const documentName = words(item.documentName);
      const category = words(item.category);
      if ([category, name, documentName].some(value => accessory.test(value))) continue;
      const description = [category, name, documentName].join(' ');
      if (boxed.test(description)) hasBoxes = true;
      if (chair.test(name) || chair.test(documentName) || chair.test(category) || category === 'деревянные стулья') {
        hasChairs = true;
        if (loren.test(description)) hasLoren = true;
      }
    }
    return [...(hasBoxes ? [boxes] : []), ...(hasChairs ? [bags, covers] : []), ...(hasLoren ? [backs] : [])];
  }

  function quantity(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
    const qty = Number(value);
    return Number.isSafeInteger(qty) && qty >= 0 ? qty : null;
  }

  function actRows(items, packaging) {
    return fields(items).map(field => ({...field, qty:quantity(packaging?.[field.key])}));
  }

  function rows(items, packaging) {
    return actRows(items, packaging).filter(row => row.qty > 0);
  }

  function normalize(items, packaging) {
    return Object.fromEntries(actRows(items, packaging).filter(row => row.qty !== null).map(({key, qty}) => [key, qty]));
  }

  window.RadarPackaging = {fields, rows, actRows, normalize};
})();
