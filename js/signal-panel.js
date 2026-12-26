// Display the signal states and filter results supplied by the server.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const t = (zh,en) => document.documentElement.lang.startsWith('zh') ? zh : en;
  const pane = $('signalView'), rows = $('signalRows'), filter = $('signalFilter');
  if (!pane || !rows || !filter) return;
  // An older cached dashboard has the scope label next to the toggle.
  if (!$('signalAll')) {
    const all = document.createElement('button');
    all.id='signalAll'; all.type='button';
    $('signalToggle').append($('signalScope'));
    $('signalStrip').prepend(all);
  }
  const modes = {
    all:['全部信号','All signals'], both:['同向且 ≤ 2 ATR','Follow + ≤ 2 ATR'],
    group:['合并预警','Group alerts'],
    confirmed:['仅看确认','Confirmed'], move:['同向延续','Follow-through'],
    atr:['低偏离 ≤ 2 ATR','Within 2 ATR'],
    active:['进行中','Open signals'], ended:['已结束','Ended'],
    B:['看多确认 B','Bullish B'], S:['看空确认 S','Bearish S'],
    eB:['看多预警 eB','Bullish eB'], eS:['看空预警 eS','Bearish eS']
  };
  let mode='all', current=null, selected=null, historyOpen=false;
  let binding=null, expiryTimer=null;
  const rail=document.querySelector('[data-tool="signals"]');
  const toggle=$('signalToggle');
  const icon=toggle.querySelector('path');
  const funnel=icon?.getAttribute('d');
  const lock='M3 7h10v7H3z M5 7V5a3 3 0 0 1 6 0v2 M8 10v1';
  const expanded=new Set();
  const isOpen=e=>e.filters.includes('active');
  const number=n=>Number.isFinite(n)?n.toFixed(Math.abs(n)<1?4:2):'—';
  const stamp=i=>window.DarriusChart.formatDisplayTime(current.snap.bars[i].time);
  const short=i=>stamp(i).slice(0,4)===stamp(current.snap.bars.length-1).slice(0,4)?stamp(i).slice(5):stamp(i);
  const node=(tag,cls,text)=>{
    const el=document.createElement(tag);
    if(cls) el.className=cls;
    if(text!=null) el.textContent=text;
    return el;
  };
  function btn(cls,text,fn){
    const b=node('button',cls,text); b.type='button'; b.addEventListener('click',fn);return b;
  }
  const states={
    forming:['形成中','Forming'],
    pending:['等待确认','Pending'],confirmed:['已确认','Confirmed'],missed:['未确认','Not confirmed'],
    superseded:['已转向','Reversed'],live:['跟踪中','Tracking'],watch:['观察中','Watch'],
    ended:['已结束','Ended'],opposite:['反向结束','Reversed'],reset:['恢复跟踪','Tracking']
  };
  const matches=e=>mode==='all'||mode==='group'||e.filters.includes(mode);
  function reason(e){
    const day=short(e.changed);
    if(e.against && ['live','watch','reset'].includes(e.state)){
      const relation=e.bull?t('低于','below'):t('高于','above');
      return t('最近收盘价'+relation+'确认价，走势与信号相反。'+
          (e.state==='watch'?'等待下一次收盘。':'仍在跟踪。'),
        'The latest close was '+relation+' the confirmation price, against the signal. '+
          (e.state==='watch'?'Awaiting the next close.':'Tracking continues.'));
    }
    switch(e.state){
      case 'forming':return t('本根 K 线尚未定稿，信号可能改变或消失。','This bar is still updating. The signal may change or disappear.');
      case 'live':return t('截至最近一次收盘，信号跟踪仍在持续。','Tracking was ongoing at the latest close.');
      case 'watch':return t(day+' 收盘时走势减弱，等待下一次收盘。',day+' · The move weakened. Awaiting the next close.');
      case 'reset':return t(day+' 收盘后解除观察，继续跟踪。',day+' · The watch ended at the close. Tracking continues.');
      case 'ended':return t(day+' 收盘时，价格走势不再支持原方向，信号结束。',day+' · The signal ended because closing prices no longer supported the move.');
      case 'superseded':case 'opposite':return t(day+' 出现反向预警，原信号结束。',day+' · An opposite alert ended the earlier signal.');
      case 'confirmed':return t(day+' 预警已确认为'+(e.bull?'看多信号 B。':'看空信号 S。'),day+' · The alert was confirmed as a '+(e.bull?'bullish signal (B).':'bearish signal (S).'));
      case 'missed':return t(day+' 预警结束，未形成确认信号。',day+' · This alert ended without confirmation.');
      default:return t('预警已出现，等待收盘确认。','An alert has appeared. Confirmation is pending.');
    }
  }
  function badge(e){return node('span','sgBadge '+(e.bull?'sgBuy':'sgSell')+(e.early?' sgEarly':''),e.side)}
  function title(e){
    if(e.early)return e.bull?t('看多预警','Bullish alert'):t('看空预警','Bearish alert');
    if(e.state==='forming')return e.bull?t('看多信号','Bullish setup'):t('看空信号','Bearish setup');
    return e.bull?t('看多确认','Bullish signal'):t('看空确认','Bearish signal');
  }
  const guide=node('dialog','sgGuide');
  guide.setAttribute('aria-labelledby','sgGuideTitle');
  document.body.append(guide);
  function expiresAt(){
    const value=window.__ENTITLEMENT__?.current_period_end;
    if(value==null)return Infinity;
    // The subscription API also returns UTC timestamps without a zone.
    return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(value)?value:value+'Z');
  }
  function allowed(){
    return window.hasMarketAccess?.()===true && Date.now()<expiresAt();
  }
  function openTool(button){
    if(document.body.classList.contains('chartFocus'))$('phoneFocus')?.click();
    button.click();
    if(matchMedia('(max-width:1180px)').matches)$('toolDock').scrollIntoView({block:'start'});
  }
  function resetSelection(){
    mode='all';selected=null;historyOpen=false;expanded.clear();
    if(guide.open)guide.close();
    guide.replaceChildren();
  }
  function showLocked(){
    const label=t('订阅或试用期间，可筛选信号、查看解读和历史记录。',
      'Signal filters, details and history require an active subscription or trial.');
    const top=node('div','sgBar'),body=node('div','sgContent');
    top.append(node('strong','',t('信号工具','Signal tools')));
    const signedIn=!!window.__AUTH_USER_ID__;
    const unverified=signedIn && window.__ENTITLEMENT__?.user_id!==window.__AUTH_USER_ID__;
    const action=unverified?t('查看账户','View account'):
      signedIn?t('查看订阅方案','View plans'):t('登录或订阅','Sign in or subscribe');
    body.append(node('div','sgFact',label),
      btn('sgAccess',action,
        ()=>openTool(document.querySelector('[data-tool="account"]'))));
    $('signalSummary').replaceChildren(top,body);
    $('signalHistory').hidden=true;
    $('signalTitle').textContent='';
    filter.disabled=true;
    filter.replaceChildren();
    rows.replaceChildren();
    $('signalAll').setAttribute('aria-pressed','true');
    $('signalScope').textContent=t('筛选','Filter');
    toggle.setAttribute('aria-pressed','false');
    toggle.setAttribute('data-locked','');
    toggle.title=label;
    toggle.setAttribute('aria-label',t('筛选，需订阅或试用','Filter, subscription or trial required'));
    rail.title=t('信号解读，需订阅或试用','Signal details, subscription or trial required');
    rail.setAttribute('aria-label',rail.title);
    icon?.setAttribute('d',lock);
    $('signalStrip').hidden=!binding;
  }
  function enableTools(keepOptions){
    toggle.removeAttribute('data-locked');
    toggle.removeAttribute('aria-label');
    if(funnel)icon.setAttribute('d',funnel);
    rail.title=t('信号解读与筛选','Signal details and filters');
    rail.setAttribute('aria-label',rail.title);
    $('signalHistory').hidden=false;
    filter.disabled=false;
    filter.setAttribute('aria-label',t('筛选图表与记录','Filter chart and history'));
    if(!keepOptions)filter.replaceChildren(...Object.entries(modes).map(([key,label])=>new Option(t(...label),key)));
    filter.value=mode;
  }
  function waitForTools(){
    // A demo snapshot has raw markers only. Never reconstruct member data from it.
    current=null;
    resetSelection();
    rows.replaceChildren();
    $('signalHistory').hidden=true;
    filter.disabled=true;
    filter.replaceChildren();
    $('signalAll').setAttribute('aria-pressed','true');
    toggle.setAttribute('aria-pressed','false');
    toggle.title=t('等待信号数据','Waiting for signal data');
    $('signalScope').textContent=t('筛选','Filter');
    const body=node('div','sgContent');
    body.append(node('div','sgFact',t('正在等待信号数据。','Waiting for signal data.')),
      btn('sgAccess',t('重新加载','Reload'),()=>window.ChartCore?.load()));
    $('signalSummary').replaceChildren(body);
  }
  function showGuide(){
    if(!allowed())return reconcileAccess();
    const heading=node('h2','',t('如何阅读信号','Reading signals'));
    heading.id='sgGuideTitle';
    guide.replaceChildren(heading);
    for(const [key,description] of [
      [t('形成中','Forming'),t('图表和列表同步显示盘中标记。收盘数据更新前，标记可能消失，也不会结束原来的信号。','Intrabar markers appear on the chart and in the list. They can disappear and do not end earlier signals until closing data is available.')],
      [t('预警','Alerts'),t('eB 表示看多预警，eS 表示看空预警。预警出现后，走势还需要进一步确认。','eB is a bullish alert. eS is a bearish alert. Both await confirmation.')],
      [t('确认','Confirmation'),t('B 表示看多确认，S 表示看空确认。部分预警会在确认前结束。跟踪期间，若最近收盘价低于看多确认价或高于看空确认价，解读会提示走势相反。原标记保持不变。','B confirms a bullish signal and S a bearish one. Some alerts end without confirmation. While tracking, a close below a B price or above an S price is flagged in the details. The original marker stays in place.')],
      [t('观察与结束','Watch and end states'),t('走势减弱时，信号进入观察。如果走势恢复，信号会继续。如果收盘走势不再支持原方向，或出现反向预警，信号就会结束。「已结束」只说明信号已停止跟踪，不评价当时的判断对错。','A weakening move puts a signal on watch. It can resume if the move recovers. The signal ends when closing prices no longer support it or an opposite alert appears. “Ended” describes when tracking stopped, regardless of the outcome.')],
      [t('可选筛选','Optional filter'),t('点击图表上方的「筛选」，只显示价格同向延续且偏离不超过 2 ATR 的确认信号。ATR 衡量价格波动幅度。点击「全部信号」可恢复原图。','Select Filter to see confirmed signals with follow-through and a gap of up to 2 ATR. ATR measures price volatility. Select All signals to restore every marker.')],
      [t('图表与历史','Chart and history'),t('默认显示图表上的全部信号。解读以已收盘的 K 线为准，已结束的记录收在「历史信号」中。展开或收起历史不影响图表。合并模式可将相隔不超过 5 根的反向预警归组。信号不代表未来涨跌概率。','The chart starts with all signals. Details use closed bars. Opening or closing history leaves the chart unchanged. Group mode combines opposing alerts up to five bars apart. Signals are not forecast probabilities.')]
    ])guide.append(node('strong','',key),node('p','',description));
    guide.append(btn('',t('关闭','Close'),()=>guide.close()));
    guide.showModal();
  }
  function explain(e,hasHistory=false){
    const parent=$('signalSummary'),{snap,last,forming}=current;
    const top=node('div','sgBar');
    top.append(node('strong','',t('信号解读','Signal details')),btn('sgHelp',t('规则','Rules'),showGuide),node('span','sgDim',snap.symbol+' · '+snap.tf));
    parent.replaceChildren(top);
    const body=node('div','sgContent');parent.append(body);
    if(e){
      const head=node('div','sgHead');
      head.append(badge(e),node('b','',title(e)),node('span','sgState',t(...states[e.state])));
      const when=btn('sgLocate',stamp(e.i)+'  ·  '+t('定位图表','Show on chart')+' ↗',()=>current.locate(e.i));
      const nums=e.state==='forming'?t('当前价 ','Current price ')+number(e.c):
        e.early?t('预警收盘 ','Alert close ')+number(e.c):
        e.from==null?t('确认收盘 ','Confirmation close ')+number(e.c):
        t('预警 → 确认  ','Alert → confirmation  ')+number(e.from)+' → '+number(e.c);
      body.append(head,when,node('div','sgNums',nums),node('div','sgWhy',reason(e)));
      if(e.from!=null && (e.bull?e.c<e.from:e.c>e.from)){
        body.append(node('div','sgDim',e.bull?t('确认价低于预警价。','Confirmation was below the alert price.'):t('确认价高于预警价。','Confirmation was above the alert price.')));
      }
      const newest=current.events.find(item=>isOpen(item)&&matches(item));
      if(newest && newest.time!==e.time){
        body.append(btn('sgLocate',t('最新 ','Latest ')+newest.side+' · '+t(...states[newest.state])+' ↗',()=>{
          selected=newest.time;render(true,false);
        }));
      }
    }else{
      const latest=current.events[0],unfiltered=mode==='all'||mode==='group';
      let message;
      if(forming && (unfiltered || !latest)){
        message=t('新信号已出现，等待本根 K 线收盘后解读。','A new signal has appeared. Details will be available when this bar closes.');
      }else if(!latest){
        message=t('这段行情中尚未出现信号。','No signals have appeared in this chart range yet.');
      }else if(unfiltered || (mode==='active' && !forming)){
        const day=short(latest.changed);
        message=latest.state==='missed'
          ?t('上次预警于 '+day+' 结束，未获确认。此后还没有新信号。','The last alert ended on '+day+' without confirmation. No new signal has appeared since.')
          :t('上一条信号于 '+day+' 结束。此后还没有新信号。','The last signal ended on '+day+'. No new signal has appeared since.');
      }else{
        message=hasHistory?t('本次筛选只匹配到历史信号。','Only past signals match this filter.'):
          t('这段行情中有信号，但都不符合当前筛选条件。','Signals appeared in this chart range, but none match this filter.');
      }
      body.append(node('div','sgFact',message));
      if(hasHistory)body.append(node('div','sgDim',t('展开「历史信号」可查看当时的解读和结束原因。','Expand Signal history to review past signals and why they ended.')));
      else if(latest)body.append(btn('sgLocate',t('查看全部信号','Show all signals'),()=>change('all')));
    }
    if(forming && !current.tools.preview){
      if(e || (current.events.length && mode!=='all' && mode!=='group'))body.append(node('div','sgDim',t('最新信号待收盘后解读。','The latest signal is pending the bar close.')));
    }
    else if(e?.state!=='forming' && last>=0 && last<snap.bars.length-1)body.append(node('div','sgDim',t('解读截至 ','Based on bars through ')+stamp(last)));
  }
  function render(reset=false,redraw=true){
    if(!allowed())return reconcileAccess();
    if(!current)return;
    const previous=reset?0:rows.scrollTop;
    const groups=new Map(),list=[];
    for(const e of current.events.filter(matches)){
      if(mode==='group' && e.early){
        if(groups.has(e.group)){groups.get(e.group).push(e);continue}
        const bucket=[e];groups.set(e.group,bucket);list.push(bucket);
      }else list.push([e]);
    }
    // The disclosure controls only the list. Never drop chart markers when it closes.
    const displayed=g=>expanded.has(g[0].group)?g:[g[0]];
    const open=list.filter(g=>isOpen(g[0])), history=list.filter(g=>!isOpen(g[0]));
    const visible=(historyOpen?open.concat(history):open).flatMap(displayed);
    const pick=visible.find(e=>e.time===selected)||visible[0];
    selected=pick?.time??null;
    const fragment=document.createDocumentFragment();
    const choose=(e,b)=>{
      selected=e.time;
      rows.querySelector('[aria-current=true]')?.removeAttribute('aria-current');
      b.setAttribute('aria-current','true');explain(e);
    };
    function addGroup(g,container){
      const root=g[0],show=expanded.has(root.group);
      for(const e of displayed(g)){
        const b=btn('sgEntry'+(e!==root?' sgChild':''),null,()=>choose(e,b));
        b.dataset.side=e.side;b.dataset.time=e.time;b.dataset.state=e.state;
        b.setAttribute('aria-label',stamp(e.i)+' '+title(e)+' '+t(...states[e.state])+' '+number(e.c));
        if(selected===e.time)b.setAttribute('aria-current','true');
        b.append(node('time','',short(e.i)),badge(e),node('span','',t(...states[e.state])),node('b','',number(e.c)));
        container.append(b);
        if(g.length>1 && e===root){
          const toggle=btn('sgGroup',t('5 根内反向 · 共 '+g.length+' 条','Reversals ≤ 5 bars · '+g.length+' alerts')+(show?'  −':'  +'),()=>{
            if(show)expanded.delete(root.group);else expanded.add(root.group);
            if(show&&g.some(x=>x.time===selected))selected=root.time;
            render();rows.querySelector('[data-group="'+root.group+'"]')?.focus({preventScroll:true});
          });
          toggle.dataset.group=root.group;toggle.setAttribute('aria-expanded',String(show));container.append(toggle);
        }
      }
    }
    open.forEach(g=>addGroup(g,fragment));
    if(history.length){
      const toggle=btn('sgHistoryToggle',t('历史信号','Signal history')+' · '+history.length,()=>{
        historyOpen=!historyOpen;
        render(true,false);
        $('sgHistoryToggle').focus({preventScroll:true});
      });
      toggle.id='sgHistoryToggle';
      toggle.setAttribute('aria-expanded',String(historyOpen));
      toggle.setAttribute('aria-controls','sgPast');
      toggle.append(node('span','',historyOpen?t('收起','Hide'):t('展开','Show')));
      const past=node('div');past.id='sgPast';past.hidden=!historyOpen;
      fragment.append(toggle,past);
      if(historyOpen)history.forEach(g=>addGroup(g,past));
    }
    rows.replaceChildren(fragment);rows.scrollTop=previous;
    $('signalTitle').textContent=t('信号记录','Signals');
    const all=mode==='all';
    $('signalStrip').hidden=false;
    $('signalAll').setAttribute('aria-pressed',String(all));
    $('signalToggle').setAttribute('aria-pressed',String(!all));
    $('signalScope').textContent=all?t('筛选','Filter'):t(...modes[mode]);
    $('signalToggle').title=all?t('只看同向延续且偏离 ≤ 2 ATR 的确认信号','Confirmed signals with follow-through and a gap of up to 2 ATR'):t('取消筛选','Clear filter');
    explain(pick,history.length>0);
    if(redraw)current.draw(all?current.snap.signals:list.flatMap(displayed).map(e=>e.raw).sort((a,b)=>a.time-b.time));
  }
  function change(key){
    if(!allowed())return reconcileAccess();
    if(!current)return;
    mode=key;selected=null;expanded.clear();filter.value=mode;
    historyOpen=mode==='ended';
    render(true);
  }
  function localize(){
    $('signalStrip').setAttribute('aria-label',t('图表信号','Chart signals'));
    $('signalAll').textContent=t(...modes.all);
    reconcileAccess();
  }
  function reconcileAccess(newSnapshot=false){
    clearTimeout(expiryTimer);
    if(!allowed()){
      const restore=!!current && mode!=='all';
      current=null;
      if(binding)binding.tools=null;
      resetSelection();
      showLocked();
      if(binding && (newSnapshot||restore))binding.draw(binding.snap.signals);
      return;
    }
    const remaining=expiresAt()-Date.now();
    if(Number.isFinite(remaining)){
      expiryTimer=setTimeout(()=>{
        reconcileAccess();
        if(!allowed()) window.Subscription?.refreshSubscriptionStatus();
      },Math.max(1,Math.min(remaining,2147483647)));
    }
    if(current && current.owner!==window.__AUTH_USER_ID__){
      current=null;resetSelection();
    }
    enableTools(newSnapshot && !!current);
    if(!binding?.tools){
      waitForTools();
      if(binding && newSnapshot)binding.draw(binding.snap.signals);
      return;
    }
    if(!newSnapshot && current)return render(false,false);
    const {snap,tools}=binding;
    const reset=!current || current.snap.symbol!==snap.symbol || current.snap.tf!==snap.tf;
    if(reset){selected=null;expanded.clear();historyOpen=mode==='ended'}
    const byTime=new Map(snap.signals.map(s=>[+s.time,s]));
    const source=tools.preview?[tools.preview,...tools.events]:tools.events;
    const events=source.map(e=>({...e,raw:byTime.get(e.time)}));
    // Follow the latest row automatically, but keep an explicit history selection.
    if(!reset && selected===current.events.find(matches)?.time)selected=null;
    if(!reset && current.snap.bars[0]?.time!==snap.bars[0]?.time)expanded.clear();
    current={...binding,owner:window.__AUTH_USER_ID__,last:tools.last,forming:tools.forming,events};
    render(reset);
  }
  filter.addEventListener('change',()=>change(filter.value));
  $('signalAll').addEventListener('click',()=>{if(mode!=='all')change('all')});
  toggle.addEventListener('click',()=>{
    if(!allowed()){reconcileAccess();openTool(rail);return}
    if(!current){openTool(rail);return}
    change(mode==='all'?'both':'all');
  });
  pane.addEventListener('click',event=>{
    if(!event.target.closest('.sgAccess') && !allowed()){
      event.stopImmediatePropagation();reconcileAccess();
    }
  },true);
  window.addEventListener('darrius:subscription-status',()=>reconcileAccess());
  window.addEventListener('darrius:auth-changed',()=>reconcileAccess());
  document.addEventListener('darrius:language-changed',localize);
  window.DarriusSignals={
    bind(snap,draw,locate,tools=null){
      binding={snap,draw,locate,tools};
      reconcileAccess(true);return true;
    }
  };
  localize();
})();
