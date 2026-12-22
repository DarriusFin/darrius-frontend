// Display-only companion to server-provided EMA 7/20 crossover signals.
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
    active:['尚未失效','Open signals'], ended:['已失效','Expired'],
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
  const isOpen=e=>['live','reset','watch','pending'].includes(e.state);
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
  // No exchange finality flag on current snapshots. A new bar seals the previous
  // one. Otherwise use the end of the New York calendar period conservatively.
  function settled(snap){
    const b=snap.bars.at(-1),n=snap.bars.length;
    if(!b) return -1;
    const explicit=b.closed??b.is_closed??b.final;
    if(typeof explicit==='boolean')return n-(explicit?1:2);
    const day=86400000, start=new Date(Number(b.time)*1000);
    const asOf=Math.min(Date.now(),Number(snap.meta?.ts)*1000||Date.now());
    const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(asOf);
    const date=start.toISOString().slice(0,10);
    if(snap.tf==='1d' && date<ny)return n-1;
    if(snap.tf==='1w' && Date.parse(ny)>=Date.parse(date)+(6-start.getUTCDay())*day)return n-1;
    if(['1M','1m'].includes(snap.tf) && date.slice(0,7)<ny.slice(0,7))return n-1;
    if(/^(5m|15m|30m|1h|4h)$/.test(snap.tf)){
      const span=parseInt(snap.tf,10)*(snap.tf.endsWith('h')?3600:60);
      if(asOf>=(Number(b.time)+span+1200)*1000)return n-1;
    }
    return n-2;
  }
  function analyze(snap){
    const bars=snap.bars, last=settled(snap);
    const byTime=new Map(snap.signals.map(x=>[+x.time,x]));
    const events=[],tr=[],closes=bars.map(b=>Number(b.close));
    let ema=closes[0],alert=null,open=null,run=0,forming=false;
    for(let i=0;i<bars.length;i++){
      const b=bars[i], c=closes[i], prev=closes[i-1]??c;
      ema=i?c*(2/21)+ema*(1-2/21):c;
      tr.push(Math.max(+b.high,prev)-Math.min(+b.low,prev));
      const raw=byTime.get(+b.time),side=String(raw?.side||raw?.label||raw?.text||'').trim();
      const known=/^e?[BS]$/.test(side);
      if(i>last){forming=known;continue}
      const bull=side.endsWith('B'),early=side.startsWith('e');
      if(open){
        if(known && early && bull!==open.bull){
          open.state='opposite';open.changed=i;open=null;
        }else if(open.bull?c<ema:c>ema){
          open.state=++run===2?'ended':'watch';open.changed=i;
          if(run===2)open=null;
        }else if(run){
          open.state='reset';open.changed=i;run=0;
        }
      }
      if(alert?.state==='pending' && (early || i>=alert.i+2)){
        alert.state=early?'superseded':'missed';alert.changed=i;
      }
      if(!known)continue;
      const atr=i>=13?tr.slice(-14).reduce((a,b)=>a+b,0)/14:NaN;
      const e={raw,side,bull,early,i,c,ema,atr,time:+b.time,changed:i,group:i,state:early?'pending':'live'};
      if(early){
        if(alert && alert.bull!==bull && i-alert.i<=5)e.group=alert.group;
        alert=e;
      }else{
        if(alert && alert.i===i-2 && alert.bull===bull){
          e.origin=alert.i;e.from=alert.c;e.moving=(bull?1:-1)*(c-e.from)>0;
          alert.state='confirmed';alert.changed=i;
        }
        e.near=atr>0 && Math.abs(c-ema)<=2*atr;
        open=e;run=0;
      }
      events.push(e);
    }
    return {events:events.reverse(),last,forming};
  }
  const states={
    pending:['等待确认','Pending'],confirmed:['已确认','Confirmed'],missed:['未确认','Not confirmed'],
    superseded:['已转向','Reversed'],live:['条件成立','In effect'],watch:['观察中','Watch'],
    ended:['已失效','Expired'],opposite:['反向失效','Reversed'],reset:['回到原侧','Restored']
  };
  function matches(e){
    switch(mode){
      case 'group':case 'all':return true;
      case 'confirmed':return !e.early;
      case 'move':return e.moving;
      case 'atr':return e.near;
      case 'both':return e.near && e.moving;
      case 'active':return isOpen(e);
      case 'ended':return ['ended','opposite','superseded','missed'].includes(e.state);
      default:return e.side===mode;
    }
  }
  function reason(e){
    const day=short(e.changed);
    switch(e.state){
      case 'live':return t('尚未连续两根反穿 EMA 20。','No two consecutive closes across EMA 20.');
      case 'watch':return t(day+' 首次反穿 EMA 20，等待下一根。',day+' crossed EMA 20. Await the next close.');
      case 'reset':return t(day+' 回到均线原侧，连续计数清零。',day+' returned to the original side. Count reset.');
      case 'ended':return t(day+' 连续两根收在 EMA 20 另一侧。',day+' · Two closes across EMA 20.');
      case 'superseded':case 'opposite':return t(day+' 出现反向交叉，旧方向结束。',day+' · Opposite crossover ended this signal.');
      case 'confirmed':return t(day+' 收盘满足确认条件。',day+' · Close met the confirmation rule.');
      case 'missed':return t(day+' 第二根收盘未满足确认条件。',day+' · Second close failed the rule.');
      default:return e.bull?t('两根后收盘不低于 EMA 20 才确认。','Second close must be at or above EMA 20.'):t('两根后收盘不高于 EMA 20 才确认。','Second close must be at or below EMA 20.');
    }
  }
  function badge(e){return node('span','sgBadge '+(e.bull?'sgBuy':'sgSell')+(e.early?' sgEarly':''),e.side)}
  function title(e){return e.early?(e.bull?t('看多预警','Bullish alert'):t('看空预警','Bearish alert')):(e.bull?t('看多确认','Bullish signal'):t('看空确认','Bearish signal'))}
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
  function enableTools(){
    toggle.removeAttribute('data-locked');
    toggle.removeAttribute('aria-label');
    if(funnel)icon.setAttribute('d',funnel);
    rail.title=t('信号解读与筛选','Signal details and filters');
    rail.setAttribute('aria-label',rail.title);
    $('signalHistory').hidden=false;
    filter.disabled=false;
    filter.setAttribute('aria-label',t('筛选图表与记录','Filter chart and history'));
    filter.replaceChildren(...Object.entries(modes).map(([key,label])=>new Option(t(...label),key)));
    filter.value=mode;
  }
  function showGuide(){
    if(!allowed())return reconcileAccess();
    const heading=node('h2','',t('如何阅读信号','Reading signals'));
    heading.id='sgGuideTitle';
    guide.replaceChildren(heading);
    for(const [key,description] of [
      [t('交叉预警','Crossover alerts'),t('EMA 7 上穿 EMA 20 产生 eB，下穿产生 eS。信号计算独立于图表上显示的均线。','EMA 7 crossing above EMA 20 creates eB. Crossing below creates eS. The chart’s visible averages can differ.')],
      [t('两根后确认','Two bars later'),t('没有新交叉时，第二根收盘不低于 EMA 20 确认 B，不高于 EMA 20 确认 S，方向与预警一致。','Without another crossover, eB becomes B if the second close is at or above EMA 20. For eS, the close must be at or below it to confirm S.')],
      [t('可选筛选','Optional filter'),t('点击图表上方的「筛选」，只显示价格同向延续且偏离不超过 2 ATR 的确认信号。B 的确认价须高于预警价，S 须低于预警价。偏离指确认收盘价与 EMA 20 的距离，ATR 取最近 14 根的平均真实波幅。','Filter shows confirmations with follow-through within 2 ATR of EMA 20. B must close above its alert price and S below it. ATR here is the mean true range over 14 bars.')],
      [t('观察与失效','Watch and expiry'),t('首次收在均线另一侧转为观察，下一根回到原侧则重新计数。连续两根反穿或出现反向交叉即失效。筛掉的预警也会触发失效。','One close across EMA 20 starts a watch. A return resets the count. Two consecutive closes across it or an opposite crossover end the signal, even when that crossover is filtered out.')],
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
      const fact=e.early?(e.bull?t('EMA 7 上穿 EMA 20。','EMA 7 crossed above EMA 20.'):t('EMA 7 下穿 EMA 20。','EMA 7 crossed below EMA 20.')):
        (e.bull?t('收盘不低于 EMA 20','Close ≥ EMA 20'):t('收盘不高于 EMA 20','Close ≤ EMA 20'))+
        (e.origin==null?'':e.moving?t('，价格同向延续。',' · Follow-through.'):t('，价格未同向延续。',' · No follow-through.'));
      const nums=e.early?t('预警收盘 ','Alert close ')+number(e.c):
        t('预警 → 确认  ','Alert → signal  ')+number(e.from)+' → '+number(e.c);
      body.append(head,when,node('div','sgFact',fact),node('div','sgNums',nums),
        node('div','sgDim','EMA 20  '+number(e.ema)+'  ·  '+t('偏离 ','Gap ')+(e.ema?((e.c/e.ema-1)*100).toFixed(2)+'%':'—')+(e.atr>0?'  /  '+(Math.abs(e.c-e.ema)/e.atr).toFixed(2)+' ATR':'')),
        node('div','sgWhy',reason(e)));
    }else if(hasHistory){
      body.append(node('div','sgFact',mode==='all'?t('当前没有有效信号。','No active signals.'):t('当前没有符合筛选条件的有效信号。','No active signals match this filter.')),
        node('div','sgDim',t('展开历史信号可查看当时的解读和结束原因。','Open signal history to see how past signals ended.')));
    }else{
      body.append(node('div','sgFact',current.events.length?t('没有符合筛选条件的信号。','No matching signals.'):t('暂无已收盘信号。','No closed-bar signals yet.')));
      if(current.events.length)body.append(btn('sgLocate',t('查看全部','Show all'),()=>change('all')));
    }
    if(forming)body.append(node('div','sgDim',t('最新信号待收盘后解读。','The latest signal is pending the bar close.')));
    else if(last>=0 && last<snap.bars.length-1)body.append(node('div','sgDim',t('解读截至 ','Based on bars through ')+stamp(last)));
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
    $('signalToggle').title=all?t('只看同向延续且偏离 ≤ 2 ATR 的确认信号','Confirmations with follow-through within 2 ATR of EMA 20'):t('取消筛选','Clear filter');
    explain(pick,history.length>0);
    if(redraw)current.draw(all?current.snap.signals:list.flatMap(displayed).map(e=>e.raw).sort((a,b)=>a.time-b.time));
  }
  function change(key){
    if(!allowed())return reconcileAccess();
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
    enableTools();
    if(!binding){
      $('signalSummary').textContent=t('等待行情数据…','Waiting for market data…');
      return;
    }
    if(!newSnapshot && current)return render(false,false);
    const {snap}=binding;
    const reset=!current || current.snap.symbol!==snap.symbol || current.snap.tf!==snap.tf ||
      current.snap.bars.at(-1)?.time!==snap.bars.at(-1)?.time;
    if(reset){selected=null;expanded.clear();historyOpen=mode==='ended'}
    current={...binding,owner:window.__AUTH_USER_ID__,...analyze(snap)};
    render(reset);
  }
  filter.addEventListener('change',()=>change(filter.value));
  $('signalAll').addEventListener('click',()=>{if(mode!=='all')change('all')});
  toggle.addEventListener('click',()=>{
    if(!allowed()){reconcileAccess();openTool(rail);return}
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
    bind(snap,draw,locate){
      binding={snap,draw,locate};
      reconcileAccess(true);return true;
    }
  };
  localize();
})();
