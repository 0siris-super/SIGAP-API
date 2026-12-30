/* ===== Konfigurasi ===== */
const CONFIG = {
  mode: 'mqtt',            // mode awal: 'mqtt' = data real dari HiveMQ, 'demo' = simulasi. Tombol di halaman bisa mengganti.
  mqtt: {
    url:  'wss://broker.hivemq.com:8884/mqtt', // broker publik HiveMQ, WebSocket + TLS
    user: '',                // broker publik tidak memakai username/password
    pass: '',
    root: 'sigapapi' // GANTI dengan kode acak milikmu, harus sama dengan TOPIC_ROOT di firmware
  },
  map: {
    googleKey: '',                 // isi API key Google Maps. Kosong = pakai peta cadangan (OpenStreetMap/satelit Esri)
    mapId: 'DEMO_MAP_ID'           // untuk uji coba; untuk produksi buat Map ID sendiri di Google Cloud Console
  },
  offlineMs: 15000,        // alat dianggap offline kalau tidak ada data baru selama sekian milidetik
  sound: {
    dir: 'assets/sound/',   // folder suara di repo. File per rumah: rumah-1.mp3, rumah-2.mp3, ... rumah-6.mp3
    ext: 'mp3',             // mp3, ogg, atau wav (ganti di sini kalau format filemu berbeda)
    volume: 1               // 0 sampai 1
  },
  smokeMax: 1023,          // skala maksimum asap dari ESP32 (fuzzy memakai 0-1023)
  T: { tw: 40, tf: 60, sw: 300, sf: 600 } // CADANGAN: hanya dipakai kalau ESP32 belum mengirim "level" (firmware lama)
};

/* ===== Data rumah: kode unik + posisi di denah ===== */
const houses = [
  { code:'SA-001', name:'Rumah 1', addr:'Marina Emas Selatan III No.17, Keputih', lat:-7.2895818, lng:112.8026105, link:'https://maps.app.goo.gl/PCJC1CYThCavUa5h7' },
  { code:'SA-002', name:'Rumah 2', addr:'Marina Emas Selatan III Blok E No.47, Keputih', lat:-7.289876, lng:112.8030502, link:'https://maps.app.goo.gl/o99bE6nsN9gMqger6' },
  { code:'SA-003', name:'Rumah 3', addr:'Marina Emas Selatan IV No.18, Keputih', lat:-7.2894464, lng:112.8032075, link:'https://maps.app.goo.gl/pLaR7pNNSsuihW1N6' },
  { code:'SA-004', name:'Rumah 4', addr:'Keputih, Surabaya', lat:-7.289193, lng:112.80264, link:'https://maps.app.goo.gl/bkhac6BVdrdADPuBA' },
  { code:'SA-005', name:'Rumah 5', addr:'Keputih, Surabaya', lat:-7.28943, lng:112.802421, link:'https://maps.app.goo.gl/3Hy4kMiex8qet5tWA' },
  { code:'SA-006', name:'Rumah 6', addr:'Keputih, Surabaya', lat:-7.288996, lng:112.802913, link:'https://maps.app.goo.gl/dsuvRhCynefM7H7o9' }
].map((h, i) => ({ ...h, sound: `${CONFIG.sound.dir}rumah-${i + 1}.${CONFIG.sound.ext}`, temp:28, smoke:80, flame:false, lastSeen:0, ack:false, lwt:false, level:null, fuzzy:null }));

const $ = s => document.querySelector(s);
const get = c => houses.find(h => h.code === c);
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const clock = ms => new Date(ms).toLocaleTimeString('id-ID');
const label = { safe:'Aman', warn:'Waspada', fire:'Kebakaran', ack:'Ditangani' };

/* Status resmi = hasil fuzzy dari ESP32 ("level": 0/1/2 atau safe/warn/fire). Dashboard TIDAK menghitung sendiri.
   Ambang suhu/asap di CONFIG.T hanya cadangan kalau ESP32 belum mengirim level. Tetap dipakai walau alat offline (data terakhir). */
const LV = { 0:'safe', 1:'warn', 2:'fire', 10:'safe', 50:'warn', 100:'fire', safe:'safe', aman:'safe', warn:'warn', waspada:'warn', fire:'fire', bahaya:'fire', kebakaran:'fire' };
const lvl = v => v == null ? null : (LV[String(v).toLowerCase()] || null);
const fromDevice = h => h.level != null || h.fuzzy != null;
/* batas keputusan fuzzy Sugeno (sama dengan ESP32): <35 Aman, 35-<70 Waspada (kuning, TANPA alarm), >=70 Kebakaran (alarm) */
const fromScore = z => z >= 70 ? 'fire' : z >= 35 ? 'warn' : 'safe';
const legacy = h => (h.flame || h.smoke >= CONFIG.T.sf || h.temp >= CONFIG.T.tf) ? 'fire'
  : (h.smoke >= CONFIG.T.sw || h.temp >= CONFIG.T.tw) ? 'warn' : 'safe';
const status = h => h.level || (h.fuzzy != null ? fromScore(h.fuzzy) : legacy(h));   // level ESP32 > skor fuzzy > ambang cadangan
const smokeZones = () => { const M = CONFIG.smokeMax; return [[0, M*.3, '#2F8F5B'], [M*.3, M*.6, '#D98A0B'], [M*.6, M, '#D62839']]; };
/* status yang ditampilkan: kebakaran yang sudah dimatikan dari web tampil sebagai "Ditangani" */
const shown = h => { const s = status(h); return (s === 'fire' && h.ack) ? 'ack' : s; };
/* online = ada data baru dalam offlineMs DAN broker tidak mengumumkan alat putus (LWT) */
const online = h => !h.lwt && h.lastSeen > 0 && Date.now() - h.lastSeen <= CONFIG.offlineMs;
const connText = h => online(h) ? 'Online' : (h.lastSeen ? 'Offline · ' + clock(h.lastSeen) : 'Belum ada data');
const activeFires = () => houses.filter(h => status(h) === 'fire' && !h.ack);
let selected = null;

/* ===== Pin rumah di peta (lampu di atas rumah) ===== */
const pins = {};
let focusMap = () => {};
houses.forEach(h => {
  const p = document.createElement('div');
  p.className = 'pin'; p.dataset.code = h.code; p.tabIndex = 0; p.setAttribute('role', 'button');
  p.setAttribute('aria-label', `${h.name}, kode ${h.code}`);
  p.innerHTML = `<div class="offtag">OFFLINE</div><div class="chip">${h.name}<small>${h.code}</small></div><div class="pl"><i></i></div><div class="tip"></div>`;
  p.onclick = () => openDetail(h.code);
  p.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(h.code); } };
  pins[h.code] = p;
});

/* ===== Bangun daftar rumah (merah) ===== */
$('#houseList').innerHTML = houses.map(h => `<li><button class="item" data-code="${h.code}">
  <span class="ico"></span>
  <span class="meta"><b>${h.name}</b><small>${h.code}, ${h.addr}</small>
  <span class="vals">Suhu <i data-t></i> &nbsp; Asap <i data-s></i></span></span>
  <span class="stat"><em class="badge"></em><small class="conn"></small></span></button></li>`).join('');
$('#simHouse').innerHTML = houses.map(h => `<option value="${h.code}">${h.name} (${h.code})</option>`).join('');

/* ===== Gauge ===== */
function gauge(id, max, zones) {
  const pt = (f, r) => { const a = Math.PI * (1 + f); return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]; };
  const arc = (f0, f1) => { const [x0,y0] = pt(f0,80), [x1,y1] = pt(f1,80); return `M${x0} ${y0}A80 80 0 0 1 ${x1} ${y1}`; };
  return `<svg viewBox="0 0 200 125" class="gauge" aria-hidden="true">
    ${zones.map(z => `<path d="${arc(z[0]/max, z[1]/max)}" stroke="${z[2]}"/>`).join('')}
    <g id="${id}" class="needle"><path d="M20 100L100 95L100 105Z"/></g><circle cx="100" cy="100" r="7"/>
    <text x="20" y="120">0</text><text x="180" y="120">${max}</text></svg>`;
}

/* ===== Detail rumah (gambar kedua) ===== */
function openDetail(code) {
  selected = code; const h = get(code);
  $('#detail').innerHTML = `<button class="back">Kembali ke daftar</button>
    <div class="dhead"><h2>${h.name}</h2><p>Kode alat ${h.code}, ${h.addr}</p>
      <p><a href="${h.link}" target="_blank" rel="noopener noreferrer">Buka lokasi rumah di Google Maps</a></p></div>
    <div class="ackbox" id="ackBox" hidden><p id="ackMsg"></p>
      <button class="ack-btn" id="ackBtn" type="button" data-ack="${h.code}">Stop alert &amp; suara</button></div>
    <section class="card"><h3>Koneksi alat</h3>
      <p class="read"><b id="vC"></b></p><small id="vCt"></small></section>
    <section class="card"><h3>Keputusan fuzzy (ESP32)</h3>
      <p class="read"><b id="vZ"></b></p><small id="vZs"></small></section>
    <section class="card"><h3>Suhu (DHT22)</h3>${gauge('nT',100,[[0,40,'#2F8F5B'],[40,60,'#D98A0B'],[60,100,'#D62839']])}
      <p class="read"><b id="vT"></b> °C</p></section>
    <section class="card"><h3>Asap (MQ-2)</h3>${gauge('nS',CONFIG.smokeMax,smokeZones())}
      <p class="read"><b id="vS"></b></p></section>
    <section class="card alarm" id="alarm">
      <svg viewBox="0 0 100 80"><path class="dome" d="M22 62V44a28 28 0 0 1 56 0v18Z"/><rect x="14" y="62" width="72" height="10" rx="3" fill="#1B2430"/>
      <path class="ray" d="M50 6V-2M18 18l-6-6M82 18l6-6M6 44H-2M94 44h8"/></svg>
      <div><h3>Sensor api</h3><p id="vF"></p></div></section>`;
  $('#listView').hidden = true; $('#detail').hidden = false; focusMap(h); render();
}
function closeDetail() { selected = null; $('#detail').hidden = true; $('#listView').hidden = false; render(); }

/* ===== Matikan status bahaya dari web (hanya mengatur tampilan di browser ini) ===== */
function ackFire(codes) {
  const targets = codes.map(get).filter(h => h && status(h) === 'fire' && !h.ack);
  if (!targets.length) return;
  const names = targets.map(h => h.name).join(', ');
  if (!confirm(`Stop alert dan suara untuk ${names}?\nStatus akan aktif lagi otomatis kalau terjadi kebakaran baru.`)) return;
  targets.forEach(h => { h.ack = true; });
  render();
}

/* ===== Render semua tampilan ===== */
function render() {
  /* status bahaya yang sudah dimatikan aktif kembali otomatis begitu kondisinya sempat normal */
  houses.forEach(h => { if (h.ack && status(h) !== 'fire') h.ack = false; });

  houses.forEach(h => {
    const s = shown(h), o = online(h) ? 'on' : 'off';
    const g = pins[h.code], it = $(`.item[data-code="${h.code}"]`), c = it.querySelector('.conn');
    g.dataset.s = s; g.dataset.o = o; g.classList.toggle('sel', h.code === selected);
    it.dataset.s = s; it.dataset.o = o; c.dataset.o = o;
    setText(it.querySelector('[data-t]'), h.temp.toFixed(0) + '°C');
    setText(it.querySelector('[data-s]'), h.smoke.toFixed(0));
    setText(it.querySelector('.badge'), label[s]);
    setText(c, connText(h));
  });

  const fires = activeFires();
  document.body.classList.toggle('has-fire', fires.length > 0);
  const msg = 'Kebakaran terdeteksi di ' + fires.map(h => `${h.name} (${h.code})` +
    (online(h) ? '' : ' - ALAT OFFLINE' + (h.lastSeen ? ', data terakhir ' + clock(h.lastSeen) : ''))).join(', ');
  ['#alertTop', '#alertBottom'].forEach(id => { $(id).hidden = !fires.length; setText($(id + ' span'), msg); });

  const off = houses.filter(h => !online(h)).length;
  setText($('#offInfo'), off ? `${off} alat offline` : '');

  if (selected) {
    const h = get(selected), on = online(h), st = status(h);
    $('#nT').style.transform = `rotate(${Math.min(Math.max(h.temp / 100, 0), 1) * 180}deg)`;
    $('#nS').style.transform = `rotate(${Math.min(Math.max(h.smoke / CONFIG.smokeMax, 0), 1) * 180}deg)`;
    setText($('#vT'), h.temp.toFixed(1)); setText($('#vS'), h.smoke.toFixed(0));
    $('#alarm').classList.toggle('on', h.flame);
    setText($('#vF'), (h.flame ? 'Api terdeteksi' : 'Tidak terdeteksi api') + (on ? '' : ' (data terakhir)'));
    $('#vC').dataset.o = on ? 'on' : 'off'; setText($('#vC'), on ? 'Online' : 'Offline');
    setText($('#vCt'), h.lastSeen ? 'Data terakhir diterima ' + clock(h.lastSeen) : 'Belum ada data dari alat');
    setText($('#vZ'), h.fuzzy != null ? h.fuzzy.toFixed(0) + ' / 100' : '-'); $('#vZ').dataset.s = st;
    setText($('#vZs'), (fromDevice(h) ? 'Status dari ESP32: ' : 'Status dihitung dashboard (ESP32 belum mengirim level): ') + label[st]);
    $('#ackBox').hidden = st !== 'fire';
    $('#ackBox').classList.toggle('done', h.ack);
    $('#ackBtn').hidden = h.ack;
    setText($('#ackMsg'), h.ack
      ? 'Status bahaya dimatikan. Akan aktif lagi otomatis kalau terjadi kebakaran baru.'
      : 'Status bahaya aktif' + (on ? '.' : '. Alat offline, ini data terakhir sebelum alat terputus.'));
  }
  syncSound();
}

/* ===== Interaksi ===== */
document.addEventListener('click', e => {
  const a = e.target.closest('.ack-btn');
  if (a) return ackFire(a.dataset.ack ? [a.dataset.ack] : activeFires().map(h => h.code));
  const t = e.target.closest('.house, .item');
  if (t) return openDetail(t.dataset.code);
  if (e.target.closest('.back')) return closeDetail();
  if (e.target.closest('.alert')) { const f = activeFires()[0]; if (f) openDetail(f.code); }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('house')) { e.preventDefault(); openDetail(e.target.dataset.code); }
});

/* Dipanggil oleh MQTT/WebSocket/Firebase: updateHouse('SA-002', {temp:70, smoke:800, flame:true}) */
function updateHouse(code, data) {
  const h = get(code); if (!h) return;
  const { ts, ...vals } = data;
  if ('level' in vals) vals.level = lvl(vals.level);   // terima 0/1/2 atau teks
  Object.assign(h, vals);
  h.lwt = false;
  h.lastSeen = ts ? (ts < 1e12 ? ts * 1000 : ts) : Date.now();
  render();
}
window.updateHouse = updateHouse;

/* ===== Sumber data: MQTT (real) ===== */
function setConn(t) { $('#conn').textContent = t; }
function startMqtt() {
  const m = CONFIG.mqtt;
  const c = mqtt.connect(m.url, {
    username: m.user || undefined, password: m.pass || undefined,
    reconnectPeriod: 3000, connectTimeout: 8000,
    clientId: 'web-' + Math.random().toString(16).slice(2, 10)   // harus unik tiap pengunjung
  });
  c.on('connect', () => { setConn('Terhubung ke HiveMQ, menunggu data alat'); c.subscribe([m.root + '/+/data', m.root + '/+/status']); });
  c.on('reconnect', () => setConn('Menyambung ulang ke HiveMQ...'));
  c.on('close', () => setConn('Terputus dari broker'));
  c.on('error', e => setConn('Gagal terhubung: ' + e.message));
  c.on('message', (topic, buf) => {
    const [, code, kind] = topic.split('/'), h = get(code), txt = buf.toString();
    if (!h) return;
    if (kind === 'status') { h.lwt = txt === 'offline'; render(); }      // "offline" dari LWT = alat putus
    else if (kind === 'data') {
      try { const d = JSON.parse(txt); updateHouse(code, { temp:+d.temp, smoke:+d.smoke, flame:!!d.flame, level:lvl(d.level), fuzzy:d.fuzzy == null ? null : +d.fuzzy }); }
      catch { console.warn('Data tidak valid:', txt); }
    }
  });
  return c;
}

/* ===== Sumber data: simulasi ===== */
const burning = new Set(), dead = new Set();
/* Simulasi MENIRU ESP32: menghitung skor 0-100 + level, lalu dikirim ke dashboard seperti data asli */
const mAman = x => x <= 300 ? 1 : x < 400 ? (400 - x) / 100 : 0;
const mSiaga = x => (x <= 300 || x >= 716) ? 0 : x <= 508 ? (x - 300) / 208 : (716 - x) / 208;
const mBahaya = x => x <= 600 ? 0 : x < 716 ? (x - 600) / 116 : 1;
const mRendah = t => t <= 35 ? 1 : t < 40 ? (40 - t) / 5 : 0;
const mSedang = t => (t <= 35 || t >= 56) ? 0 : t <= 45.5 ? (t - 35) / 10.5 : (56 - t) / 10.5;
const mTinggi = t => t <= 50 ? 0 : t < 56 ? (t - 50) / 6 : 1;
const FZ = [[[10,50,100],[100,100,100]], [[50,50,100],[100,100,100]], [[100,100,100],[100,100,100]]];
function simFuzzy(h) {   // sama dengan fuzzy di firmware ESP32 (Sugeno, 18 aturan)
  const r2 = x => Math.round(x * 100) / 100;
  const sm = [mAman(h.smoke), mSiaga(h.smoke), mBahaya(h.smoke)].map(r2);
  const tp = [mRendah(h.temp), mSedang(h.temp), mTinggi(h.temp)].map(r2);
  const fl = h.flame ? [0, 1] : [1, 0];
  let num = 0, den = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 3; k++) {
    const w = Math.min(sm[i], fl[j], tp[k]); num += w * FZ[i][j][k]; den += w;
  }
  return den > 0 ? num / den : 10;
}
function tick() {
  const now = Date.now();
  houses.forEach(h => {
    if (dead.has(h.code)) return;          // alat "mati": data berhenti, nilai terakhir tetap
    h.lastSeen = now;
    if (burning.has(h.code)) {
      h.temp = Math.min(98, h.temp + 3 + Math.random() * 3);
      h.smoke = Math.min(980, h.smoke + 60 + Math.random() * 60);
      h.flame = h.temp > 55;
    } else {
      h.temp += (28 - h.temp) * .3 + (Math.random() - .5);
      h.smoke += (80 - h.smoke) * .3 + (Math.random() - .5) * 10; h.flame = false;
    }
    h.fuzzy = simFuzzy(h); h.level = h.fuzzy >= 70 ? 'fire' : h.fuzzy >= 35 ? 'warn' : 'safe';
  });
  render();
}
$('#simFire').onclick = () => burning.add($('#simHouse').value);
$('#simOff').onclick = () => dead.add($('#simHouse').value);
$('#simOn').onclick = () => dead.delete($('#simHouse').value);
$('#simReset').onclick = () => { burning.clear(); dead.clear(); };

/* ===== Suara alarm per rumah =====
   Rumah N terbakar -> memutar assets/sound/rumah-N.mp3 (diulang). Kalau beberapa rumah terbakar, suaranya bergantian satu per satu.
   Tombol "Stop alert & suara" menghentikan suara rumah yang di-stop. Kalau file suara tidak ada, dipakai sirene bawaan. */
const SILENT = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
const snd = { audio: new Audio(), ctx: null, unlocked: false, muted: false, siren: null };
let playingCode = null;
const soundActive = () => houses.filter(h => status(h) === 'fire' && !h.ack);

function stopSiren() {
  const x = snd.siren; if (!x) return;
  clearInterval(x.t); clearTimeout(x.adv); try { x.o.stop(); } catch {} snd.siren = null;
}
function startSiren(h) {                         // cadangan kalau file suara tidak ditemukan
  if (snd.siren || !snd.ctx) return;
  const o = snd.ctx.createOscillator(), g = snd.ctx.createGain(), base = 500 + houses.indexOf(h) * 70;
  o.type = 'square'; g.gain.value = .15 * CONFIG.sound.volume; o.frequency.value = base;
  o.connect(g); g.connect(snd.ctx.destination); o.start();
  let hi = false;
  snd.siren = { o, t: setInterval(() => { hi = !hi; o.frequency.value = hi ? base * 1.5 : base; }, 400) };
  if (soundActive().length > 1) snd.siren.adv = setTimeout(advance, 6000);
}
function stopSound() { const a = snd.audio; a.onended = null; a.onerror = null; a.pause(); playingCode = null; stopSiren(); }
function advance() {                             // pindah ke rumah berikutnya yang masih terbakar
  const codes = soundActive().map(h => h.code);
  if (!codes.length) return stopSound();
  playHouse(codes[(codes.indexOf(playingCode) + 1) % codes.length]);
}
function playHouse(code) {
  const h = get(code), a = snd.audio;
  stopSiren(); playingCode = code;
  a.onended = advance; a.onerror = () => startSiren(h);
  a.src = h.sound; a.loop = soundActive().length === 1; a.volume = CONFIG.sound.volume;
  const p = a.play();
  if (p && p.catch) p.catch(e => { if (e.name === 'NotAllowedError') snd.unlocked = false; else startSiren(h); });
}
function syncSound() {
  const codes = soundActive().map(h => h.code);
  if (!codes.length || snd.muted) { if (playingCode) stopSound(); }
  else if (snd.unlocked) {
    if (playingCode && codes.includes(playingCode)) { snd.audio.loop = codes.length === 1; if (snd.audio.paused && !snd.siren) playHouse(playingCode); }
    else playHouse(codes[0]);
  }
  updateSoundBtn(codes.length > 0);
}
function updateSoundBtn(fire) {
  const b = $('#soundBtn'); if (!b) return;
  b.classList.toggle('need', fire && !snd.unlocked && !snd.muted);
  setText(b, !snd.unlocked ? (fire ? 'KLIK UNTUK MENGAKTIFKAN SUARA ALARM' : 'Aktifkan suara alarm')
    : snd.muted ? 'Suara alarm: MATI (klik untuk menyalakan)' : 'Suara alarm: AKTIF (klik untuk mematikan)');
}
/* Browser melarang suara otomatis sebelum pengguna berinteraksi. Klik/ketik apa saja di halaman membuka kunci ini. */
function unlockSound() {
  if (snd.unlocked) return;
  try { snd.ctx = snd.ctx || new (window.AudioContext || window.webkitAudioContext)(); snd.ctx.resume(); } catch {}
  const a = snd.audio; a.muted = true; a.src = SILENT;
  const p = a.play();
  if (p && p.then) p.then(() => { a.pause(); a.muted = false; snd.unlocked = true; syncSound(); }).catch(() => { a.muted = false; });
}
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlockSound, { passive: true }));
$('#soundBtn').onclick = () => { if (!snd.unlocked) return; snd.muted = !snd.muted; syncSound(); };

/* ===== Peta: Google Maps (kalau ada API key) atau peta cadangan Leaflet ===== */
let lf = null;
function leafletMap(note) {
  setText($('#mapNote'), note);
  if (typeof L === 'undefined') return setText($('#mapNote'), 'Pustaka peta gagal dimuat, cek koneksi internet.');
  if (lf) lf.remove();
  $('#map').innerHTML = '';
  lf = L.map('map', { maxZoom: 20 });
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri World Imagery' });
  sat.addTo(lf); L.control.layers({ Satelit: sat, Jalan: osm }).addTo(lf);
  houses.forEach(h => L.marker([h.lat, h.lng], { icon: L.divIcon({ html: pins[h.code], className: 'pin-wrap', iconSize: [76, 78], iconAnchor: [38, 78] }) }).addTo(lf));
  lf.fitBounds(houses.map(h => [h.lat, h.lng]), { padding: [70, 70], maxZoom: 19 });
  focusMap = h => lf.panTo([h.lat, h.lng]);
}
function startMap() {
  const k = CONFIG.map.googleKey;
  if (!k) return leafletMap('Peta cadangan (OpenStreetMap/Esri). Isi CONFIG.map.googleKey untuk memakai Google Maps.');
  window.gm_authFailure = () => leafletMap('Kunci Google Maps ditolak atau belum aktif, memakai peta cadangan.');
  window.__gm = async () => {
    try {
      const { Map, LatLngBounds } = await google.maps.importLibrary('maps');
      const { AdvancedMarkerElement } = await google.maps.importLibrary('marker');
      const map = new Map($('#map'), { center: { lat: -7.28942, lng: 112.80281 }, zoom: 19, mapTypeId: 'hybrid', mapId: CONFIG.map.mapId, streetViewControl: false });
      const b = new LatLngBounds();
      houses.forEach(h => { const pos = { lat: h.lat, lng: h.lng }; b.extend(pos); new AdvancedMarkerElement({ map, position: pos, content: pins[h.code] }); });
      map.fitBounds(b, 70);
      focusMap = h => map.panTo({ lat: h.lat, lng: h.lng });
      setText($('#mapNote'), 'Peta: Google Maps');
    } catch { leafletMap('Google Maps gagal dimuat, memakai peta cadangan.'); }
  };
  const sc = document.createElement('script');
  sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(k)}&v=weekly&loading=async&callback=__gm`;
  sc.async = true; sc.onerror = () => leafletMap('Google Maps tidak bisa dimuat, memakai peta cadangan.');
  document.head.appendChild(sc);
}
startMap();

/* ===== Ganti sumber data: 'mqtt' (real) atau 'demo' (simulasi) ===== */
let timer = null, client = null, current = null;
function setMode(m) {
  if (timer) { clearInterval(timer); timer = null; }
  if (client) { client.end(true); client = null; }
  current = m;
  houses.forEach(h => Object.assign(h, { temp:28, smoke:80, flame:false, lastSeen:0, ack:false, lwt:false, level:null, fuzzy:null }));  // buang data mode sebelumnya
  burning.clear(); dead.clear(); selected = null; $('#detail').hidden = true; $('#listView').hidden = false;
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  $('#simBox').hidden = m !== 'demo';
  setText($('#modeNote'), m === 'demo' ? 'Data buatan untuk uji tampilan, bukan dari alat.' : 'Data asli dari alat ESP32 lewat HiveMQ.');
  try { localStorage.setItem('sigapMode', m); } catch {}
  if (m === 'demo') { setConn('Mode simulasi aktif'); tick(); timer = setInterval(tick, 2000); }
  else if (typeof mqtt === 'undefined') setConn('Pustaka MQTT gagal dimuat, cek koneksi internet');
  else { setConn('Menyambung ke HiveMQ...'); client = startMqtt(); }
  render();
}
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
let saved = null; try { saved = localStorage.getItem('sigapMode'); } catch {}
setMode(saved === 'demo' || saved === 'mqtt' ? saved : CONFIG.mode);

/* cek status online/offline tiap detik, supaya alat yang berhenti kirim data langsung terdeteksi */
setInterval(render, 1000);
