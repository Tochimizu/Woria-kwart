import * as THREE from './vendor/three.module.js';

const $ = id => document.getElementById(id);
const roles = ['Vitesse', 'Direction', 'Tir'];
const roleIcons = ['↗', '↶', '✳'];
const defaults = [
  {accelerate: 'KeyW', brake: 'KeyS', boost: 'Space'},
  {left: 'KeyA', right: 'KeyD'},
  {aim_left: 'KeyA', aim_right: 'KeyD', shoot: 'KeyW', aim_center: 'KeyS'}
];
// KeyboardEvent.code describes physical positions: KeyW/KeyA are Z/Q on AZERTY.
const actionNames = {accelerate: 'Accélérer', brake: 'Freiner', boost: 'Boost', left: 'Tourner à gauche', right: 'Tourner à droite', aim_left: 'Viser à gauche', aim_right: 'Viser à droite', shoot: 'Tirer', aim_center: 'Recentrer la visée'};
let bindings;
try { bindings = JSON.parse(localStorage.getItem('woria-bindings')) || structuredClone(defaults); if (!Array.isArray(bindings) || bindings.length !== 3 || defaults.some((set, i) => Object.keys(set).some(k => typeof bindings[i]?.[k] !== 'string'))) throw Error(); } catch { bindings = structuredClone(defaults); }
let socket, identity, state, currentRole = 0, pendingBoost = false, intentionallyClosed = false, reconnectTimer, toastTimer, captureAction = null, draftBindings, offerId, lastHits = null;
const pressed = new Set();
const sessionKey = room => `woria-session-${room}`;

function show(id, visible) { $(id).classList.toggle('hidden', !visible); }
function toast(message) { $('toast').textContent = message; show('toast', true); clearTimeout(toastTimer); toastTimer = setTimeout(() => show('toast', false), 3500); }
function send(data) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data)); }
function setConnection(text, online) { $('connection').textContent = text; document.querySelector('.connection').classList.toggle('online', online); }
function keyName(code) {
  if (code === 'Space') return 'ESPACE';
  // Physical AZERTY positions, also works when input language is French.
  if (code === 'KeyW') return 'Z';
  if (code === 'KeyA') return 'Q';
  if (code === 'KeyQ') return 'A';
  if (code === 'KeyZ') return 'W';
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, 'FLÈCHE ').toUpperCase();
}
function connect(room, name, token) {
  clearTimeout(reconnectTimer);
  setConnection('CONNEXION…', false);
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${location.host}/ws`);
  socket.onopen = () => send({type: 'join', room, name, ...(token ? {token} : {})});
  socket.onmessage = ({data}) => {
    let message; try { message = JSON.parse(data); } catch { return; }
    if (message.event === 'joined') {
      identity = {id: message.id, room, name, token: message.token};
      sessionStorage.setItem(sessionKey(room), JSON.stringify(identity));
      history.replaceState(null, '', `/?room=${encodeURIComponent(room)}`);
      setConnection('CONNECTÉ', true);
      show('welcome', false); show('lobby', true);
    } else if (message.event === 'state') {
      state = message;
      const me = state.players.find(p => p.id === identity?.id);
      if (me) {
        if (currentRole !== me.role) { releaseKeys(); currentRole = me.role; }
        const hits = state.cars[me.team].hits;
        if (me.role === 2 && lastHits !== null && hits > lastHits) toast('Bille au but !');
        lastHits = hits;
        renderUI(me);
      }
    } else if (message.event === 'offer') {
      offerId = message.id; $('offer-text').textContent = `${message.name} souhaite échanger son poste avec toi.`;
      if (!$('offer-dialog').open) $('offer-dialog').showModal();
    } else if (message.event === 'notice') toast(message.message);
    else if (message.event === 'error') { intentionallyClosed = true; sessionStorage.removeItem(sessionKey(room)); identity = state = null; show('welcome', true); show('lobby', false); show('race', false); socket.close(); toast(message.message === 'Room full or game already started' ? 'Salon complet ou course déjà commencée.' : message.message); }
  };
  socket.onclose = () => {
    releaseKeys(); setConnection('DÉCONNECTÉ', false);
    if (!intentionallyClosed && identity?.room === room) {
      setConnection('RECONNEXION…', false);
      reconnectTimer = setTimeout(() => connect(room, name, identity.token), 1500);
    } else if (!identity && !intentionallyClosed) { show('welcome', true); toast('Connexion impossible. Vérifie le serveur et le code du salon.'); }
  };
}
$('join-form').addEventListener('submit', event => {
  event.preventDefault(); intentionallyClosed = false;
  const room = $('room').value.trim(), name = $('name').value.trim();
  if (!name || !room) return;
  let saved; try { saved = JSON.parse(sessionStorage.getItem(sessionKey(room))); } catch { /* ignore */ }
  connect(room, name, saved?.token);
});
$('leave').onclick = () => { intentionallyClosed = true; clearTimeout(reconnectTimer); if (identity) sessionStorage.removeItem(sessionKey(identity.room)); identity = state = null; socket?.close(); history.replaceState(null, '', '/'); show('welcome', true); show('lobby', false); show('race', false); };
$('ready').onclick = () => { const me = state?.players.find(p => p.id === identity?.id); if (me) send({type: 'ready', ready: !me.ready}); };
$('rematch').onclick = () => send({type: 'reset'});
$('copy-room').onclick = async () => { try { await navigator.clipboard.writeText(location.href); toast('Lien du salon copié !'); } catch { toast(`Partage le code : ${identity.room}`); } };
$('accept-offer').onclick = () => { send({type:'offer_reply', id:offerId, accept:true}); $('offer-dialog').close(); };
$('decline-offer').onclick = () => { send({type:'offer_reply', id:offerId, accept:false}); $('offer-dialog').close(); };

function renderUI(me) {
  const inLobby = state.phase === 'lobby';
  show('lobby', inLobby); show('race', !inLobby); show('welcome', false);
  if (inLobby) {
    $('room-label').textContent = identity.room;
    $('ready').innerHTML = me.ready ? 'ANNULER <span>↗</span>' : 'JE SUIS PRÊT <span>↗</span>';
    $('waiting').textContent = `${state.players.filter(p => p.ready).length} / 6 pilotes prêts · La course démarre quand tout le monde est prêt.`;
    const container = $('teams'); container.replaceChildren();
    for (let team = 0; team < 2; team++) {
      const block = document.createElement('div'); block.className = `team ${team ? 'orange' : ''}`;
      const title = document.createElement('h3'); title.innerHTML = `ÉQUIPE <span>${team ? '02 · SOLEIL' : '01 · AZUR'}</span>`; block.append(title);
      for (let role = 0; role < 3; role++) {
        const player = state.players.find(p => p.team === team && p.role === role);
        const button = document.createElement('button'); button.className = `slot ${player?.id === me.id ? 'mine' : ''}`; button.type = 'button';
        const icon = document.createElement('span'); icon.className = 'slot-icon'; icon.textContent = roleIcons[role];
        const info = document.createElement('span'); info.className = 'slot-info';
        const label = document.createElement('small'); label.textContent = roles[role].toUpperCase();
        const name = document.createElement('strong'); name.textContent = player ? `${player.name}${player.id === me.id ? ' (toi)' : ''}` : 'Place libre';
        const status = document.createElement('span'); status.className = 'slot-state'; status.textContent = player ? (player.ready ? '● PRÊT' : 'EN ATTENTE') : 'REJOINDRE +';
        info.append(label, name); button.append(icon, info, status);
        button.onclick = () => { if (player?.id !== me.id) send({type:'slot', team, role}); };
        block.append(button);
      }
      container.append(block);
    }
    return;
  }
  const car = state.cars[me.team];
  $('race-role').textContent = roles[me.role].toUpperCase();
  $('race-team').textContent = `ÉQUIPE ${me.team ? '02 · SOLEIL' : '01 · AZUR'}`;
  $('lap').innerHTML = `${Math.min(car.lap + 1, 3)} <i>/ 3</i>`;
  $('speed').textContent = Math.round(car.speed * 10);
  $('hp').textContent = '● '.repeat(car.hp).trim() + ' ○'.repeat(3 - car.hp);
  $('penalty').textContent = car.penalty_remaining > 0 ? `PÉNALITÉ ${car.penalty_remaining.toFixed(1)} S` : 'VOITURE OK';
  $('role-stat-label').textContent = ['BOOST', 'PROCHAIN REPÈRE', 'TIR'][me.role];
  $('role-stat').textContent = me.role === 0 ? (car.boost_remaining > 0 ? 'ACTIF' : car.boost_cooldown > 0 ? `${car.boost_cooldown.toFixed(1)} S` : 'PRÊT') : me.role === 1 ? `${car.checkpoint + 1} / 4` : car.shot_cooldown > 0 ? `${car.shot_cooldown.toFixed(1)} S` : 'PRÊT';
  const wrongWay = me.role === 1 && car.speed > 2 && (-car.y * Math.cos(car.heading) + car.x * Math.sin(car.heading)) < 0;
  $('controls-hint').textContent = wrongWay ? 'ATTENTION · CONTRESENS' : Object.entries(bindings[me.role]).map(([a,k]) => `${keyName(k)} ${actionNames[a]}`).join(' · ');
  show('crosshair', me.role === 2 && state.phase === 'racing');
  const overlay = state.phase !== 'racing'; show('overlay', overlay); show('rematch', ['finished','cancelled'].includes(state.phase));
  if (overlay) {
    $('overlay-title').textContent = state.phase === 'countdown' ? String(Math.max(1, Math.ceil(state.countdown))) : state.phase === 'paused' ? 'PAUSE' : state.phase === 'cancelled' ? 'COURSE ANNULÉE' : state.winner === null ? 'ÉGALITÉ' : state.winner === me.team ? 'VICTOIRE !' : 'BIEN JOUÉ !';
    $('overlay-text').textContent = state.phase === 'countdown' ? 'Préparez-vous au départ' : state.phase === 'paused' ? 'En attente du retour des pilotes…' : state.phase === 'cancelled' ? 'Un pilote ne s’est pas reconnecté à temps.' : state.winner === null ? 'Les deux équipes ont franchi la ligne ensemble.' : `L’équipe ${state.winner ? 'Soleil' : 'Azur'} remporte la course.`;
  }
}

function sendInput() {
  if (!identity || !state || state.phase !== 'racing') return;
  const input = {type:'input'};
  for (const [action, key] of Object.entries(bindings[currentRole])) input[action] = action === 'boost' ? pendingBoost : pressed.has(key);
  pendingBoost = false; send(input);
}
function releaseKeys() { pressed.clear(); pendingBoost = false; sendInput(); }
window.addEventListener('keydown', event => {
  if (captureAction !== null) {
    event.preventDefault(); if (event.key === 'Escape') { captureAction = null; drawBindings(); return; }
    draftBindings[captureAction] = event.code; captureAction = null; drawBindings(); return;
  }
  if ($('settings-dialog').open || $('offer-dialog').open || !state || state.phase !== 'racing') return;
  if (!Object.values(bindings[currentRole]).includes(event.code)) return;
  event.preventDefault(); if (!pressed.has(event.code) && bindings[currentRole].boost === event.code) pendingBoost = true;
  pressed.add(event.code); sendInput();
});
window.addEventListener('keyup', event => { if (pressed.has(event.code)) { event.preventDefault(); pressed.delete(event.code); sendInput(); } });
window.addEventListener('blur', releaseKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseKeys(); });
setInterval(sendInput, 250);

function drawBindings() {
  const container = $('bindings'); container.replaceChildren();
  for (const [action, code] of Object.entries(draftBindings)) {
    const row = document.createElement('div'); row.className = 'binding';
    const name = document.createElement('span'); name.textContent = actionNames[action];
    const button = document.createElement('button'); button.textContent = captureAction === action ? 'APPUYEZ…' : keyName(code); button.className = captureAction === action ? 'recording' : '';
    button.onclick = () => { captureAction = action; drawBindings(); };
    row.append(name, button); container.append(row);
  }
  const values = Object.values(draftBindings), duplicate = new Set(values).size !== values.length;
  $('binding-error').textContent = duplicate ? 'Chaque action de ce poste doit avoir une touche différente.' : '';
  $('save-bindings').disabled = duplicate || captureAction !== null;
}
$('settings').onclick = () => { releaseKeys(); draftBindings = {...bindings[currentRole]}; captureAction = null; drawBindings(); $('settings-dialog').showModal(); };
$('close-settings').onclick = () => $('settings-dialog').close();
$('reset-bindings').onclick = () => { draftBindings = {...defaults[currentRole]}; captureAction = null; drawBindings(); };
$('save-bindings').onclick = () => { if (new Set(Object.values(draftBindings)).size !== Object.keys(draftBindings).length) return; bindings[currentRole] = {...draftBindings}; localStorage.setItem('woria-bindings', JSON.stringify(bindings)); $('settings-dialog').close(); toast('Touches enregistrées.'); };
$('settings-dialog').addEventListener('close', () => { captureAction = null; });

// Three.js scene: world X/Y from the server becomes X/-Z in the scene.
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x9abdc5); scene.fog = new THREE.Fog(0x9abdc5, 105, 235);
const camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, .1, 400);
const renderer = new THREE.WebGLRenderer({canvas:$('scene'), antialias:true}); renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true;
scene.add(new THREE.HemisphereLight(0xe4f6ff, 0x617457, 2));
const sun = new THREE.DirectionalLight(0xfff1d0, 2.2); sun.position.set(-35, 75, 35); scene.add(sun);
const mat = (color, extra={}) => new THREE.MeshStandardMaterial({color, roughness:.8, ...extra});
function mesh(geometry, material, x=0, y=0, z=0) { const item = new THREE.Mesh(geometry, material); item.position.set(x,y,z); scene.add(item); return item; }
mesh(new THREE.PlaneGeometry(500,500), mat(0x75956d), 0,-.08,0).rotation.x = -Math.PI/2;
const track = mesh(new THREE.RingGeometry(35,60,128), mat(0x46525a), 0,.02,0); track.rotation.x = -Math.PI/2;
for (const radius of [35.1, 59.9]) { const line = mesh(new THREE.RingGeometry(radius-.25,radius+.25,128), mat(0xf1dfb8), 0,.04,0); line.rotation.x = -Math.PI/2; }
for (let i=0;i<64;i++) { const angle = i*Math.PI*2/64; const dash = mesh(new THREE.BoxGeometry(1.7,.04,.22), mat(0xe9dfbd), Math.cos(angle)*47.5,.07,-Math.sin(angle)*47.5); dash.rotation.y=angle+Math.PI/2; }
for (let i=0;i<10;i++) { const tile=mesh(new THREE.BoxGeometry(2.5,.06,2.2),mat(i%2 ? 0x253139 : 0xf6f1dc),36.25+i*2.5,.08,0); }
const treeTrunk = mat(0x795b43), treeLeaf=mat(0x3e765e);
for (let i=0;i<45;i++) { const a=i*2.399, r=72+(i%5)*8; const x=Math.cos(a)*r,z=Math.sin(a)*r; mesh(new THREE.CylinderGeometry(.4,.6,3,7),treeTrunk,x,1.5,z); mesh(new THREE.ConeGeometry(2.4+(i%3)*.4,6,7),treeLeaf,x,5,z); }
function makeCar(team) {
  const group = new THREE.Group(), paint=mat(team ? 0xf59a58 : 0x64bee0), dark=mat(0x182b35), white=mat(0xf7f1df);
  function part(geometry, material, x,y,z) { const p=new THREE.Mesh(geometry, material); p.position.set(x,y,z); group.add(p); return p; }
  part(new THREE.BoxGeometry(4.4,1.15,2.3),paint,0,1.1,0);
  part(new THREE.BoxGeometry(2, .8, 1.7),dark,-.45,2,0);
  part(new THREE.BoxGeometry(1.1,.12,2.1),white,.8,1.72,0);
  for(const x of [-1.4,1.4]) for(const z of [-1.25,1.25]) { const wheel=part(new THREE.CylinderGeometry(.58,.58,.4,12),dark,x,.58,z); wheel.rotation.x=Math.PI/2; }
  const arrow=part(new THREE.ConeGeometry(.6,1.3,4),white,0,3.8,0); arrow.rotation.z=-Math.PI/2;
  const turret = new THREE.Group(); turret.position.set(0,2.5,0); group.add(turret);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(2.7,.25,.25),dark); barrel.position.x=1; turret.add(barrel);
  if (team) { part(new THREE.BoxGeometry(.24,.15,2.32),dark,-.7,1.75,0); part(new THREE.BoxGeometry(.24,.15,2.32),dark,-1.2,1.75,0); }
  scene.add(group); return {group,turret};
}
const cars=[makeCar(0),makeCar(1)], bulletMeshes=new Map(), bulletGeometry=new THREE.SphereGeometry(.55,10,8), bulletMaterial=mat(0xf5ed8f,{emissive:0x8c7117});
let initialized=false;
function mapDraw(me) {
  const c=$('minimap'), ctx=c.getContext('2d'), s=c.width/2; ctx.clearRect(0,0,c.width,c.height);
  ctx.beginPath(); ctx.arc(s,s,65,0,Math.PI*2); ctx.strokeStyle='#7d8e90';ctx.lineWidth=28;ctx.stroke();
  ctx.beginPath();ctx.arc(s,s,65,0,Math.PI*2);ctx.strokeStyle='#d5dfd9';ctx.lineWidth=1;ctx.setLineDash([4,6]);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle='#f8efd5';ctx.fillRect(s+49,s-2,28,4);
  state.cars.forEach((car,i)=>{const x=s+car.x/60*78,y=s-car.y/60*78;ctx.save();ctx.translate(x,y);ctx.rotate(-car.heading);ctx.fillStyle=i?'#ffa46e':'#8bd7f3';ctx.beginPath();ctx.moveTo(7,0);ctx.lineTo(-5,-5);ctx.lineTo(-5,5);ctx.closePath();ctx.fill();if(i===me.team){ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke()}ctx.restore();});
}
const tmp = new THREE.Vector3();
function frame() {
  requestAnimationFrame(frame);
  if (state && identity) {
    const me=state.players.find(p=>p.id===identity.id);
    state.cars.forEach((c,i)=>{const g=cars[i].group;if(!initialized)g.position.set(c.x,0,-c.y);else g.position.lerp(tmp.set(c.x,0,-c.y),.16);const diff=Math.atan2(Math.sin(c.heading-g.rotation.y),Math.cos(c.heading-g.rotation.y));g.rotation.y+=diff*.16;cars[i].turret.rotation.y=c.aim;}); initialized=true;
    const ids=new Set(); for(const b of state.bullets){ids.add(b.id);if(!bulletMeshes.has(b.id)){const m=new THREE.Mesh(bulletGeometry,bulletMaterial);scene.add(m);bulletMeshes.set(b.id,m);}bulletMeshes.get(b.id).position.set(b.x,1.2,-b.y);}
    for(const [id,m] of bulletMeshes)if(!ids.has(id)){scene.remove(m);bulletMeshes.delete(id);}
    if(me && state.phase!=='lobby') {const c=state.cars[me.team],g=cars[me.team].group, angle=c.heading+(me.role===2?c.aim:0); camera.position.lerp(tmp.set(g.position.x-Math.cos(angle)*13,7.5,g.position.z+Math.sin(angle)*13),.06);camera.lookAt(g.position.x+Math.cos(angle)*8,1.5,g.position.z-Math.sin(angle)*8);mapDraw(me);}
    else {const t=performance.now()*.00008;camera.position.set(Math.cos(t)*88,43,Math.sin(t)*88);camera.lookAt(0,0,0);}
  } else {const t=performance.now()*.00008;camera.position.set(Math.cos(t)*88,43,Math.sin(t)*88);camera.lookAt(0,0,0);}
  renderer.render(scene,camera);
}
window.addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
const roomFromUrl=new URLSearchParams(location.search).get('room');
if(roomFromUrl) {
  $('room').value=roomFromUrl;
  try { const saved=JSON.parse(sessionStorage.getItem(sessionKey(roomFromUrl))); if(saved?.name && saved?.token) { $('name').value=saved.name; connect(roomFromUrl,saved.name,saved.token); } } catch { /* No saved session. */ }
}
frame();
