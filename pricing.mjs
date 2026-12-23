export const priceKey=r=>JSON.stringify([r.provider,r.model]);
export const shortId=id=>id.replace(/^session-/,'').slice(0,10);
// The chat tail may be anchored to the last assistant message, not turn/end.
export function locate(turns,seq){
  if(seq==null)return turns.at(-1);
  let left=0,right=turns.length;
  while(left<right){const m=(left+right)>>>1;if(turns[m].start<=seq)left=m+1;else right=m;}
  const t=turns[left-1];return t&&(t.end==null||seq<=t.end)?t:undefined;
}
export const parts=['input','read','write','output'];
export const tokens=r=>r.input+r.read+r.write+r.output+r.unknown;
export const ratios=[.03,.05,.05,.06,.06,.07,.08,.08,.09,.09,.10,.10,.11,.12,.16,.24,1.2];
// Optional 2026-12-22 public New API snapshot. Never infer a user's group.
export function preset(model,group){
  const base={'gpt-6-astra':10,'gpt-6.1-sol':2,'gpt-6.2-astra':8,'gpt-6.2-sol':2,'gpt-6.3-astra':8}[model];
  if(typeof base!=='number'||!ratios[group-1])return null;
  const price=base*ratios[group-1];
  return {unit:'USD',group,input:price,read:+(price*(model==='gpt-6-astra'?.1:.05)).toFixed(8),write:+(price*1.25).toFixed(8),output:+(price*5).toFixed(8)};
}
export function validPrice(p){return ['USD','CNY'].includes(p?.unit)&&parts.every(k=>Number.isFinite(p[k])&&p[k]>=0&&p[k]<=1e8);}
export function rateFor(r,rates){
  const p=rates[priceKey(r)];if(validPrice(p))return p;
  if(r.provider==='deepseek-official'){
    const pair={'deepseek-flash':[.30,.006,1.20],'deepseek-v4-pro':[1.32,.044,3.96]}[r.model];
    if(Array.isArray(pair))return {unit:'USD',input:pair[0],read:pair[1],write:0,output:pair[2],builtin:true};
  }
  return null;
}
export function total(rows,rates){
  const t={input:0,output:0,read:0,write:0,unknown:0,missing:0,calls:0,unpriced:0,money:{}};
  for(const r of rows){
    for(const k of [...parts,'unknown','missing','calls'])t[k]+=r[k];
    const p=rateFor(r,rates);
    if(!p){t.unpriced+=r.calls-r.missing;continue;}
    if(tokens(r)>r.unknown)t.money[p.unit]=(t.money[p.unit]??0)+parts.reduce((n,k)=>n+r[k]*p[k],0)/1e6;
  }
  return t;
}
export function groupRows(rows,key,rates){
  const map=new Map();for(const r of rows){const k=key(r);if(!map.has(k))map.set(k,[]);map.get(k).push(r);}
  return [...map].map(([id,rs])=>({id,sample:rs[0],sum:total(rs,rates)})).sort((a,b)=>tokens(b.sum)-tokens(a.sum));
}
export function inPeriod(row,period,now){
  if(period==='all')return true;
  if(period==='hot')return row.hot;
  const d=new Date(now);d.setHours(0,0,0,0);const today=d.getTime();
  if(period==='yesterday'){d.setDate(d.getDate()-1);return row.day>=d.getTime()&&row.day<today;}
  if(period==='week')d.setDate(d.getDate()-(d.getDay()+6)%7);
  if(period==='month')d.setDate(1);
  return row.day>=d.getTime();
}
