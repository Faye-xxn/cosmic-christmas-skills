
import * as THREE from 'three';
import { createParticleTree } from './tree3d.js';
import { createAtmosphere } from './effects.js';
import { createPhotoGallery } from './photo3d.js';
import { createGestureController } from './gestures.js';
import './style.css';

// ==========================================================
// 1. 页面界面
// ==========================================================
document.querySelector('#app').innerHTML = `
  <div class="scene" id="scene"></div>

  <div class="hud">
    <div class="merry-title"><span class="line-one">Merry</span><span class="line-two">Christmas <span class="tree-emoji">🎄</span></span></div>
    <div class="status" id="status">SYSTEM READY · 系统就绪</div>

    <div class="bottom-bar">
      <div>
        <div class="controls">
          <button class="control-btn primary" id="cameraBtn">开启手势控制</button>
          <button class="control-btn" id="spreadBtn">粒子散开</button>
          <button class="control-btn heart-btn" id="heartBtn">💗 爱心模式</button>
          <button class="control-btn" id="photoUploadBtn">上传照片</button>
          <button class="control-btn" id="prevPhotoBtn" title="上一张照片（←）">◀ 上一张</button>
          <button class="control-btn" id="nextPhotoBtn" title="下一张照片（→）">下一张 ▶</button>
          <button class="control-btn" id="closePhotoBtn" title="收起照片（Esc）">收起照片</button>
          <button class="control-btn" id="musicBtn">♪ 播放音乐</button>
          <button class="control-btn" id="fullscreenBtn">全屏</button>
          <input id="photoInput" type="file" accept="image/*" multiple hidden>
        </div>
        <p class="tip">比1（伸食指）变粉色爱心 · 握拳聚合 · 张掌散开 · 捏合放大照片 · 松手回位 · 最多 8 张</p>
      </div>
    </div>
  </div>

  <div class="camera-box" id="cameraBox">
    <video id="video" autoplay playsinline muted></video>
    <div class="camera-label">HAND TRACKING</div>
  </div>
`;

const $ = (sel) => document.querySelector(sel);
const sceneEl = $('#scene');
const statusEl = $('#status');
const cameraBtn = $('#cameraBtn');
const spreadBtn = $('#spreadBtn');
const heartBtn = $('#heartBtn');
const photoUploadBtn = $('#photoUploadBtn');
const photoInput = $('#photoInput');
const prevPhotoBtn = $('#prevPhotoBtn');
const nextPhotoBtn = $('#nextPhotoBtn');
const closePhotoBtn = $('#closePhotoBtn');
const musicBtn = $('#musicBtn');
const fullscreenBtn = $('#fullscreenBtn');
const video = $('#video');
const cameraBox = $('#cameraBox');

function setStatus(text) {
  statusEl.textContent = text;
}

// ==========================================================
// 2. Three.js 场景
// ==========================================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  52,
  window.innerWidth / window.innerHeight,
  0.1,
  120
);
camera.position.set(0, 0.1, 11.5);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.35;
sceneEl.appendChild(renderer.domElement);

// 氛围（星云背景 / 星空 / 飘雪 / 灯光）
const atmosphere = createAtmosphere(scene, renderer);

// 3D 粒子圣诞树
const cosmicTree = createParticleTree(scene, {
  particleCount: 14000,
  height: 5.7,
  radius: 2.05,
  spreadRadius: 9,
});

// 照片系统（含照片粒子 + 独立挂件）
const photoGallery = createPhotoGallery(scene, camera, renderer, cosmicTree);

// 手势控制器
const gestures = createGestureController(video, setStatus);

// ==========================================================
// 3. 交互状态
// ==========================================================
let spread = 1;             // 当前散开进度（开局散开→汇聚）
let targetSpread = 0;       // 目标散开进度
let manualMode = false;     // 手动按钮模式（关摄像头时可用）
let rotationVelocity = 0;
let targetScale = 1;
let prevPinch = false;      // 上一帧捏合状态，用于边沿检测（再次捏合→翻下一张）
let heartManual = false;    // 手动爱心模式开关（无摄像头时可用）
let heartGesture = false;   // 手势比1触发的爱心态
let prevOne = false;        // 上一帧比1状态，用于状态栏提示
let lastHandSeen = 0;       // 最近一次识别到手的时间（容忍单帧漏检）
let heartActive = false;    // 当前是否处于爱心态
let heartFrontUntil = 0;    // 爱心正面展示保持截止时刻
let heartFrontAngle = 0;    // 爱心正面朝向的目标角度

// ---- 摄像头 ----
cameraBtn.addEventListener('click', async () => {
  if (gestures.isActive()) {
    gestures.stop();
    cameraBox.classList.remove('active');
    cameraBtn.textContent = '开启手势控制';
    cameraBtn.classList.remove('active');
    manualMode = false;
    targetSpread = 0;
    targetScale = 1;
  } else {
    cameraBtn.disabled = true;
    try {
      await gestures.start();
      cameraBox.classList.add('active');
      cameraBtn.textContent = '关闭手势控制';
      cameraBtn.classList.add('active');
      manualMode = false;
    } catch (err) {
      console.error('摄像头启动失败:', err);
      const msg = err && err.name === 'NotAllowedError'
        ? '摄像头权限被拒绝'
        : (err.message || '摄像头不可用');
      setStatus('ERROR · ' + msg);
      cameraBox.classList.remove('active');
    } finally {
      cameraBtn.disabled = false;
    }
  }
});

// ---- 聚合 / 散开手动按钮 ----
spreadBtn.addEventListener('click', () => {
  manualMode = true;
  targetSpread = targetSpread < 0.5 ? 1 : 0;
  spreadBtn.textContent = targetSpread > 0.5 ? '粒子聚合' : '粒子散开';
  setStatus(targetSpread > 0.5 ? 'STAR FIELD · 星尘散开' : 'TREE · 圣诞树聚合');
});

// ---- 爱心模式手动按钮（无摄像头时也能体验）----
heartBtn.addEventListener('click', () => {
  heartManual = !heartManual;
  heartBtn.classList.toggle('active', heartManual);
  heartBtn.textContent = heartManual ? '💗 恢复圣诞树' : '💗 爱心模式';
  setStatus(heartManual
    ? 'HEART MODE · 梦幻粉红爱心（再点恢复圣诞树）'
    : 'TREE · 已恢复圣诞树');
});

// ---- 照片上传 ----
photoUploadBtn.addEventListener('click', () => photoInput.click());
photoInput.addEventListener('change', async (event) => {
  const files = Array.from(event.target.files || []);
  if (files.length) {
    if (photoGallery.remaining <= 0) {
      setStatus(`PHOTO LIMIT · 最多 ${photoGallery.max} 张，已达上限`);
    } else {
      setStatus('PHOTO UPLOAD · 处理中');
      const before = photoGallery.count;
      const n = await photoGallery.addFiles(files);
      const added = photoGallery.count - before;
      if (n > added) {
        setStatus(`PHOTO LIMIT · 最多 ${photoGallery.max} 张，已添加 ${added} 张`);
      } else if (added > 0) {
        setStatus(`PHOTO READY · ${added} 张已融入星光（${photoGallery.count}/${photoGallery.max}）`);
      }
    }
  }
  photoInput.value = '';
});

// ---- 照片切换（按钮 + 键盘） ----
function navigatePhoto(dir) {
  const info = photoGallery.stepPhoto(dir);
  if (!info) {
    setStatus('NO PHOTO · 请先上传照片');
    return;
  }
  setStatus(`PHOTO ${info.index}/${info.total} · 第 ${info.index} 张（捏合/← → 切换 / Esc 收起）`);
}
prevPhotoBtn.addEventListener('click', () => navigatePhoto(-1));
nextPhotoBtn.addEventListener('click', () => navigatePhoto(1));
closePhotoBtn.addEventListener('click', () => {
  photoGallery.closePhoto();
  setStatus('PHOTO CLOSED · 照片已回到树上');
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') { e.preventDefault(); navigatePhoto(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); navigatePhoto(-1); }
  else if (e.key === 'Escape') {
    photoGallery.closePhoto();
    setStatus('PHOTO CLOSED · 照片已回到树上');
  }
});

// ---- 全屏 ----
fullscreenBtn.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreenBtn.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
});

// ==========================================================
// 4. 背景音乐（Web Audio 合成欢快圣诞旋律 Jingle Bells，无需外部音频文件）
// ==========================================================
let audioCtx = null;
let musicMaster = null;
let musicNodes = [];
let musicPlaying = false;
let melodyTimer = null;

const BEAT = 60 / 132;   // 欢快速度 132 BPM
// Jingle Bells 副歌旋律：[MIDI 音高, 拍数]
const CAROL = [
  [76, 1], [76, 1], [76, 2],
  [76, 1], [76, 1], [76, 2],
  [76, 1], [79, 1], [72, 1.5], [74, 0.5], [76, 2],
  [77, 1], [77, 1], [77, 1.5], [77, 0.5],
  [77, 1], [76, 1], [76, 1], [76, 0.5], [76, 0.5],
  [76, 1], [74, 1], [74, 1], [76, 1],
  [74, 2], [79, 2],
];
function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

function playTone(freq, when, dur, type, vol, dest) {
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(vol, when + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(when);
  osc.stop(when + dur + 0.03);
  musicNodes.push(osc);
  osc.onended = () => {
    const i = musicNodes.indexOf(osc);
    if (i >= 0) musicNodes.splice(i, 1);
  };
}

function scheduleCarol() {
  if (!musicPlaying || !audioCtx) return;
  const startAt = audioCtx.currentTime + 0.12;
  let cursor = startAt;
  let beatCount = 0;
  const roots = [52, 55, 48, 53];   // E3 G3 C3 F3 低音伴奏
  for (const [midi, beats] of CAROL) {
    const dur = beats * BEAT;
    playTone(midiToFreq(midi), cursor, dur * 0.92, 'triangle', 0.22, musicMaster);       // 主旋律
    if (beats >= 1) {
      playTone(midiToFreq(midi + 12), cursor, dur * 0.5, 'sine', 0.05, musicMaster);     // 铃铛高音点缀
    }
    if (Math.floor(beatCount / 2) !== Math.floor((beatCount + beats) / 2)) {
      const root = roots[Math.floor(beatCount / 2) % roots.length];
      playTone(midiToFreq(root), cursor, BEAT * 1.6, 'sine', 0.13, musicMaster);         // 低音
    }
    cursor += dur;
    beatCount += beats;
  }
  melodyTimer = setTimeout(scheduleCarol, Math.max(100, (cursor - audioCtx.currentTime - 0.15) * 1000));
}

function startMusic() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  musicPlaying = true;
  musicMaster = audioCtx.createGain();
  musicMaster.gain.setValueAtTime(0.0001, audioCtx.currentTime);
  musicMaster.gain.exponentialRampToValueAtTime(0.16, audioCtx.currentTime + 0.5);
  musicMaster.connect(audioCtx.destination);
  scheduleCarol();
}

function stopMusic() {
  musicPlaying = false;
  if (melodyTimer) { clearTimeout(melodyTimer); melodyTimer = null; }
  if (!audioCtx || !musicMaster) return;
  const now = audioCtx.currentTime;
  musicMaster.gain.cancelScheduledValues(now);
  musicMaster.gain.setValueAtTime(Math.max(0.0001, musicMaster.gain.value), now);
  musicMaster.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
  const dying = musicNodes;
  musicNodes = [];
  const oldMaster = musicMaster;
  setTimeout(() => {
    dying.forEach((o) => { try { o.stop(); } catch (e) {} });
    try { oldMaster.disconnect(); } catch (e) {}
  }, 500);
}

musicBtn.addEventListener('click', () => {
  musicPlaying = !musicPlaying;
  if (musicPlaying) {
    startMusic();
    musicBtn.textContent = '♪ 暂停音乐';
    musicBtn.classList.add('active');
  } else {
    stopMusic();
    musicBtn.textContent = '♪ 播放音乐';
    musicBtn.classList.remove('active');
  }
});

// ==========================================================
// 5. 动画循环
// ==========================================================
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;

  // ---- 手势识别 ----
  const g = gestures.detect(performance.now());
  if (g && !g.noHand) {
    lastHandSeen = time;
    if (!manualMode) {
      targetSpread = g.spreadTarget;
    }
    // 单手移动旋转
    if (g.rotationDelta) {
      rotationVelocity += THREE.MathUtils.clamp(g.rotationDelta, -0.6, 0.6);
    }
    // 双手缩放
    targetScale = g.scale;

    // ---- 比1（伸食指）→ 梦幻粉红爱心 ----
    heartGesture = Boolean(g.one);
    if (heartGesture && !prevOne) {
      setStatus('HEART · 梦幻粉红爱心 💗（松开食指恢复圣诞树）');
    } else if (!heartGesture && prevOne) {
      setStatus('TREE · 已恢复圣诞树');
    }
    prevOne = heartGesture;

    // ---- 照片交互：捏合放大 → 松手回位 → 再捏合下一张（轮播）----
    // 爱心态下不弹独立照片，让照片只以粒子形式融在心里
    photoGallery.handlePinch(heartGesture || heartManual ? false : Boolean(g.pinchActive), g.pinchPoint);
    if (g.pinchActive && !prevPinch && photoGallery.selected) {
      const info = photoGallery.viewInfo;
      setStatus(info
        ? `PHOTO ${info.index}/${info.total} · 捏合放大第 ${info.index} 张（松手回位，再捏合下一张）`
        : 'PHOTO SELECTED · 松手回位，再捏合下一张');
    }
    prevPinch = Boolean(g.pinchActive);
  } else if (g && g.noHand) {
    if (!manualMode) targetSpread = 0;
    targetScale = 1;
    // 容忍短暂漏检（<0.45s），避免比1时手一晃爱心就消失、要重新比一次
    if (time - lastHandSeen > 0.45) {
      heartGesture = false;
      prevOne = false;
    }
    photoGallery.releasePinch();
    prevPinch = false;
    if (gestures.isActive() && !photoGallery.isPinned) setStatus('SHOW YOUR HAND · 请出示手掌');
  }

  // ---- 聚散插值 ----
  spread += (targetSpread - spread) * (1 - Math.exp(-4.5 * delta));
  cosmicTree.setSpread(spread);
  photoGallery.setSpread(spread);

  // ---- 爱心态（手势比1 或 手动按钮，任一激活即变爱心）----
  const heartOn = heartGesture || heartManual;
  if (heartOn && !heartActive) {
    // 触发瞬间：快速摆正到正面朝向镜头（最近的 2π 整数倍），先正面展示
    heartFrontAngle = Math.round(cosmicTree.group.rotation.y / (Math.PI * 2)) * Math.PI * 2;
    heartFrontUntil = time + 1.8;
  }
  heartActive = heartOn;
  cosmicTree.setHeart(heartOn ? 1 : 0);
  photoGallery.setHeart(cosmicTree.heart);

  // ---- 旋转：爱心态先正面展示再缓慢转动；平时自动 + 手势动量 ----
  if (heartOn) {
    if (time < heartFrontUntil) {
      rotationVelocity *= 0.75;
      cosmicTree.group.rotation.y +=
        (heartFrontAngle - cosmicTree.group.rotation.y) * (1 - Math.exp(-18 * delta));
    } else {
      // 爱心只在正面附近轻微摆动，不转到侧面（薄心形侧看会变成一条竖线）
      rotationVelocity *= 0.85;
      cosmicTree.group.rotation.y =
        heartFrontAngle + Math.sin((time - heartFrontUntil) * 0.55) * 0.16;
    }
  } else {
    rotationVelocity *= 0.94; // 阻尼
    cosmicTree.group.rotation.y += 0.12 * delta + rotationVelocity * delta * 3;
  }

  // ---- 缩放平滑 ----
  const curScale = cosmicTree.group.scale.x;
  const newScale = THREE.MathUtils.lerp(curScale, targetScale, 0.06);
  cosmicTree.group.scale.setScalar(newScale);

  // ---- 更新各模块 ----
  cosmicTree.update(delta, time);
  photoGallery.update(delta, time);
  atmosphere.update(delta, time);

  renderer.render(scene, camera);
}
animate();

// ==========================================================
// 6. 窗口尺寸变化 / 资源释放
// ==========================================================
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
});

window.addEventListener('beforeunload', () => {
  gestures.dispose();
  photoGallery.dispose();
  stopMusic();
});
