import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import './style.css';

const $ = (id) => document.getElementById(id);
const canvas = $('world');
const screens = {
  loading: $('loading-screen'),
  menu: $('main-menu'),
  pause: $('pause-menu'),
  settings: $('settings-panel'),
  inventory: $('inventory-panel'),
  error: $('error-screen'),
};
const worldScene = new THREE.Scene();
worldScene.background = new THREE.Color('#a9c2c1');
worldScene.fog = new THREE.Fog('#a9c2c1', 75, 190);

const camera = new THREE.PerspectiveCamera(72, 1, 0.08, 250);
camera.rotation.order = 'YXZ';
camera.position.set(0, 12, 38);
camera.lookAt(0, 8, 0);
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'low-power',
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

worldScene.add(new THREE.HemisphereLight('#e5f0e2', '#4b493c', 2.1));
const sunlight = new THREE.DirectionalLight('#fff0d3', 2.1);
sunlight.position.set(-35, 65, 20);
worldScene.add(sunlight);

const raycaster = new THREE.Raycaster();
const downRaycaster = new THREE.Raycaster();
const colliders = [];
const groundMeshes = [];
const pressed = new Set();
const worldUp = new THREE.Vector3(0, 1, 0);
const lastGroundSample = new THREE.Vector2(Number.NaN, Number.NaN);
let cachedGroundHeight = null;
let groundSampleTimer = 1;
let lastFrameTime = performance.now();
const player = {
  position: new THREE.Vector3(0, 8, 20),
  velocityY: 0,
  yaw: 0,
  pitch: 0,
  grounded: false,
  health: 100,
  stamina: 100,
  sprintDoubleTap: false,
  lastWPress: 0,
  dashUntil: 0,
  dashCooldownUntil: 0,
  dashDirection: new THREE.Vector3(),
};

const state = {
  mode: 'loading',
  settingsReturn: 'menu',
  loaded: false,
  started: false,
  explored: false,
  foundWell: false,
  foundToken: false,
  inventory: [],
  sensitivity: Number(localStorage.getItem('false-trails-sensitivity')) || 1.5,
  volume: Number(localStorage.getItem('false-trails-volume') ?? 60),
  audio: null,
  toastTimeout: null,
  loreOpen: false,
};

const spawn = new THREE.Vector3(0, 8, 20);
const loadingStartedAt = performance.now();
const wellPosition = new THREE.Vector3(0, 8, 0);
const keepsakePosition = new THREE.Vector3(4.5, 8.15, 0.8);
let keepsake;
let loadingProgress = 0;

function showScreen(name) {
  for (const [key, element] of Object.entries(screens)) {
    element.hidden = key !== name;
  }
}

function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  $('hud').hidden = mode !== 'playing';
  if (mode === 'menu') showScreen('menu');
  else if (mode === 'paused') showScreen('pause');
  else if (mode === 'loading') showScreen('loading');
  else if (mode === 'error') showScreen('error');
  else if (mode === 'settings') showScreen('settings');
  else if (mode === 'inventory') showScreen('inventory');
  else if (mode === 'playing') {
    for (const element of Object.values(screens)) element.hidden = true;
  }
}

function initAudio() {
  if (!state.audio) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const context = new AudioContext();
    const master = context.createGain();
    master.gain.value = state.volume / 100;
    master.connect(context.destination);
    state.audio = { context, master };
  }
  if (state.audio.context.state === 'suspended') state.audio.context.resume();
}

function playChime(frequency = 660) {
  if (!state.audio || state.volume === 0) return;
  const { context, master } = state.audio;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, context.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.5, context.currentTime + 0.22);
  gain.gain.setValueAtTime(0.0001, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42);
  oscillator.connect(gain);
  gain.connect(master);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.45);
}

function notify(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.hidden = false;
  toast.classList.remove('toast-visible');
  requestAnimationFrame(() => toast.classList.add('toast-visible'));
  window.clearTimeout(state.toastTimeout);
  state.toastTimeout = window.setTimeout(() => {
    toast.classList.remove('toast-visible');
    window.setTimeout(() => { toast.hidden = true; }, 250);
  }, 3200);
  playChime(560);
}

function updateSettingsLabels() {
  $('sensitivity').value = state.sensitivity;
  $('sensitivity-value').value = state.sensitivity.toFixed(1);
  $('volume').value = state.volume;
  $('volume-value').value = `${state.volume}%`;
  if (state.audio) state.audio.master.gain.setTargetAtTime(state.volume / 100, state.audio.context.currentTime, 0.04);
}

function openSettings(returnTo) {
  state.settingsReturn = returnTo;
  pressed.clear();
  setMode('settings');
}

function closeSettings() {
  setMode(state.settingsReturn === 'paused' ? 'paused' : 'menu');
}

function createKeepsake() {
  const group = new THREE.Group();
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32, 0),
    new THREE.MeshStandardMaterial({
      color: '#cfb873',
      emissive: '#b67b25',
      emissiveIntensity: 1.4,
      metalness: 0.58,
      roughness: 0.25,
    }),
  );
  crystal.position.y = 1.18;
  group.add(crystal);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.62, 0.035, 8, 40),
    new THREE.MeshBasicMaterial({ color: '#efd591', transparent: true, opacity: 0.78 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.07;
  group.add(ring);

  const glow = new THREE.PointLight('#d5a74e', 2.1, 5);
  glow.position.y = 1.25;
  group.add(glow);

  group.position.copy(keepsakePosition);
  group.name = 'Traveler keepsake';
  worldScene.add(group);
  return group;
}

function buildCollision() {
  colliders.length = 0;
  groundMeshes.length = 0;

  const modelRoot = worldScene.getObjectByName('Fantasy Market Village');
  if (!modelRoot) return;

  modelRoot.updateMatrixWorld(true);
  const meshRecords = [];

  modelRoot.traverse((object) => {
    if (!object.isMesh) return;

    const names = [];
    for (let parent = object; parent && parent !== modelRoot.parent; parent = parent.parent) {
      if (parent.name) names.push(parent.name);
    }
    const lowerName = names.join(' ').toLowerCase();
    const bounds = new THREE.Box3().setFromObject(object);
    if (bounds.isEmpty()) return;
    const size = bounds.getSize(new THREE.Vector3());
    const record = { object, bounds, size, lowerName };
    meshRecords.push(record);

    if (/ground|terrain|floor|walkway|road|path|landscape/.test(lowerName)) {
      groundMeshes.push(object);
    }
  });

  // Some downloaded village models use generic names such as "Plane" for the terrain.
  // When names are unhelpful, identify broad, flat meshes by their actual dimensions.
  if (groundMeshes.length === 0) {
    const broadSurfaces = meshRecords
      .filter(({ size }) => size.x > 12 && size.z > 12 && size.y < 4)
      .sort((a, b) => (b.size.x * b.size.z) - (a.size.x * a.size.z));
    if (broadSurfaces.length) {
      const largestArea = broadSurfaces[0].size.x * broadSurfaces[0].size.z;
      for (const record of broadSurfaces) {
        const area = record.size.x * record.size.z;
        if (area < largestArea * 0.28 || groundMeshes.length >= 8) break;
        groundMeshes.push(record.object);
      }
    }
  }

  const groundSet = new Set(groundMeshes);
  for (const { object, bounds, size, lowerName } of meshRecords) {
    if (groundSet.has(object)) continue;
    if (/flower|grass|leaf|bush|shrub|crop|vegetable|mushroom|particle|decal/.test(lowerName)) continue;
    if (size.x < 0.22 && size.z < 0.22) continue;
    if (size.y < 0.12) continue;
    // Ignore unusually broad, flat meshes: these are landscape pieces, not walls.
    if (size.x > 35 && size.z > 35 && size.y < 4) continue;
    if (colliders.length < 700) colliders.push(bounds);
  }
}

function loadVillage() {
  state.mode = 'loading';
  document.body.dataset.mode = 'loading';
  $('loading-message').textContent = 'Finding the way into the village…';
  $('loading-progress').style.width = '3%';
  $('loading-percent').textContent = 'PLEASE WAIT';
  const loader = new GLTFLoader();
  const assetUrl = new URL('../assets/worlds/fantasy-market-village.glb', import.meta.url).href;
  loader.load(
    assetUrl,
    (gltf) => {
      const village = gltf.scene;
      village.name = 'Fantasy Market Village';
      village.traverse((object) => {
        if (object.isMesh) {
          object.frustumCulled = true;
        }
      });
      worldScene.add(village);
      buildCollision();
      const spawnGround = findGround(spawn.x, spawn.z, spawn.y);
      if (spawnGround !== null) {
        spawn.y = spawnGround;
        player.position.copy(spawn);
      }
      const wellGround = findGround(wellPosition.x, wellPosition.z, spawn.y + 5);
      if (wellGround !== null) wellPosition.y = wellGround;
      const keepsakeGround = findGround(keepsakePosition.x, keepsakePosition.z, spawn.y + 5);
      if (keepsakeGround !== null) keepsakePosition.y = keepsakeGround + 0.15;
      keepsake = createKeepsake();
      state.loaded = true;
      loadingProgress = 1;
      $('loading-message').textContent = 'The village is ready.';
      $('loading-progress').style.width = '100%';
      $('loading-percent').textContent = '100%';
      const minimumLoadingTime = 1500;
      const wait = Math.max(0, minimumLoadingTime - (performance.now() - loadingStartedAt));
      window.setTimeout(() => setMode('menu'), wait);
    },
    (event) => {
      if (event.total > 0) {
        loadingProgress = Math.min(0.96, event.loaded / event.total);
        const percent = Math.max(3, Math.round(loadingProgress * 100));
        $('loading-progress').style.width = `${percent}%`;
        $('loading-percent').textContent = `${percent}%`;
        $('loading-message').textContent = percent < 55
          ? 'Unpacking the village…'
          : percent < 88 ? 'Finding the old roads…' : 'Almost there…';
      } else {
        $('loading-message').textContent = 'Preparing the village and its paths…';
      }
    },
    (error) => {
      console.error('Unable to load the Fantasy Market Village:', error);
      $('error-message').textContent = 'The village asset could not be loaded. Check your connection and reload the page.';
      setMode('error');
    },
  );
}

function requestMouseCapture() {
  try {
    const request = canvas.requestPointerLock?.();
    if (request && typeof request.catch === 'function') {
      request.catch(() => notify('Click the world to capture the mouse.'));
    }
  } catch (error) {
    console.warn('Mouse capture was not available:', error);
  }
}

function startGame() {
  if (!state.loaded) return;
  state.started = true;
  state.explored = false;
  state.foundWell = false;
  state.foundToken = false;
  state.inventory = [];
  player.position.copy(spawn);
  player.velocityY = 0;
  cachedGroundHeight = null;
  groundSampleTimer = 1;
  lastGroundSample.set(Number.NaN, Number.NaN);
  player.yaw = 0;
  player.pitch = 0;
  player.stamina = 100;
  player.health = 100;
  player.sprintDoubleTap = false;
  if (keepsake) keepsake.visible = true;
  updateObjectives();
  updateInventory();
  initAudio();
  setMode('playing');
  requestMouseCapture();
  notify('The First Steps · Find your way through the market village.');
}

function requestResume() {
  if (!state.started) return;
  setMode('playing');
  requestMouseCapture();
}

function togglePause() {
  if (state.mode === 'playing') {
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    setMode('paused');
  } else if (state.mode === 'paused') {
    requestResume();
  }
}

function isBlocked(x, z, y = player.position.y) {
  const radius = 0.34;
  const playerBottom = y + 0.08;
  const playerTop = y + 1.72;
  return colliders.some((box) => {
    if (box.max.y < playerBottom || box.min.y > playerTop) return false;
    return x + radius > box.min.x && x - radius < box.max.x
      && z + radius > box.min.z && z - radius < box.max.z;
  });
}

function findGround(x, z, fromY) {
  if (!groundMeshes.length) return 0;
  downRaycaster.set(new THREE.Vector3(x, fromY + 1.5, z), new THREE.Vector3(0, -1, 0));
  downRaycaster.far = 14;
  const hits = downRaycaster.intersectObjects(groundMeshes, true);
  const hit = hits.find((item) => item.point.y <= fromY + 0.8);
  return hit ? hit.point.y : null;
}

function moveHorizontal(dx, dz) {
  const nextX = player.position.x + dx;
  if (!isBlocked(nextX, player.position.z)) player.position.x = nextX;
  const nextZ = player.position.z + dz;
  if (!isBlocked(player.position.x, nextZ)) player.position.z = nextZ;
}

function updatePlayer(dt, now) {
  if (state.mode !== 'playing') return;

  const forwardInput = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'));
  const sideInput = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'));
  const inputLength = Math.hypot(forwardInput, sideInput);
  const moving = inputLength > 0;
  const wantsSprint = moving && (pressed.has('KeyR') || (player.sprintDoubleTap && pressed.has('KeyW')));
  const sprinting = wantsSprint && player.stamina > 0;
  if (sprinting) player.stamina = Math.max(0, player.stamina - 19 * dt);
  else player.stamina = Math.min(100, player.stamina + 13 * dt);

  const forward = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const direction = new THREE.Vector3();
  if (moving) {
    direction.addScaledVector(forward, forwardInput).addScaledVector(right, sideInput).normalize();
  }

  let speed = sprinting ? 6.8 : 4.1;
  if (now < player.dashUntil) {
    speed = 13;
    direction.copy(player.dashDirection);
  }
  if (moving || now < player.dashUntil) moveHorizontal(direction.x * speed * dt, direction.z * speed * dt);

  groundSampleTimer += dt;
  const groundMoved = Math.hypot(
    player.position.x - lastGroundSample.x,
    player.position.z - lastGroundSample.y,
  ) > 0.2;
  if (groundSampleTimer >= 0.1 || groundMoved) {
    cachedGroundHeight = findGround(player.position.x, player.position.z, player.position.y);
    lastGroundSample.set(player.position.x, player.position.z);
    groundSampleTimer = 0;
  }
  const ground = cachedGroundHeight;
  player.grounded = ground !== null && player.position.y <= ground + 0.06 && player.velocityY <= 0;
  if (player.grounded) {
    player.position.y = ground;
    player.velocityY = 0;
  } else {
    player.velocityY -= 22 * dt;
    player.position.y += player.velocityY * dt;
    if (ground !== null && player.position.y <= ground) {
      player.position.y = ground;
      player.velocityY = 0;
      player.grounded = true;
    }
  }

  if (player.position.y < -8) {
    player.position.copy(spawn);
    player.velocityY = 0;
    notify('You find your footing back on the village road.');
  }

  camera.position.set(player.position.x, player.position.y + 1.62, player.position.z);
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

  if (keepsake?.visible) {
    keepsake.position.y = keepsakePosition.y + Math.sin(now * 2.1) * 0.1;
    keepsake.rotation.y += dt * 0.45;
  }
  updateObjectiveProgress();
  updateVitals();
  updateInteractionHint();
}

function updateVitals() {
  $('health-fill').style.width = `${player.health}%`;
  $('stamina-fill').style.width = `${player.stamina}%`;
}

function updateObjectives() {
  $('objective-explore').classList.toggle('objective-complete', state.explored);
  $('objective-well').classList.toggle('objective-complete', state.foundWell);
  $('objective-token').classList.toggle('objective-complete', state.foundToken);
  $('objective-explore').innerHTML = `${state.explored ? '✓' : '○'} &nbsp;Explore the village`;
  $('objective-well').innerHTML = `${state.foundWell ? '✓' : '○'} &nbsp;Find an interesting place`;
  $('objective-token').innerHTML = `${state.foundToken ? '✓' : '○'} &nbsp;Discover the keepsake`;
  const current = !state.explored
    ? 'Explore the market village'
    : !state.foundWell
      ? 'Find the old market well'
      : !state.foundToken
        ? 'Examine the keepsake nearby'
        : 'The village has shared its first secret';
  $('objective-current').textContent = current;
}

function updateObjectiveProgress() {
  if (!state.explored && player.position.distanceTo(spawn) > 11) {
    state.explored = true;
    updateObjectives();
    notify('The village opens up around you.');
  }
  if (!state.foundWell && player.position.distanceTo(wellPosition) < 7) {
    state.foundWell = true;
    updateObjectives();
    notify('You found the old market well.');
  }
}

function updateInteractionHint() {
  const closeEnough = player.position.distanceTo(keepsakePosition) < 3.2 && !state.foundToken;
  $('interaction-hint').hidden = !closeEnough;
}

function interact() {
  if (state.mode !== 'playing' || state.foundToken) return;
  if (player.position.distanceTo(keepsakePosition) >= 3.2) return;
  state.foundToken = true;
  state.inventory.push({ name: 'Traveler’s keepsake', detail: 'A brass token found beside the old well.' });
  if (keepsake) keepsake.visible = false;
  updateObjectives();
  updateInventory();
  updateInteractionHint();
  $('lore-card').hidden = false;
  state.loreOpen = true;
  playChime(740);
}

function updateInventory() {
  const items = $('inventory-items');
  if (state.inventory.length === 0) {
    items.innerHTML = '<p class="muted">Nothing yet. The village may have left something behind.</p>';
    return;
  }
  items.replaceChildren(...state.inventory.map((item) => {
    const row = document.createElement('article');
    row.className = 'inventory-item';
    const icon = document.createElement('span');
    icon.className = 'item-icon';
    icon.textContent = '✦';
    const content = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = item.name;
    const detail = document.createElement('p');
    detail.textContent = item.detail;
    content.append(name, detail);
    row.append(icon, content);
    return row;
  }));
}

function dash() {
  const now = performance.now() / 1000;
  if (now < player.dashCooldownUntil || player.stamina < 24) return;
  const inputForward = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'));
  const inputSide = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'));
  const direction = new THREE.Vector3(
    -Math.sin(player.yaw) * inputForward + Math.cos(player.yaw) * inputSide,
    0,
    -Math.cos(player.yaw) * inputForward - Math.sin(player.yaw) * inputSide,
  );
  if (direction.lengthSq() === 0) direction.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  player.dashDirection.copy(direction.normalize());
  player.stamina -= 24;
  player.dashUntil = now + 0.22;
  player.dashCooldownUntil = now + 1.35;
  playChime(430);
}

function openInventory() {
  if (state.mode !== 'playing') return;
  pressed.clear();
  state.mode = 'inventory';
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  setMode('inventory');
}

function closeInventory() {
  if (state.mode !== 'inventory') return;
  setMode('playing');
  requestMouseCapture();
}

canvas.addEventListener('click', () => {
  if (state.mode === 'playing' && document.pointerLockElement !== canvas) requestMouseCapture();
});

document.addEventListener('pointerlockchange', () => {
  if (state.mode === 'playing' && document.pointerLockElement !== canvas) {
    setMode('paused');
  }
});

document.addEventListener('mousemove', (event) => {
  if (state.mode !== 'playing' || document.pointerLockElement !== canvas) return;
  player.yaw -= event.movementX * state.sensitivity * 0.001;
  player.pitch = THREE.MathUtils.clamp(player.pitch - event.movementY * state.sensitivity * 0.001, -1.25, 1.25);
});

document.addEventListener('keydown', (event) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
  if (event.code === 'Escape') {
    if (state.loreOpen) {
      state.loreOpen = false;
      $('lore-card').hidden = true;
      return;
    }
    if (state.mode === 'playing') togglePause();
    else if (state.mode === 'inventory') closeInventory();
    else if (state.mode === 'paused') return;
    else if (state.mode === 'settings') closeSettings();
    return;
  }

  if (state.mode === 'playing') {
    if (event.code === 'KeyW' && !event.repeat) {
      const now = performance.now();
      if (now - player.lastWPress < 300) player.sprintDoubleTap = true;
      player.lastWPress = now;
    }
    pressed.add(event.code);
    if (event.code === 'Space' && player.grounded) {
      player.velocityY = 8.2;
      player.grounded = false;
    } else if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
      dash();
    } else if (event.code === 'KeyE' && !event.repeat) {
      interact();
    } else if (event.code === 'KeyI' && !event.repeat) {
      openInventory();
    }
  } else if (state.mode === 'inventory' && event.code === 'KeyI') {
    closeInventory();
  } else if (state.mode === 'menu' && event.code === 'Enter') {
    startGame();
  }
});

document.addEventListener('keyup', (event) => {
  pressed.delete(event.code);
  if (event.code === 'KeyW') player.sprintDoubleTap = false;
});

window.addEventListener('blur', () => pressed.clear());
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
});

$('play-button').addEventListener('click', startGame);
$('resume-button').addEventListener('click', requestResume);
$('settings-button').addEventListener('click', () => openSettings('menu'));
$('pause-settings-button').addEventListener('click', () => openSettings('paused'));
$('settings-back-button').addEventListener('click', closeSettings);
$('menu-button').addEventListener('click', () => {
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  pressed.clear();
  state.started = false;
  player.position.copy(spawn);
  player.velocityY = 0;
  $('lore-card').hidden = true;
  setMode('menu');
});
$('hud-inventory-button').addEventListener('click', openInventory);
$('inventory-close-button').addEventListener('click', closeInventory);
$('lore-close-button').addEventListener('click', () => {
  state.loreOpen = false;
  $('lore-card').hidden = true;
});
$('retry-button').addEventListener('click', () => window.location.reload());
$('sensitivity').addEventListener('input', (event) => {
  state.sensitivity = Number(event.target.value);
  localStorage.setItem('false-trails-sensitivity', String(state.sensitivity));
  updateSettingsLabels();
});
$('volume').addEventListener('input', (event) => {
  state.volume = Number(event.target.value);
  localStorage.setItem('false-trails-volume', String(state.volume));
  updateSettingsLabels();
});

function updateMenuCamera(now) {
  if (state.mode !== 'menu' && state.mode !== 'loading') return;
  const drift = now * 0.12;
  camera.position.set(
    spawn.x + Math.sin(drift) * 1.15,
    spawn.y + 4.7 + Math.sin(drift * 0.7) * 0.22,
    spawn.z + 18
  );
  camera.lookAt(
    spawn.x + Math.sin(drift * 0.55) * 0.45,
    spawn.y + 0.25,
    spawn.z - 17
  );
}

function animate() {
  requestAnimationFrame(animate);
  const frameTime = performance.now();
  const dt = Math.min((frameTime - lastFrameTime) / 1000, 0.05);
  lastFrameTime = frameTime;
  const now = frameTime / 1000;
  updatePlayer(dt, now);
  updateMenuCamera(now);
  renderer.render(worldScene, camera);
}

updateSettingsLabels();
window.dispatchEvent(new Event('resize'));
loadVillage();
animate();
