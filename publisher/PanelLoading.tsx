import {Skeleton} from '@gravity-ui/uikit';

export function PanelLoading({label,portraits=false}:{label:string;portraits?:boolean}){
  return <div role="status" aria-label={label} className={portraits?'portrait-grid':'panel-skeleton'}>
    {Array.from({length:portraits?8:4},(_,i)=>portraits?<Skeleton key={i} variant="square" width="100%"/>:<Skeleton key={i} height={56}/>)}
  </div>;
}
