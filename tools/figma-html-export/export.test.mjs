import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

test('installed Figma plugin keeps nested flow, dynamic title and ticket component',async()=>{
  const text=(name,characters,width)=>({
    type:'TEXT',name,characters,width,height:20,visible:true,fontName:{family:'Martian Grotesk'},
    fontSize:14,lineHeight:{unit:'PIXELS',value:16},textAlignHorizontal:'LEFT',
    layoutSizingHorizontal:'FILL',layoutSizingVertical:'HUG',absoluteBoundingBox:{x:0,y:0,width,height:20}
  });
  const group=(name,mode,children,width,height)=>({
    type:'FRAME',name,width,height,visible:true,layoutMode:mode,children,
    paddingTop:4,paddingRight:8,paddingBottom:4,paddingLeft:8,itemSpacing:6,
    primaryAxisAlignItems:'MIN',counterAxisAlignItems:'CENTER',absoluteBoundingBox:{x:0,y:0,width,height},
    async getCSSAsync(){return {background:'#123456'};},
    async exportAsync(){return '<svg xmlns="http://www.w3.org/2000/svg"/>';},
    findAll(fn){return children.flatMap(c=>[...(fn(c)?[c]:[]),...(c.findAll?.(fn)||[])]);}
  });
  const button=group('buttonAlternate','HORIZONTAL',[text('label','Купить',62)],80,28);
  button.type='INSTANCE';
  const variants=['default','hover','pressed'].map(state=>({
    ...button,id:state,name:'state='+state,type:'COMPONENT',variantProperties:{state},
    opacity:state==='pressed'?0.5:1
  }));
  const set={type:'COMPONENT_SET',children:variants};
  for(const variant of variants)variant.parent=set;
  button.getMainComponentAsync=async()=>variants[0];
  button.layoutSizingHorizontal='HUG';
  const frame=group('site','HORIZONTAL',[text('name','Название',200),button],375,210);
  frame.strokes=[{type:'SOLID',color:{r:1,g:0,b:0}}];
  frame.strokeAlign='CENTER';frame.strokeWeight=4;
  function parents(n){for(const c of n.children||[]){c.parent=n;parents(c);}}
  parents(frame);frame.parent={type:'PAGE'};
  let result;
  const figma={mixed:Symbol(),currentPage:{selection:[frame]},showUI(){},ui:{postMessage(msg){result=msg;}}};
  vm.runInNewContext(await readFile(new URL('plugin.js',import.meta.url),'utf8'),{figma,__html__:''});
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  const [title,buy]=result.files[0].flow.children;
  const root=result.files[0].flow;
  assert.match(root.css['box-shadow'],/^0 0 0 2px/);
  assert.equal(root.children.at(-1).role,'stroke');
  assert.match(root.children.at(-1).css['box-shadow'],/^inset 0 0 0 2px/);
  assert.equal(title.role,'name');
  assert.equal(title.css.flex,'1 1 0%');
  assert.equal(buy.role,'button');
  assert.equal(buy.css.width,'fit-content');
  assert.deepEqual(Array.from(buy.children,c=>c.buttonState),['default','hover','pressed']);
  assert.equal(buy.children[2].css.opacity,0.5);
  assert.equal(buy.children[0].css.padding,'4px 8px 4px 8px');
  assert.equal(buy.children[0].children[0].text,'Купить');

  const icon=group('icon','NONE',[],140,140);
  const border=group('border','NONE',[],124,124);
  const inner=group('inner','NONE',[],112,112);
  inner.absoluteBoundingBox={x:14,y:14,width:112,height:112};
  inner.constraints={horizontal:'STRETCH',vertical:'STRETCH'};
  const photo=group('Ellipse 209','NONE',[],112,112);
  photo.type='VECTOR';photo.fills=[{type:'IMAGE',scaleMode:'FILL'}];
  photo.vectorPaths=[{data:'M0 0 L112 0 L56 112 Z'}];photo.exportAsync=async()=>new Uint8Array();
  figma.base64Encode=()=>'';
  inner.children=[photo];icon.children=[border,inner];
  const important=group('Property 1=Important','VERTICAL',[icon],140,186);
  important.type='COMPONENT';important.findOne=()=>icon;
  important.parent={type:'COMPONENT_SET',name:'битва'};parents(important);
  figma.currentPage.selection=[important];
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  const file=result.files[0];assert.equal(file.width,140);assert.equal(file.size[1],186);
  assert.equal(file.flow.children.length,1);
  const exported=file.flow.children[0];assert.equal(exported.css.left,'14px');assert.equal(exported.css.right,'14px');
  const portrait=exported.children[0];assert.equal(portrait.groupPhoto,true);
  assert.equal(portrait.mask.path,photo.vectorPaths[0].data);
  assert.equal(portrait.children[0].photo,true);
  assert.equal(portrait.children[0].css['object-fit'],'cover');

  const banner=group('Property 1=banner','NONE',[photo],344,115);
  banner.type='COMPONENT';banner.parent=important.parent;parents(banner);
  photo.fills=[{type:'IMAGE',scaleMode:'CROP',imageTransform:[[1,0,0],[0,0.25,0.375]]}];
  figma.currentPage.selection=[banner];
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  assert.equal(result.files[0].format,'banner');
  const cropped=result.files[0].flow.children[0];
  assert.ok(cropped.groupPhoto);
  assert.deepEqual({...cropped.children[0].crop},{width:'100%',height:'400%',left:'0%',top:'-150%'});
  figma.currentPage.selection=[important];

  const smoke=group('smoke','NONE',[],112,112);
  const cyan={r:0,g:1,b:1,a:1},pink={r:1,g:0,b:0.5,a:1};
  Object.assign(smoke,{type:'VECTOR',opacity:1,strokes:[],effects:[],
    fillGeometry:[{windingRule:'EVENODD',data:'M0 0h112v112z'}],
    fills:[{type:'GRADIENT_ANGULAR',opacity:1,blendMode:'NORMAL',gradientTransform:[[1,0,0],[0,1,0]],
      gradientStops:[{position:0,color:cyan},{position:0.5,color:cyan},{position:0.5001,color:pink},{position:1,color:pink}]}]});
  smoke.exportAsync=async()=>{throw Error('unexpected raster export');};
  figma.base64Encode=bytes=>Buffer.from(bytes).toString('base64');
  inner.children.push(smoke);parents(important);
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  const artwork=result.files[0].flow.children[0].children[1].children[0].src;
  assert.ok(artwork.startsWith('data:image/svg+xml;base64,'));
  const svg=Buffer.from(artwork.split(',')[1],'base64').toString();
  assert.match(svg,/clip-rule="evenodd" d="M0 0h112v112z"/);
  assert.match(svg,/#ff0080/);

  const og=group('Property 1=OpenGraph','NONE',[text('name','Тест',800)],1200,630);
  og.type='COMPONENT';og.parent=important.parent;parents(og);
  og.getCSSAsync=async()=>({});
  og.fills=[{...smoke.fills[0],type:'GRADIENT_LINEAR'}];
  figma.currentPage.selection=[og];
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  assert.equal(result.files[0].format,'opengraph');
  assert.match(result.files[0].flow.css.background,/^linear-gradient/);
  assert.equal(result.files[0].flow.children[0].role,'name');
  og.fills=[{...smoke.fills[0],gradientTransform:[[-1,0,1],[0,-1,1]]}];
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  assert.match(result.files[0].flow.css.background,/^conic-gradient\(from -90deg at 50% 50%, rgba\(0,255,255,1\) 0deg,/);
  for(const count of [4,6]){
    const portraits=Array.from({length:count},(_,i)=>({
      ...group('comedian '+(i+1),'NONE',[],100,100),type:'VECTOR',
      vectorPaths:[{data:'M0 0 L100 0 L100 100 Z'}],fills:[{type:'IMAGE'}]
    }));
    const poster=group('Property 1=post','NONE',portraits,1080,1350);
    poster.type='COMPONENT';poster.parent=important.parent;parents(poster);
    figma.currentPage.selection=[poster];
    await figma.ui.onmessage({type:'export'});
    assert.equal(result.error,undefined);
    const layers=result.files[0].flow.children;
    assert.deepEqual(Array.from(layers,layer=>layer.slot),Array.from({length:count},(_,i)=>i+1));
    for(let i=0;i<count;i++){
      const {src,css}=layers[i].children[0];
      assert.equal(src,'{{PHOTO}}');
      assert.equal(css.width,(count/2*100)+'%');
      assert.equal(css.height,'200%');
      assert.equal(css.left,(-100*(i%(count/2)))+'%');
      assert.equal(css.top,(-100*Math.floor(i/(count/2)))+'%');
    }
    if(count===6){
      portraits.reverse();
      await figma.ui.onmessage({type:'export'});
      const sixth=result.files[0].flow.children[0];
      assert.equal(sixth.slot,6);
      assert.equal(sixth.children[0].css.left,'-200%');

      const branch=group('illustration','NONE',portraits,300,120);
      branch.absoluteBoundingBox.x=37.5;
      portraits[0].absoluteBoundingBox={x:112.5,y:12,width:60,height:60};
      const quiz=group('Property 1=site','NONE',[text('time','20:00',60),button,branch],375,210);
      quiz.type='COMPONENT';quiz.parent={type:'COMPONENT_SET',name:'бжв'};parents(quiz);
      figma.currentPage.selection=[quiz];
      await figma.ui.onmessage({type:'export'});
      assert.equal(result.error,undefined);
      assert.equal(result.title,'большая жирная викторина');
      quiz.parent.children=[quiz];
      figma.currentPage.selection=[quiz.parent];
      await figma.ui.onmessage({type:'export'});
      assert.equal(result.title,'большая жирная викторина');
      const tree=result.files[0].flow.children[2];
      assert.equal(tree.css.width,'min(300px, 100% - 75px)');
      assert.equal(tree.css['padding-bottom'],'min(120px, 40% - 30px)');
      assert.equal(tree.children[0].css.left,'25%');
      assert.equal(tree.children[0].css.top,'10%');
      assert.equal(tree.children[0].css.width,'20%');
      assert.equal(tree.children[0].css.height,'50%');
      assert.equal(tree.children[0].slot,6);

      const copy=group('copy','VERTICAL',[text('description','Подпись',780),text('name','Название',780)],780,78);
      const row=group('info','HORIZONTAL',[copy],1000,78);
      const story=group('Property 1=story','NONE',[row,branch],1080,1920);
      story.type='COMPONENT';story.parent=quiz.parent;parents(story);
      figma.currentPage.selection=[story];
      await figma.ui.onmessage({type:'export'});
      assert.equal(result.error,undefined);
      const column=result.files[0].flow.children[0].children[0];
      const caption=column.children[0];
      assert.equal(caption.css['max-width'],'360px');
      assert.equal(caption.css.top,undefined);
      assert.equal(column.css.top,'18px');
      assert.equal(result.files[0].flow.children[1].css.width,'300px');

      figma.currentPage.selection=[poster];parents(poster);
      portraits.pop();
      await figma.ui.onmessage({type:'export'});
      assert.match(result.error,/comedian 6/);
    }
  }
  figma.currentPage.selection=[important];

  const heart=group('heart','NONE',[],87,69);
  heart.type='VECTOR';heart.effects=[];heart.strokes=[];heart.fills=[];
  const heartSvg=await readFile(new URL('../../publisher/bundled/podkaty/heart.svg',import.meta.url),'utf8');
  const tileSvg=await readFile(new URL('../../publisher/bundled/podkaty/tile.svg',import.meta.url),'utf8');
  heart.exportAsync=async options=>{assert.equal(options.format,'SVG_STRING');return heartSvg;};
  const illustration=group('illustration','NONE',[{...heart,rotation:30}],90,80);
  illustration.exportAsync=async options=>{
    assert.equal(options.useAbsoluteBounds,true);
    return heartSvg;
  };
  inner.children=[illustration];parents(important);
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  const originalArt=result.files[0].flow.children[0].children[0];
  assert.equal(originalArt.children[0].src,'data:image/svg+xml;base64,'+Buffer.from(heartSvg).toString('base64'));
  illustration.children.push(text('name','Название',90));parents(important);
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  assert.equal(result.files[0].flow.children[0].children[0].children[1].role,'name');
  inner.fills=[{type:'PATTERN',sourceNodeId:'tile',tileType:'RECTANGULAR',spacing:{x:0,y:0},
    opacity:1,scalingFactor:0.25}];
  figma.getNodeByIdAsync=async id=>{assert.equal(id,'tile');return {type:'FRAME',width:400,height:400,
    exportAsync:async options=>{assert.equal(options.format,'SVG_STRING');return tileSvg;}};};
  inner.children=[heart];parents(important);
  await figma.ui.onmessage({type:'export'});
  assert.equal(result.error,undefined);
  const art=result.files[0].flow.children[0];
  assert.equal(art.css['background-image'],'url(data:image/svg+xml;base64,'+Buffer.from(tileSvg).toString('base64')+')');
  assert.equal(art.css['background-size'],'100px 100px');
  assert.equal(art.children[0].children[0].src,'data:image/svg+xml;base64,'+Buffer.from(heartSvg).toString('base64'));

});
