
import * as THREE from 'three';

/**
 * Cosmic Christmas — 氛围特效模块
 * 负责：星云背景、远方星空、明亮星星、飘雪、环境光
 * 视觉依据：参考图里的深蓝紫漩涡星云 + 冷白星光 + 金色光流
 */

export function createAtmosphere(scene, renderer) {
  const group = new THREE.Group();
  group.name = 'Atmosphere';
  scene.add(group);

  // =========================================================
  // 1. 星云背景（CanvasTexture）
  // =========================================================
  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = 1200;
  const ctx = canvas.getContext('2d');

  // 深空底色
  const bg = ctx.createLinearGradient(0, 0, 1800, 1200);
  bg.addColorStop(0, '#02040f');
  bg.addColorStop(0.5, '#0a1230');
  bg.addColorStop(1, '#05081c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1800, 1200);

  // 大范围星云漩涡（蓝紫 + 暖金，呼应参考图）
  function nebulaCloud(cx, cy, rx, ry, rot, colors) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = Math.pow(Math.random(), 0.65) * rx;
      const x = Math.cos(a) * dist;
      const y = Math.sin(a) * dist;
      const radius = 30 + Math.random() * 170;
      const color = colors[Math.floor(Math.random() * colors.length)];
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  nebulaCloud(1180, 300, 620, 300, -0.5, [
    'rgba(120,150,225,0.13)',
    'rgba(160,130,220,0.11)',
    'rgba(210,180,140,0.10)',
    'rgba(90,160,220,0.12)',
  ]);
  nebulaCloud(560, 820, 560, 260, 0.55, [
    'rgba(150,175,235,0.12)',
    'rgba(180,150,220,0.10)',
    'rgba(230,190,130,0.09)',
    'rgba(70,140,215,0.12)',
  ]);

  // 细密星尘
  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * 1800;
    const y = Math.random() * 1200;
    const r = 0.3 + Math.random() * 1.3;
    const cols = [
      'rgba(235,242,255,0.7)',
      'rgba(170,205,255,0.55)',
      'rgba(220,195,255,0.45)',
      'rgba(255,235,200,0.5)',
    ];
    ctx.fillStyle = cols[Math.floor(Math.random() * cols.length)];
    ctx.globalAlpha = 0.2 + Math.random() * 0.7;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const bgTexture = new THREE.CanvasTexture(canvas);
  bgTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = bgTexture;

  // =========================================================
  // 2. 远方星空粒子
  // =========================================================
  const starCount = 2600;
  const sPos = new Float32Array(starCount * 3);
  const sCol = new Float32Array(starCount * 3);
  const palette = [
    new THREE.Color('#ffffff'),
    new THREE.Color('#cfe0ff'),
    new THREE.Color('#e5d5ff'),
    new THREE.Color('#ffe8c4'),
  ];
  for (let i = 0; i < starCount; i++) {
    const k = i * 3;
    sPos[k] = (Math.random() - 0.5) * 38;
    sPos[k + 1] = (Math.random() - 0.5) * 24;
    sPos[k + 2] = -8 - Math.random() * 24;
    const c = palette[Math.floor(Math.random() * palette.length)];
    sCol[k] = c.r;
    sCol[k + 1] = c.g;
    sCol[k + 2] = c.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  starGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
  const starMat = new THREE.PointsMaterial({
    size: 0.05,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
    depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  group.add(stars);

  // =========================================================
  // 3. 明亮星星（Sprite，会闪烁）
  // =========================================================
  const starCanvas = document.createElement('canvas');
  starCanvas.width = starCanvas.height = 128;
  const sctx = starCanvas.getContext('2d');
  const sg = sctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  sg.addColorStop(0, 'rgba(255,255,255,1)');
  sg.addColorStop(0.12, 'rgba(225,238,255,0.9)');
  sg.addColorStop(0.4, 'rgba(160,195,255,0.25)');
  sg.addColorStop(1, 'rgba(120,160,255,0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 128, 128);
  const starTex = new THREE.CanvasTexture(starCanvas);

  const brightStars = [];
  for (let i = 0; i < 60; i++) {
    const mat = new THREE.SpriteMaterial({
      map: starTex,
      color: i % 5 === 0 ? 0xffe0b0 : 0xffffff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const s = new THREE.Sprite(mat);
    s.position.set(
      (Math.random() - 0.5) * 34,
      (Math.random() - 0.5) * 20,
      -6 - Math.random() * 20
    );
    const size = 0.12 + Math.random() * 0.22;
    s.scale.set(size, size, 1);
    s.userData = {
      phase: Math.random() * Math.PI * 2,
      speed: 0.6 + Math.random() * 1.8,
      base: size,
    };
    group.add(s);
    brightStars.push(s);
  }

  // =========================================================
  // 4. 飘雪
  // =========================================================
  const snowCount = 520;
  const snowPos = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowPos[i * 3] = (Math.random() - 0.5) * 16;
    snowPos[i * 3 + 1] = (Math.random() - 0.5) * 14;
    snowPos[i * 3 + 2] = (Math.random() - 0.5) * 10;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = new THREE.PointsMaterial({
    color: 0xcfe8ff,
    size: 0.035,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  group.add(snow);

  // =========================================================
  // 5. 环境光（冷色 + 暖色点光）
  // =========================================================
  scene.add(new THREE.AmbientLight(0x9fb8ff, 1.35));
  const coolLight = new THREE.PointLight(0x6fb4ff, 2.2, 24);
  coolLight.position.set(-4, 3, 6);
  scene.add(coolLight);
  const warmLight = new THREE.PointLight(0xffc98a, 1.8, 22);
  warmLight.position.set(4, -1, 5);
  scene.add(warmLight);

  function update(delta, elapsed) {
    const t = elapsed;
    stars.rotation.y = Math.sin(t * 0.02) * 0.02;
    stars.rotation.x = Math.sin(t * 0.015) * 0.012;

    brightStars.forEach((s) => {
      const blink = 0.3 + 0.7 * (Math.sin(t * s.userData.speed + s.userData.phase) + 1) / 2;
      s.material.opacity = blink;
      const size = s.userData.base * (0.7 + blink * 0.6);
      s.scale.set(size, size, 1);
    });

    const arr = snowGeo.attributes.position.array;
    for (let i = 0; i < snowCount; i++) {
      arr[i * 3 + 1] -= 0.012 + (i % 5) * 0.002;
      arr[i * 3] += Math.sin(t * 0.5 + i) * 0.0008;
      if (arr[i * 3 + 1] < -7) arr[i * 3 + 1] = 7;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }

  function dispose() {
    bgTexture.dispose();
    starGeo.dispose();
    starMat.dispose();
    starTex.dispose();
    brightStars.forEach((s) => s.material.dispose());
    snowGeo.dispose();
    snowMat.dispose();
    group.removeFromParent();
  }

  return { group, update, dispose };
}
