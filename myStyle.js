import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const DESIGN_WIDTH = 1920;
let currentScale = 1;
let activePage = 'main';
let viewersInitialized = false;

const stageOuter = document.getElementById('stage-outer');
const stageScaler = document.getElementById('stage-scaler');
const pageViews = Array.from(document.querySelectorAll('.page-view'));

/* ==================== 1. RESPONSIVE 1920px STAGE SCALING ==================== */
function updateStageScale() {
  const vw = document.documentElement.clientWidth || window.innerWidth;
  currentScale = Math.min(1, vw / DESIGN_WIDTH);
  stageScaler.style.transform = `translateX(-50%) scale(${currentScale})`;

  // Keep hero/content flush right below the fixed top nav bar at every screen width (0px gap, 0px overlap)
  const navEl = document.getElementById('container');
  const navHeight = (navEl && navEl.offsetHeight) || 60;
  const extraTopOffset = Math.round(navHeight - 84 * currentScale);
  stageOuter.style.marginTop = `${extraTopOffset}px`;

  const activeEl = document.querySelector('.page-view.is-active');
  if (activeEl) {
    const logicalHeight = parseFloat(activeEl.style.height) || activeEl.scrollHeight;
    stageOuter.style.height = `${Math.ceil(logicalHeight * currentScale)}px`;
  }
}

window.addEventListener('resize', updateStageScale);

/* ==================== 2. NAVIGATION & PAGE ROUTING ==================== */
function showPage(pageId, scrollTarget = 'top') {
  activePage = String(pageId);
  pageViews.forEach((view) => {
    view.classList.toggle('is-active', view.dataset.page === activePage);
  });

  // Update URL hash cleanly without jarring jump
  const newHash = activePage === 'main' ? (scrollTarget === 'top' ? '#main' : `#${scrollTarget}`) : `#project-${activePage}`;
  if (window.location.hash !== newHash) {
    history.replaceState(null, '', newHash);
  }

  updateStageScale();

  // Initialize Page 1 3D viewers lazily when first opened
  if (activePage === '1' && !viewersInitialized) {
    viewersInitialized = true;
    requestAnimationFrame(() => init3DViewers());
  }

  // Refresh carousels if Page 2 is opened
  if (activePage === '2') {
    requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent('refresh-carousels'));
    });
  }

  // Scroll to requested target
  const navEl = document.getElementById('container');
  const navHeight = (navEl && navEl.offsetHeight) || 84;
  if (activePage === 'main' && scrollTarget === 'introduction') {
    const y = Math.max(0, 1335 * currentScale - navHeight - 20);
    window.scrollTo({ top: y, behavior: 'smooth' });
  } else if (activePage === 'main' && scrollTarget === 'works') {
    const y = Math.max(0, 2754 * currentScale - navHeight - 20);
    window.scrollTo({ top: y, behavior: 'smooth' });
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

document.querySelectorAll('.nav-link').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.nav;
    if (target === 'main') {
      showPage('main', 'top');
    } else if (target === 'introduction') {
      showPage('main', 'introduction');
    } else if (target === 'works') {
      showPage('main', 'works');
    }
  });
});

document.querySelectorAll('.project-char').forEach((btn) => {
  btn.addEventListener('click', () => {
    const num = btn.dataset.project;
    if (num) showPage(num, 'top');
  });
});

/* ==================== 3. HERO CLAW MACHINE PHYSICS & BUTTON DROP/PICKUP ==================== */
function initClawMachine() {
  const joystick = document.getElementById('hero-joystick');
  const button = document.getElementById('hero-button');
  const claw = document.getElementById('hero-claw');
  const doll = document.getElementById('hero-doll');
  if (!joystick || !claw || !doll) return;

  // Base Figma coordinates (1920px stage)
  const DOLL_BASE_LEFT = 1113;
  const DOLL_WIDTH = 443;
  const CLAW_BASE_LEFT = 1278;
  const CLAW_WIDTH = 231;
  const WALL_MARGIN = 360;
  const RIGHT_LIMIT = DESIGN_WIDTH - WALL_MARGIN; // 1560

  // Both doll and claw must stay strictly within [360, 1560]
  const MIN_DX = Math.max(WALL_MARGIN - DOLL_BASE_LEFT, WALL_MARGIN - CLAW_BASE_LEFT); // -753
  const MAX_DX = Math.min(RIGHT_LIMIT - (DOLL_BASE_LEFT + DOLL_WIDTH), RIGHT_LIMIT - (CLAW_BASE_LEFT + CLAW_WIDTH)); // +4

  const MAX_TILT = 45; // degrees
  const MAX_SPEED = 460; // logical px/sec at full 45deg tilt

  let isDragging = false;
  let dragStartX = 0;
  let targetTilt = 0;
  let currentTilt = 0;

  let dx = 0;
  let prevVx = 0;

  // Pendulum state for doll inertia (radians)
  let swingAngle = 0;
  let swingVel = 0;

  // Button Drop / Crane Pickup state machine:
  // 'holding' -> (click) -> 'dropping' -> 'dropped' -> (click) -> 'lowering' -> 'lifting' -> 'holding'
  let clawState = 'holding';
  let craneY = 0;
  let dollX = 0;
  let dollY = 0;
  let dollVy = 0;
  let dollDropRot = 0;
  const DROP_HIDE_Y = 760; // completely behind front machine panel
  const CRANE_PICK_Y = 480; // crane lowers behind machine panel to grab doll
  const CRANE_SPEED = 620; // px/sec vertical crane speed

  if (button) {
    button.addEventListener('click', () => {
      button.classList.add('is-pressed');
      setTimeout(() => button.classList.remove('is-pressed'), 140);

      if (clawState === 'holding') {
        clawState = 'dropping';
        dollX = dx;
        dollY = 0;
        dollVy = 0;
        dollDropRot = (swingAngle * 180) / Math.PI;
      } else if (clawState === 'dropped') {
        clawState = 'lowering';
        craneY = 0;
      }
    });
  }

  function onPointerDown(e) {
    isDragging = true;
    dragStartX = e.clientX;
    joystick.classList.add('is-dragging');
    joystick.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (!isDragging) return;
    const deltaLogical = (e.clientX - dragStartX) / Math.max(0.2, currentScale);
    targetTilt = Math.max(-MAX_TILT, Math.min(MAX_TILT, (deltaLogical / 130) * MAX_TILT));
    joystick.setAttribute('aria-valuenow', String(Math.round(targetTilt)));
  }

  function onPointerUp(e) {
    if (!isDragging) return;
    isDragging = false;
    targetTilt = 0;
    joystick.classList.remove('is-dragging');
    joystick.setAttribute('aria-valuenow', '0');
    try {
      joystick.releasePointerCapture(e.pointerId);
    } catch (_) {
      // ignore if already released
    }
  }

  joystick.addEventListener('pointerdown', onPointerDown);
  joystick.addEventListener('pointermove', onPointerMove);
  joystick.addEventListener('pointerup', onPointerUp);
  joystick.addEventListener('pointercancel', onPointerUp);

  // Keyboard accessibility for joystick
  joystick.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      targetTilt = -MAX_TILT;
      e.preventDefault();
    } else if (e.key === 'ArrowRight') {
      targetTilt = MAX_TILT;
      e.preventDefault();
    }
  });
  joystick.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      targetTilt = 0;
    }
  });

  let lastTime = performance.now();

  function tick(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    // Smoothly spring joystick toward targetTilt
    const tiltLerp = isDragging ? 18 : 12;
    currentTilt += (targetTilt - currentTilt) * Math.min(1, tiltLerp * dt);
    if (Math.abs(currentTilt) < 0.05 && !isDragging) currentTilt = 0;

    // Allow horizontal movement when holding or dropped (pause horizontal while crane is vertically picking up)
    const canMoveX = clawState === 'holding' || clawState === 'dropped' || clawState === 'dropping';
    const desiredVx = canMoveX ? (currentTilt / MAX_TILT) * MAX_SPEED : 0;
    const prevDx = dx;
    dx = Math.max(MIN_DX, Math.min(MAX_DX, dx + desiredVx * dt));
    const actualVx = dt > 0 ? (dx - prevDx) / dt : 0;

    // Horizontal acceleration drives pendulum inertia
    const ax = dt > 0 ? (actualVx - prevVx) / dt : 0;
    prevVx = actualVx;

    if (clawState === 'holding') {
      const stiffness = 26.0;
      const damping = 3.2;
      const inertiaGain = 0.0022;
      const steadyDrag = actualVx * 0.00018;

      const angularAcc = -stiffness * (swingAngle - steadyDrag) - damping * swingVel + inertiaGain * ax;
      swingVel += angularAcc * dt;
      swingAngle += swingVel * dt;

      const maxRad = (30 * Math.PI) / 180;
      if (swingAngle > maxRad) {
        swingAngle = maxRad;
        swingVel *= -0.3;
      } else if (swingAngle < -maxRad) {
        swingAngle = -maxRad;
        swingVel *= -0.3;
      }

      dollX = dx;
      dollY = 0;
      craneY = 0;
      doll.style.visibility = 'visible';
      doll.style.transform = `translate3d(${dollX.toFixed(2)}px, 0px, 0) rotate(${((swingAngle * 180) / Math.PI).toFixed(2)}deg)`;
    } else if (clawState === 'dropping') {
      // Gravity drop behind front machine panel
      dollVy += 2600 * dt;
      dollY += dollVy * dt;
      dollDropRot += 45 * dt;

      if (dollY >= DROP_HIDE_Y) {
        dollY = DROP_HIDE_Y;
        clawState = 'dropped';
        doll.style.visibility = 'hidden';
      } else {
        doll.style.visibility = 'visible';
        doll.style.transform = `translate3d(${dollX.toFixed(2)}px, ${dollY.toFixed(2)}px, 0) rotate(${dollDropRot.toFixed(2)}deg)`;
      }
    } else if (clawState === 'dropped') {
      doll.style.visibility = 'hidden';
    } else if (clawState === 'lowering') {
      craneY += CRANE_SPEED * dt;
      if (craneY >= CRANE_PICK_Y) {
        craneY = CRANE_PICK_Y;
        // Grab doll at crane's current horizontal position and start lifting
        dollX = dx;
        dollY = CRANE_PICK_Y;
        swingAngle = 0;
        swingVel = 0;
        doll.style.visibility = 'visible';
        clawState = 'lifting';
      }
    } else if (clawState === 'lifting') {
      craneY -= CRANE_SPEED * 0.85 * dt;
      if (craneY <= 0) {
        craneY = 0;
        dollY = 0;
        swingVel = 1.6; // subtle lively bounce/swing when arriving back at top
        clawState = 'holding';
      } else {
        dollY = craneY;
      }
      dollX = dx;
      doll.style.visibility = 'visible';
      doll.style.transform = `translate3d(${dollX.toFixed(2)}px, ${dollY.toFixed(2)}px, 0) rotate(0deg)`;
    }

    joystick.style.transform = `rotate(${currentTilt.toFixed(2)}deg)`;
    claw.style.transform = `translate3d(${dx.toFixed(2)}px, ${craneY.toFixed(2)}px, 0)`;

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

/* ==================== 4. PAGE 1: THREE.JS FBX 3D VIEWERS ==================== */
function init3DViewers() {
  const boxes = document.querySelectorAll('.viewer-3d-box');
  const loader = new FBXLoader();

  boxes.forEach((box) => {
    const modelPath = box.dataset.model;
    const container = box.querySelector('.viewer-3d-canvas');
    const statusEl = box.querySelector('.viewer-3d-status');
    const width = box.clientWidth || 384;
    const height = box.clientHeight || 480;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x181a20);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 2000);
    const defaultCamPos = new THREE.Vector3(0, 1.4, 4.2);
    camera.position.copy(defaultCamPos);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    // Studio Lighting
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x3b4254, 1.35);
    hemiLight.position.set(0, 20, 0);
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.4);
    dirLight.position.set(6, 10, 8);
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0x88ffe0, 0.55);
    rimLight.position.set(-8, 4, -6);
    scene.add(rimLight);

    // Subtle ground grid
    const grid = new THREE.GridHelper(6, 12, 0x14b88a, 0x262a36);
    grid.position.y = -1.2;
    grid.material.opacity = 0.25;
    grid.material.transparent = true;
    scene.add(grid);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.minDistance = 1.2;
    controls.maxDistance = 15;
    controls.target.set(0, 0, 0);
    controls.update();

    let fittedCamPos = defaultCamPos.clone();

    loader.load(
      modelPath,
      (fbx) => {
        // Compute bounding box and normalize scale & center
        const box3 = new THREE.Box3().setFromObject(fbx);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box3.getSize(size);
        box3.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const targetSize = 2.4;
        const scale = targetSize / maxDim;
        fbx.scale.setScalar(scale);

        // Recompute centered position
        box3.setFromObject(fbx);
        box3.getCenter(center);
        fbx.position.sub(center);

        // Ensure visible materials (fallback if FBX has dark/untextured materials)
        fbx.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            if (Array.isArray(child.material)) {
              child.material.forEach((m) => {
                if (m) m.side = THREE.DoubleSide;
              });
            } else if (child.material) {
              child.material.side = THREE.DoubleSide;
            }
          }
        });

        scene.add(fbx);

        // Place grid right underneath the model
        const finalBox = new THREE.Box3().setFromObject(fbx);
        grid.position.y = finalBox.min.y - 0.05;

        // Fit camera
        const aspect = width / height;
        const dist = aspect > 1.3 ? 3.5 : 4.2;
        fittedCamPos.set(dist * 0.45, dist * 0.35, dist);
        camera.position.copy(fittedCamPos);
        controls.target.set(0, 0, 0);
        controls.update();

        statusEl.classList.add('is-hidden');
      },
      (xhr) => {
        if (xhr.total > 0) {
          const pct = Math.min(100, Math.round((xhr.loaded / xhr.total) * 100));
          statusEl.textContent = `3D 모델 불러오는 중... ${pct}%`;
        }
      },
      (err) => {
        console.error('FBX load error:', modelPath, err);
        statusEl.textContent = '로컬 서버(http://) 환경에서 3D 모델이 표시됩니다.';
      }
    );

    // Wire HUD buttons: 확대 / 축소 / 시점 초기화
    box.querySelectorAll('.hud-controls button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'zoom-in') {
          camera.position.lerp(controls.target, 0.22);
          controls.update();
        } else if (action === 'zoom-out') {
          const dir = camera.position.clone().sub(controls.target);
          if (dir.length() < controls.maxDistance) {
            camera.position.addScaledVector(dir, 0.25);
            controls.update();
          }
        } else if (action === 'reset') {
          camera.position.copy(fittedCamPos);
          controls.target.set(0, 0, 0);
          controls.update();
        }
      });
    });

    function animate() {
      requestAnimationFrame(animate);
      if (activePage !== '1') return;
      controls.update();
      renderer.render(scene, camera);
    }
    animate();
  });
}

/* ==================== 5. PAGE 2: DRAGGABLE 2X CENTER CAROUSELS ==================== */
function initCenterCarousel({ containerId, labelId, items, baseWidth, baseHeight, spacing }) {
  const container = document.getElementById(containerId);
  const labelEl = document.getElementById(labelId);
  if (!container) return;

  const track = container.querySelector('.carousel-track');
  const initialIndex = parseInt(container.dataset.initial || '0', 10);

  track.innerHTML = '';
  const itemEls = items.map((item, idx) => {
    const el = document.createElement('div');
    el.className = 'carousel-item';
    el.style.width = `${baseWidth}px`;
    el.style.height = `${baseHeight}px`;

    let inner = `<img class="carousel-thumb" src="${item.src}" alt="${item.label}" draggable="false" />`;
    if (item.videoSrc) {
      inner += `<video class="carousel-video" src="${item.videoSrc}" loop muted playsinline preload="metadata"></video>`;
    } else if (item.activeImgSrc) {
      inner += `<img class="carousel-active-img" src="${item.activeImgSrc}" alt="${item.label}" draggable="false" />`;
    }
    el.innerHTML = inner;

    el.addEventListener('click', () => {
      if (!hasDragged) {
        targetPos = idx;
      }
    });
    track.appendChild(el);
    return el;
  });

  let currentPos = initialIndex;
  let targetPos = initialIndex;
  let isDragging = false;
  let hasDragged = false;
  let dragStartX = 0;
  let dragStartPos = initialIndex;
  let activeMediaIdx = -1;

  function syncActiveMedia(nearestIdx) {
    const isPageVisible = activePage === '2';
    const isCentered = isPageVisible && !isDragging && Math.abs(nearestIdx - currentPos) < 0.28;
    const nextActive = isCentered ? nearestIdx : -1;

    if (nextActive === activeMediaIdx) return;

    // Deactivate previous
    if (activeMediaIdx >= 0 && itemEls[activeMediaIdx]) {
      const prevEl = itemEls[activeMediaIdx];
      prevEl.classList.remove('is-active-media');
      const prevVid = prevEl.querySelector('.carousel-video');
      if (prevVid) {
        prevVid.pause();
      }
    }

    activeMediaIdx = nextActive;

    // Activate new centered item
    if (activeMediaIdx >= 0 && itemEls[activeMediaIdx]) {
      const curEl = itemEls[activeMediaIdx];
      const item = items[activeMediaIdx];
      if (item.videoSrc || item.activeImgSrc) {
        curEl.classList.add('is-active-media');
        const curVid = curEl.querySelector('.carousel-video');
        if (curVid) {
          curVid.muted = true;
          curVid.loop = true;
          if (curVid.readyState === 0) {
            curVid.load();
          }
          try {
            curVid.currentTime = 0;
          } catch (_) {
            // ignore if metadata not yet loaded
          }
          curVid.play().catch(() => {});
        }
      }
    }
  }

  function render() {
    const centerX = DESIGN_WIDTH / 2;

    itemEls.forEach((el, idx) => {
      const dist = idx - currentPos;
      const absDist = Math.abs(dist);

      // Smooth 2x scale at center (absDist = 0 -> scale = 2.0; absDist >= 1.2 -> scale = 1.0)
      const factor = Math.max(0, 1 - absDist / 1.15);
      const smoothFactor = factor * factor * (3 - 2 * factor); // smoothstep
      const scale = 1 + smoothFactor * 1.0; // 1x to 2x!

      // Add extra horizontal push away from the 2x centered item so neighbors never overlap it
      const extraSpread = Math.sign(dist) * Math.min(absDist, 1) * (baseWidth * 0.55);
      const x = centerX + dist * spacing + extraSpread - baseWidth / 2;

      el.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0) scale(${scale.toFixed(3)})`;
      el.style.zIndex = String(100 - Math.round(absDist * 10));
      el.style.opacity = String(Math.max(0.45, 1 - absDist * 0.12));
    });

    const nearest = Math.max(0, Math.min(items.length - 1, Math.round(currentPos)));
    if (labelEl && items[nearest]) {
      labelEl.textContent = items[nearest].label;
    }
    syncActiveMedia(nearest);
  }

  function loop() {
    if (!isDragging) {
      currentPos += (targetPos - currentPos) * 0.14;
      if (Math.abs(targetPos - currentPos) < 0.001) {
        currentPos = targetPos;
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  container.addEventListener('pointerdown', (e) => {
    isDragging = true;
    hasDragged = false;
    dragStartX = e.clientX;
    dragStartPos = currentPos;
    container.classList.add('is-dragging');
    container.setPointerCapture(e.pointerId);
  });

  container.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const dxLogical = (e.clientX - dragStartX) / Math.max(0.2, currentScale);
    if (Math.abs(dxLogical) > 6) hasDragged = true;
    const nextPos = dragStartPos - dxLogical / spacing;
    currentPos = Math.max(-0.35, Math.min(items.length - 0.65, nextPos));
    targetPos = Math.max(0, Math.min(items.length - 1, Math.round(currentPos)));
  });

  function endDrag(e) {
    if (!isDragging) return;
    isDragging = false;
    container.classList.remove('is-dragging');
    targetPos = Math.max(0, Math.min(items.length - 1, Math.round(currentPos)));
    try {
      container.releasePointerCapture(e.pointerId);
    } catch (_) {
      // ignore
    }
  }

  container.addEventListener('pointerup', endDrag);
  container.addEventListener('pointercancel', endDrag);

  window.addEventListener('refresh-carousels', render);
  render();
  requestAnimationFrame(loop);
}

function initPage2Carousels() {
  const sawNames = [
    '1레벨 전기톱 - 낡은 전기톱',
    '2레벨 전기톱 - 새 전기톱',
    '3레벨 전기톱 - 노란전기톱',
    '4레벨 전기톱 - 고급전기톱',
    '5레벨 전기톱 - 펑크전기톱',
    '6레벨 전기톱 - 원형전기톱',
    '7레벨 전기톱 - 고양이',
    '8레벨 전기톱 - 채찍',
    '9레벨 전기톱 - 주먹',
    '10레벨 전기톱 - 황금전기톱',
    '11레벨 전기톱 - 가위',
    '12레벨 전기톱 - 장미칼',
    '13레벨 전기톱 - 가재',
    '14레벨 전기톱 - 마법봉',
    '15레벨 전기톱 - 비버'
  ];
  const videoSawNums = new Set([7, 8, 9, 11, 12, 13, 14, 15]);
  const sawItems = sawNames.map((label, i) => {
    const num = i + 1;
    return {
      src: `assets/p2-saw-${num}.png`,
      videoSrc: videoSawNums.has(num) ? `assets/saw-anim/saw-${num}.mp4` : null,
      activeImgSrc: !videoSawNums.has(num) ? `assets/saw-anim/saw-${num}-blur.png` : null,
      label
    };
  });

  const bossNames = [
    '1레벨보스 - 고목나무',
    '2레벨보스 - 락스타나무',
    '3레벨보스 - 삼형제나무',
    '4레벨보스 - 독버섯나무',
    '5레벨보스 - 유령나무',
    '6레벨보스 - 야자수',
    '7레벨보스 - 나무로봇',
    '8레벨보스 - 철쭉나무',
    '9레벨보스 - 선인장',
    '10레벨보스 - 그루터기'
  ];
  const bossItems = bossNames.map((label, i) => ({
    src: `assets/p2-boss-${i + 1}.png`,
    label
  }));

  const treeNames = [
    '1레벨 나무 - 초록나무',
    '2레벨 나무 - 전나무',
    '3레벨 나무 - 은행나무',
    '4레벨 나무 - 단풍나무',
    '5레벨 나무 - 고목나무',
    '6레벨 나무 - 벚꽃나무',
    '7레벨 나무 - 이끼나무',
    '8레벨 나무 - 소나무',
    '9레벨 나무 - 버드나무',
    '10레벨 나무 - 바오밥나무'
  ];
  const treeItems = treeNames.map((label, i) => ({
    src: `assets/p2-tree-${i + 1}.png`,
    label
  }));

  initCenterCarousel({
    containerId: 'saw-carousel',
    labelId: 'saw-carousel-label',
    items: sawItems,
    baseWidth: 210,
    baseHeight: 295,
    spacing: 215
  });

  initCenterCarousel({
    containerId: 'boss-carousel',
    labelId: 'boss-carousel-label',
    items: bossItems,
    baseWidth: 205,
    baseHeight: 290,
    spacing: 215
  });

  initCenterCarousel({
    containerId: 'tree-carousel',
    labelId: 'tree-carousel-label',
    items: treeItems,
    baseWidth: 205,
    baseHeight: 290,
    spacing: 215
  });
}

/* ==================== 6. PAGE 3: STICKER HOVER 2X IN-PLACE GRID ==================== */
function initStickerGrid() {
  const grid = document.getElementById('sticker-grid');
  const captionEl = document.getElementById('sticker-caption');
  if (!grid) return;

  const cards = Array.from(grid.querySelectorAll('.sticker-card'));
  // Track explicit (col 1..5, row 1..2) for each card so hovered card expands IN PLACE
  // Initial Figma layout:
  // [0: 파밍믹2 (1,1)] [1: 파밍믹1 (2,1)] [2: 파밍믹3 (3..4, 1..2)] [3: 파밍믹4 (5,1)]
  // [4: 파밍믹7 (1,2)] [5: 파밍믹5 (2,2)]                           [6: 파밍믹6 (5,2)]
  const initialSlots = [
    { col: 1, row: 1 },
    { col: 2, row: 1 },
    { col: 3, row: 1, expanded: true },
    { col: 5, row: 1 },
    { col: 1, row: 2 },
    { col: 2, row: 2 },
    { col: 5, row: 2 }
  ];

  const cardState = new Map();
  cards.forEach((c, i) => {
    cardState.set(c, { ...initialSlots[i] });
  });

  function applyGridPositions() {
    cards.forEach((c) => {
      const st = cardState.get(c);
      if (st.expanded) {
        c.classList.add('is-expanded');
        c.style.gridColumn = `${st.col} / span 2`;
        c.style.gridRow = '1 / span 2';
      } else {
        c.classList.remove('is-expanded');
        c.style.gridColumn = `${st.col}`;
        c.style.gridRow = `${st.row}`;
      }
    });
  }

  applyGridPositions();

  let isAnimating = false;

  function expandCard(targetCard) {
    const targetSt = cardState.get(targetCard);
    if (isAnimating || !targetSt || targetSt.expanded) return;
    isAnimating = true;

    // FLIP: record First positions
    const firstRects = new Map();
    cards.forEach((c) => firstRects.set(c, c.getBoundingClientRect()));

    // Expand targetCard IN PLACE: anchor at its current column (clamped to 1..4 so 2-col span fits 5-col grid)
    const expCol = Math.max(1, Math.min(4, targetSt.col));
    const freeCols = [1, 2, 3, 4, 5].filter((col) => col !== expCol && col !== expCol + 1);

    // Build available 1x1 slots across the 3 remaining columns (6 slots for 6 other cards)
    const openSlots = [];
    freeCols.forEach((col) => {
      openSlots.push({ col, row: 1 });
      openSlots.push({ col, row: 2 });
    });

    const others = cards.filter((c) => c !== targetCard);
    const assigned = new Map();
    const usedSlotKeys = new Set();

    // 1) Keep non-overlapping cards in their exact current (col, row) so they don't move unnecessarily
    others.forEach((c) => {
      const st = cardState.get(c);
      if (!st.expanded && freeCols.includes(st.col)) {
        const key = `${st.col},${st.row}`;
        if (!usedSlotKeys.has(key)) {
          assigned.set(c, { col: st.col, row: st.row, expanded: false });
          usedSlotKeys.add(key);
        }
      }
    });

    // 2) Move only the overlapped cards sideways into the remaining open grid slots
    const remainingSlots = openSlots.filter((s) => !usedSlotKeys.has(`${s.col},${s.row}`));
    const displaced = others.filter((c) => !assigned.has(c));
    displaced.sort((a, b) => {
      const sa = cardState.get(a);
      const sb = cardState.get(b);
      return sa.col - sb.col || sa.row - sb.row;
    });

    displaced.forEach((c, idx) => {
      const slot = remainingSlots[idx];
      if (slot) {
        assigned.set(c, { col: slot.col, row: slot.row, expanded: false });
      }
    });

    // Commit new state
    cardState.set(targetCard, { col: expCol, row: 1, expanded: true });
    assigned.forEach((val, key) => cardState.set(key, val));
    applyGridPositions();

    if (captionEl) {
      captionEl.textContent = targetCard.dataset.label || '';
      captionEl.style.left = `${462 + (expCol - 1) * 204}px`;
    }

    // FLIP: record Last positions & Invert + Play smoothly
    cards.forEach((c) => {
      const first = firstRects.get(c);
      const last = c.getBoundingClientRect();
      const dx = (first.left - last.left) / Math.max(0.2, currentScale);
      const dy = (first.top - last.top) / Math.max(0.2, currentScale);
      const sx = first.width / (last.width || 1);
      const sy = first.height / (last.height || 1);

      c.style.transition = 'none';
      c.style.transformOrigin = 'top left';
      c.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;

      requestAnimationFrame(() => {
        c.style.transition = 'transform 0.34s cubic-bezier(0.22, 1, 0.36, 1)';
        c.style.transform = 'none';
      });
    });

    setTimeout(() => {
      isAnimating = false;
    }, 360);
  }

  cards.forEach((card) => {
    card.addEventListener('click', () => expandCard(card));
  });
}

/* ==================== 7. PAGE 4: INSTAGRAM-STYLE DM SLIDER ==================== */
function initInstaSlider() {
  const wrap = document.getElementById('dm-slider');
  if (!wrap) return;

  const viewport = wrap.querySelector('.dm-viewport');
  const track = wrap.querySelector('.dm-track');
  const slides = Array.from(wrap.querySelectorAll('.dm-slide'));
  const prevBtn = wrap.querySelector('.dm-arrow-prev');
  const nextBtn = wrap.querySelector('.dm-arrow-next');

  const slideWidth = 598;
  let index = 0;

  function goTo(newIdx) {
    index = Math.max(0, Math.min(slides.length - 1, newIdx));
    track.classList.remove('is-dragging');
    track.style.transform = `translate3d(${-index * slideWidth}px, 0, 0)`;
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === slides.length - 1;
  }

  prevBtn.addEventListener('click', () => goTo(index - 1));
  nextBtn.addEventListener('click', () => goTo(index + 1));

  // Pointer / Touch swipe like Instagram
  let dragging = false;
  let startX = 0;
  let deltaX = 0;

  viewport.addEventListener('pointerdown', (e) => {
    dragging = true;
    startX = e.clientX;
    deltaX = 0;
    track.classList.add('is-dragging');
    viewport.setPointerCapture(e.pointerId);
  });

  viewport.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    deltaX = (e.clientX - startX) / Math.max(0.2, currentScale);
    const offset = -index * slideWidth + deltaX;
    track.style.transform = `translate3d(${offset}px, 0, 0)`;
  });

  function finishSwipe(e) {
    if (!dragging) return;
    dragging = false;
    if (deltaX < -70 && index < slides.length - 1) {
      goTo(index + 1);
    } else if (deltaX > 70 && index > 0) {
      goTo(index - 1);
    } else {
      goTo(index);
    }
    try {
      viewport.releasePointerCapture(e.pointerId);
    } catch (_) {
      // ignore
    }
  }

  viewport.addEventListener('pointerup', finishSwipe);
  viewport.addEventListener('pointercancel', finishSwipe);

  goTo(0);
}

function handleHashRoute() {
  const hash = window.location.hash;
  if (hash.startsWith('#project-')) {
    const num = hash.replace('#project-', '');
    if (['1', '2', '3', '4', '5'].includes(num)) {
      showPage(num, 'top');
      return true;
    }
  } else if (hash === '#introduction') {
    showPage('main', 'introduction');
    return true;
  } else if (hash === '#works') {
    showPage('main', 'works');
    return true;
  } else if (hash === '#main' || hash === '') {
    showPage('main', 'top');
    return true;
  }
  return false;
}

window.addEventListener('hashchange', handleHashRoute);

/* ==================== INITIALIZE ==================== */
function init() {
  initClawMachine();
  initPage2Carousels();
  initStickerGrid();
  initInstaSlider();

  if (!handleHashRoute()) {
    updateStageScale();
  }
}

init();
