
import * as THREE from 'three';

/**
 * Cosmic Christmas — 分层体积粒子圣诞树引擎
 *
 * 视觉依据：深蓝星云树体 + 金色螺旋银河光带 + 白色星形挂饰
 *   参考图是一棵高瘦、分层、由星尘粒子构成的圣诞树，
 *   因此这里用「圆锥体积 + 枝层起伏」的分布生成真实 3D 粒子，
 *   而不是把参考图片贴在一个平面上。
 */

// 参考图配色：深蓝 / 冰蓝 / 暖金 / 白 / 淡紫
export const TREE_PALETTE = {
  deepBlue: new THREE.Color('#16366d'),
  midBlue: new THREE.Color('#3a7fd0'),
  iceBlue: new THREE.Color('#7fd4ff'),
  gold: new THREE.Color('#ffd68a'),
  warmGold: new THREE.Color('#ffb05c'),
  white: new THREE.Color('#f2f7ff'),
  violet: new THREE.Color('#b49cff'),
};

// 温柔梦幻粉红爱心配色：柔玫 / 樱粉 / 奶粉 / 柔白 / 淡丁香（低饱和、偏高明度）
export const HEART_PALETTE = {
  rose: new THREE.Color('#ff9ec9'),
  pink: new THREE.Color('#ffc0e0'),
  lightPink: new THREE.Color('#ffdff0'),
  cream: new THREE.Color('#fff8fc'),
  lilac: new THREE.Color('#ffd2f5'),
};

// 边缘羽化雾：低亮度柔粉，加法混合下像淡淡粉雾，柔和融入深蓝背景
export const HEART_MIST_PALETTE = {
  rose: new THREE.Color('#6b3a5c'),
  lilac: new THREE.Color('#5a3a6e'),
  cream: new THREE.Color('#7a5a70'),
};

const DEFAULT_HEIGHT = 5.7;
const DEFAULT_RADIUS = 2.05;
const DEFAULT_LAYERS = 9;

/** 生成柔和圆点粒子纹理（备用，ShaderMaterial 已在内部实现柔光） */
function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.2, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 生成一枚五角星纹理，供星形挂饰 Sprite 使用 */
export function makeStarTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');

  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  glow.addColorStop(0, 'rgba(255,255,255,0.95)');
  glow.addColorStop(0.35, 'rgba(190,215,255,0.35)');
  glow.addColorStop(1, 'rgba(120,160,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);

  ctx.save();
  ctx.translate(64, 64);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 34 : 14;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = '#cfe3ff';
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 计算树体上一个点的坐标（供主粒子与照片粒子共用，确保形态一致）
 * @param {number} t 0=底部 1=顶部
 * @param {number} angle 圆周角
 * @param {number} radialFactor 0..1 在该层半径内的位置（1=表面）
 */
export function conePosition(
  t,
  angle,
  radialFactor,
  height = DEFAULT_HEIGHT,
  radius = DEFAULT_RADIUS,
  layers = DEFAULT_LAYERS
) {
  const baseR = radius * Math.pow(1 - t, 0.88);
  // 枝层起伏：让轮廓呈现参考图里分层的松树剪影
  const layerWave = 0.8 + 0.2 * Math.cos(t * layers * Math.PI * 2);
  const localR = baseR * layerWave * radialFactor;
  return {
    x: Math.cos(angle) * localR,
    y: t * height - height / 2,
    z: Math.sin(angle) * localR,
  };
}

/**
 * 生成爱心内部/边缘的一个点：隐式心形方程 + 面积均匀拒绝采样 + 边缘羽化 + 薄 3D 厚度。
 * 靠近轮廓处按概率衰减密度，让边界自然渐隐；约 26% 粒子化作外溢粉雾（mist=true），
 * 模糊心形与背景的界线，整体更梦幻，同时不会在中轴堆出亮线。
 * @param {number} scale 爱心整体尺寸
 */
export function heartPosition(scale = 2.3) {
  let x = 0, y = 0;
  for (let iter = 0; iter < 80; iter++) {
    x = (Math.random() * 2 - 1) * 1.18;
    y = -1.05 + Math.random() * 2.35;
    const a = x * x + y * y - 1;
    const f = a * a * a - x * x * y * y * y;   // ≤0 在心形内，越接近 0 越靠边
    if (f <= 0) {
      const interior = Math.min(1, -f / 0.32); // 0=边缘, 1=较内部
      if (Math.random() > 0.26 + 0.74 * interior) continue; // 边缘渐稀，羽化轮廓
      break;
    }
  }

  const mist = Math.random() < 0.26;
  let px = x, py = y, pz = (Math.random() - 0.5) * 0.14;
  if (mist) {
    // 外溢柔光雾：径向轻微扩张 + 高斯抖动，让轮廓与背景自然交融
    const spread = 1.0 + Math.pow(Math.random(), 1.5) * 0.45;
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 0.22;
    px = x * spread + gauss();
    py = y * spread + gauss();
    pz = (Math.random() - 0.5) * 0.55;
  }
  return {
    x: px * scale,
    y: py * scale - 0.12,
    z: pz * scale,
    mist,
  };
}

/** 按羽化/主体返回温柔亮粉或淡雾粉 */
export function heartColorFor(mist) {
  if (mist) {
    const r = Math.random();
    return r < 0.55 ? HEART_MIST_PALETTE.rose
      : r < 0.85 ? HEART_MIST_PALETTE.lilac
      : HEART_MIST_PALETTE.cream;
  }
  const hr = Math.random();
  if (hr < 0.32) return HEART_PALETTE.rose;
  else if (hr < 0.60) return HEART_PALETTE.pink;
  else if (hr < 0.82) return HEART_PALETTE.lightPink;
  else if (hr < 0.94) return HEART_PALETTE.lilac;
  else return HEART_PALETTE.cream;
}

/** 粒子 ShaderMaterial：支持逐粒子大小 + 柔光圆点，避免方块粒子 */
function createParticleMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uScale: { value: 300 },
      uOpacity: { value: 1 },
      uHeart: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute vec3 color;
      varying vec3 vColor;
      uniform float uScale;
      uniform float uHeart;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        // 爱心态粒子略微放大，视觉更饱满
        gl_PointSize = aSize * uScale * (1.0 + uHeart * 0.24) / max(-mv.z, 0.001);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      uniform float uOpacity;
      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d = length(c);
        if (d > 0.5) discard;
        float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vColor, a * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    // color 属性已在 vertexShader 中手动声明，切勿开启 vertexColors，
    // 否则 Three.js 会重复注入 attribute 导致 GLSL 编译失败。
  });
}

export function createParticleTree(scene, options = {}) {
  const {
    particleCount = 9000,
    height = DEFAULT_HEIGHT,
    radius = DEFAULT_RADIUS,
    spreadRadius = 9,
    layers = DEFAULT_LAYERS,
  } = options;

  const group = new THREE.Group();
  group.name = 'CosmicParticleTree';
  scene.add(group);

  // 所有粒子系统统一登记，便于聚合/散开插值
  const systems = [];

  function buildSystem(count, sizeRange, opacity) {
    const treePositions = new Float32Array(count * 3);
    const spacePositions = new Float32Array(count * 3);
    const heartPositions = new Float32Array(count * 3);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const heartColors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    const material = createParticleMaterial();
    material.uniforms.uOpacity.value = opacity;

    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    group.add(points);

    const sys = {
      count,
      treePositions,
      spacePositions,
      heartPositions,
      positions,
      colors,
      heartColors,
      sizes,
      geometry,
      material,
      points,
      sizeRange,
      baseOpacity: opacity,
    };
    systems.push(sys);
    return sys;
  }

  // ---------- 主树体粒子 ----------
  // aSize 为世界空间尺寸（配合 uScale = 视口高度*0.5），约 2~4 像素
  const main = buildSystem(particleCount, [0.018, 0.055], 0.95);

  for (let i = 0; i < particleCount; i++) {
    const idx = i * 3;
    const t = Math.random();
    const angle = Math.random() * Math.PI * 2;
    // 体积分布：偏向表面但内部也有（sqrt 使分布更均匀铺满体积）
    const radialFactor = Math.sqrt(Math.random());
    const p = conePosition(t, angle, radialFactor, height, radius, layers);

    main.treePositions[idx] = p.x;
    main.treePositions[idx + 1] = p.y;
    main.treePositions[idx + 2] = p.z;

    // 散开态：球形宇宙尘
    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.5,
      Math.random() - 0.5
    ).normalize();
    const dist = 2.5 + Math.random() * spreadRadius;
    main.spacePositions[idx] = dir.x * dist;
    main.spacePositions[idx + 1] = dir.y * dist * 0.8;
    main.spacePositions[idx + 2] = dir.z * dist;

    // 爱心态：梦幻粉红爱心
    const hp = heartPosition(2.3);
    main.heartPositions[idx] = hp.x;
    main.heartPositions[idx + 1] = hp.y;
    main.heartPositions[idx + 2] = hp.z;

    // 从散开态开始，形成"汇聚成树"的开场
    main.positions[idx] = main.spacePositions[idx];
    main.positions[idx + 1] = main.spacePositions[idx + 1];
    main.positions[idx + 2] = main.spacePositions[idx + 2];

    // 颜色：树体以深蓝/冰蓝为主，金色光点与白色星尘点缀
    const r = Math.random();
    let c;
    if (r < 0.34) c = TREE_PALETTE.deepBlue;
    else if (r < 0.56) c = TREE_PALETTE.midBlue;
    else if (r < 0.70) c = TREE_PALETTE.iceBlue;
    else if (r < 0.84) c = TREE_PALETTE.gold;
    else if (r < 0.94) c = TREE_PALETTE.white;
    else c = TREE_PALETTE.violet;

    // 高处偏向金色星光，低处偏向深蓝，呼应参考图
    if (t > 0.82 && Math.random() > 0.5) c = TREE_PALETTE.gold;

    main.colors[idx] = c.r;
    main.colors[idx + 1] = c.g;
    main.colors[idx + 2] = c.b;

    // 爱心配色：温柔亮粉主体 + 边缘柔雾
    const hc = heartColorFor(hp.mist);
    main.heartColors[idx] = hc.r;
    main.heartColors[idx + 1] = hc.g;
    main.heartColors[idx + 2] = hc.b;

    main.sizes[i] =
      main.sizeRange[0] +
      Math.random() * (main.sizeRange[1] - main.sizeRange[0]);
  }

  // ---------- 亮星尘层（大而少，金色/白色） ----------
  const sparkleCount = Math.round(particleCount * 0.05);
  const sparkles = buildSystem(sparkleCount, [0.06, 0.13], 1);
  for (let i = 0; i < sparkleCount; i++) {
    const idx = i * 3;
    const t = Math.random();
    const angle = Math.random() * Math.PI * 2;
    const p = conePosition(t, angle, 0.85 + Math.random() * 0.15, height, radius, layers);
    sparkles.treePositions[idx] = p.x;
    sparkles.treePositions[idx + 1] = p.y;
    sparkles.treePositions[idx + 2] = p.z;

    const dir = new THREE.Vector3(
      Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5
    ).normalize();
    const dist = 3 + Math.random() * spreadRadius;
    sparkles.spacePositions[idx] = dir.x * dist;
    sparkles.spacePositions[idx + 1] = dir.y * dist * 0.8;
    sparkles.spacePositions[idx + 2] = dir.z * dist;
    sparkles.positions[idx] = sparkles.spacePositions[idx];
    sparkles.positions[idx + 1] = sparkles.spacePositions[idx + 1];
    sparkles.positions[idx + 2] = sparkles.spacePositions[idx + 2];

    const shp = heartPosition(2.3);
    sparkles.heartPositions[idx] = shp.x;
    sparkles.heartPositions[idx + 1] = shp.y;
    sparkles.heartPositions[idx + 2] = shp.z;

    const c = Math.random() > 0.45 ? TREE_PALETTE.gold : TREE_PALETTE.white;
    sparkles.colors[idx] = c.r;
    sparkles.colors[idx + 1] = c.g;
    sparkles.colors[idx + 2] = c.b;
    const shc = shp.mist ? HEART_MIST_PALETTE.cream
      : (Math.random() > 0.5 ? HEART_PALETTE.cream : HEART_PALETTE.lightPink);
    sparkles.heartColors[idx] = shc.r;
    sparkles.heartColors[idx + 1] = shc.g;
    sparkles.heartColors[idx + 2] = shc.b;
    sparkles.sizes[i] =
      sparkles.sizeRange[0] +
      Math.random() * (sparkles.sizeRange[1] - sparkles.sizeRange[0]);
  }

  // =========================================================
  // 装饰：金色螺旋银河光带（参考图最显著的特征）
  // =========================================================
  const ribbonGroup = new THREE.Group();
  group.add(ribbonGroup);

  function makeSpiral(turns, phase, color, tubeRadius, opacity) {
    const pts = [];
    const seg = 520;
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const angle = phase + t * Math.PI * 2 * turns;
      const r = radius * Math.pow(1 - t, 0.9) * 1.02 + 0.03;
      pts.push(new THREE.Vector3(
        Math.cos(angle) * r,
        t * height - height / 2,
        Math.sin(angle) * r
      ));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, seg, tubeRadius, 8, false);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    ribbonGroup.add(mesh);
    return mesh;
  }

  const ribbons = [
    makeSpiral(5.5, 0, 0xffd68a, 0.016, 0.85),
    makeSpiral(5.5, Math.PI * 0.9, 0xffb05c, 0.012, 0.6),
    makeSpiral(4.2, Math.PI * 1.6, 0x9fd8ff, 0.010, 0.5),
  ];

  // 沿螺旋光带分布的流动光点
  const ribbonDotCount = 160;
  const rdTree = new Float32Array(ribbonDotCount * 3);
  const rdSpace = new Float32Array(ribbonDotCount * 3);
  const rdHeart = new Float32Array(ribbonDotCount * 3);
  const rdPos = new Float32Array(ribbonDotCount * 3);
  const rdColor = new Float32Array(ribbonDotCount * 3);
  const rdHeartColor = new Float32Array(ribbonDotCount * 3);
  const rdSize = new Float32Array(ribbonDotCount);
  const rdGeo = new THREE.BufferGeometry();
  rdGeo.setAttribute('position', new THREE.BufferAttribute(rdPos, 3));
  rdGeo.setAttribute('color', new THREE.BufferAttribute(rdColor, 3));
  rdGeo.setAttribute('aSize', new THREE.BufferAttribute(rdSize, 1));
  const rdMat = createParticleMaterial();
  rdMat.uniforms.uOpacity.value = 1;
  const ribbonDots = new THREE.Points(rdGeo, rdMat);
  ribbonDots.frustumCulled = false;
  group.add(ribbonDots);
  systems.push({
    count: ribbonDotCount,
    treePositions: rdTree,
    spacePositions: rdSpace,
    heartPositions: rdHeart,
    positions: rdPos,
    colors: rdColor,
    heartColors: rdHeartColor,
    sizes: rdSize,
    geometry: rdGeo,
    material: rdMat,
    points: ribbonDots,
    sizeRange: [0.06, 0.11],
    baseOpacity: 1,
  });

  for (let i = 0; i < ribbonDotCount; i++) {
    const idx = i * 3;
    const t = Math.random();
    const angle = t * Math.PI * 2 * 5.5;
    const r = radius * Math.pow(1 - t, 0.9) * 1.02 + 0.03;
    rdTree[idx] = Math.cos(angle) * r;
    rdTree[idx + 1] = t * height - height / 2;
    rdTree[idx + 2] = Math.sin(angle) * r;

    const dir = new THREE.Vector3(
      Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5
    ).normalize();
    const dist = 3 + Math.random() * spreadRadius;
    rdSpace[idx] = dir.x * dist;
    rdSpace[idx + 1] = dir.y * dist * 0.8;
    rdSpace[idx + 2] = dir.z * dist;
    rdPos[idx] = rdSpace[idx];
    rdPos[idx + 1] = rdSpace[idx + 1];
    rdPos[idx + 2] = rdSpace[idx + 2];

    const rhp = heartPosition(2.3);
    rdHeart[idx] = rhp.x;
    rdHeart[idx + 1] = rhp.y;
    rdHeart[idx + 2] = rhp.z;

    const c = Math.random() > 0.4 ? TREE_PALETTE.gold : TREE_PALETTE.white;
    rdColor[idx] = c.r;
    rdColor[idx + 1] = c.g;
    rdColor[idx + 2] = c.b;
    const rhc = heartColorFor(rhp.mist);
    rdHeartColor[idx] = rhc.r;
    rdHeartColor[idx + 1] = rhc.g;
    rdHeartColor[idx + 2] = rhc.b;
    rdSize[i] = 0.06 + Math.random() * 0.05;
  }

  // =========================================================
  // 装饰：白色 / 淡紫星形挂饰（参考图里散落的五角星）
  // =========================================================
  const starTex = makeStarTexture();
  const hangingStars = [];
  const hangingStarCount = 26;
  // 黄金角：让相邻星星在圆周上错开，避免随机扎堆叠成亮团
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < hangingStarCount; i++) {
    // 高度按层均匀铺开（i/count），只在小范围内抖动，杜绝多颗挤在同一高度
    const layerT = (i + 0.5) / hangingStarCount;              // 0..1 均匀分布
    const t = 0.08 + layerT * 0.82 + (Math.random() - 0.5) * 0.02;
    const angle = i * GOLDEN_ANGLE + (Math.random() - 0.5) * 0.25;
    // 越靠树尖半径越小，额外外推让顶部的星星彼此拉开距离
    const radialFactor = 1.1 + (1 - t) * 0.35;
    const p = conePosition(t, angle, radialFactor, height, radius, layers);
    const mat = new THREE.SpriteMaterial({
      map: starTex,
      color: i % 4 === 0 ? 0xd9c8ff : 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const s = new THREE.Sprite(mat);
    s.position.set(p.x, p.y, p.z);
    const size = 0.16 + Math.random() * 0.26;
    s.scale.set(size, size, 1);
    const cachedHeart = heartPosition(2.3);
    s.userData = {
      treePos: s.position.clone(),
      heartPos: new THREE.Vector3(cachedHeart.x, cachedHeart.y, cachedHeart.z),
      phase: Math.random() * Math.PI * 2,
      speed: 0.6 + Math.random() * 1.2,
      baseSize: size,
    };
    group.add(s);
    hangingStars.push(s);
  }

  // =========================================================
  // 顶部大星星：发光五角星（与小挂饰同款贴图），稍微调暗
  // =========================================================
  const TOP_STAR_SIZE = 1.2;   // 小挂饰为 0.16~0.42，顶星明显更大
  const topStarMat = new THREE.SpriteMaterial({
    map: starTex,                       // 与小星星完全同一张发光贴图
    color: 0xfff3dc,                    // 温暖的梦幻奶白
    transparent: true,
    opacity: 0.9,                       // 稍微调暗一点点（原 1.0）
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const topStar = new THREE.Sprite(topStarMat);
  topStar.position.set(0, height / 2 + 0.36, 0);
  topStar.scale.set(TOP_STAR_SIZE, TOP_STAR_SIZE, 1);
  group.add(topStar);

  // 星星柔光晕（与小星星同系冷白蓝，略带暖金）
  const haloTex = makeGlowTexture();
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    color: 0xffe6c0,
    transparent: true,
    opacity: 0.42,                      // 稍微调暗（原 0.5）
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.position.copy(topStar.position);
  halo.scale.set(2.1, 2.1, 1);
  group.add(halo);

  // 爱心背后的柔粉雾光：仅在爱心态淡入，让心形边界与深蓝背景朦胧交融
  const heartHazeMat = new THREE.SpriteMaterial({
    map: haloTex,
    color: 0xffa8d8,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const heartHaze = new THREE.Sprite(heartHazeMat);
  heartHaze.position.set(0, -0.1, -1.1);
  heartHaze.scale.set(8.6, 7.6, 1);
  group.add(heartHaze);

  const topStarLight = new THREE.PointLight(0xffdfae, 3.2, 7);   // 稍微调暗（原 4）
  topStarLight.position.copy(topStar.position);
  group.add(topStarLight);

  // =========================================================
  // 底部星云漩涡（金色与蓝色光流，参考图底部特征）
  // =========================================================
  const nebulaGroup = new THREE.Group();
  nebulaGroup.position.y = -height / 2 - 0.05;
  group.add(nebulaGroup);

  const nebulaCount = 1400;
  const nebTree = new Float32Array(nebulaCount * 3);
  const nebPos = new Float32Array(nebulaCount * 3);
  const nebSpace = new Float32Array(nebulaCount * 3);
  const nebHeart = new Float32Array(nebulaCount * 3);
  const nebColor = new Float32Array(nebulaCount * 3);
  const nebHeartColor = new Float32Array(nebulaCount * 3);
  const nebSize = new Float32Array(nebulaCount);
  const nebGeo = new THREE.BufferGeometry();
  nebGeo.setAttribute('position', new THREE.BufferAttribute(nebPos, 3));
  nebGeo.setAttribute('color', new THREE.BufferAttribute(nebColor, 3));
  nebGeo.setAttribute('aSize', new THREE.BufferAttribute(nebSize, 1));
  const nebMat = createParticleMaterial();
  nebMat.uniforms.uOpacity.value = 0.85;
  const nebula = new THREE.Points(nebGeo, nebMat);
  nebula.frustumCulled = false;
  nebulaGroup.add(nebula);

  for (let i = 0; i < nebulaCount; i++) {
    const idx = i * 3;
    const arm = i % 3;
    const t = Math.random();
    const angle = t * Math.PI * 3.2 + arm * (Math.PI * 2 / 3);
    const r = 0.35 + t * (radius * 1.7);
    const jitter = (Math.random() - 0.5) * 0.5;
    const y = (Math.random() - 0.5) * 0.22;
    nebTree[idx] = Math.cos(angle) * r + jitter;
    nebTree[idx + 1] = y;
    nebTree[idx + 2] = Math.sin(angle) * r + jitter;

    const dir = new THREE.Vector3(
      Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5
    ).normalize();
    const dist = 3 + Math.random() * spreadRadius;
    nebSpace[idx] = dir.x * dist;
    nebSpace[idx + 1] = dir.y * dist * 0.8;
    nebSpace[idx + 2] = dir.z * dist;
    nebPos[idx] = nebSpace[idx];
    nebPos[idx + 1] = nebSpace[idx + 1];
    nebPos[idx + 2] = nebSpace[idx + 2];

    const nhp = heartPosition(2.3);
    nebHeart[idx] = nhp.x;
    // 星云组整体下沉了 -height/2，这里补偿回来，爱心才不会掉到树底下方
    nebHeart[idx + 1] = nhp.y - nebulaGroup.position.y;
    nebHeart[idx + 2] = nhp.z;

    const c = arm === 1
      ? TREE_PALETTE.iceBlue
      : Math.random() > 0.5 ? TREE_PALETTE.gold : TREE_PALETTE.warmGold;
    nebColor[idx] = c.r;
    nebColor[idx + 1] = c.g;
    nebColor[idx + 2] = c.b;
    const nhc = heartColorFor(nhp.mist);
    nebHeartColor[idx] = nhc.r;
    nebHeartColor[idx + 1] = nhc.g;
    nebHeartColor[idx + 2] = nhc.b;
    nebSize[i] = 0.02 + Math.random() * 0.07;
  }
  systems.push({
    count: nebulaCount,
    treePositions: nebTree,
    spacePositions: nebSpace,
    heartPositions: nebHeart,
    positions: nebPos,
    colors: nebColor,
    heartColors: nebHeartColor,
    sizes: nebSize,
    geometry: nebGeo,
    material: nebMat,
    points: nebula,
    sizeRange: [0.8, 3.0],
    baseOpacity: 0.85,
    isNebula: true,
  });

  // =========================================================
  // 状态与更新
  // =========================================================
  let spread = 1;          // 开局散开，动画汇聚成树
  let targetSpread = 0;
  let rotationSpeed = 0.14;
  let heart = 0;           // 爱心态进度 0..1（由外部平滑驱动）
  let targetHeart = 0;
  let ribbonDotRotation = 0;  // 光带光点自转角（爱心态暂停，避免轮廓突变）
  let nebulaRotation = 0;     // 底部星云自转角（爱心态暂停，避免薄心形被转成侧面）
  let disposed = false;

  function setSpread(value) {
    targetSpread = THREE.MathUtils.clamp(value, 0, 1);
  }
  function setRotationSpeed(value) {
    rotationSpeed = value;
  }
  function setHeart(value) {
    targetHeart = THREE.MathUtils.clamp(value, 0, 1);
  }

  /** 注入照片采样粒子：与树体共用聚散逻辑 */
  function addPhotoParticles(treePositions, spacePositions, colors, sizes) {
    const count = sizes.length;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) positions[i] = spacePositions[i];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(sizes), 1));
    const material = createParticleMaterial();
    material.uniforms.uOpacity.value = 1;
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    group.add(points);
    // 照片粒子也生成爱心态位置与粉色配色（保留照片色彩作点缀）
    const heartPositions = new Float32Array(count * 3);
    const heartColors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const k = i * 3;
      const hp = heartPosition(2.3);
      heartPositions[k] = hp.x;
      heartPositions[k + 1] = hp.y;
      heartPositions[k + 2] = hp.z;
      // 一半保留照片原色、一半温柔粉雾，兼顾辨识度与梦幻氛围
      const pc = Math.random() < 0.5 ? heartColorFor(hp.mist) : null;
      if (pc) {
        heartColors[k] = pc.r;
        heartColors[k + 1] = pc.g;
        heartColors[k + 2] = pc.b;
      } else {
        heartColors[k] = colors[k];
        heartColors[k + 1] = colors[k + 1];
        heartColors[k + 2] = colors[k + 2];
      }
    }

    const sys = {
      count,
      treePositions: new Float32Array(treePositions),
      spacePositions: new Float32Array(spacePositions),
      heartPositions,
      positions,
      colors: new Float32Array(colors),
      heartColors,
      sizes: new Float32Array(sizes),
      geometry,
      material,
      points,
      sizeRange: [1, 4],
      baseOpacity: 1,
      isPhoto: true,
    };
    systems.push(sys);
    return sys;
  }

  /** 移除某组照片粒子（换照片时） */
  function removePhotoParticles(sys) {
    if (!sys) return;
    const i = systems.indexOf(sys);
    if (i >= 0) systems.splice(i, 1);
    group.remove(sys.points);
    sys.geometry.dispose();
    sys.material.dispose();
  }

  function update(delta, elapsed) {
    if (disposed) return;
    const dt = Math.min(delta, 0.05);
    const t = elapsed ?? performance.now() * 0.001;

    spread += (targetSpread - spread) * (1 - Math.exp(-4.2 * dt));
    heart += (targetHeart - heart) * (1 - Math.exp(-4.5 * dt));

    // 所有粒子系统统一做 树 ↔ 宇宙尘 插值，再向 爱心 形变
    for (const sys of systems) {
      const arr = sys.geometry.attributes.position.array;
      const col = sys.geometry.attributes.color.array;
      const tp = sys.treePositions;
      const sp = sys.spacePositions;
      const hp = sys.heartPositions;
      const baseCol = sys.colors;
      const hCol = sys.heartColors;
      for (let i = 0; i < sys.count; i++) {
        const k = i * 3;
        // 先算树/散开混合位置
        const bx = tp[k] + (sp[k] - tp[k]) * spread;
        const by = tp[k + 1] + (sp[k + 1] - tp[k + 1]) * spread;
        const bz = tp[k + 2] + (sp[k + 2] - tp[k + 2]) * spread;
        // 再向爱心位置插值（爱心态优先，覆盖聚散位置）
        const x = bx + (hp[k] - bx) * heart;
        const y = by + (hp[k + 1] - by) * heart;
        const z = bz + (hp[k + 2] - bz) * heart;
        arr[k] += (x - arr[k]) * 0.14;
        arr[k + 1] += (y - arr[k + 1]) * 0.14;
        arr[k + 2] += (z - arr[k + 2]) * 0.14;
        // 颜色向粉色爱心配色插值
        col[k] = baseCol[k] + (hCol[k] - baseCol[k]) * heart;
        col[k + 1] = baseCol[k + 1] + (hCol[k + 1] - baseCol[k + 1]) * heart;
        col[k + 2] = baseCol[k + 2] + (hCol[k + 2] - baseCol[k + 2]) * heart;
      }
      sys.geometry.attributes.position.needsUpdate = true;
      sys.geometry.attributes.color.needsUpdate = true;
      sys.material.uniforms.uHeart.value = heart;
      // 散开时会变淡；爱心态恢复满亮度，保证饱满匀称
      const spreadFade = sys.isNebula ? 1 : 0.35 + (1 - spread) * 0.65;
      sys.material.uniforms.uOpacity.value =
        sys.baseOpacity * (spreadFade + (1 - spreadFade) * heart);
    }

    // 光带随聚散淡入淡出、缓慢旋转；爱心态时淡出，避免金色破坏粉色氛围
    ribbonGroup.visible = spread < 0.96 && heart < 0.9;
    ribbons.forEach((rb, i) => {
      rb.material.opacity = (0.5 - i * 0.1) * (1 - spread) * (1 - heart) * (0.8 + Math.sin(t * 2 + i) * 0.2);
    });
    // 爱心态停止光点自转，保持爱心轮廓稳定（累加式，避免角度跳变）
    ribbonDotRotation += 0.05 * dt * (1 - heart);
    ribbonDots.rotation.y = ribbonDotRotation;

    // 星形挂饰：聚合时归位、散开时向外飘散，但始终显示并忽明忽暗
    hangingStars.forEach((s, i) => {
      const d = s.userData;
      const target = d.treePos.clone().multiplyScalar(1 + spread * 1.9);
      // 爱心态：挂饰星也飘向爱心区域（用缓存目标点，避免抖动）
      if (heart > 0.001) target.lerp(d.heartPos, heart);
      s.position.lerp(target, 0.1);
      // 忽明忽暗：散开时依然闪烁可见，不再衰减到接近 0
      const twinkle = 0.45 + 0.55 * (Math.sin(t * d.speed + d.phase) + 1) / 2;
      s.material.opacity = twinkle * (1 - spread * 0.25) * (1 - heart * 0.55);
      // 爱心态染成温柔亮粉系
      const starPink = i % 3 === 0 ? 0xfff8fc : (i % 2 === 0 ? 0xffc8e6 : 0xffa8d2);
      s.material.color.setHex(0xffffff).lerp(new THREE.Color(starPink), heart);
      const sc = d.baseSize * (0.8 + twinkle * 0.5);
      s.scale.set(sc, sc, 1);
    });

    // 底部星云持续旋转；爱心态暂停，避免心形薄片被转成侧面形成亮线
    nebulaRotation += -0.08 * dt * (1 - heart);
    nebulaGroup.rotation.y = nebulaRotation;

    // 顶部大星：始终显示、缓慢摆动 + 忽明忽暗（散开时不隐藏）
    topStar.material.rotation = Math.sin(t * 0.6) * 0.12;
    const pulse = 1 + Math.sin(t * 2.3) * 0.1;
    const ts = TOP_STAR_SIZE * pulse * (1 - spread * 0.15);   // 散开时只轻微缩小，不消失
    topStar.scale.set(ts, ts, 1);
    topStarMat.opacity = (0.72 + (Math.sin(t * 2.3) + 1) * 0.13) * (1 - heart);
    topStar.visible = true;                                       // 散开时依然在页面中
    // 爱心态：顶星与光晕淡出，避免中央出现亮团，让爱心纯由匀称粒子构成
    const starHome = new THREE.Vector3(0, height / 2 + 0.36, 0);
    const starHeartHome = new THREE.Vector3(0, 2.15, 0);
    topStar.position.lerp(starHome.clone().lerp(starHeartHome, heart), 0.12);
    topStarMat.color.setHex(0xfff3dc).lerp(new THREE.Color(0xff6fae), heart);
    halo.position.copy(topStar.position);
    halo.visible = true;
    const hs = 2.1 * (1 + Math.sin(t * 2) * 0.12);
    halo.scale.set(hs, hs, 1);
    haloMat.color.setHex(0xffe6c0).lerp(new THREE.Color(0xff9fd0), heart);
    haloMat.opacity = (0.3 + (Math.sin(t * 2) + 1) * 0.1) * (1 - heart);
    topStarLight.color.setHex(0xffdfae).lerp(new THREE.Color(0xff6fae), heart);
    topStarLight.position.copy(topStar.position);
    topStarLight.intensity = (2.6 + Math.sin(t * 2.3) * 1) * (1 - heart * 0.85);

    // 爱心背后柔粉雾光随爱心态淡入，让边界与背景朦胧交融
    heartHazeMat.opacity = heart * (0.24 + Math.sin(t * 1.1) * 0.04);
    heartHaze.scale.set(8.6 + Math.sin(t * 0.8) * 0.35, 7.6 + Math.cos(t * 0.7) * 0.3, 1);

    // 旋转由外部协调层统一控制，避免与手势旋转叠加
    group.userData.rotationSpeed = rotationSpeed;

    // 根据渲染高度调整粒子视觉尺寸
    const scale = window.innerHeight * Math.min(window.devicePixelRatio, 2) * 0.6;
    for (const sys of systems) sys.material.uniforms.uScale.value = scale;
  }

  function dispose() {
    disposed = true;
    for (const sys of systems) {
      sys.geometry.dispose();
      sys.material.dispose();
      group.remove(sys.points);
    }
    ribbons.forEach((rb) => {
      rb.geometry.dispose();
      rb.material.dispose();
    });
    topStarMat.dispose();
    haloMat.dispose();
    heartHazeMat.dispose();
    haloTex.dispose();
    starTex.dispose();
    group.removeFromParent();
  }

  return {
    group,
    systems,
    height,
    radius,
    layers,
    palette: TREE_PALETTE,
    setSpread,
    setRotationSpeed,
    setHeart,
    addPhotoParticles,
    removePhotoParticles,
    update,
    dispose,
    get spread() { return spread; },
    get heart() { return heart; },
  };
}
