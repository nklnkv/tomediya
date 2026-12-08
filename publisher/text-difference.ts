type Run={text:string;changed:boolean};

/** Match individual characters so punctuation and several edits in one sentence stay precise. */
export function textDifference(before:string,after:string){
  const left=Array.from(before),right=Array.from(after);
  let head=0,tail=0;
  while(head<left.length&&head<right.length&&left[head]===right[head])head++;
  while(tail<left.length-head&&tail<right.length-head&&left[left.length-1-tail]===right[right.length-1-tail])tail++;
  const a=left.slice(head,left.length-tail),b=right.slice(head,right.length-tail);
  const oldRuns:Run[]=[],newRuns:Run[]=[];
  function append(runs:Run[],text:string,changed:boolean){
    if(!text)return;
    const last=runs.at(-1);
    if(last?.changed===changed)last.text+=text;
    else runs.push({text,changed});
  }
  function equal(text:string){append(oldRuns,text,false);append(newRuns,text,false);}
  equal(left.slice(0,head).join(''));
  // Bound memory for oversized descriptions imported from old spreadsheets.
  if(a.length*b.length>2_000_000){
    append(oldRuns,a.join(''),true);append(newRuns,b.join(''),true);
  }else{
    const stride=b.length+1, lengths=new Uint32Array((a.length+1)*stride);
    for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--){
      const k=i*stride+j;
      lengths[k]=a[i]===b[j]?1+lengths[k+stride+1]:Math.max(lengths[k+stride],lengths[k+1]);
    }
    let i=0,j=0;
    while(i<a.length||j<b.length){
      const k=i*stride+j;
      if(i<a.length&&j<b.length&&a[i]===b[j]){equal(a[i]);i++;j++;}
      else if(i<a.length&&(j===b.length||lengths[k+stride]>=lengths[k+1]))append(oldRuns,a[i++],true);
      else append(newRuns,b[j++],true);
    }
  }
  equal(left.slice(left.length-tail).join(''));
  return {oldRuns,newRuns};
}
