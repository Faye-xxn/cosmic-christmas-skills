
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/**
 * Cosmic Christmas — 手势识别模块
 *
 * 负责 MediaPipe 加载、摄像头管理、手势解释与平滑：
 *  - 握拳 → 聚合
 *  - 张掌 → 散开
 *  - 单手移动 → 旋转
 *  - 双手距离 → 缩放
 *  - 拇指+食指捏合 → 选照片（由 photo3d 处理）
 *  - 伸出食指（比1）→ 粒子变成梦幻粉色爱心（由 tree3d 处理）
 */

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export function createGestureController(video, onStatus) {
  let landmarker = null;
  let stream = null;
  let lastDetect = 0;

  // 平滑缓存
  let smoothOpen = 0;
  let handedState = 'fist';       // 'fist' | 'open'
  let stateCooldown = 0;
  let lastPalmX = 0.5;
  let pinchWasActive = false;     // 捏合滞回状态

  // ---- 挥手检测状态（张开手掌快速左右挥动 → 换下一张照片）----
  let waveSamples = [];           // 手掌 x 历史 { x, t }
  let waveCooldownUntil = 0;      // 冷却截止时间戳

  // ---- 比1（伸出食指）检测状态（→ 粒子变粉色爱心）----
  let oneSmooth = 0;              // 比1置信度平滑值
  let oneState = false;           // 比1稳定状态（滞回）
  let oneCooldownUntil = 0;       // 状态切换冷却

  function report(msg) {
    if (onStatus) onStatus(msg);
  }

  /** 加载模型 + 打开摄像头 */
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('请使用 localhost 或 HTTPS 打开网页');
    }

    report('LOADING AI MODEL...');
    const vision = await FilesetResolver.forVisionTasks(WASM_URL);
    landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

    report('REQUESTING CAMERA...');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: 640, height: 480 },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    report('AI TRACKING · ACTIVE');
  }

  /** 关闭摄像头并释放资源 */
  function stop() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    landmarker = null;
    report('CAMERA · OFF');
  }

  function isActive() {
    return Boolean(stream && landmarker);
  }

  /** 判断某只手是否张开：比较指尖到掌根的距离与指节到掌根的距离 */
  function fingerExtended(lm, tip, pip, mcp) {
    // 方向一致性判据：伸直时 mcp→pip 与 pip→tip 两段同向（夹角余弦≈1）；
    // 握拳弯曲时指尖折回，余弦变小甚至为负。比单纯距离比更能区分握拳/捏合。
    const v1x = lm[pip].x - lm[mcp].x, v1y = lm[pip].y - lm[mcp].y;
    const v2x = lm[tip].x - lm[pip].x, v2y = lm[tip].y - lm[pip].y;
    const d1 = Math.hypot(v1x, v1y), d2 = Math.hypot(v2x, v2y);
    if (d1 < 1e-6 || d2 < 1e-6) return false;
    const cos = (v1x * v2x + v1y * v2y) / (d1 * d2);
    return cos > 0.35;
  }

  function openness(lm) {
    const fingers = [
      [8, 6, 5], [12, 10, 9], [16, 14, 13], [20, 18, 17],
    ];
    let ext = 0;
    for (const [tip, pip, mcp] of fingers) {
      if (fingerExtended(lm, tip, pip, mcp)) ext++;
    }
    // 拇指额外判断
    if (Math.hypot(lm[4].x - lm[17].x, lm[4].y - lm[17].y) > 0.08) ext++;
    return ext / 5;
  }

  /**
   * 比1检测：食指伸直，其余四指基本收拢。
   * 允许最多一根手指偶尔被误判为伸直（MediaPipe 在侧光/角度偏时易抖动），
   * 拇指收拢判据也放宽，兼顾灵敏度与不误触握拳/张掌/捏合。
   */
  function isOneFinger(lm) {
    const indexExt = fingerExtended(lm, 8, 6, 5);
    const middleExt = fingerExtended(lm, 12, 10, 9);
    const ringExt = fingerExtended(lm, 16, 14, 13);
    const pinkyExt = fingerExtended(lm, 20, 18, 17);
    // 三指中至少两根收拢，且食指必须伸直
    const othersCurled = [middleExt, ringExt, pinkyExt].filter((v) => !v).length >= 2;
    // 拇指收拢：指尖靠近小指根部或食指根部（不同手型/朝向都覆盖）
    const thumbCurled =
      Math.hypot(lm[4].x - lm[17].x, lm[4].y - lm[17].y) < 0.125 ||
      Math.hypot(lm[4].x - lm[5].x, lm[4].y - lm[5].y) < 0.095;
    return indexExt && othersCurled && thumbCurled;
  }

  /**
   * 挥手检测：张开手掌快速左右挥动 → 换下一张照片
   * 判定条件：手掌处于张开状态 + 短时间内横向总行程够大 + 至少一个来回反转 + 过了冷却。
   * 用总行程而非净位移，避免手掌缓慢单向移动（旋转）被误判为挥手。
   */
  function detectWave(palmX, opennessValue, now) {
    // 捏合/握拳时不检测挥手（挥手必须是张开的手掌）
    if (opennessValue < 0.55) {
      waveSamples = [];
      return false;
    }
    if (now < waveCooldownUntil) return false;

    waveSamples.push({ x: palmX, t: now });
    // 只保留最近 650ms 的样本
    waveSamples = waveSamples.filter((s) => now - s.t <= 650);
    if (waveSamples.length < 4) return false;

    let travel = 0;          // 横向总行程（绝对值累加）
    let reversals = 0;       // 方向反转次数
    let prevDir = 0;
    for (let i = 1; i < waveSamples.length; i++) {
      const dx = waveSamples[i].x - waveSamples[i - 1].x;
      if (Math.abs(dx) < 0.008) continue;   // 忽略抖动
      travel += Math.abs(dx);
      const dir = dx > 0 ? 1 : -1;
      if (prevDir !== 0 && dir !== prevDir) reversals++;
      prevDir = dir;
    }

    // 一个大来回 ≈ 行程 0.5（归一化宽度）；要求至少一次反转
    if (travel > 0.42 && reversals >= 1) {
      waveSamples = [];
      waveCooldownUntil = now + 900;   // 冷却，防止一次挥手连翻多张
      return true;
    }
    return false;
  }

  /**
   * 每帧检测手势
   * @returns {null|{ hands, spreadTarget, rotationDelta, scale, open, pinchPoint, wave }}
   */
  function detect(now) {
    if (!landmarker || !video || video.readyState < 2) return null;
    if (now - lastDetect < 66) return null; // 限制约 15fps 检测
    lastDetect = now;

    let result;
    try {
      result = landmarker.detectForVideo(video, now);
    } catch (e) {
      return null;
    }
    const hands = result.landmarks || [];

    if (hands.length === 0) {
      smoothOpen *= 0.9;
      oneSmooth *= 0.9;
      if (oneSmooth < 0.2) oneState = false;
      pinchWasActive = false;
      waveSamples = [];
      return {
        hands: [], noHand: true, pinchActive: false, pinchPoint: null, wave: false,
        one: false,
      };
    }

    const first = hands[0];
    const openValue = openness(first);
    smoothOpen += (openValue - smoothOpen) * 0.35;

    // 状态稳定：滞回 + 冷却，避免握拳/张掌抖动切换
    // 握拳判定放宽（<0.42）：只要明显收拢就聚合；张掌收紧（>0.68）：需真正张开
    if (now > stateCooldown) {
      if (smoothOpen > 0.68 && handedState !== 'open') {
        handedState = 'open';
        stateCooldown = now + 220;
      } else if (smoothOpen < 0.42 && handedState !== 'fist') {
        handedState = 'fist';
        stateCooldown = now + 220;
      }
    }

    // 单手移动 → 旋转（用中指掌节点 9 的 x）
    const palmX = first[9].x;
    const rotationDelta = (lastPalmX - palmX) * 9;
    lastPalmX = palmX;

    // 双手距离 → 缩放
    let scale = 1;
    if (hands.length >= 2) {
      const a = hands[0][9];
      const b = hands[1][9];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      scale = THREEClamp(0.7 + dist * 1.5, 0.7, 1.45);
    }

    // ---- 捏合检测：仅「拇指(4)+食指(8)」捏合，握拳不算 ----
    // 关键区分：捏合时其余三指（中指12/无名指16/小指20）是伸开的；
    // 握拳时这三指弯曲、指尖靠近掌根 —— 原本只看拇指食指距离会误判成捏合。
    const ENTER = 0.11;  // 进入阈值（放宽）
    const EXIT = 0.17;   // 退出阈值（滞回）
    const th = first[4];
    const idx = first[8];
    const pinchDistance = Math.hypot(th.x - idx.x, th.y - idx.y);
    const pinchPoint = { x: (th.x + idx.x) / 2, y: (th.y + idx.y) / 2 };

    // 其余三指伸开数量：捏合手势会竖起，握拳则收拢
    let othersExtended = 0;
    for (const [tip, pip, mcp] of [[12, 10, 9], [16, 14, 13], [20, 18, 17]]) {
      if (fingerExtended(first, tip, pip, mcp)) othersExtended++;
    }
    const notFist = othersExtended >= 2;   // 至少两根伸开，才认为是捏合而非握拳

    // 非常明确的握拳一票否决：握拳负责聚合粒子，绝不能同时弹出照片。
    // 阈值取极低，仅在几乎全手收拢时才否决，避免误伤正常的捏合手势。
    const clearlyFist = smoothOpen < 0.25;
    const distanceOk = pinchWasActive ? pinchDistance < EXIT : pinchDistance < ENTER;
    const pinchActive = distanceOk && notFist && !clearlyFist;
    pinchWasActive = pinchActive;

    // ---- 比1平滑判定：快速响应 + 滞回保持（单帧误判不会打断爱心）----
    const oneValue = isOneFinger(first) ? 1 : 0;
    oneSmooth += (oneValue - oneSmooth) * (oneValue ? 0.6 : 0.28);
    if (now > oneCooldownUntil) {
      if (oneSmooth > 0.52 && !oneState) {
        oneState = true;
        oneCooldownUntil = now + 160;
      } else if (oneSmooth < 0.22 && oneState) {
        oneState = false;
        oneCooldownUntil = now + 160;
      }
    }

    // 挥手：仅在没捏合时检测（捏合时手掌不张开，避免冲突）
    const wave = !pinchActive ? detectWave(palmX, smoothOpen, now) : false;

    return {
      hands,
      spreadTarget: handedState === 'open' ? 1 : 0,
      rotationDelta,
      scale,
      open: handedState === 'open',
      openness: smoothOpen,
      landmarks: first,
      pinchActive,
      pinchPoint: pinchActive ? pinchPoint : null,
      pinchDistance,
      wave,
      one: oneState,
    };
  }

  function THREEClamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function dispose() {
    stop();
    landmarker?.close?.();
  }

  return {
    start,
    stop,
    detect,
    isActive,
    dispose,
    get handCount() { return 0; },
  };
}
