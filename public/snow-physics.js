export const random = (lo,hi) => lo + Math.random() * (hi-lo);
const gravity = 1250; // CSS pixels per second squared
const maxRise = 5; // CSS pixels above the break, even during a very fast flick
const maxLiftSpeed = Math.sqrt(2*gravity*maxRise);

// Use scroll positions, not card bounds: hover, layout and the breathing
// animation of the first story must never shake the snow loose.
export function sampleScroll(axis, position, dt) {
  const delta = position - (axis.position ?? position);
  axis.position = position;
  axis.before = axis.speed || 0;
  const speed = Math.max(-1200, Math.min(1200,delta/dt));
  axis.speed = axis.before + (speed-axis.before) * (1-Math.exp(-dt/.055));
  axis.acceleration = (axis.speed-axis.before)/dt;
  axis.delta = delta;
}

// Approximate pressure sintering on the timescale of an animation. Fresh
// deposits add to depth, while a deeper layer bonds faster at the base.
function bindSnow(bank,dt) {
  const {depth,packed} = bank;
  for (let i=1; i<depth.length-1; i++) {
    // The exposed surface has almost no overburden. Keep a loose skin.
    const loose = depth[i]-packed[i]-(bank.small ? .5 : 1);
    if (loose > .001) packed[i] += loose*(1-Math.exp(-dt*(.009+.004*depth[i])));
  }
}

// Prefer breaks at thin spots, without bridging a gap in the snow.
function fractures({depth,packed,small}) {
  const cuts = [];
  for (let start=1; start<depth.length-1;) {
    if (depth[start] < .65) { start++; continue; }
    let end = start+1;
    const reach = start+Math.floor(random(5,small ? 9 : 12));
    while (end<depth.length-1 && end<reach && depth[end]>=.65) {
      if (end-start>=3 && depth[end-1]>depth[end] && depth[end]<=depth[end+1]) break;
      end++;
    }
    let mass=0, bonded=0;
    for (let i=start; i<end; i++) {
      mass += depth[i];
      bonded += packed[i];
    }
    // Load grows with thickness, shear strength with the bonded fraction.
    const thickness = mass/(end-start)/(small ? 2.5 : 6);
    const grip = random(.08,.86)*(1+1.25*bonded/mass)/Math.min(1.45,.32+.85*thickness);
    cuts.push({start,end,grip});
    start = end;
  }
  return cuts;
}

export function updateBank(bank,dt,scene) {
  const {horizontal,vertical,clumps,width,height} = scene;
  bindSnow(bank,dt);
  const {depth, target, powder, packed, small, scale, span} = bank;
  const vx = small ? horizontal.before : 0, vy = vertical.before;
  const speed = Math.max(Math.hypot(vx,vy), Math.hypot(small ? horizontal.speed : 0,vertical.speed));
  if (speed < 80) {
    if (speed < 20) bank.cracks = null;
    return;
  }
  // Downward acceleration unloads the ledge. Sideways acceleration shears
  // the crust, and air resistance strips a little powder off a fast card.
  const normal = gravity-vertical.acceleration;
  const shear = Math.abs((small ? horizontal.acceleration : 0)-bank.slope*normal);
  const lift = Math.max(0,-normal)/2100;
  const slip = Math.max(0,shear-.5*Math.max(0,normal))/4200;
  const pressure = Math.max(0,speed**2-200**2)/800**2;
  const load = Math.min(1,(speed-80)/130)*(lift+slip) + pressure*gravity/Math.max(gravity,normal);
  if (load < .04) return;
  // Start at the previous edge, before the card accelerated away.
  const edgeX = bank.left + bank.start*scale - (small ? horizontal.delta : 0);
  const edgeY = bank.top + bank.base*scale - vertical.delta;
  if (edgeY < -12 || edgeY > height+12) return;
  // Braking dissipates energy at the rim. Do not launch a chunk with the
  // old, filtered scroll velocity once its support has stopped moving.
  const upward = Math.max(0,Math.min(-vy,-vertical.delta/dt));
  const launchY = vy<0 ? -maxLiftSpeed*Math.tanh(upward/maxLiftSpeed) : vy;
  bank.cracks ??= fractures(bank);
  const step = span/(depth.length-1);
  for (const cut of bank.cracks) {
    if (load < cut.grip || cut.free || clumps.length >= 96) continue;
    cut.free = true;
    if (edgeX+cut.end*step*scale < 0 || edgeX+cut.start*step*scale > width) continue;
    // Detach a contiguous layer. Keep a little frost, and remove the same
    // fraction of pending snow so it cannot pop back after the scroll.
    const grains = [];
    const peel = random(.74,.94);
    const chip = .35*(1-cut.grip/load);
    let mass = 0, centre = 0;
    for (let i=cut.start; i<cut.end; i++) {
      const taper = i===cut.start || i===cut.end-1 ? .7 : 1;
      const base = packed[i]*chip*taper;
      const amount = (depth[i]-packed[i])*peel*taper+base;
      if (amount < .35) continue;
      const r = Math.sqrt(amount*step/Math.PI);
      const drop = small ? bank.drop[i] : 0;
      grains.push({x:i*step, y:drop+amount/2-depth[i], r, offset:random(-1,1)*r});
      mass += amount;
      centre += i*step*amount;
      const retained = 1-amount/depth[i];
      packed[i] -= base;
      depth[i] -= amount;
      target[i] *= retained;
      powder[i] *= retained;
    }
    if (!mass) continue;
    bank.dirty = true;
    centre /= mass;
    for (const g of grains) g.x -= centre;
    clumps.push({
      grains, scale, age:0, angle:Math.atan(bank.slope), spin:random(-2.8,2.8),
      x:edgeX+centre*scale, y:edgeY+bank.slope*centre*scale,
      vx:vx+random(-24,24), vy:launchY,
      drag:.044/Math.sqrt(mass*step)
    });
  }
}

export function advanceClump(c,dt,wind) {
  c.age += dt;
  // Quadratic drag relative to the air slows small fragments more.
  const half = gravity*dt/2;
  const speed = Math.hypot(c.vx-wind,c.vy+half);
  const damping = 1/(1+c.drag*speed*dt);
  const vx = wind+(c.vx-wind)*damping, vy = (c.vy+half)*damping+half;
  c.x += (c.vx+vx)*dt/2;
  c.y += (c.vy+vy)*dt/2;
  c.vx = vx;
  c.vy = vy;
  c.angle += c.spin*dt;
}
