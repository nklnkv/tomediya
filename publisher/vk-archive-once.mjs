import {isDeepStrictEqual} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';

// Only advertised objects are targets. Group rows are checked for linkage, never written.
export function projection({plan,group,banner}){
  return {
    plan:plan.map(({id,status})=>({id,status})),
    group:group.map(({id,ad_plan_id,status})=>({id,ad_plan_id,status})),
    banner:banner.map(({id,ad_group_id,status})=>({id,ad_group_id,status}))
  };
}

function assert(ok){if(!ok)throw Error('archive_inventory_changed');}
function compare(before,now,done){
  for(const kind of ['plan','group','banner']){
    const entries=new Map(now[kind].map(row=>[row.id,row]));
    assert(entries.size===now[kind].length);
    for(const original of before[kind]){
      const current=entries.get(original.id);
      entries.delete(original.id);
      const childOfArchived=kind==='group'&&done.plan.has(original.ad_plan_id);
      if(!current){assert(childOfArchived||done[kind].has(original.id));continue;}
      assert(isDeepStrictEqual({...current,status:original.status},original));
      if(done[kind].has(original.id))assert(current.status==='deleted');
      else if(childOfArchived)assert([original.status,'deleted','blocked'].includes(current.status));
      else assert(current.status===original.status);
    }
    assert(!entries.size);
  }
}

export async function archiveOnce({client,before,authorize,wait=delay,progress}){
  const done={banner:new Set(),plan:new Set(),group:new Set()};
  let latest=before;
  for(const kind of ['banner','plan']){
    for(const {id,status} of before[kind]){
      if(status==='deleted')continue;
      assert(!done[kind].has(id)&&authorize());
      const step={kind,id};
      progress.push(step);
      const reply=await client.archive(kind,id);
      if(reply.rejected)return {rejected:reply.rejected,progress};
      assert([200,204].includes(reply.http));
      step.http=reply.http;
      done[kind].add(id);
      // Allow for propagation on VK's side. Only GET is repeated.
      for(const ms of [1250,2500,5000]){
        await wait(ms);
        latest=await client.list();
        const row=latest[kind].find(x=>x.id===id);
        if(!row||row.status==='deleted')break;
      }
      compare(before,latest,done);
      step.outcome=latest[kind].some(row=>row.id===id)?'deleted':'absent';
    }
  }
  return {progress,after:projection(latest)};
}
