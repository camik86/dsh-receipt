const React=require('react');
const {createElement:h,useState,useEffect,useMemo,useSyncExternalStore,useRef}=React;
const STORE='dsh.receipt.rates.v1';
const feeds=createFeedCache(64);
let locale;
const tr=(zh,en)=>locale.resolveText({zh,en});
const number=n=>n.toLocaleString('en-US');
const short=n=>n>=1e6?(n/1e6).toFixed(2)+'M':n>=10000?(n/1000).toFixed(1)+'k':number(n);
const money=m=>Object.entries(m).sort().map(([k,v])=>(k==='USD'?'$':'¥')+(v>0&&v<.0001?'<0.0001':v.toFixed(v<1?4:2))).join(' + ');
const partial=t=>t.unpriced||t.missing||t.unknown;
const cost=t=>money(t.money)?(partial(t)?tr('部分 ≈ ','Part ≈ '):'≈ ')+money(t.money):tr('未计价','Unpriced');
const info=t=>[t.missing?`${t.missing} ${tr('次缺用量','missing usage')}`:'',t.unpriced?`${t.unpriced} ${tr('次未计价','unpriced')}`:'',t.unknown?`${number(t.unknown)} ${tr('未分类 tokens','uncategorized tokens')}`:''].filter(Boolean).join(' · ');
function feed(id,scope){
  const key=id+':'+scope;
  const cached=feeds.get(key);
  if(cached)return cached;
  const listeners=new Set();let snapshot={busy:true},timer,active;
  function notify(change){snapshot={...snapshot,...change};for(const f of listeners)f();}
  async function refresh(){
    if(active||!listeners.size)return;
    const run=new AbortController();active=run;notify({busy:true,error:false,progress:null});
    try{
      let cursor='';
      do{
        const res=await fetch('/dsh-astra-receipt/v1?'+new URLSearchParams({id,scope,cursor}),{cache:'no-store',signal:run.signal});
        if(!res.ok)throw Error('query');
        const x=await res.json();if(active!==run)return;
        cursor=x.cursor;
        if(cursor)notify({progress:x.done+'/'+x.total});
        else {
          const byStart=new Map();
          for(const g of x.groups){if(!byStart.has(g.turn))byStart.set(g.turn,[]);byStart.get(g.turn).push(g);}
          notify({data:{...x,byStart},busy:false,progress:null});
        }
      }while(cursor);
    }catch{if(active===run)notify({error:true,busy:false,progress:null});}
    finally{if(active===run)active=null;}
  }
  const visible=()=>{if(!document.hidden&&Date.now()-(snapshot.data?.at||0)>20000)refresh();};
  const entry={get:()=>snapshot,refresh,isIdle:()=>listeners.size===0&&!active,subscribe(f){
    listeners.add(f);
    if(listeners.size===1){
      if(scope==='session'){timer=setInterval(visible,30000);document.addEventListener('visibilitychange',visible);}
      if(needsFeedRefresh(snapshot,Date.now()))refresh();
    }
    return ()=>{listeners.delete(f);if(!listeners.size){clearInterval(timer);document.removeEventListener('visibilitychange',visible);if(active){active.abort();active=null;snapshot=settleCancelledFeed(snapshot);}}};
  }};
  feeds.set(key,entry);
  return entry;
}
const watchers=new Set();let prefs={rates:{},USD:3,CNY:20};
function getSettings(){try{const p=JSON.parse(localStorage.getItem(STORE));if(p?.rates&&typeof p.rates==='object')prefs={...prefs,...p};}catch{} }
function update(next){localStorage.setItem(STORE,JSON.stringify(next));prefs=next;for(const f of watchers)f();}
const watch=f=>{watchers.add(f);return ()=>watchers.delete(f);};
const getPrefs=()=>prefs;
function useBook(id,scope){const src=useMemo(()=>feed(id,scope),[id,scope]);return {...useSyncExternalStore(src.subscribe,src.get),refresh:src.refresh};}
function warning(data,p){
  if(!data)return '';
  const f=data.failures[0],m=total(data.groups.filter(g=>g.hot),p.rates).money;
  const burn=Object.keys(m).some(k=>p[k]>0 && m[k]>=p[k]);
  return [f?`${shortId(f.id)} · ${f.tool} ${tr('连续失败','consecutive failures')}: ${f.count}`:'',burn?tr('已计价部分达到阈值','Priced usage reached limit')+` ≈ ${money(m)}`:''].filter(Boolean).join(' · ');
}
function ticket(){return h('svg',{width:15,height:15,viewBox:'0 0 20 20',stroke:'currentColor',fill:'none',strokeWidth:1.5,strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M4 2.5h12v15l-3-2-3 2-3-2-3 2zM7 6h6M7 9.5h6M7 13h3'}));}
const btn=(label,onClick,props={})=>h('button',{type:'button',onClick,...props},label);
const box=(cls,...children)=>h('div',{className:'rc-'+cls},...children);
const dim=(...args)=>h('span',{className:'rc-dim'},...args);
function select(value,set,items,label){return h('select',{value,onChange:e=>set(e.target.value),'aria-label':label},items.map(([k,v])=>h('option',{key:k,value:k},v)));}
const fields=()=>[tr('普通输入','Uncached'),tr('缓存读取','Cache read'),tr('缓存写入','Cache write'),tr('输出','Output')];
const style=`
.rc-book{--ink:var(--dsw-alias-label-primary);--dim:var(--dsw-alias-label-secondary);--accent:var(--dsw-alias-brand-primary);--edge:var(--dsw-alias-border-l1);--wash:var(--dsw-alias-bg-layer-2);background:var(--dsw-alias-bg-layer-1);color:var(--ink);width:min(610px,calc(100vw - 24px));max-height:88dvh;overflow:auto;overscroll-behavior:contain;box-sizing:border-box;border:1px solid var(--edge);border-radius:20px;margin:auto;padding:0;font:inherit;font-size:13px;line-height:1.55;font-variant-numeric:tabular-nums;text-align:left;white-space:normal;overflow-wrap:anywhere;cursor:default;user-select:text}
.rc-book::backdrop{background:color-mix(in srgb,var(--dsw-alias-label-primary) 15%,transparent);backdrop-filter:blur(3px)}
.rc-book *{box-sizing:border-box}.rc-body{padding:0 22px 20px}.rc-head,.rc-row,.rc-tabs,.rc-line,.rc-action{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.rc-head,.rc-row,.rc-line{justify-content:space-between}.rc-head{position:sticky;top:0;background:var(--dsw-alias-bg-layer-1);z-index:1;padding:15px 22px 12px}.rc-head b{display:inline-flex;gap:7px;align-items:center;font-size:16px}.rc-book button,.rc-book select,.rc-book input{font:inherit;font-size:12px;line-height:20px;color:var(--ink);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--edge);border-radius:8px;padding:5px 10px;max-width:100%;min-width:0}.rc-book button,.rc-book select{cursor:pointer}.rc-book button:hover,.rc-book button[aria-pressed=true]{background:var(--wash);color:var(--accent)}.rc-book button[aria-pressed=true]{border-color:var(--accent)}.rc-book button:disabled{cursor:default;opacity:.6}.rc-dim,.rc-note{color:var(--dim);font-size:12px}.rc-note{margin:10px 0}.rc-tabs{gap:5px}.rc-row{margin:10px 0}.rc-sum{margin:14px 0;padding:16px;border-radius:14px;background:var(--dsw-alias-bg-base);border:1px solid var(--edge)}.rc-amount{font-size:23px;line-height:1.25;font-weight:650;letter-spacing:-.5px;margin:4px 0}.rc-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:14px;border-top:1px dashed var(--edge);padding-top:12px}.rc-grid b,.rc-grid input{display:block;width:100%}.rc-alert{margin:10px 0;color:var(--dsw-alias-state-warn-primary)}.rc-line{padding:11px 0;border-bottom:1px solid var(--edge);flex-wrap:nowrap}.rc-line>div{min-width:0}.rc-line>div:last-child{text-align:right}.rc-track{height:4px;border-radius:3px;background:var(--wash);margin-top:5px;overflow:hidden}.rc-track>div{height:100%;background:var(--accent)}.rc-editor{border-bottom:1px dashed var(--edge);padding:12px 0}.rc-book summary{cursor:pointer}.rc-book progress{width:100%;accent-color:var(--accent)}.rc-book button:focus-visible,.rc-book input:focus-visible,.rc-book select:focus-visible{outline:2px solid var(--accent)}
@media(max-width:510px){.rc-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.rc-head{padding:12px}.rc-body{padding:0 12px 14px}.rc-sum{padding:12px}.rc-amount{font-size:20px}}
`;
function Editor({r,p}){
  const key=priceKey(r),saved=rateFor(r,p.rates),empty={unit:'USD',input:'',read:'',write:'',output:''};
  const [form,set]=useState(saved||empty),[msg,note]=useState('');
  function change(q){set(q);note('');}
  function save(reset){
    const rates={...p.rates};
    if(reset)delete rates[key];else{
      const v={unit:form.unit,group:form.group||0};for(const k of parts)v[k]=String(form[k]??'').trim()===''?NaN:Number(form[k]);
      if(!validPrice(v))return note(tr('请填完四个非负单价','Enter four non-negative rates'));
      rates[key]=v;
    }
    try{update({...p,rates});if(reset)set(rateFor(r,rates)||empty);note(tr('已更新，历史用量已重算','Updated; history recalculated'));}catch{note(tr('未能保存','Save failed'));}
  }
  return h('details',{className:'rc-editor'},h('summary',null,h('strong',null,r.model),' · ',r.provider,' · ',dim(saved?saved.unit+(saved.group?' A'+String(saved.group).padStart(3,'0'):saved.builtin?' · pi-ai 2026-12-09':''):tr('设置单价','Set rates'))),
    box('row',select(form.unit,u=>change({...form,unit:u,group:0}),[['USD','USD'],['CNY','CNY']],tr('币种','Currency')),
      preset(r.model,1)&&select(form.group||0,v=>change(preset(r.model,Number(v))||empty),[[0,tr('手填 / 选择云舟分组','Manual / Cloud Ark group')],...ratios.map((v,i)=>[i+1,'A'+String(i+1).padStart(3,'0')+'-GPT ×'+v])],tr('云舟分组','Cloud Ark group'))),
    box('grid',...parts.map((k,i)=>h('label',{key:k},fields()[i],h('input',{type:'number',min:0,step:'any',placeholder:'—',value:form[k],onChange:e=>change({...form,[k]:e.target.value,group:0})})))),
    box('row',box('action',btn(tr('保存单价','Save rates'),()=>save(false)),btn(tr('恢复默认','Reset'),()=>save(true))),dim(msg)));
}
function Options({data,p}){
  const [limit,set]=useState({USD:p.USD,CNY:p.CNY}),[msg,note]=useState('');
  return h(React.Fragment,null,box('note',tr('按每百万 tokens 计价。展开模型填单价；不收费的项目填 0。仅保存在当前浏览器，按当前单价重算全部历史。','Rates per million tokens. Enter 0 for free items. Local browser only; applies to all history.')),
    ...groupRows(data.groups,priceKey,p.rates).map(({id,sample})=>h(Editor,{key:id,r:sample,p})),
    box('note',tr('云舟 GPT 可选 2026-12-22 公开分组快照，仅供估算，需核对路由、倍率与长上下文价。DeepSeek 部分直连模型使用 pi-ai 美元参考价。','Optional Cloud Ark GPT snapshot (2026-12-22). Check group and context rates. Select direct DeepSeek models use pi-ai reference prices.')),
    h('strong',null,tr('近 15 分钟会话提醒','15-minute session alerts')),
    box('note',tr('费用提醒只统计已计价部分。未计价的模型请先设置单价。','Spend alerts only include priced usage. Set rates for unpriced models first.')),
    box('row',...['USD','CNY'].map(k=>h('label',{key:k},k,' ',h('input',{style:{width:85},type:'number',min:0,value:limit[k],onChange:e=>set({...limit,[k]:e.target.value})}))),btn(tr('保存阈值','Save limits'),()=>{
      if(Object.values(limit).some(v=>v===''||!Number.isFinite(+v)||+v<0))return note(tr('请输入非负数','Enter non-negative values'));
      try{update({...p,USD:+limit.USD,CNY:+limit.CNY});note(tr('已保存','Saved'));}catch{note(tr('保存失败','Save failed'));}
    })),dim(msg),box('note',tr('填 0 关闭对应币种。单个代理同一轮中同一工具连续失败 3 次也会提示，不会自动暂停。','0 disables that currency. Three consecutive failures of the same tool in one agent turn also trigger a notice. Tasks never pause.')));
}
function Report({data,p,turn,scope,go}){
  const [period,setPeriod]=useState('all'),[group,setGroup]=useState('model'),[notice,note]=useState(''),[limit,more]=useState(12);
  const groups={model:tr('模型','Models'),provider:tr('服务商','Providers'),agent:tr('代理','Agents'),root:tr('会话','Sessions')};
  const periods={all:tr('全部时间','All time'),hot:tr('近 15 分钟','Last 15 min'),today:tr('今天','Today'),yesterday:tr('昨天','Yesterday'),week:tr('本周','This week'),month:tr('本月','This month')};
  const rows=scope==='turn'?(data.byStart.get(turn?.start)||[]):data.groups.filter(g=>inPeriod(g,period,data.at));
  const t=total(rows,p.rates),input=t.input+t.read+t.write,hit=input?(100*t.read/input).toFixed(1)+'%':'—';
  const agent=r=>r.child?tr('子代理 ','Child ')+shortId(r.id):tr('主代理','Lead');
  const label=r=>group==='model'?r.model+' · '+r.provider:group==='agent'?agent(r):group==='root'?shortId(r.root):r.provider;
  const buckets=groupRows(rows,group==='model'?priceKey:group==='agent'?r=>r.child?r.id:'lead':r=>r[group],p.rates);
  const roles=groupRows(rows,r=>r.child?'child':'lead',p.rates);
  const summary=`${number(tokens(t))} tokens · ${t.calls} ${tr('次调用','calls')} · ${tr('缓存命中','cache hit')} ${hit}`;
  const descriptor=scope==='turn'?(turn?new Date(turn.at).toLocaleString()+(turn.end==null?tr(' · 进行中',' · Active'):''):tr('暂无轮次','No turns')):scope==='project'?data.dir:tr('本会话','Session');
  const timer=turn?Math.max(0,Math.round(((turn.until??data.at)-turn.at)/1000)):null;
  async function copy(){try{await navigator.clipboard.writeText([tr('小票 · 估算非账单','Receipt · estimates only'),descriptor+' · '+periods[period]+' · '+new Date(data.at).toLocaleString(),summary,cost(t),info(t),...parts.map((k,i)=>fields()[i]+': '+t[k]),...buckets.map(b=>`${label(b.sample)} · ${number(tokens(b.sum))} tokens · ${cost(b.sum)}`),data.skipped?`${data.skipped} skipped`:''].filter(Boolean).join('\n'));note(tr('已复制','Copied'));}catch{note(tr('复制失败，可手动选择文本','Copy failed; select text manually'));}}
  return h(React.Fragment,null,
    box('row',dim(descriptor, timer!=null?` · ${Math.floor(timer/60)}m ${timer%60}s`:scope==='project'?` · ${data.count} ${tr('条会话含子代理','sessions incl. children')}`:` · ${data.children} ${tr('个子代理','subagents')}`),scope!=='turn'&&select(period,v=>{setPeriod(v);more(12);note('');},Object.entries(periods),tr('时间范围','Period'))),
    !rows.length?box('note',tr('所选范围暂无已记录的调用。','No recorded calls in this range.')):h(React.Fragment,null,
    box('sum',box('row',box('amount',cost(t)),btn(tr('设置单价','Rates'),()=>go('rates'))),dim(summary),
      box('grid',...parts.map((k,i)=>h('div',{key:k},dim(fields()[i]),h('b',null,number(t[k]))))),
      !!partial(t)&&box('alert',info(t)),
      ...roles.map(b=>h('div',{key:b.id,className:'rc-row'},b.id==='lead'?tr('主代理','Lead'):tr('子代理','Children'),dim(short(tokens(b.sum))+' tokens · '+cost(b.sum))))),
    box('row',box('tabs',...Object.entries(groups).filter(([k])=>k!=='root'||scope==='project').map(([k,v])=>btn(v,()=>{setGroup(k);more(12);note('');},{key:k,'aria-pressed':group===k}))),dim(tr('按用量排序','By tokens'))),
    ...buckets.slice(0,limit).map(b=>h('div',{key:b.id,className:'rc-line',title:group==='agent'||group==='root'?b.id:undefined},h('div',{style:{flex:1}},h('strong',null,label(b.sample)),box('track',h('div',{style:{width:(100*tokens(b.sum)/Math.max(1,tokens(t)))+'%'}})),dim(number(tokens(b.sum))+' tokens · '+b.sum.calls+tr(' 次',' calls'))),h('div',null,cost(b.sum),h('div',null,dim(info(b.sum)))))),
    limit<buckets.length&&btn(tr('显示更多','Show more'),()=>more(limit+30)),
    box('row',btn(tr('复制小票','Copy receipt'),copy),dim(notice))),
    box('note',tr('仅估算已记录的模型用量，按币种分列，不含外部工具收费。','Estimates by currency, excluding external tools. '),scope==='turn'?tr('子代理按本轮时间窗归属，不代表由该轮发起。','Child activity is attributed by time, not launch turn.'):scope==='project'?tr('同创建目录及其子代理；按主机本地时间。','Same initial directory plus children; Host local time.'):tr('含子代理跨轮用量，排除继承历史。','Includes child activity between turns; inherited history excluded.')));
}
function Panel({id,seq,close}){
  const [scope,go]=useState(seq==null?'session':'turn'),[source,choose]=useState('session');
  const ref=useRef(null),p=useSyncExternalStore(watch,getPrefs),book=useBook(id,source),data=book.data;
  const [anchor,setAnchor]=useState(seq),chosen=data&&locate(data.turns,anchor);
  useEffect(()=>{const el=ref.current;el.showModal();return ()=>el.close();},[]);
  const change=k=>{if(k!=='rates')choose(k==='project'?'project':'session');go(k);ref.current.scrollTop=0;};
  const alert=source==='session'?warning(data,p):'';
  return h('dialog',{ref,className:'rc-book','aria-label':tr('用量小票','Usage receipt'),onCancel:e=>{e.preventDefault();close();},onClick:e=>{e.stopPropagation();if(e.target===ref.current){const b=e.target.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close();}},onKeyDown:e=>e.stopPropagation()},
    h('style',null,style),box('head',h('b',null,ticket(),tr('小票','Receipt')),box('action',dim(data?new Date(data.at).toLocaleTimeString():''),btn(tr('刷新','Refresh'),book.refresh,{disabled:book.busy}),btn('×',close,{'aria-label':tr('关闭小票','Close receipt'),style:{fontSize:18}}))),
    box('body',box('tabs',...Object.entries({turn:tr('轮次','Turns'),session:tr('会话','Session'),project:tr('项目','Project'),rates:tr('单价','Rates')}).map(([k,v])=>btn(v,()=>change(k),{key:k,'aria-pressed':scope===k}))),
      scope==='turn'&&chosen&&box('row',select(chosen.start,v=>setAnchor(Number(v)),data.turns.map((t,i)=>[t.start,`#${i+1} · ${new Date(t.at).toLocaleString()}${t.end==null?tr(' · 进行中',' · Active'):''}`]).reverse(),tr('按本地记录选择轮次','Select recorded turn'))),
      book.busy&&box('note',tr('正在汇总… ','Collecting… '),book.progress,h('progress',null)),book.error&&box('alert',tr('更新失败，当前数据可能已过期。请重试。','Refresh failed. Data may be stale; retry.')),
      data?.skipped>0&&box('alert',`${data.skipped} `,tr('个会话读取失败，结果不完整。','sessions unavailable. Results are partial.')),
      alert&&box('alert',tr('会话近 15 分钟 · ','Session · last 15 min · '),alert),
      data&&(scope==='rates'?h(Options,{data,p}):h(Report,{data,p,turn:scope==='turn'?chosen:null,scope,go:change,key:scope+':'+anchor}))));
}
function Entry({id,seq}){
  const [open,set]=useState(false),p=useSyncExternalStore(watch,getPrefs),book=useBook(id,'session'),data=book.data;
  const tail=seq!=null,turn=tail&&data&&locate(data.turns,seq),rows=tail?data?.byStart.get(turn?.start):data?.groups;
  const sum=useMemo(()=>rows&&total(rows,p.rates),[rows,p]);
  if(tail&&!sum&&!open)return null;
  const alert=tail?'':warning(data,p),caption=tr('小票','Receipt');
  const label=caption+(alert||book.error?' !':'')+(tail&&sum?' · '+(money(sum.money)?cost(sum):short(tokens(sum))+' tokens'):'');
  return h(React.Fragment,null,h('button',{type:'button','aria-haspopup':'dialog',title:alert||[caption,sum?number(tokens(sum))+' tokens · '+cost(sum):''].join(' '),onClick:()=>set(true),style:{display:'inline-flex',alignItems:'center',gap:5,fontSize:12,lineHeight:'20px',padding:tail?'1px 0':'1px 8px',margin:tail?'4px 0':'0',borderRadius:8,whiteSpace:'nowrap',cursor:'pointer',color:alert||book.error?'var(--dsw-alias-state-warn-primary)':'var(--dsw-alias-label-secondary)',background:tail?'transparent':'var(--dsw-alias-bg-layer-2)',border:tail?'none':'1px solid var(--dsw-alias-border-l1)'}},ticket(),label),open&&h(Panel,{id,seq,close:()=>set(false)}));
}
const plugin={inject:['slots','locale'],apply(ctx){
  locale=ctx.locale;getSettings();
  function Header({sessionId}){return h(Entry,{key:sessionId,id:sessionId});}
  function Tail({sessionId,seq}){return h(Entry,{key:sessionId+':'+seq,id:sessionId,seq});}
  for(const [name,component] of [['conversation.session.header.actions',Header],['conversation.chat.turnTail',Tail]])ctx.slots.inject(name,()=>ctx.slots.register({name,id:'dsh-astra-receipt',order:name.endsWith('actions')?1:90},component));
}};
