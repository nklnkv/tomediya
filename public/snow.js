import {random, sampleScroll, updateBank, advanceClump} from './snow-physics.js';

// The falling snow lives in viewport coordinates. Each drift belongs to its
// card so scrolling, hover and the 3D edge transitions move them together.
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const visible = new Set();
const ledges = new WeakMap();
const observer = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (isIntersecting) visible.add(target);
    else {
      visible.delete(target);
      ledges.get(target).cracks = null;
    }
  }
});

export function observe(node, offsets) {
  ledges.set(node, {offsets, small:node.classList.contains('story-icon')});
  observer.observe(node);
}

function canvas(className, parent) {
  const node = document.createElement('canvas');
  const ctx = node.getContext('2d');
  if (!ctx) return;
  node.className = className;
  node.setAttribute('aria-hidden','true');
  parent.append(node);
  return ctx;
}

function resize(ctx, w, h, ratio) {
  ctx.canvas.width = Math.round(w * ratio);
  ctx.canvas.height = Math.round(h * ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);
}

const tau = Math.PI * 2;
const density = 1.24;

// On a story the snow reaches the outer rim's rounded shoulders. Invert
// the upper cubic of roundedShape (radius 22) to get its drop at x.
// The ridge ends 16px from the corner, before the second cubic starts.
function storyDrop(x) {
  const radius = 22;
  if (x >= 2*radius) return 0;
  let lo = 0, hi = 1;
  for (let n=0; n<8; n++) {
    const t = (lo+hi)/2, u = 1-t;
    const along = 2*u*u*u + 3*1.05719*u*u*t + 3*.58579*u*t*t + .29289*t*t*t;
    if (along*radius > x) lo = t;
    else hi = t;
  }
  return radius*.29289*hi**3;
}

// The two corners come from the same contour that clips the artwork. Leave
// room for its rounded ends and the date above. Retain the snow on resize.
function measure(node) {
  const bank = ledges.get(node);
  const corners = bank.offsets();
  const width = node.offsetWidth;
  const {left, top, width:projected} = node.getBoundingClientRect();
  if (!width || !projected) return;
  const {small} = bank;
  if (!bank.ctx) {
    bank.ctx = canvas('snow-cap',node);
    if (!bank.ctx) return;
    const count = Math.ceil(width / 4);
    const phase = random(0,tau), drift = random(.24,.43);
    bank.target = new Float32Array(count+1);
    bank.powder = new Float32Array(count+1);
    bank.depth = new Float32Array(count+1);
    bank.packed = new Float32Array(count+1);
    bank.drop = new Float32Array(count+1);
    bank.limit = Array.from(bank.depth, (_,i) => {
      const t = i/count;
      const wave = Math.sin(i*drift+phase) + .65*Math.sin(i*.75-phase);
      return (small ? .55 : 1) * (9 + wave*1.7 + random(-.8,.8)) * Math.min(1,t*16,(1-t)*16);
    });
  }
  if (width !== bank.width || corners !== bank.corners) {
    const inset = small ? 8 : 0;
    const [[x1,y1],[x2,y2]] = corners;
    bank.slope = (y2-y1) / (width-2*inset+x2-x1);
    const margin = small ? 16 : 9;
    bank.start = inset + x1 + margin;
    bank.span = width - inset + x2 - margin - bank.start;
    bank.base = inset + y1 + bank.slope * (bank.start-inset-x1);
    if (small) {
      // Recompute only on a new contour. Overlap the antialiased edge slightly.
      bank.base += .4;
      const last = bank.drop.length-1;
      for (let i=0; i<=last/2; i++) {
        bank.drop[i] = bank.drop[last-i] = storyDrop(margin+i*bank.span/last);
      }
    }
    if (width !== bank.width) resize(bank.ctx,width,28,2);
    bank.width = width;
    bank.corners = corners;
    bank.dirty = true;
  }
  bank.scale = projected / width;
  bank.left = left;
  bank.top = top - originY;
  return bank;
}

function land(flake, previousY, bank) {
  const x = (flake.x-bank.left)/bank.scale - bank.start;
  if (x < 0 || x > bank.span) return false;
  const {depth,target,limit} = bank;
  const step = bank.span/(depth.length-1);
  const centre = Math.round(x/step);
  const y = bank.top + (bank.base + bank.slope*x + bank.drop[centre] - depth[centre])*bank.scale;
  // Test at each crossing so flakes can also reach the lower rows.
  if (previousY > y || flake.y < y || Math.random() > .5 || limit[centre]-target[centre] < .15) return false;
  const radius = (bank.small ? 12 : 24) + flake.size*4;
  for (let i=0; i<depth.length; i++) {
    const distance = (x - i*step)/radius;
    if (Math.abs(distance) >= 1) continue;
    const amount = (1-distance*distance)**2 * (2.1 + flake.size) * random(.8,1.2);
    // Calibrated with the denser snowfall to double the time to a 5px ridge.
    target[i] += Math.min(amount, (limit[i]-target[i])*.5) * .30;
  }
  bank.dirty = true;
  return true;
}

// Ease into each landing as well as out of it. Two successive low-pass
// filters preserve momentum when several flakes land in the same spot.
function settleBank(bank, dt) {
  const {depth,target,powder} = bank;
  const blend = 1 - Math.exp(-dt / .48);
  bank.dirty = false;
  for (let i=0; i<depth.length; i++) {
    if (target[i]-depth[i] < .005) {
      depth[i] = powder[i] = target[i];
      continue;
    }
    powder[i] += (target[i]-powder[i])*blend;
    depth[i] += Math.min(3*dt, (powder[i]-depth[i])*blend);
    bank.dirty = true;
  }
}

function paintBank(bank) {
  const {ctx,width,depth,drop,span,slope,start,base} = bank;
  ctx.clearRect(0,0,width,28);
  ctx.save();
  ctx.transform(1,slope,0,1,start,(bank.small ? 0 : 14)+base);
  const step = span/(depth.length-1);
  // A soft blue lip under the white ridge gives it volume on light posters.
  for (const shadow of [true,false]) {
    ctx.beginPath();
    ctx.moveTo(0,drop[0]);
    for (let i=1; i<depth.length; i++) {
      const a = drop[i-1]-depth[i-1], b = drop[i]-depth[i];
      ctx.quadraticCurveTo((i-1)*step,a,(i-.5)*step,(a+b)/2);
    }
    ctx.lineTo(span,drop[depth.length-1]);
    for (let i=depth.length-1; i>0; i--) {
      const lip = shadow ? .32 : .095;
      const a = drop[i]+depth[i]*lip, b = drop[i-1]+depth[i-1]*lip;
      ctx.quadraticCurveTo(i*step,a,(i-.5)*step,(a+b)/2);
    }
    ctx.fillStyle = shadow ? '#c1d9ee' : '#f5fbff';
    ctx.fill();
  }
  ctx.restore();
}

let width, height, originY, sky, frame, last;
let flakes = [];
const clumps = [];
const content = document.querySelector('.page-content');
const stories = document.getElementById('important-events');
const horizontal = {}, vertical = {};

function resetMotion() {
  clumps.length = 0;
  horizontal.position = vertical.position = undefined;
  horizontal.speed = vertical.speed = 0;
}

function fall(dt, wind) {
  for (let i=clumps.length-1; i>=0; i--) {
    const c = clumps[i];
    advanceClump(c,dt,wind);
    if (c.y > height+24 || c.x < -24 || c.x > width+24 || c.age > 3) {
      clumps.splice(i,1);
      continue;
    }
    sky.save();
    sky.translate(c.x,c.y);
    sky.rotate(c.angle);
    sky.scale(c.scale,c.scale);
    sky.globalAlpha = Math.max(0,Math.min(1,c.y/15,(height-c.y)/35,(3-c.age)/.4));
    const compact = 1-Math.exp(-c.age*15);
    sky.beginPath();
    for (const g of c.grains) {
      const x = g.x*(1-.72*compact);
      const y = g.y*(1-.65*compact) + g.offset*compact;
      const r = g.r*(1+.12*compact);
      sky.moveTo(x+r,y);
      sky.arc(x,y,r,0,tau);
    }
    sky.fill();
    sky.restore();
  }
}

function newFlake(scatter) {
  const depth = Math.random();
  return {
    x:Math.random()*width, y:scatter ? Math.random()*height : -8,
    size:.7 + depth**2 * 2.25, speed:random(34,58) + depth*52,
    alpha:.32 + depth*.58, phase:Math.random()*tau
  };
}

function fit() {
  const previousWidth = width;
  originY = sky.canvas.getBoundingClientRect().top;
  width = sky.canvas.clientWidth;
  height = sky.canvas.clientHeight;
  resize(sky,width,height,Math.min(devicePixelRatio,1.5));
  const count = Math.ceil(density * Math.min(260, width*height/4900));
  // Mobile browser controls can resize the viewport many times in one swipe.
  if (width !== previousWidth) {
    flakes = [];
    resetMotion();
  }
  flakes.length = Math.min(count,flakes.length);
  while (flakes.length < count) flakes.push(newFlake(true));
}

function drawFlake(f, time) {
  sky.globalAlpha = f.alpha*Math.max(0,Math.min(1,f.y/18,(height-f.y)/32));
  const tilt = f.phase + time*.9;
  sky.beginPath();
  sky.ellipse(f.x,f.y,f.size,f.size*(.8+.15*Math.sin(tilt)),tilt,0,tau);
  sky.fill();
}

function tick(now) {
  if (document.getElementById('booking')?.open) return;
  frame = requestAnimationFrame(tick);
  if (now-last < (clumps.length ? 15 : 25)) return;
  const dt = Math.min((now-last)/1000,.065);
  last = now;
  const time = now/1000;
  const wind = 13*Math.sin(time*.49) + 8*Math.sin(time*.83);
  sampleScroll(vertical,-window.scrollY-content.scrollTop,dt);
  sampleScroll(horizontal,-(stories?.scrollLeft || 0),dt);
  const banks = Array.from(visible,measure).filter(Boolean);
  sky.clearRect(0,0,width,height);
  sky.fillStyle = '#f6fbff';
  for (let i=0; i<flakes.length; i++) {
    const f = flakes[i], previousY = f.y;
    f.x += dt*(wind + 17*Math.sin(f.phase + time*1.4));
    f.y += dt*f.speed;
    if (f.x < -8) f.x += width+16;
    if (f.x > width+8) f.x -= width+16;
    if (f.y > height+8 || banks.some(bank => land(f,previousY,bank))) {
      flakes[i] = newFlake(false);
    } else drawFlake(f,time);
  }
  const scene = {horizontal,vertical,clumps,width,height};
  for (const bank of banks) {
    updateBank(bank,dt,scene);
    if (!bank.dirty) continue;
    settleBank(bank,dt);
    paintBank(bank);
  }
  fall(dt,wind);
}

function hangLights() {
  const colors = ['#ff4980','#ffdd34','#27e9d2'];
  const lights = document.createElementNS('http://www.w3.org/2000/svg','svg');
  lights.classList.add('viewport-lights');
  lights.setAttribute('aria-hidden','true');
  lights.setAttribute('focusable','false');
  lights.innerHTML = `
    <defs>
      <path id="led-dome" d="M-1.26 1L-1.2-.5a1.2 1.2 0 0 1 2.4 0L1.26 1Q1.27 1.32 1 1.37Q0 1.56-1 1.37Q-1.27 1.32-1.26 1Z"/>
      <linearGradient id="led-glass">
        <stop stop-color="#fff" stop-opacity=".6"/>
        <stop offset=".18" stop-color="#fff" stop-opacity=".14"/>
        <stop offset=".52" stop-opacity=".22"/>
        <stop offset=".83" stop-opacity=".52"/>
        <stop offset="1" stop-color="#fff" stop-opacity=".5"/>
      </linearGradient>
      <g id="led-lens">
        <use href="#led-dome" fill="currentColor" opacity=".31"/>
        <path d="M-.57 1.2V.12H-.4V1.2ZM.18 1.2V.44L-.24-.08H.76L.43.44V1.2Z" fill="#faf7e9" opacity=".46"/>
        <use href="#led-dome" fill="url(#led-glass)"/>
      </g>
      <g id="led-reflection" fill="none" stroke="white" stroke-linecap="round">
        <path d="M-.8-.43Q-.78-1.1-.22-1.24" stroke-width=".34" opacity=".85"/>
        <path d="M-.97 1.11Q0 1.37.97 1.11" stroke-width=".18" opacity=".48"/>
      </g>
      ${colors.map((color,i)=>`<radialGradient id="led-halo-${i}">
        <stop stop-color="${color}" stop-opacity=".98"/>
        <stop offset=".18" stop-color="${color}" stop-opacity=".68"/>
        <stop offset=".36" stop-color="${color}" stop-opacity=".27"/>
        <stop offset=".65" stop-color="${color}" stop-opacity=".075"/>
        <stop offset="1" stop-color="${color}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="led-core-${i}" cy=".56" r=".61">
        <stop offset=".16" stop-color="#fffef0"/>
        <stop offset=".44" stop-color="${color}"/>
        <stop offset=".8" stop-color="${color}" stop-opacity=".32"/>
        <stop offset="1" stop-color="${color}" stop-opacity=".8"/>
      </radialGradient>
      <g id="led-light-${i}">
        <ellipse rx="13" ry="4.7" fill="url(#led-halo-${i})"/>
        <use href="#led-dome" fill="url(#led-core-${i})"/>
        <rect x="-.33" y="-.45" width=".66" height="1" rx=".26" fill="#fffff4"/>
      </g>`).join('')}
    </defs>`;
  document.body.append(lights);

  function makeLamp(tone) {
    const period = Math.round(random(1900,2900));
    const phase = Math.round(random(0,period));
    lights.insertAdjacentHTML('beforeend',`<g class="led" color="${colors[tone]}">
      <use href="#led-lens"/>
      <use class="emission" href="#led-light-${tone}" style="animation-duration:${period}ms;animation-delay:-${phase}ms"/>
      <use href="#led-reflection"/>
    </g>`);
    return {
      node:lights.lastElementChild,
      tilt:random(3,17) * (Math.random()<.5 ? -1 : 1),
      offset:random(-.17,.17)
    };
  }

  // Keep angles, relative offsets and blink phases when mobile toolbars resize the window.
  const sides = [[],[],[],[]];
  const inset = 5.2;
  const rail = document.querySelector('nav .rail');
  new ResizeObserver(([{contentRect:{width,height}}])=>{
    const dates = rail?.getBoundingClientRect();
    const bounds = lights.getBoundingClientRect();
    sides.forEach((lamps,side)=>{
      let used = 0;
      function fill(start,end) {
        // Extra half-steps keep the corners clear and give the calendar arrows room.
        const count = Math.round((end-start)/36 - .4);
        const step = (end-start)/(count + .4);
        for (let i=0; i<count; i++) {
          const lamp = lamps[used] ??= makeLamp((used+side)%colors.length);
          const pos = start + step*(i + .7 + lamp.offset);
          const x = [pos,width-inset,width-pos,inset][side];
          const y = [inset,pos,height-inset,height-pos][side];
          const angle = 180 + side*90 + lamp.tilt;
          lamp.node.setAttribute('transform',`translate(${x} ${y}) rotate(${angle}) scale(.88 3)`);
          used++;
        }
      }
      if (dates && side%2 && dates.width && dates.left < bounds.left+22 && dates.right > bounds.right-22) {
        const start = side===1 ? dates.top-bounds.top : bounds.bottom-dates.bottom;
        fill(inset,start+8);
        fill(start+dates.height-8,height-inset);
      } else {
        fill(inset,(side%2 ? height : width)-inset);
      }
      while (lamps.length > used) lamps.pop().node.remove();
    });
  }).observe(lights);
}

hangLights();

function update() {
  cancelAnimationFrame(frame);
  resetMotion();
  document.body.classList.toggle('snowing',motion.matches);
  if (!motion.matches) {
    sky?.canvas.remove();
    sky = null;
    return;
  }
  if (document.hidden) return;
  if (!sky) {
    sky = canvas('snowfall',document.body);
    if (!sky) return;
    fit();
  }
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

window.addEventListener('resize', () => { if (sky) fit(); });
window.addEventListener('pageshow', event => { if (event.persisted) update(); });
document.addEventListener('visibilitychange',update);
document.addEventListener('close',update,true);
motion.addEventListener('change',update);
update();
