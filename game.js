
const $ = s => document.querySelector(s);
const fmt = n => n >= 1000 ? (n / 1000) + 'K' : n;
const CHIPS = [50, 100, 500, 2000, 10000, 50000];
const BUYIN = [10, 100, 1000, 10000, 100000];

let db = JSON.parse(localStorage.getItem('bacc_db') || '{}');
let manual = false, covers = 0, release = null, opens = [];
let user, sel = 50, bets = {}, last = {}, shoe = [], busy = false;

const save = () => localStorage.setItem('bacc_db', JSON.stringify(db));
const go = id => {
  document.querySelectorAll('.view').forEach(v =>
    v.classList.toggle('on', v.id === id)
  );
  refresh();
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Supabase: บันทึกข้อมูลอุปกรณ์เมื่อยินยอม ---------- */

const SUPABASE_URL = 'https://rkixtzorffgpkucnpxvd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_eSE3t7Z9abKkxuRcz3NczA_f-Bu8pZ-';
const CONSENT_KEY = 'bacc_device_consent';

function detectDeviceType(uaData) {
  const ua = navigator.userAgent || '';

  if (uaData && typeof uaData.mobile === 'boolean') {
    if (uaData.mobile) return 'mobile';
  }

  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return 'tablet';
  if (/Android/i.test(ua) && !/Mobile/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return 'mobile';

  return 'desktop';
}

function detectOS(uaData) {
  const ua = navigator.userAgent || '';
  const platform = uaData?.platform || navigator.platform || '';

  if (/Windows/i.test(platform) || /Windows/i.test(ua)) return 'Windows';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Mac/i.test(platform) || /Mac OS/i.test(ua)) return 'macOS';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Linux/i.test(platform) || /Linux/i.test(ua)) return 'Linux';

  return 'unknown';
}

function detectBrowser() {
  const ua = navigator.userAgent || '';

  if (/Edg\//i.test(ua)) return 'Edge';
  if (/OPR\//i.test(ua)) return 'Opera';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Chrome\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';

  return 'unknown';
}

async function getDeviceInfo() {
  const uaData = navigator.userAgentData || null;

  let model = 'unknown';

  // ใช้เฉพาะข้อมูลที่เบราว์เซอร์เปิดเผยให้
  // ไม่สร้าง fingerprint และไม่ใช้ข้อมูลระบุตัวบุคคล
  if (uaData && typeof uaData.getHighEntropyValues === 'function') {
    try {
      const details = await uaData.getHighEntropyValues(['model']);
      if (details.model) model = details.model;
    } catch (e) {
      // เบราว์เซอร์ไม่อนุญาตให้เข้าถึงรุ่นอุปกรณ์
    }
  }

  return {
    device_type: detectDeviceType(uaData),
    operating_system: detectOS(uaData),
    browser: detectBrowser(),
    device_model: model
  };
}

async function saveVisitor() {
  try {
    const device = await getDeviceInfo();

    const response = await fetch(
      `${SUPABASE_URL}/rest/v1/visitors`,
      {
        method: 'POST',
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify(device)
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error('บันทึกข้อมูลผู้เข้าชมไม่สำเร็จ:', errorText);
    } else {
      console.log('บันทึกข้อมูลอุปกรณ์สำเร็จ');
    }
  } catch (error) {
    console.error('Supabase connection error:', error);
  }
}

/* ---------- จัดการการยินยอม ---------- */

function finishLogin(n) {
  if (!n) return;

  if (!db[n]) {
    db[n] = {
      bal: 1000,
      hist: [],
      stat: { r: 0, w: 0, net: 0 }
    };
  }

  user = n;
  localStorage.setItem('bacc_last', n);
  save();
  go('lobby');
}


function requestLogin() {
  const n = $('#name').value.trim();
  if (!n) return;

  const consent = localStorage.getItem(CONSENT_KEY);

  // เคยยินยอมแล้ว ไม่ต้องถามอีก
  if (consent === 'yes') {
    finishLogin(n);
    saveVisitor();
    return;
  }

  // ยังไม่เคยยินยอม หรือเคยปฏิเสธ ให้ถามใหม่
  $('#consentDialog').hidden = false;

  $('#consentAccept').onclick = () => {
    localStorage.setItem(CONSENT_KEY, 'yes');
    $('#consentDialog').hidden = true;

    finishLogin(n);
    saveVisitor();
  };

  $('#consentDecline').onclick = () => {
    // ไม่บันทึกสถานะปฏิเสธ เพื่อให้ถามใหม่ในการเข้าสู่ระบบครั้งถัดไป
    $('#consentDialog').hidden = true;

    finishLogin(n);
  };
}


/* ---------- เสียง (Web Audio) ---------- */
let ac;

function beep(f, d = .08, t = 'sine') {
  try {
    ac = ac || new AudioContext();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = t;
    o.frequency.value = f;
    g.gain.value = .07;
    o.connect(g);
    g.connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + d);
  } catch (e) {}
}

/* ---------- สุ่มและสับไพ่ให้ยุติธรรม ---------- */
function rnd(n) {
  const lim = Math.floor(2 ** 32 / n) * n;
  let x;

  do {
    x = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (x >= lim);

  return x % n;
}

function newShoe() {
  const s = [];

  for (let d = 0; d < 8; d++)
    for (const su of '♠♥♦♣')
      for (const r of ['A',2,3,4,5,6,7,8,9,10,'J','Q','K'])
        s.push({ r, s: su });

  for (let i = s.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [s[i], s[j]] = [s[j], s[i]];
  }

  return s;
}

const val = c =>
  c.r === 'A' ? 1 :
  typeof c.r === 'number' && c.r < 10 ? c.r : 0;

const tot = h =>
  h.reduce((a, c) => a + val(c), 0) % 10;

const draw = () => shoe.pop();

/* ---------- กติกาจั่วใบที่ 3 ---------- */
function bankerDraws(bt, p3) {
  if (p3 === null) return bt <= 5;
  if (bt <= 2) return true;
  if (bt === 3) return p3 !== 8;
  if (bt === 4) return p3 >= 2 && p3 <= 7;
  if (bt === 5) return p3 >= 4 && p3 <= 7;
  if (bt === 6) return p3 === 6 || p3 === 7;
  return false;
}

/* ---------- คำนวณแพ้-ชนะและการจ่าย ---------- */
function settle(p, b) {
  const pt = tot(p), bt = tot(b);
  const w = pt > bt ? 'P' : bt > pt ? 'B' : 'T';

  let ret = 0;

  if (w === 'P') ret += (bets.P || 0) * 2;
  if (w === 'B') ret += (bets.B || 0) * 1.95;
  if (w === 'T') {
    ret += (bets.T || 0) * 9 +
      (bets.P || 0) + (bets.B || 0);
  }

  if (p[0].r === p[1].r) ret += (bets.pp || 0) * 12;
  if (b[0].r === b[1].r) ret += (bets.bp || 0) * 12;

  return {
    w,
    ret: Math.round(ret * 100) / 100
  };
}

/* ---------- UI ---------- */
const cardHtml = c =>
  `<div class="card ${'♥♦'.includes(c.s) ? 'red' : ''}">
    <span class="card-corner top"><b>${c.r}</b><i>${c.s}</i></span>
    <span class="card-center">${c.s}</span>
    <span class="card-corner bottom"><b>${c.r}</b><i>${c.s}</i></span>
  </div>`;

const total = () =>
  Object.values(bets).reduce((a, b) => a + b, 0);

function refresh() {
  if (!user) return;

  const u = db[user];

  $('#who').textContent = user;
  $('#bal1').textContent = $('#bal2').textContent =
    u.bal.toLocaleString();

  $('#tot').textContent = total().toLocaleString();

  $('#st1').textContent =
    `เล่นแล้ว ${u.stat.r} ตา · ชนะ ${u.stat.w} ตา · กำไร/ขาดทุนรวม ${u.stat.net.toLocaleString()} · ชนะติดต่อกัน ${u.streak || 0} ไม้`;

  document.querySelectorAll('.z').forEach(z =>
    z.querySelector('i').textContent =
      bets[z.dataset.z] ? bets[z.dataset.z].toLocaleString() : ''
  );

  const h = u.hist;
  const c = k => h.filter(x => x === k).length;

  $('#stat').textContent =
    `ย้อนหลัง ${h.length} ตา — ผู้เล่น ${c('P')} · เจ้ามือ ${c('B')} · เสมอ ${c('T')}`;

  $('#road').innerHTML =
    h.map(k =>
      `<div class="dot ${k}">${{P:'ผ',B:'ม',T:'ส'}[k]}</div>`
    ).join('');

  $('#road').scrollLeft = 9999;
}

function mkChips(el, list, fn) {
  el.innerHTML = list.map(v =>
    `<button class="chip c${v}" data-v="${v}">${fmt(v)}</button>`
  ).join('');

  el.onclick = e => {
    const b = e.target.closest('.chip');
    if (b) {
      fn(+b.dataset.v);
      beep(600);
    }
  };
}

function pick(el, v) {
  el.querySelectorAll('.chip').forEach(c =>
    c.classList.toggle('sel', +c.dataset.v === v)
  );
}

/* ---------- เปิดไพ่แบบงอพับ (page curl) ---------- */
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect =
    function (x, y, w, h, r) {
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
    };
}

function stripePattern(g) {
  const t = document.createElement('canvas');
  t.width = t.height = 24;

  const x = t.getContext('2d');
  x.fillStyle = '#7a1f2b';
  x.fillRect(0, 0, 24, 24);
  x.strokeStyle = '#5c1520';
  x.lineWidth = 6;
  x.beginPath();
  x.moveTo(-6, 18);
  x.lineTo(18, -6);
  x.moveTo(6, 30);
  x.lineTo(30, 6);
  x.stroke();

  return g.createPattern(t, 'repeat');
}

function drawFace(g, c, W, H, R) {
  g.fillStyle = '#f6f3ea';
  g.beginPath();
  g.roundRect(0, 0, W, H, R);
  g.fill();

  g.fillStyle = '♥♦'.includes(c.s) ? '#c22' : '#111';
  g.textAlign = 'left';
  g.textBaseline = 'top';

  g.font = `700 ${W * .3}px Arial`;
  g.fillText(c.r, W * .08, H * .04);
  g.font = `${W * .24}px Arial`;
  g.fillText(c.s, W * .08, H * .04 + W * .3);

  g.save();
  g.translate(W, H);
  g.rotate(Math.PI);
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.font = `700 ${W * .3}px Arial`;
  g.fillText(c.r, W * .08, H * .04);
  g.font = `${W * .24}px Arial`;
  g.fillText(c.s, W * .08, H * .04 + W * .3);
  g.restore();

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `${W * .6}px Arial`;
  g.fillText(c.s, W * .5, H * .6);
}

function addCover(cd, c, cb) {
  const W = cd.offsetWidth, H = cd.offsetHeight;
  const PAD = Math.round(W * .9);
  const dpr = window.devicePixelRatio || 1;
  const R = 12 * W / 150;

  const cv = document.createElement('canvas');
  cv.width = (W + 2 * PAD) * dpr;
  cv.height = (H + 2 * PAD) * dpr;
  cv.style.cssText =
    `position:absolute;left:${-PAD}px;top:${-PAD}px;width:${W + 2 * PAD}px;height:${H + 2 * PAD}px;pointer-events:none;z-index:5`;

  cd.style.touchAction = 'none';
  cd.style.cursor = 'grab';
  cd.classList.add('peel');
  cd.appendChild(cv);
  covers++;

  const g = cv.getContext('2d');
  const pat = stripePattern(g);

  const corners = [
    { x: 0, y: 0 },
    { x: W, y: 0 },
    { x: 0, y: H },
    { x: W, y: H }
  ];

  let o = corners[3], P = { ...o }, T = { ...o };
  let V = { x: 0, y: 0 }, press = null, raf = 0;
  let finished = false, completing = false, frames = 0;

  const slot = () => {
    g.beginPath();
    g.roundRect(0, 0, W, H, R);
  };

  const poly = p => {
    g.beginPath();
    p.forEach((q, i) =>
      i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])
    );
    g.closePath();
  };

  const area = p => Math.abs(p.reduce((s, a, i) => {
    const b = p[(i + 1) % p.length];
    return s + a[0] * b[1] - b[0] * a[1];
  }, 0)) / 2;

  function clipRect(m, n, k) {
    const pts = [[0, 0], [W, 0], [W, H], [0, H]];
    const out = [];

    pts.forEach((a, i) => {
      const b = pts[(i + 1) % 4];
      const da = k * ((a[0] - m.x) * n.x + (a[1] - m.y) * n.y);
      const db = k * ((b[0] - m.x) * n.x + (b[1] - m.y) * n.y);

      if (da >= 0) out.push(a);

      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        out.push([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t
        ]);
      }
    });

    return out;
  }

  function geo() {
    const dx = P.x - o.x, dy = P.y - o.y;
    const d = Math.hypot(dx, dy);

    if (d < .5) return null;

    return {
      n: { x: dx / d, y: dy / d },
      m: { x: (o.x + P.x) / 2, y: (o.y + P.y) / 2 },
      d
    };
  }

  const frac = () => {
    const k = geo();
    return k ? area(clipRect(k.m, k.n, 1)) / (W * H) : 1;
  };

  function draw() {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.translate(PAD, PAD);

    const k = geo();
    const flat = k
      ? clipRect(k.m, k.n, 1)
      : [[0, 0], [W, 0], [W, H], [0, H]];

    g.save();
    slot();
    g.clip();
    poly(flat);
    g.fillStyle = pat;
    g.fill();
    slot();
    g.lineWidth = 6;
    g.strokeStyle = '#f6f3ea';
    g.stroke();
    g.restore();

    if (!k) return;

    const { n, m } = k;
    const neg = clipRect(m, n, -1);

    const refl = neg.map(q => {
      const t = 2 * ((q[0] - m.x) * n.x + (q[1] - m.y) * n.y);
      return [q[0] - t * n.x, q[1] - t * n.y];
    });

    g.save();
    slot();
    g.clip();
    poly(flat);
    g.clip();
    g.shadowColor = 'rgba(0,0,0,.6)';
    g.shadowBlur = 24;
    g.shadowOffsetX = 5;
    g.shadowOffsetY = 8;
    poly(refl);
    g.fillStyle = '#fff';
    g.fill();
    g.restore();

    const mn = m.x * n.x + m.y * n.y;

    g.save();
    g.transform(
      1 - 2 * n.x * n.x,
      -2 * n.x * n.y,
      -2 * n.x * n.y,
      1 - 2 * n.y * n.y,
      2 * mn * n.x,
      2 * mn * n.y
    );
    slot();
    g.clip();
    poly(neg);
    g.clip();
    drawFace(g, c, W, H, R);
    g.restore();

    const L = k.d * 1.1 + 30;
    const gr = g.createLinearGradient(
      m.x, m.y,
      m.x + n.x * L,
      m.y + n.y * L
    );

    gr.addColorStop(0, 'rgba(0,0,0,.38)');
    gr.addColorStop(.12, 'rgba(255,255,255,.22)');
    gr.addColorStop(.5, 'rgba(0,0,0,.04)');
    gr.addColorStop(1, 'rgba(0,0,0,.14)');

    g.save();
    poly(refl);
    g.clip();
    g.fillStyle = gr;
    g.fillRect(-PAD, -PAD, W + 2 * PAD, H + 2 * PAD);
    g.restore();
  }

  function finish() {
    if (finished) return;

    finished = true;
    cancelAnimationFrame(raf);
    cd.classList.remove('peel');
    cd.style.cursor = '';
    cd.onpointerdown = cd.onpointermove = cd.onpointerup = null;

    cv.style.transition = 'opacity .25s';
    cv.style.opacity = 0;
    setTimeout(() => cv.remove(), 280);

    beep(500, .05);
    if (cb) cb();

    if (--covers === 0) {
      if (release) {
        const r = release;
        release = null;
        r();
      }

      setTimeout(() => {
        if (covers === 0) $('#big').classList.remove('on');
      }, 700);
    }
  }

  function loop() {
    raf = 0;
    frames++;

    V.x = (V.x + (T.x - P.x) * .16) * .74;
    V.y = (V.y + (T.y - P.y) * .16) * .74;
    P.x += V.x;
    P.y += V.y;

    draw();

    if (completing && (frac() < .04 || frames > 100)) {
      finish();
      return;
    }

    if (press && !completing && frac() < .3) complete();

    if (
      press ||
      completing ||
      Math.hypot(T.x - P.x, T.y - P.y) > .3 ||
      Math.hypot(V.x, V.y) > .3
    ) {
      raf = requestAnimationFrame(loop);
    } else {
      P = { ...T };
      draw();
    }
  }

  const kick = () => {
    if (!raf && !finished) raf = requestAnimationFrame(loop);
  };

  function complete() {
    if (completing || finished) return;

    completing = true;
    press = null;
    frames = 0;

    const k = geo() || {
      n: { x: o.x ? -.6 : .6, y: o.y ? -.8 : .8 }
    };

    const far = Math.hypot(W, H) * 2;

    T = {
      x: o.x + k.n.x * far,
      y: o.y + k.n.y * far
    };

    kick();
  }

  const loc = e => {
    const r = cd.getBoundingClientRect();

    return {
      x: (e.clientX - r.left) * W / r.width,
      y: (e.clientY - r.top) * H / r.height
    };
  };

  cd.onpointerdown = e => {
    e.preventDefault();

    const q = loc(e);
    if (completing || finished) return;

    press = q;

    o = corners.reduce((a, b) =>
      Math.hypot(a.x - q.x, a.y - q.y) <
      Math.hypot(b.x - q.x, b.y - q.y) ? a : b
    );

    P = { ...o };
    T = { ...o };
    V = { x: 0, y: 0 };

    cd.setPointerCapture(e.pointerId);
    cd.style.cursor = 'grabbing';
    kick();
  };

  cd.onpointermove = e => {
    if (!press || completing) return;

    const q = loc(e);
    const max = Math.hypot(W, H) * 1.3;

    let dx = q.x - press.x;
    let dy = q.y - press.y;
    const l = Math.hypot(dx, dy);

    if (l > max) {
      dx *= max / l;
      dy *= max / l;
    }

    T = { x: o.x + dx, y: o.y + dy };
    kick();
  };

  cd.onpointerup = cd.onpointercancel = () => {
    if (!press) return;

    press = null;
    cd.style.cursor = 'grab';

    if (frac() < .55) complete();
    else {
      T = { ...o };
      kick();
    }
  };

  opens.push(complete);
  draw();
}

/* ไพ่ใบใหญ่กลางจอ */
function bigCard(c, onReveal) {
  const d = document.createElement('div');
  d.innerHTML = cardHtml(c);

  const cd = d.firstChild;
  $('#bigCards').appendChild(cd);
  $('#big').classList.add('on');

  addCover(cd, c, onReveal);
}

const waitCovers = () =>
  covers > 0 ? new Promise(r => release = r) : Promise.resolve();

/* ---------- เชื่อมปุ่มและระบบเดิม ---------- */

$('#manual').onchange = e => manual = e.target.checked;
$('#openAll').onclick = () => [...opens].forEach(f => f());

$('#goLogin').onclick = requestLogin;

$('#name').value = localStorage.getItem('bacc_last') || '';

$('#out').onclick = () => {
  user = null;
  go('login');
};

mkChips($('#buyin'), BUYIN, v => {
  db[user].bal = v;
  save();
  pick($('#buyin'), v);
  refresh();
});

$('#enter').onclick = () => go('table');

$('#back').onclick = () => {
  if (!busy) go('lobby');
};

mkChips($('#chips'), CHIPS, v => {
  sel = v;
  pick($('#chips'), v);
});

pick($('#chips'), sel);

document.querySelectorAll('.z').forEach(z => {
  z.onclick = () => {
    if (busy) return;

    const available = db[user].bal - total();

    if (available <= 0) {
      $('#msg').textContent = 'ชิปหมดแล้ว';
      return;
    }

    const amount = Math.min(sel, available);

    bets[z.dataset.z] = (bets[z.dataset.z] || 0) + amount;

    if (amount < sel) {
      $('#msg').textContent =
        `All In ${amount.toLocaleString()} ชิป`;
    }

    beep(700, .05);
    refresh();
  };
});

$('#clr').onclick = () => {
  if (!busy) {
    bets = {};
    refresh();
  }
};

$('#again').onclick = () => {
  if (!busy && Object.keys(last).length) {
    bets = { ...last };

    if (total() > db[user].bal) bets = {};

    refresh();
  }
};

/* ---------- เล่น 1 ตา ---------- */
$('#ok').onclick = async () => {
  if (busy || !total()) return;

  busy = true;
  $('#manual').disabled = true;

  const u = db[user], stake = total();
  last = { ...bets };

  if (shoe.length < 20) shoe = newShoe();

  u.bal -= stake;
  save();
  refresh();

  document.querySelectorAll('.z').forEach(z =>
    z.classList.remove('win')
  );

  const p = [], b = [];

  const sq = manual
    ? (((bets.B || 0) + (bets.bp || 0)) >
       ((bets.P || 0) + (bets.pp || 0)) ? 'B' : 'P')
    : null;

  const revealed = new Set();

  const setTotals = () => {
    const f = h => h.filter(c => revealed.has(c));

    $('#pt').textContent = f(p).length ? tot(f(p)) : '';
    $('#bt').textContent = f(b).length ? tot(f(b)) : '';
  };

  const show = async (h, el, c) => {
    h.push(c);

    const d = document.createElement('div');
    d.innerHTML = cardHtml(c);

    const cd = d.firstChild;
    $(el).appendChild(cd);

    if (manual && (h === p ? 'P' : 'B') === sq) {
      cd.classList.add('back');

      bigCard(c, () => {
        cd.classList.remove('back');
        revealed.add(c);
        setTotals();
      });
    } else {
      revealed.add(c);
      setTotals();
    }

    beep(300, .06, 'square');
    await sleep(500);
  };

  covers = 0;
  opens = [];
  release = null;

  $('#bigCards').innerHTML = '';
  $('#big').classList.remove('on');

  $('#bigT').textContent = manual
    ? 'ลากฝาไพ่เพื่อเปิดไพ่ฝั่ง' +
      (sq === 'B' ? 'เจ้ามือ' : 'ผู้เล่น')
    : '';

  $('#ph').innerHTML = $('#bh').innerHTML = '';
  $('#pt').textContent = $('#bt').textContent = '';

  $('#msg').textContent = manual
    ? 'แจกไพ่... ลากมุมไพ่กลางจอเพื่อเปิด'
    : 'กำลังแจกไพ่...';

  await show(p, '#ph', draw());
  await show(b, '#bh', draw());
  await show(p, '#ph', draw());
  await show(b, '#bh', draw());

  await waitCovers();

  let pt = tot(p), bt = tot(b), p3 = null;

  if (pt < 8 && bt < 8) {
    if (pt <= 5) {
      const c = draw();
      p3 = val(c);

      await show(p, '#ph', c);
      await waitCovers();
    }

    if (bankerDraws(bt, p3)) {
      await show(b, '#bh', draw());
      await waitCovers();
    }
  }

  setTotals();

  let { w, ret } = settle(p, b);

  u.streak = u.streak || 0;

  if (ret > stake) u.streak++;
  else if (ret < stake) u.streak = 0;

  u.bal += ret;
  u.hist.push(w);

  if (u.hist.length > 60) u.hist.shift();

  u.stat.r++;
  u.stat.net += ret - stake;

  if (ret > stake) u.stat.w++;

  save();

  document.querySelector(`.z[data-z=${w}]`).classList.add('win');

  $('#msg').textContent =
    `${{P:'ผู้เล่นชนะ',B:'เจ้ามือชนะ',T:'เสมอ'}[w]} — ` +
    `${ret > stake ? 'ได้' : ret < stake ? 'เสีย' : 'คืนทุน'} ` +
    `${ret === stake ? '' : Math.abs(ret - stake).toLocaleString() + ' ชิป'}`;

  beep(ret > stake ? 880 : 220, .3);

  bets = {};
  busy = false;
  $('#manual').disabled = false;

  refresh();
};

shoe = newShoe();
