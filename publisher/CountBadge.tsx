export function CountBadge({count,attention=false}:{count:number;attention?:boolean}){
  return <span className={'count-badge'+(attention&&count>0?' count-badge--attention':'')}>{count}</span>;
}
