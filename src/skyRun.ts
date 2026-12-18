import { SoundManager } from './systems/SoundManager';
import './skyRun.css';

const BEST = 'stepchase_2d_best_v1';
const sprite = [
  '    oo       ',
  '    oto      ',
  '   ottto     ',
  '  ottttoo    ',
  ' oommttttto  ',
  'otttttttttto ',
  '  obbppbpo   ',
  '  obbppppo   ',
  'yyorrrrrro   ',
  '  otmmyto    ',
  ' opottytopo  ',
  '  otmmttto   ',
  ' oooooooo    ',
  '   obo obo   ',
  '   obboobbo  ',
];
const colors: Record<string, string> = {
  o: '#172039', t: '#22ccb9', m: '#0d817e', y: '#ffcd56', r: '#f56045', p: '#ffe1b3', b: '#48304b',
};

// A short local score attack, separate from campaign progress and multiplayer.
export function mountSkyRun(root: HTMLElement) {
  root.classList.add('sky-run');
  root.innerHTML = `
    <canvas id="game-canvas" aria-hidden="true"></canvas>
    <div class="sky-head">
      <div class="sky-title">STEP <em>CHASE</em> <b>2D</b><small>혼자 하기 · 이 기기에 기록</small></div>
      <button data-sky="sound">소리 켬</button><button data-sky="pause" disabled>일시정지</button>
    </div>
    <div class="sky-status">
      <div><strong data-sky="score"></strong><span data-sky="combo"></span><span data-sky="best"></span></div>
      <div class="sky-track" role="meter" aria-label="추격 여유" aria-valuemin="0" aria-valuemax="100"><i></i></div>
    </div>
    <div class="sky-pad">
      <p role="status"></p>
      <button data-dir="-1">↖ 왼쪽 <kbd>A</kbd></button>
      <button data-dir="1">오른쪽 ↗ <kbd>D</kbd></button>
    </div>
    <div class="sky-stop" hidden><div><h2></h2><p></p><button data-sky="resume"></button></div></div>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const canvas = find<HTMLCanvasElement>('canvas');
  const ctx = canvas.getContext('2d')!;
  const sound = new SoundManager();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const pause = find<HTMLButtonElement>('[data-sky=pause]');
  const resume = find<HTMLButtonElement>('[data-sky=resume]');
  const mute = find('[data-sky=sound]');
  const stop = find('.sky-stop');
  const meter = find('.sky-track');
  const bar = find('.sky-track i');
  const pad = find('.sky-pad');
  const note = find('.sky-pad p');
  const buttons = root.querySelectorAll<HTMLButtonElement>('[data-dir]');
  let score = 0, best = 0, energy = 100, combo = 0;
  let w = 0, h = 0, last = 0, hop = 0, error = 0;
  let state: 'ready' | 'playing' | 'paused' | 'over' = 'ready';
  try { best = Math.max(0, Number(localStorage.getItem(BEST)) || 0); } catch { /* private storage */ }

  // Bound the zigzag so three upcoming jumps stay in view on a phone.
  const initialSteps = [-2, -1, 0, 1, 2, 1, 0, -1];
  let steps = [...initialSteps];
  function fill() {
    while (steps.length < 23) {
      const x = steps[steps.length - 1];
      steps.push(x + (x >= 2 || (x > -2 && Math.random() < .5) ? -1 : 1));
    }
  }
  const direction = () => steps[3] - steps[2];
  function hud() {
    find('[data-sky=score]').textContent = score + '칸';
    find('[data-sky=best]').textContent = '최고 ' + best + '칸';
    find('[data-sky=combo]').textContent = combo > 1 ? combo + ' 콤보' : '추격 여유';
    const side = direction() > 0 ? '오른쪽' : '왼쪽';
    note.textContent = error > 0 ? '헛디뎠어요! ' + side + '으로 점프'
      : !score ? '빛나는 발판 쪽을 눌러 출발하세요'
      : score % 10 === 0 ? '보석 획득! 추격 여유 회복'
      : side + '으로 점프 · ' + (10 - score % 10) + '칸 뒤 보석';
    buttons.forEach(b => b.classList.toggle('lit', Number(b.dataset.dir) === direction()));
    pause.disabled = state !== 'playing';
    paintMeter();
  }
  function paintMeter() {
    bar.style.transform = 'scaleX(' + energy / 100 + ')';
    bar.classList.toggle('low', energy < 25);
    meter.setAttribute('aria-valuenow', String(Math.round(energy)));
  }
  function suspend(over: boolean) {
    if (state !== 'playing') return;
    state = over ? 'over' : 'paused';
    if (over) sound.playDefeat();
    stop.hidden = false;
    pad.inert = find('.sky-head').inert = true;
    find('.sky-stop h2').textContent = over ? '구름에 잡혔어요!' : '잠시 멈춤';
    find('.sky-stop p').textContent = score + '칸 등반 · 최고 ' + best + '칸';
    resume.textContent = over ? '다시 도전' : '계속하기';
    resume.focus({ preventScroll: true });
  }
  function restore() {
    if (state === 'over') {
      score = combo = hop = error = 0;
      energy = 100;
      steps = [...initialSteps];
      fill();
      state = 'ready';
    } else state = 'playing';
    stop.hidden = true;
    pad.inert = find('.sky-head').inert = false;
    last = performance.now();
    root.focus({ preventScroll: true });
    hud();
    draw();
  }
  function jump(dir: number) {
    if (state !== 'ready' && state !== 'playing') return;
    state = 'playing';
    if (dir === direction()) {
      steps.shift();
      fill();
      score++;
      combo++;
      hop = calm.matches ? 0 : 1;
      error = 0;
      energy = Math.min(100, energy + (score % 10 ? 9 : 34));
      if (score % 10) sound.playStep(combo);
      else sound.playUpgrade();
      if (score > best) {
        best = score;
        try { localStorage.setItem(BEST, String(best)); } catch { /* keep session best */ }
      }
    } else {
      combo = 0;
      energy = Math.max(0, energy - 20);
      error = .72;
      sound.playStumble();
    }
    hud();
    if (calm.matches) draw();
    if (!energy) suspend(true);
  }
  buttons.forEach(b => b.onclick = () => jump(Number(b.dataset.dir)));
  pause.onclick = () => suspend(false);
  resume.onclick = restore;
  mute.onclick = () => {
    sound.setMuted(!sound.isMuted());
    mute.textContent = sound.isMuted() ? '소리 끔' : '소리 켬';
  };
  root.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') state === 'paused' ? restore() : suspend(false);
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA') jump(-1);
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') jump(1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(false); });

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = root.clientWidth;
    h = root.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }
  const rect = (x: number, y: number, width: number, height: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(width), Math.ceil(height));
  };
  function draw() {
    if (!w || !h) return;
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#101642');
    sky.addColorStop(.38, '#6b58ac');
    sky.addColorStop(.65, '#ff9c86');
    sky.addColorStop(.78, '#ffd29d');
    sky.addColorStop(1, '#443570');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    const sun = Math.min(w * .12, h * .11);
    for (let i = -16; i <= 16; i++) {
      const r = Math.sqrt(260 - i * i) * sun / 16;
      if (i > 5 && i % 3 === 0) continue;
      rect(w * .78 - r, h * .44 + i * sun / 16, r * 2, sun / 16 + 1, i < 1 ? '#fff3b1' : '#ffd08c');
    }
    for (let i = 0; i < 80; i++) {
      const x = w * ((i * .618) % 1), y = h * ((i * i * .193) % .52);
      if (y < 62) continue;
      rect(x, y, 2, 2, '#ffe8bf99');
      if (i % 9 === 0) { rect(x - 3, y, 8, 2, '#fff2bb'); rect(x, y - 3, 2, 8, '#fff2bb'); }
    }
    const travel = calm.matches ? score : score - hop;
    // Three layers of terraced ridges rise through the dusk.
    ['#a06091', '#66457e', '#302756'].forEach((color, i) => {
      for (let x = 0; x < w; x += 8) {
        const k = x / h * 10 + i * 4 + travel * .045 * (i + 1);
        const y = .65 + i * .105 + Math.sin(k) * .055 + Math.sin(2.7 * k) * .035 + Math.cos(k * 5) * .015;
        rect(x, Math.round(y * h / 8) * 8, 8, h, color);
      }
    });
    const u = Math.min(w / 84, h / 142, 8);
    const base = Math.min(h * .72, pad.offsetTop - 22);
    const cx = w / 2;
    for (let i = steps.length - 1; i >= 0; i--) {
      const x = cx + steps[i] * 15 * u;
      const y = base - (i - 2 + hop) * 10 * u;
      if (y < -8 * u) continue;
      const next = i === 3;
      const gem = (score + i - 2) % 10 === 0 && i > 2;
      ctx.globalAlpha = i < 2 ? .43 : i > 7 ? Math.max(0, 1 - (i - 7) * .22) : 1;
      rect(x - 9*u, y, 18*u, 5*u, '#252043');
      rect(x - 7*u, y + 4*u, 13*u, 2*u, '#252043');
      rect(x - 8*u, y + u, 16*u, 3*u, next ? '#1c9da3' : '#7760a1');
      rect(x - 9*u, y, 18*u, 1.65*u, next ? '#93fff1' : '#ffdfb5');
      rect(x + 3*u, y + 2*u, 3*u, u, '#41365d');
      if (gem || next) {
        const lift = gem ? 5 : 4;
        for (let n = -2; n <= 2; n++) {
          const span = 2 - Math.abs(n);
          rect(x - (span + .5)*u, y - (lift + n)*u, (2*span + 1)*u, u, gem ? '#ffdc52' : '#98fff6');
        }
        rect(x-u, y-(lift+1)*u, u, 2*u, '#fff');
      }
    }
    ctx.globalAlpha = 1;
    const from = steps[1], to = steps[2];
    const px = cx + (to + (from - to) * hop) * 15 * u;
    const py = base - Math.sin(hop * Math.PI) * 8 * u;
    ctx.save();
    ctx.translate(px, py);
    if (direction() < 0) ctx.scale(-1, 1);
    sprite.forEach((row, y) => [...row].forEach((c, x) => {
      if (colors[c]) rect((x-6)*u, (y-sprite.length)*u, u, u, error > .52 ? '#ffd5cb' : colors[c]);
    }));
    ctx.restore();
  }
  function frame(now: number) {
    const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (state === 'playing') {
      const correcting = error > 0;
      const moving = hop > 0 || correcting;
      hop = Math.max(0, hop - dt * 6);
      error = Math.max(0, error - dt);
      energy = Math.max(0, energy - (8 + Math.min(score * .2, 16)) * dt);
      if (moving) draw();
      if (correcting && !error) hud();
      paintMeter();
      if (!energy) suspend(true);
    }
    requestAnimationFrame(frame);
  }
  fill();
  hud();
  const observer = new ResizeObserver(resize);
  observer.observe(root);
  resize();
  requestAnimationFrame(frame);
  root.focus({ preventScroll: true });
}
