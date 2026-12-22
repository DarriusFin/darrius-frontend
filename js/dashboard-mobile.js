// Mobile presentation only. All market requests and access checks stay on the original controls.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const compact = matchMedia('(max-width: 760px), (max-width: 960px) and (pointer: coarse)');
  const menu = $('phoneMenu'), search = $('phoneSearch'), query = $('phoneQuery');
  const find = $('phoneFind'), expand = $('phoneFocus'), controls = $('chartTop');
  const rail = Array.from(document.querySelectorAll('.toolRailBtn[data-tool]'));
  const frames = Array.from(document.querySelectorAll('#tfQuick .tfBtn'));
  const zh = () => document.documentElement.lang.startsWith('zh');
  const t = (cn, en) => zh() ? cn : en;
  const locked = () => $('symbol').disabled || $('loadBtn').disabled || $('tf').disabled;
  const focused = () => document.body.classList.contains('chartFocus');
  function label(el, value) {
    el.setAttribute('aria-label', value);
    el.title = value;
  }
  function showLinks(open) {
    menu.setAttribute('aria-expanded', String(open));
    $('dashboardLinks').classList.toggle('linksOpen', open);
  }
  function endSearch(restore = true) {
    if (search.hidden) return;
    search.hidden = true;
    find.setAttribute('aria-expanded', 'false');
    controls.classList.remove('searching');
    if (restore) find.focus({preventScroll:true});
  }
  let previousY = 0;
  function focusChart(enable) {
    if (enable === focused()) return;
    if (enable) previousY = window.scrollY;
    endSearch(false);
    showLinks(false);
    document.body.classList.toggle('chartFocus', enable);
    expand.setAttribute('aria-pressed', String(enable));
    label(expand, enable ? t('退出全屏','Exit chart view') : t('全屏看图','Expand chart'));
    if (!enable) {
      window.scrollTo(0, previousY);
      if (compact.matches) expand.focus({preventScroll:true});
    }
  }
  function openAccount() {
    focusChart(false);
    endSearch(false);
    const tab = rail.find(b => b.dataset.tool === 'account');
    tab.click();
    tab.focus({preventScroll:true});
    $('toolDock').scrollIntoView({block:'start'});
  }
  function reflectPermissions() {
    const blocked = locked();
    $('phoneUnlock').hidden = !blocked;
    if (blocked) endSearch(false);
    label(find, blocked ? t('前往账户查看股票切换权限','View symbol access in Account') : t('切换股票','Change symbol'));
  }
  function updatePrice(snapshot) {
    const change = $('phoneChange');
    const bars = snapshot?.bars;
    const prev = Number(bars?.at(-2)?.close), last = Number(bars?.at(-1)?.close);
    const valid = prev > 0 && last > 0 && Number.isFinite(prev) && Number.isFinite(last);
    const percent = valid ? ((last / prev - 1) * 100).toFixed(2) : '';
    change.textContent = valid ? (Number(percent) > 0 ? '+' : '') + percent + '%' : '';
    change.dataset.direction = Number(percent) > 0 ? 'up' : Number(percent) < 0 ? 'down' : 'flat';
    if (valid) {
      label(change, t('相对上一根 K 线收盘价 ', 'Change from previous bar close ') + change.textContent);
      const period = document.createElement('small');
      period.textContent = frames.find(b => b.dataset.tf === snapshot.tf)?.textContent || '';
      change.appendChild(period);
    }
    else { change.removeAttribute('title'); change.removeAttribute('aria-label'); }
  }
  function reflectSelection() {
    for (const b of [...frames, ...rail]) {
      b.setAttribute('aria-pressed', String(b.classList.contains(b.dataset.tf ? 'active' : 'is-active')));
    }
  }
  function localize() {
    label(menu, t('更多选项','More options'));
    label(query, t('股票代码','Stock symbol'));
    label(expand, focused() ? t('退出全屏','Exit chart view') : t('全屏看图','Expand chart'));
    $('phoneCancel').textContent = t('取消','Cancel');
    $('phoneGo').textContent = t('查看','Load');
    $('phoneUnlock').textContent = t('账户','Account');
    label($('symbol'), t('股票代码','Stock symbol'));
    label($('tf'), t('时间周期','Timeframe'));
    const names = {signals:t('信号','Signals'), pulse:t('市场情绪','Pulse'), rank:t('排行','Rankings'), controls:t('图表设置','Chart'), account:t('账户','Account')};
    rail.forEach(b => b.querySelector('.phoneOnly').textContent = names[b.dataset.tool]);
    reflectPermissions();
    reflectSelection();
    updatePrice(window.DarriusChart?.getSnapshot());
  }
  $('dashboardLinks').addEventListener('click', () => showLinks(false));
  menu.addEventListener('click', () => showLinks(menu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', e => { if (!menu.contains(e.target) && !$('dashboardLinks').contains(e.target)) showLinks(false); },true);
  document.addEventListener('focusin', e => {
    if (!menu.contains(e.target) && !$('dashboardLinks').contains(e.target)) showLinks(false);
  });
  document.addEventListener('keydown', e => {
    if (!compact.matches || e.key !== 'Escape') return;
    if (menu.getAttribute('aria-expanded') === 'true') { showLinks(false); menu.focus(); }
    else if (!search.hidden) endSearch();
    else if (focused()) focusChart(false);
  });
  expand.addEventListener('click', () => focusChart(!focused()));
  $('phoneUnlock').addEventListener('click', openAccount);
  find.addEventListener('click', () => {
    if (locked()) return openAccount();
    query.value = $('symbol').value;
    search.hidden = false;
    controls.classList.add('searching');
    find.setAttribute('aria-expanded','true');
    query.focus();
    query.select();
  });
  $('phoneCancel').addEventListener('click', () => endSearch());
  search.addEventListener('submit', e => {
    e.preventDefault();
    if (!compact.matches || locked()) return;
    const symbol = query.value.trim().toUpperCase();
    if (!symbol) { query.focus(); return; }
    $('symbol').value = symbol;
    endSearch();
    $('loadBtn').click();
  });
  const accessObserver = new MutationObserver(reflectPermissions);
  for (const id of ['symbol','tf','loadBtn']) accessObserver.observe($(id),{attributes:true,attributeFilter:['disabled']});
  const selections = new MutationObserver(reflectSelection);
  for (const b of [...frames,...rail]) selections.observe(b,{attributes:true,attributeFilter:['class']});
  rail.forEach(b => {
    const text = document.createElement('span');
    text.className = 'phoneOnly';
    text.setAttribute('aria-hidden','true');
    b.appendChild(text);
    b.addEventListener('click', () => {
      if (!compact.matches) return;
      requestAnimationFrame(() => {
        if ($('toolDock').getBoundingClientRect().top > innerHeight * .52)
          $('toolDock').scrollIntoView({block:'start'});
      });
    });
  });
  $('loadBtn').addEventListener('click', () => {
    if (compact.matches && !focused() && $('chartPanel').getBoundingClientRect().top < 0)
      $('chartPanel').scrollIntoView({block:'start'});
  });
  compact.addEventListener('change', () => {
    endSearch(false);
    focusChart(false);
    showLinks(false);
  });
  document.addEventListener('darrius:language-changed',localize);
  window.addEventListener('darrius:chartUpdated',e => updatePrice(e.detail));
  localize();
})();
