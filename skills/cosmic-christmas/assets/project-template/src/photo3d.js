
import * as THREE from 'three';
import { conePosition } from './tree3d.js';

/**
 * Cosmic Christmas — 个人照片系统
 *
 * 两条并行的照片能力：
 *  1) 照片粒子：Canvas 采样照片像素 → 颜色 + 位置 → 注入圣诞树粒子结构，
 *     与树体一起聚合 / 散开（核心功能，非独立图片卡片）。
 *  2) 独立照片挂件：雪花冰晶边框的 3D 卡片，像星星一样穿插在树枝间，支持捏合选中放大。
 */

/** 圆角矩形路径工具 */
function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** 画一朵六角雪花（位于 cx,cy，半径 R） */
function drawSnowflake(ctx, cx, cy, R, color, lineWidth) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 3 * i;
    const dx = Math.cos(a), dy = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + dx * R, cy + dy * R);
    ctx.stroke();
    // 两支小叉
    for (const frac of [0.55, 0.8]) {
      const bx = cx + dx * R * frac;
      const by = cy + dy * R * frac;
      const len = R * 0.22;
      for (const s of [-1, 1]) {
        const ba = a + s * 0.7;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(ba) * len, by + Math.sin(ba) * len);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

/** 生成柔和圆形辉光贴图（替代无贴图的方形精灵，避免灰蓝方块背景） */
function makeGlowTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(200,232,255,0.85)');
  g.addColorStop(0.35, 'rgba(150,205,255,0.35)');
  g.addColorStop(1, 'rgba(120,180,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  return t;
}
let _sharedGlowTexture = null;

/** 生成"照片 + 雪花冰晶描边"贴图（无半透明背景板，除照片与描边外全透明） */
function createFrostFrameTexture(image) {
  const aspect = (image.naturalWidth / image.naturalHeight) || 1;
  const innerH = 512;
  const innerW = Math.max(1, Math.round(innerH * aspect));
  const pad = 44; // 描边留白
  const canvas = document.createElement('canvas');
  canvas.width = innerW + pad * 2;
  canvas.height = innerH + pad * 2;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const r = 20;

  // 画布整体保持透明：不填充任何半透明背景板

  // 照片本体（不透明，圆角裁剪）
  ctx.save();
  roundRectPath(ctx, pad, pad, innerW, innerH, r);
  ctx.clip();
  ctx.drawImage(image, pad, pad, innerW, innerH);
  ctx.restore();

  // 冰晶描边（完全不透明：外冰蓝、中白、内淡蓝）
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(150,215,255,1)';
  roundRectPath(ctx, pad - 3, pad - 3, innerW + 6, innerH + 6, r + 3);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(246,252,255,1)';
  roundRectPath(ctx, pad - 7, pad - 7, innerW + 14, innerH + 14, r + 6);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(185,230,255,1)';
  roundRectPath(ctx, pad - 11, pad - 11, innerW + 22, innerH + 22, r + 9);
  ctx.stroke();

  // 四角雪花（不透明）
  const snow = 'rgba(238,251,255,1)';
  const sr = pad * 0.52;
  drawSnowflake(ctx, pad * 0.5, pad * 0.5, sr, snow, 2.6);
  drawSnowflake(ctx, W - pad * 0.5, pad * 0.5, sr, snow, 2.6);
  drawSnowflake(ctx, pad * 0.5, H - pad * 0.5, sr, snow, 2.6);
  drawSnowflake(ctx, W - pad * 0.5, H - pad * 0.5, sr, snow, 2.6);

  // 上/下边缘冰晶亮点（不透明）
  const dots = 16;
  ctx.fillStyle = 'rgba(225,245,255,1)';
  for (let i = 0; i < dots; i++) {
    const t = (i + 0.5) / dots;
    const size = 1.6 + (i % 3) * 0.6;
    ctx.beginPath(); ctx.arc(pad + innerW * t, pad * 0.5, size, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(pad + innerW * t, H - pad * 0.5, size, 0, Math.PI * 2); ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return { texture, aspect: W / H };
}

export function createPhotoGallery(scene, camera, renderer, tree) {
  const group = new THREE.Group();
  group.name = 'PhotoSystem';
  scene.add(group);

  const raycaster = new THREE.Raycaster();
  const cards = [];
  let photoParticleSystem = null;  // 当前注入到树里的照片粒子
  let photoTargetData = null;      // { treePositions, spacePositions, colors, sizes }
  let selectedCard = null;      // 当前聚焦（放大到屏幕中央）的照片，松手即回位
  let viewIndex = -1;           // 当前轮播序号；每次捏合 +1（-1 表示尚未查看）
  let pinnedView = false;       // true=按钮/键盘固定查看（不随松手收起）
  let pinchWasActive = false;
  let lastPinchEnd = 0;         // 上次松手时间，用于抖动冷却
  let disposed = false;
  let spread = 0;
  let heart = 0;            // 爱心态进度：1 时隐藏独立卡片，只保留照片粒子融在心里
  const _camDir = new THREE.Vector3();

  // 采样参数：每张照片贡献的粒子数
  const SAMPLE_STEP = 6;           // 每隔多少像素采样一次
  const MAX_SIDE = 96;             // 缩放到该尺寸后采样
  const PARTICLE_SIZE = 0.09; // 世界空间尺寸，配合树的 uScale 使用
  const MAX_PHOTOS = 8;            // 照片数量上限，防止无限制上传拖垮性能

  /** 处理用户上传的文件 */
  function addFiles(files) {
    const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    const loadedImages = [];

    // 仅在还有空位时接收，超出上限的部分直接忽略
    const room = Math.max(0, MAX_PHOTOS - cards.length);
    if (room === 0) return Promise.resolve(0);
    const accepted = imageFiles.slice(0, room);

    let pending = accepted.length;
    if (pending === 0) return Promise.resolve(0);

    return new Promise((resolve) => {
      for (const file of accepted) {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
          if (disposed) {
            URL.revokeObjectURL(url);
          } else {
            loadedImages.push({ image, url });
          }
          if (--pending === 0) {
            loadedImages.forEach((item) => {
              addCard(item.image, item.url);
              samplePhotoParticles(item.image);
            });
            rebuildPhotoParticles();
            resolve(loadedImages.length);
          }
        };
        image.onerror = () => {
          URL.revokeObjectURL(url);
          if (--pending === 0) resolve(loadedImages.length);
        };
        image.src = url;
      }
    });
  }

  /** 提取 Canvas 像素工具 */
  function getPixels(image) {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const w = Math.max(1, Math.round(image.naturalWidth * scale));
    const h = Math.max(1, Math.round(image.naturalHeight * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, w, h);
    let data;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (e) {
      return null; // 跨域或读取失败
    }
    return { data, w, h };
  }

  /**
   * 核心：把一张照片的像素采样成粒子数据，并累积到 photoTargetData
   * 每个采样点的颜色来自照片，位置分布在树体体积内（保留树形轮廓）
   */
  function samplePhotoParticles(image) {
    const px = getPixels(image);
    if (!px) return;
    const { data, w, h } = px;

    if (!photoTargetData) {
      photoTargetData = { treePositions: [], spacePositions: [], colors: [], sizes: [] };
    }

    const treeH = tree.height;
    const treeR = tree.radius;
    const layers = tree.layers;

    for (let y = 0; y < h; y += SAMPLE_STEP) {
      for (let x = 0; x < w; x += SAMPLE_STEP) {
        const i = (y * w + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 40) continue;                       // 跳过透明
        const lum = (r + g + b) / 3;
        if (lum < 16) continue;                     // 跳过近乎纯黑
        if (Math.random() > 0.72) continue;         // 随机稀释，控制数量

        // 图像行 → 树体高度（上=树顶，下=树底）
        const v = y / h;
        const t = 1 - v;
        const angle = Math.random() * Math.PI * 2;
        const radialFactor = 0.55 + Math.random() * 0.45;
        const p = conePosition(t, angle, radialFactor, treeH, treeR, layers);

        photoTargetData.treePositions.push(p.x, p.y, p.z);

        // 散开态：对应方向向外扩散
        const dir = new THREE.Vector3(p.x, p.y, p.z).normalize();
        const dist = 3 + Math.random() * 8;
        photoTargetData.spacePositions.push(
          dir.x * dist + (Math.random() - 0.5) * 2,
          dir.y * dist * 0.8 + (Math.random() - 0.5) * 2,
          dir.z * dist + (Math.random() - 0.5) * 2
        );

        // 保留照片颜色，略微提亮以在加法混合下可见
        photoTargetData.colors.push(
          Math.min(1, r / 255 * 1.25),
          Math.min(1, g / 255 * 1.25),
          Math.min(1, b / 255 * 1.25)
        );
        photoTargetData.sizes.push(
          PARTICLE_SIZE * (0.7 + Math.random() * 0.8)
        );
      }
    }
  }

  /** 用累积的数据重建注入树体的照片粒子系统 */
  function rebuildPhotoParticles() {
    if (photoParticleSystem) {
      tree.removePhotoParticles(photoParticleSystem);
      photoParticleSystem = null;
    }
    if (!photoTargetData || photoTargetData.sizes.length === 0) return;

    photoParticleSystem = tree.addPhotoParticles(
      photoTargetData.treePositions,
      photoTargetData.spacePositions,
      photoTargetData.colors,
      photoTargetData.sizes
    );
  }

  /** 添加一个独立照片挂件（近似星星大小，冰晶边框） */
  function addCard(image, url) {
    const { texture, aspect } = createFrostFrameTexture(image);
    // 挂件高度约为树高的 6%，接近星形挂饰尺寸，不再喧宾夺主
    const height = tree.height * 0.062;
    const width = height * aspect;

    const card = new THREE.Group();
    card.name = `PhotoCard-${cards.length + 1}`;

    // 冰晶边框 + 照片（单张贴图，边缘带辉光）
    const photo = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        map: texture,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
      })
    );
    card.add(photo);

    // 柔和圆形辉光（径向渐变贴图，无方形背景）
    if (!_sharedGlowTexture) _sharedGlowTexture = makeGlowTexture();
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: _sharedGlowTexture,
      color: 0xbfe4ff,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    glow.scale.set(height * 2.4, height * 2.4, 1);
    glow.position.z = -0.01;
    card.add(glow);

    // 隐形拾取盒：放大命中区域，方便捏合/点击选中（不渲染）
    const hitbox = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 1.7, height * 1.7),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
    );
    hitbox.userData.isHitbox = true;
    card.add(hitbox);

    // 穿插在树枝间的自然分布（贴着树体，避免跑出屏幕）
    const index = cards.length;
    const angle = index * 2.399 + 0.6;                  // 黄金角分布
    const t = 0.22 + ((index * 0.31) % 0.58);           // 高度错落
    const p = conePosition(t, angle, 1.02, tree.height, tree.radius, tree.layers);
    const basePosition = new THREE.Vector3(p.x * 1.02, p.y, p.z * 1.02 + 0.12);

    card.position.copy(basePosition);
    card.lookAt(camera.position);
    card.userData = {
      basePosition: basePosition.clone(),
      baseQuaternion: card.quaternion.clone(),
      treePos: basePosition.clone(),
      phase: Math.random() * Math.PI * 2,
      floatSpeed: 0.6 + Math.random() * 0.5,
      texture,
      url,
      glow,
      photoMesh: photo,
      baseScale: 1,
      baseWidth: width,
      baseHeight: height,
    };

    group.add(card);
    cards.push(card);
  }

  /** 根据屏幕归一化坐标 (0~1) 点选照片 */
  function pickPhoto(point) {
    const ndc = new THREE.Vector2(1 - point.x * 2, 1 - point.y * 2);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(ndc, camera);

    const meshes = [];
    for (const card of cards) {
      card.updateMatrixWorld(true);
      card.traverse((o) => {
        // 拾取盒 material.visible=false，射线仍可命中；排除发光 Sprite
        if (o.isMesh && o.userData.isHitbox) meshes.push(o);
      });
    }
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length) {
      let obj = hits[0].object;
      while (obj && !cards.includes(obj)) obj = obj.parent;
      if (obj) return obj;
    }

    // 兜底：捏合点未必精确落在小挂件上，选屏幕空间里最近的一张卡（阈值内）
    let best = null;
    let bestDist = 0.28; // NDC 距离阈值
    for (const card of cards) {
      const worldPos = new THREE.Vector3();
      card.getWorldPosition(worldPos);
      worldPos.project(camera); // → NDC
      const dx = worldPos.x - ndc.x;
      const dy = worldPos.y - ndc.y;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        best = card;
      }
    }
    return best;
  }

  /**
   * 捏合手势：按下选中、松开回位
   * 判定由 gestures.js 统一完成（支持双手食指指尖相碰 / 单手拇指食指），
   * 这里只负责在捏合开始的那一帧拾取照片。
   * @param {boolean} active 当前是否捏合
   * @param {object|null} point 捏合中点（归一化坐标）
   */
  /**
   * 捏合手势（轮播）：捏合开始 → 放大下一张；松手 → 回位。
   * 判定由 gestures.js 完成；这里只响应捏合的边沿。
   * @param {boolean} active 当前是否捏合
   * @param {object|null} point 捏合中点（归一化坐标，保留给拾取兜底）
   */
  function handlePinch(active, point) {
    const started = active && !pinchWasActive;
    const ended = !active && pinchWasActive;
    const now = performance.now();

    // 松手：只收起回位，不推进序号；记录时间用于防抖
    if (ended && !pinnedView) {
      selectedCard = null;
      lastPinchEnd = now;
    } else if (started && !pinnedView && cards.length > 0) {
      // 松手后 420ms 内的再次"开始"视为手势抖动，忽略，避免自动连弹
      if (lastPinchEnd && now - lastPinchEnd < 420) {
        pinchWasActive = active;
        return active;
      }
      // 纯轮播：首次捏合固定从第 1 张开始，之后每次 +1。
      // 不再用 point 拾取，避免"对准第一张却弹第二张"和重复触发。
      viewIndex = (viewIndex + 1 + cards.length) % cards.length;
      selectedCard = cards[viewIndex];
      lastPinchEnd = 0;   // 新一轮查看，清除冷却
    }
    pinchWasActive = active;
    return active;
  }

  function releasePinch() {
    pinchWasActive = false;
    if (!pinnedView) selectedCard = null;
  }

  /** 按钮/键盘切换：固定查看模式，放大指定方向的一张（循环）。返回序号信息 */
  function stepPhoto(dir) {
    if (cards.length === 0) return null;
    pinnedView = true;
    let idx = viewIndex < 0 ? (dir > 0 ? -1 : 0) : viewIndex;
    idx = (idx + dir + cards.length) % cards.length;
    viewIndex = idx;
    selectedCard = cards[idx];
    return { index: idx + 1, total: cards.length };
  }

  /** 收起放大的照片，回到树上 */
  function closePhoto() {
    selectedCard = null;
    pinnedView = false;
    pinchWasActive = false;
    viewIndex = -1;
  }

  function update(delta, elapsed) {
    if (disposed) return;
    const smooth = 1 - Math.exp(-5.5 * Math.min(delta, 0.05));

    // 屏幕中央前方的位置（选中放大用）：相机前方固定距离，永远在视野内
    const viewDistance = 4.2;
    const centerFront = new THREE.Vector3(0, 0, 0);
    camera.getWorldDirection(_camDir);
    centerFront.copy(camera.position).addScaledVector(_camDir, viewDistance);

    // 按当前视口尺寸计算放大上限：尽量占屏（约 68%），同时不超出屏幕边缘
    const viewH = 2 * viewDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const viewW = viewH * camera.aspect;

    for (const card of cards) {
      const selected = card === selectedCard;
      const d = card.userData;

      // 散开时：照片不再向外飞，仍能留在树体/星光范围内；只做轻微外扩
      const spreadPos = d.basePosition.clone().multiplyScalar(1 + spread * 0.28);
      spreadPos.y += spread * 0.15;
      const targetPos = selected ? centerFront : spreadPos;

      // 散开时缩小到接近星星粒子大小，融入粒子；选中时移动到中央大幅放大
      const restScale = 1 - spread * 0.62;           // 1 → 0.38
      const maxFit = Math.min(
        (viewH * 0.68) / d.baseHeight,
        (viewW * 0.68) / d.baseWidth
      );
      const targetScale = selected ? THREE.MathUtils.clamp(maxFit, 3.4, 7.6) : restScale;
      card.position.lerp(targetPos, smooth);
      const s = THREE.MathUtils.lerp(card.scale.x, targetScale, smooth);
      card.scale.setScalar(s);

      // 爱心态：独立照片卡片与辉光一起淡出，照片以粒子形式融在爱心内
      const heartFade = 1 - heart;
      if (d.photoMesh) d.photoMesh.material.opacity = heartFade;
      if (d.glow) {
        d.glow.material.opacity = (selected ? 0.5 : 0.35 * (1 - spread * 0.5)) * heartFade;
      }

      if (!selected) {
        const floatY = spreadPos.y + Math.sin(elapsed * d.floatSpeed + d.phase) * 0.12;
        card.position.y = THREE.MathUtils.lerp(card.position.y, floatY, smooth);
        card.quaternion.slerp(d.baseQuaternion, smooth * 0.5);
      } else {
        card.quaternion.slerp(camera.quaternion, smooth);
      }
    }
  }

  function setSpread(value) {
    spread = value;
  }

  function setHeart(value) {
    heart = value;
  }

  function dispose() {
    disposed = true;
    for (const card of cards) {
      card.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
        }
      });
      card.userData.texture?.dispose();
      URL.revokeObjectURL(card.userData.url);
    }
    cards.length = 0;
    group.removeFromParent();
  }

  return {
    addFiles,
    handlePinch,
    releasePinch,
    stepPhoto,
    closePhoto,
    update,
    setSpread,
    setHeart,
    dispose,
    get count() { return cards.length; },
    get max() { return MAX_PHOTOS; },
    get remaining() { return Math.max(0, MAX_PHOTOS - cards.length); },
    get photoParticleCount() {
      return photoTargetData ? photoTargetData.sizes.length : 0;
    },
    get selected() { return Boolean(selectedCard); },
    get isPinned() { return pinnedView; },
    get viewInfo() {
      return selectedCard
        ? { index: viewIndex + 1, total: cards.length }
        : null;
    },
  };
}
