const templates = {
  'Лучший стендап':'4506:1935', 'Только новый стендап':'4506:1936',
  'Пенный стендап':'4506:2013', 'Пятничный стендап':'4506:2058',
  'Субботний стендап':'4506:2111', 'Длинный стендап':'4506:2168',
  'Ночной стендап':'4506:2213', 'Сольный концерт':'4506:2375',
  'Открытый микрофон':'4506:2436', 'Шоу №1':'4506:2505', 'Шоу №2':'4506:2605'
};
const formats = ['qtickets','post','story'];
figma.skipInvisibleInstanceChildren = false;
figma.showUI(__html__, {width:420,height:470});

async function setText(node, value) {
  const fonts = node.characters.length ? node.getRangeAllFontNames(0,node.characters.length) : [node.fontName];
  await Promise.all(fonts.map(font=>figma.loadFontAsync(font)));
  node.characters = value;
}

async function exportFrames(frames) {
  const images = {};
  for (const frame of frames) {
    const bytes = await frame.exportAsync({format:'PNG'});
    images[frame.getPluginData('format')] = figma.base64Encode(bytes);
  }
  return images;
}

async function render(message) {
  const set = await figma.getNodeByIdAsync(templates[message.template]);
  if (!set || set.type !== 'COMPONENT_SET') throw Error('Откройте файл tomediya_ann_new с шаблонами афиш.');
  const page = figma.currentPage;
  await page.loadAsync();
  const previous = page.children.filter(n=>n.getPluginData('posterJob')===message.jobId);
  if (previous.length===formats.length) return exportFrames(previous);
  const image = message.image && figma.createImage(figma.base64Decode(message.image));
  const event = message.event;
  let x = page.children.reduce((end,n)=>Math.max(end,n.x+n.width),0)+100;
  const frames = [];
  try {
    for (const format of formats) {
      const variant = set.children.find(n=>n.type==='COMPONENT' && Object.values(n.variantProperties||{}).includes(format));
      if (!variant) throw Error('В шаблоне отсутствует формат '+format);
      const instance = variant.createInstance();
      page.appendChild(instance);
      const frame = instance.detachInstance();
      frames.push(frame);
      frame.x=x; frame.y=0; x+=frame.width+80;
      frame.name=event.name+' · '+event.date+' '+event.time+' · '+format;
      frame.setPluginData('format',format);
      const info = frame.findOne(n=>n.name.toLowerCase()==='info');
      const group = info && info.type==='INSTANCE' ? info.detachInstance() : (info||frame);
      const fields = {name:event.name,description:event.caption,date:event.date,time:event.time};
      let titleFound=false;
      for (const node of group.findAll(n=>n.type==='TEXT')) {
        const field=node.name.toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(fields,field)) continue;
        await setText(node,fields[field]||'');
        if (field==='name') titleFound=true;
      }
      if (format==='qtickets') {
        const schedule=frame.findAll(node=>['date','time','date time'].includes(node.name.trim().toLowerCase()));
        for(const node of schedule)node.visible=false;
      }
      if (!titleFound) throw Error('В шаблоне '+format+' отсутствует текстовый слой name.');
      if (image) {
        const photo=frame.findOne(n=>['comedian','rectangle 30','people'].includes(n.name.toLowerCase()) && 'fills' in n);
        if (!photo) throw Error('В шаблоне '+format+' не найден слой для фотографии.');
        photo.fills=[{type:'IMAGE',scaleMode:'FILL',imageHash:image.hash}];
      }
    }
    const images=await exportFrames(frames);
    frames.forEach(frame=>frame.setPluginData('posterJob',message.jobId));
    figma.viewport.scrollAndZoomIntoView(frames);
    return images;
  } catch(error) {
    frames.forEach(frame=>frame.remove());
    throw error;
  }
}

figma.ui.onmessage=async message=>{
  try {
    if (message.type==='ready') figma.ui.postMessage({templates:Object.keys(templates)});
    if (message.type==='render') figma.ui.postMessage({images:await render(message)});
  } catch(error) { figma.ui.postMessage({error:String(error.message||error)}); }
};
