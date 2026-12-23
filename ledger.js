// A project is an exact creation-directory match, plus its subagent trees.
export function select(headers, id, project) {
  const all = new Map(headers.map(h=>[h.id,h])), root = all.get(id);
  if (!root) return [];
  const children = new Map();
  for (const h of all.values()) if (h.origin==='subagent' && h.parentSession) {
    if (!children.has(h.parentSession)) children.set(h.parentSession,[]);
    children.get(h.parentSession).push(h);
  }
  const roots = project && root.cwd ? [...all.values()].filter(h=>h.cwd===root.cwd && h.origin!=='subagent') : [root];
  const queue = roots.map(h=>({id:h.id,root:h.id})), seen = new Set(), result=[];
  for (const item of queue) {
    if (seen.has(item.id)) continue;
    seen.add(item.id); result.push(item);
    for (const child of children.get(item.id)??[]) queue.push({id:child.id,root:item.root});
  }
  return result;
}

// Assign child activity to non-overlapping root wall-clock windows, not to the
// turn that launched a potentially long-lived or reused child. Gaps stay unassigned.
export function windowAt(turns, at) {
  let lo=0,hi=turns.length;
  while(lo<hi){const mid=(lo+hi)>>>1; if(turns[mid].at<=at)lo=mid+1;else hi=mid;}
  const t=turns[lo-1]; return t && (t.until==null || at<=t.until) ? t.start : null;
}

export function summarize(records, plans, now, project) {
  const groups = new Map(), failures = [], recent = now-900000;
  for(const {id,root} of plans){
    const data=records.get(id); if(!data)continue;
    const turns=records.get(root)?.turns??[], child=id!==root;
    for(const r of data.rows){
      const turn=project?null:child?windowAt(turns,r.at):r.turn;
      const date=new Date(r.at);date.setHours(0,0,0,0);
      const day=date.getTime(), hot=r.at>=recent && r.at<=now;
      const key=JSON.stringify([id,turn,r.provider,r.model,day,hot]);
      let g=groups.get(key);
      if(!g){g={id,root,child,turn,day,hot,provider:r.provider,model:r.model,input:0,output:0,read:0,write:0,unknown:0,missing:0,calls:0};groups.set(key,g);}
      for(const k of ['input','output','read','write','unknown'])g[k]+=r[k]??0;
      g.calls++;if(r.missing)g.missing++;
    }
    const streak=new Map();
    for(const f of data.failures) if(f.at>=recent && f.at<=now){
      const key=JSON.stringify([f.turn,f.tool]), n=Math.min(f.count,(streak.get(key)??0)+1);
      streak.set(key,n);if(n>=3)failures.push({id,tool:f.tool,count:n,at:f.at});
    }
  }
  return {groups:[...groups.values()], failures:failures.sort((a,b)=>b.at-a.at).slice(0,1)};
}
