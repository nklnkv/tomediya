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

const random = (lo,hi) => lo + Math.random() * (hi-lo);
const tau = Math.PI * 2;
const density = 1.24;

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
    bank.start = inset + x1 + (small ? 16 : 9);
    bank.span = width - inset + x2 - (small ? 16 : 9) - bank.start;
    bank.base = inset + y1 + bank.slope * (bank.start-inset-x1);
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
  const y = bank.top + (bank.base + bank.slope*x - depth[centre])*bank.scale;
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
  const {ctx,width,depth,span,slope,start,base} = bank;
  ctx.clearRect(0,0,width,28);
  ctx.save();
  ctx.transform(1,slope,0,1,start,14+base);
  const step = span/(depth.length-1);
  // A soft blue lip under the white ridge gives it volume on light posters.
  for (const shadow of [true,false]) {
    ctx.beginPath();
    ctx.moveTo(0,0);
    for (let i=1; i<depth.length; i++) {
      const a = -depth[i-1], b = -depth[i];
      ctx.quadraticCurveTo((i-1)*step,a,(i-.5)*step,(a+b)/2);
    }
    ctx.lineTo(span,0);
    for (let i=depth.length-1; i>0; i--) {
      const lip = shadow ? .32 : .095;
      ctx.quadraticCurveTo(i*step,depth[i]*lip,(i-.5)*step,(depth[i]+depth[i-1])*lip/2);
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
const gravity = 1250; // CSS pixels per second squared

function resetMotion() {
  clumps.length = 0;
  horizontal.position = vertical.position = undefined;
  horizontal.speed = vertical.speed = 0;
}

// Use scroll positions, not card bounds: hover, layout and the breathing
// animation of the first story must never shake the snow loose.
function sampleScroll(axis, position, dt) {
  const delta = position - (axis.position ?? position);
  axis.position = position;
  axis.before = axis.speed || 0;
  const speed = Math.max(-1200, Math.min(1200,delta/dt));
  axis.speed = axis.before + (speed-axis.before) * (1-Math.exp(-dt/.055));
  axis.acceleration = (axis.speed-axis.before)/dt;
  axis.delta = delta;
}

function shed(bank) {
  const {depth, target, powder, small, scale, span} = bank;
  const vx = small ? horizontal.before : 0, vy = vertical.before;
  const speed = Math.max(Math.hypot(vx,vy), Math.hypot(small ? horizontal.speed : 0,vertical.speed));
  if (speed < 80) {
    if (speed < 20) bank.cracks = null;
    return;
  }
  // Downward acceleration unloads the ledge. Sideways acceleration shears
  // the crust, and air resistance strips a little powder off a fast card.
  const shear = small ? Math.abs(horizontal.acceleration) : 0;
  const lift = Math.max(0,vertical.acceleration-gravity)/2100 + Math.max(0,shear-600)/4200;
  const load = Math.min(1,(speed-80)/130)*lift + Math.max(0,speed**2-200**2)/800**2;
  if (load < .04) return;
  // Start at the previous edge, before the card accelerated away.
  const edgeX = bank.left + bank.start*scale - (small ? horizontal.delta : 0);
  const edgeY = bank.top + bank.base*scale - vertical.delta;
  if (edgeY < -12 || edgeY > height+12) return;
  if (!bank.cracks) {
    bank.cracks = [];
    for (let start=1; start<depth.length-1;) {
      const end = Math.min(depth.length-1,start+Math.floor(random(3,small ? 8 : 10)));
      bank.cracks.push({start,end,grip:random(.04,1)});
      start = end;
    }
  }
  const step = span/(depth.length-1);
  for (const cut of bank.cracks) {
    if (load < cut.grip || cut.free || clumps.length >= 96) continue;
    cut.free = true;
    if (edgeX+cut.end*step*scale < 0 || edgeX+cut.start*step*scale > width) continue;
    // Detach a contiguous layer. Keep a little frost, and remove the same
    // fraction of pending snow so it cannot pop back after the scroll.
    const grains = [];
    let mass = 0, centre = 0;
    for (let i=cut.start; i<cut.end; i++) {
      if (depth[i] < .65) continue;
      const fraction = random(.63,.94);
      const amount = depth[i]*fraction;
      const r = Math.sqrt(amount*step/Math.PI);
      grains.push({x:i*step, y:amount/2-depth[i], r, offset:random(-1.25,1.25)*r});
      mass += amount;
      centre += i*step*amount;
      depth[i] -= amount;
      target[i] *= 1-fraction;
      powder[i] *= 1-fraction;
    }
    if (!mass) continue;
    bank.dirty = true;
    centre /= mass;
    for (const g of grains) g.x -= centre;
    clumps.push({
      grains, scale, age:0, angle:Math.atan(bank.slope), spin:random(-4,4),
      x:edgeX+centre*scale, y:edgeY+bank.slope*centre*scale,
      vx:vx+random(-48,48), vy:vy+random(-30,30),
      drag:random(.8,1.25)*(1.6+6/Math.sqrt(mass*step))
    });
  }
}

function fall(dt, wind) {
  for (let i=clumps.length-1; i>=0; i--) {
    const c = clumps[i];
    c.age += dt;
    // The pieces retain the card's momentum at release. Gravity and drag
    // now act in viewport space, independently of any subsequent scrolling.
    const damping = Math.exp(-c.drag*dt);
    const travel = (1-damping)/c.drag, terminal = gravity/c.drag;
    c.x += wind*dt + (c.vx-wind)*travel;
    c.y += terminal*dt + (c.vy-terminal)*travel;
    c.vx = wind + (c.vx-wind)*damping;
    c.vy = terminal + (c.vy-terminal)*damping;
    c.angle += c.spin*dt;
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
  if (now-last < 1000/40) return;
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
  for (const bank of banks) {
    shed(bank);
    if (!bank.dirty) continue;
    settleBank(bank,dt);
    paintBank(bank);
  }
  fall(dt,wind);
}

const toggle = document.createElement('button');
toggle.type = 'button';
toggle.className = 'snow-toggle';
toggle.setAttribute('aria-label','Снег');
toggle.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  ${[0,60,120].map(a=>`<path transform="rotate(${a} 12 12)" d="M12 2V22 M9 4L12 7L15 4 M9 20L12 17L15 20"/>`).join('')}
  <g><path d="M3 3L21 21" stroke="var(--bg)" stroke-width="5"/><path d="M3 3L21 21"/></g>
</svg>`;
document.querySelector('header').append(toggle);
let enabled = true;
function restorePreference() {
  try { enabled = localStorage.getItem('snow') !== 'off'; } catch {}
  update();
}
toggle.onclick = () => {
  enabled = !enabled;
  try { localStorage.setItem('snow',enabled ? 'on' : 'off'); } catch {}
  update();
};

function update() {
  cancelAnimationFrame(frame);
  resetMotion();
  toggle.hidden = !motion.matches;
  toggle.setAttribute('aria-pressed',String(enabled));
  toggle.title = enabled ? 'Выключить снег' : 'Включить снег';
  document.body.classList.toggle('snowing',motion.matches && enabled);
  if (!motion.matches || !enabled) {
    sky?.canvas.remove();
    sky = null;
    return;
  }
  if (document.hidden) return;
  if (!sky) {
    sky = canvas('snowfall',document.body);
    if (!sky) {
      toggle.hidden = true;
      return;
    }
    fit();
  }
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

window.addEventListener('resize', () => { if (sky) fit(); });
window.addEventListener('pageshow', event => { if (event.persisted) restorePreference(); });
window.addEventListener('storage', event => { if (event.key === 'snow') restorePreference(); });
document.addEventListener('visibilitychange',update);
document.addEventListener('close',update,true);
motion.addEventListener('change',update);
restorePreference();
