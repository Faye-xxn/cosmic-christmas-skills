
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

/** 粒子 ShaderMaterial：支持逐粒子大小 + 柔光圆点，避免方块粒子 */
function createParticleMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uScale: { value: 300 },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute vec3 color;
      varying vec3 vColor;
      uniform float uScale;
      void main() {
        vColor = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uScale / max(-mv.z, 0.001);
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
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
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
      positions,
      colors,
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

    const c = Math.random() > 0.45 ? TREE_PALETTE.gold : TREE_PALETTE.white;
    sparkles.colors[idx] = c.r;
    sparkles.colors[idx + 1] = c.g;
    sparkles.colors[idx + 2] = c.b;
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
  const rdPos = new Float32Array(ribbonDotCount * 3);
  const rdColor = new Float32Array(ribbonDotCount * 3);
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
    positions: rdPos,
    colors: rdColor,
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

    const c = Math.random() > 0.4 ? TREE_PALETTE.gold : TREE_PALETTE.white;
    rdColor[idx] = c.r;
    rdColor[idx + 1] = c.g;
    rdColor[idx + 2] = c.b;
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
    s.userData = {
      treePos: s.position.clone(),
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
  const nebColor = new Float32Array(nebulaCount * 3);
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

    const c = arm === 1
      ? TREE_PALETTE.iceBlue
      : Math.random() > 0.5 ? TREE_PALETTE.gold : TREE_PALETTE.warmGold;
    nebColor[idx] = c.r;
    nebColor[idx + 1] = c.g;
    nebColor[idx + 2] = c.b;
    nebSize[i] = 0.02 + Math.random() * 0.07;
  }
  systems.push({
    count: nebulaCount,
    treePositions: nebTree,
    spacePositions: nebSpace,
    positions: nebPos,
    colors: nebColor,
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
  let disposed = false;

  function setSpread(value) {
    targetSpread = THREE.MathUtils.clamp(value, 0, 1);
  }
  function setRotationSpeed(value) {
    rotationSpeed = value;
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
    const sys = {
      count,
      treePositions: new Float32Array(treePositions),
      spacePositions: new Float32Array(spacePositions),
      positions,
      colors: new Float32Array(colors),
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

    // 所有粒子系统统一做树↔宇宙尘插值
    for (const sys of systems) {
      const arr = sys.geometry.attributes.position.array;
      const tp = sys.treePositions;
      const sp = sys.spacePositions;
      for (let i = 0; i < sys.count; i++) {
        const k = i * 3;
        const x = tp[k] + (sp[k] - tp[k]) * spread;
        const y = tp[k + 1] + (sp[k + 1] - tp[k + 1]) * spread;
        const z = tp[k + 2] + (sp[k + 2] - tp[k + 2]) * spread;
        arr[k] += (x - arr[k]) * 0.14;
        arr[k + 1] += (y - arr[k + 1]) * 0.14;
        arr[k + 2] += (z - arr[k + 2]) * 0.14;
      }
      sys.geometry.attributes.position.needsUpdate = true;
      sys.material.uniforms.uOpacity.value =
        sys.baseOpacity * (sys.isNebula ? 1 : 0.35 + (1 - spread) * 0.65);
    }

    // 光带随聚散淡入淡出、缓慢旋转
    ribbonGroup.visible = spread < 0.96;
    ribbons.forEach((rb, i) => {
      rb.material.opacity = (0.5 - i * 0.1) * (1 - spread) * (0.8 + Math.sin(t * 2 + i) * 0.2);
    });
    ribbonDots.rotation.y = t * 0.05;

    // 星形挂饰：聚合时归位、散开时向外飘散，但始终显示并忽明忽暗
    hangingStars.forEach((s) => {
      const d = s.userData;
      const target = d.treePos.clone().multiplyScalar(1 + spread * 1.9);
      s.position.lerp(target, 0.1);
      // 忽明忽暗：散开时依然闪烁可见，不再衰减到接近 0
      const twinkle = 0.45 + 0.55 * (Math.sin(t * d.speed + d.phase) + 1) / 2;
      s.material.opacity = twinkle * (1 - spread * 0.25);
      const sc = d.baseSize * (0.8 + twinkle * 0.5);
      s.scale.set(sc, sc, 1);
    });

    // 底部星云持续旋转
    nebulaGroup.rotation.y = -t * 0.08;

    // 顶部大星：始终显示、缓慢摆动 + 忽明忽暗（散开时不隐藏）
    topStar.material.rotation = Math.sin(t * 0.6) * 0.12;
    const pulse = 1 + Math.sin(t * 2.3) * 0.1;
    const ts = TOP_STAR_SIZE * pulse * (1 - spread * 0.15);   // 散开时只轻微缩小，不消失
    topStar.scale.set(ts, ts, 1);
    topStarMat.opacity = 0.72 + (Math.sin(t * 2.3) + 1) * 0.13;   // 忽明忽暗，基准稍暗
    topStar.visible = true;                                       // 散开时依然在页面中
    halo.visible = true;
    const hs = 2.1 * (1 + Math.sin(t * 2) * 0.12);
    halo.scale.set(hs, hs, 1);
    haloMat.opacity = 0.3 + (Math.sin(t * 2) + 1) * 0.1;
    topStarLight.intensity = 2.6 + Math.sin(t * 2.3) * 1;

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
    addPhotoParticles,
    removePhotoParticles,
    update,
    dispose,
    get spread() { return spread; },
  };
}
