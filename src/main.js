import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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
  antialias: false,
  powerPreference: 'low-power',
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));

worldScene.add(new THREE.HemisphereLight('#e5f0e2', '#4b493c', 2.1));
const sunlight = new THREE.DirectionalLight('#fff0d3', 2.1);
sunlight.position.set(-35, 65, 20);
worldScene.add(sunlight);

const raycaster = new THREE.Raycaster();
const downRaycaster = new THREE.Raycaster();
const colliders = [];
const groundMeshes = [];
const pressed = new Set();
const COLLISION_CELL_SIZE = 8;
const collisionGrid = new Map();
const largeColliders = [];
let collisionCheckSequence = 0;
const lastGroundSample = new THREE.Vector2(Number.NaN, Number.NaN);
const groundProbeOrigin = new THREE.Vector3();
const groundProbeDirection = new THREE.Vector3(0, -1, 0);
const moveForward = new THREE.Vector3();
const moveRight = new THREE.Vector3();
const moveDirection = new THREE.Vector3();
const npcScreenPosition = new THREE.Vector3();
const npcScreenOffset = new THREE.Vector3(0, 2.48, 0);
let cachedGroundHeight = null;
let groundSampleTimer = 1;
let interactionRefreshTimer = 0;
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
  dashTimeRemaining: 0,
  dashCooldownUntil: 0,
  dashDirection: new THREE.Vector3(),
  bobPhase: 0,
  bobAmount: 0,
  spellCooldownUntil: 0,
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
  dialogueOpen: false,
  metVillager: false,
};

const spawn = new THREE.Vector3(0, 8, 20);
const loadingStartedAt = performance.now();
const wellPosition = new THREE.Vector3(0, 8, 0);
const keepsakePosition = new THREE.Vector3(4.5, 8.15, 0.8);
const villagerPosition = new THREE.Vector3(-2.6, 8, 13.5);
let keepsake;
let villager;
const activeSpells = [];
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

function createVillager() {
  const group = new THREE.Group();
  group.name = 'Mara - Village Guide';

  const robeMaterial = new THREE.MeshStandardMaterial({ color: '#8a3d37', roughness: 0.92 });
  const cloakMaterial = new THREE.MeshStandardMaterial({ color: '#45384a', roughness: 1 });
  const trimMaterial = new THREE.MeshStandardMaterial({ color: '#d0ad73', metalness: 0.18, roughness: 0.7 });
  const skinMaterial = new THREE.MeshStandardMaterial({ color: '#c98e69', roughness: 0.95 });
  const hairMaterial = new THREE.MeshStandardMaterial({ color: '#352b2a', roughness: 1 });
  const bootMaterial = new THREE.MeshStandardMaterial({ color: '#302a2a', roughness: 1 });
  const eyeMaterial = new THREE.MeshBasicMaterial({ color: '#211b1b' });

  const addMesh = (geometry, material, position, name) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.name = name;
    group.add(mesh);
    return mesh;
  };

  const torso = addMesh(new THREE.CapsuleGeometry(0.29, 0.62, 4, 10), robeMaterial, [0, 0.98, 0], 'Mara tunic');
  torso.scale.set(1, 1, 0.82);
  const cloak = addMesh(new THREE.ConeGeometry(0.43, 0.92, 9, 1, true), cloakMaterial, [0, 0.89, -0.12], 'Mara travel cloak');
  cloak.rotation.x = Math.PI;
  const collar = addMesh(new THREE.TorusGeometry(0.25, 0.035, 6, 18), trimMaterial, [0, 1.28, 0], 'Mara collar');
  collar.rotation.x = Math.PI / 2;
  const belt = addMesh(new THREE.TorusGeometry(0.275, 0.035, 6, 18), trimMaterial, [0, 0.76, 0], 'Mara belt');
  belt.rotation.x = Math.PI / 2;

  addMesh(new THREE.CapsuleGeometry(0.105, 0.44, 3, 8), skinMaterial, [-0.36, 1.03, 0.02], 'Mara left arm').rotation.z = -0.14;
  addMesh(new THREE.CapsuleGeometry(0.105, 0.44, 3, 8), skinMaterial, [0.36, 1.03, 0.02], 'Mara right arm').rotation.z = 0.14;
  addMesh(new THREE.SphereGeometry(0.115, 10, 8), skinMaterial, [-0.38, 0.76, 0.06], 'Mara left hand');
  addMesh(new THREE.SphereGeometry(0.115, 10, 8), skinMaterial, [0.38, 0.76, 0.06], 'Mara right hand');
  addMesh(new THREE.CapsuleGeometry(0.115, 0.38, 3, 8), bootMaterial, [-0.145, 0.29, 0], 'Mara left boot');
  addMesh(new THREE.CapsuleGeometry(0.115, 0.38, 3, 8), bootMaterial, [0.145, 0.29, 0], 'Mara right boot');

  addMesh(new THREE.SphereGeometry(0.235, 16, 12), skinMaterial, [0, 1.55, 0.035], 'Mara face');
  const hair = addMesh(new THREE.SphereGeometry(0.244, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMaterial, [0, 1.65, -0.015], 'Mara hair');
  hair.scale.set(1, 0.8, 1.02);
  addMesh(new THREE.SphereGeometry(0.035, 8, 6), skinMaterial, [0, 1.51, 0.245], 'Mara nose');
  addMesh(new THREE.SphereGeometry(0.025, 8, 6), eyeMaterial, [-0.082, 1.57, 0.224], 'Mara left eye');
  addMesh(new THREE.SphereGeometry(0.025, 8, 6), eyeMaterial, [0.082, 1.57, 0.224], 'Mara right eye');

  const marker = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.105, 0),
    new THREE.MeshStandardMaterial({ color: '#e0bd7c', emissive: '#a66a2d', emissiveIntensity: 1.1, roughness: 0.35 }),
  );
  marker.position.set(0, 2.16, 0);
  marker.name = 'Mara marker';
  group.add(marker);
  group.add(new THREE.PointLight('#e3bd78', 0.7, 3.5));

  group.position.copy(villagerPosition);
  group.rotation.y = Math.atan2(spawn.x - villagerPosition.x, spawn.z - villagerPosition.z);
  worldScene.add(group);
  return { group, marker, baseY: villagerPosition.y };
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
  rebuildCollisionGrid();
}

function rebuildCollisionGrid() {
  collisionGrid.clear();
  largeColliders.length = 0;

  for (const bounds of colliders) {
    const minCellX = Math.floor(bounds.min.x / COLLISION_CELL_SIZE);
    const maxCellX = Math.floor(bounds.max.x / COLLISION_CELL_SIZE);
    const minCellZ = Math.floor(bounds.min.z / COLLISION_CELL_SIZE);
    const maxCellZ = Math.floor(bounds.max.z / COLLISION_CELL_SIZE);
    const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);

    if (cellCount > 64) {
      largeColliders.push(bounds);
      continue;
    }

    for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
      for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
        const key = cellX + ":" + cellZ;
        let bucket = collisionGrid.get(key);
        if (!bucket) {
          bucket = [];
          collisionGrid.set(key, bucket);
        }
        bucket.push(bounds);
      }
    }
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
      const villagerGround = findGround(villagerPosition.x, villagerPosition.z, spawn.y + 5);
      villagerPosition.y = villagerGround !== null ? villagerGround : spawn.y;
      keepsake = createKeepsake();
      villager = createVillager();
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
  state.metVillager = false;
  state.dialogueOpen = false;
  state.loreOpen = false;
  $('npc-dialog').hidden = true;
  $('lore-card').hidden = true;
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
  player.bobPhase = 0;
  player.bobAmount = 0;
  player.spellCooldownUntil = 0;
  player.dashTimeRemaining = 0;
  player.dashCooldownUntil = 0;
  player.dashDirection.set(0, 0, 0);
  interactionRefreshTimer = 0;
  player.velocityY = 0;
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
  const minCellX = Math.floor((x - radius) / COLLISION_CELL_SIZE);
  const maxCellX = Math.floor((x + radius) / COLLISION_CELL_SIZE);
  const minCellZ = Math.floor((z - radius) / COLLISION_CELL_SIZE);
  const maxCellZ = Math.floor((z + radius) / COLLISION_CELL_SIZE);
  const checkId = ++collisionCheckSequence;

  const overlaps = (box) => {
    if (box._lastCollisionCheck === checkId) return false;
    box._lastCollisionCheck = checkId;
    if (box.max.y < playerBottom || box.min.y > playerTop) return false;
    return x + radius > box.min.x && x - radius < box.max.x
      && z + radius > box.min.z && z - radius < box.max.z;
  };

  for (const box of largeColliders) {
    if (overlaps(box)) return true;
  }

  for (let cellX = minCellX; cellX <= maxCellX; cellX += 1) {
    for (let cellZ = minCellZ; cellZ <= maxCellZ; cellZ += 1) {
      const bucket = collisionGrid.get(cellX + ":" + cellZ);
      if (!bucket) continue;
      for (const box of bucket) {
        if (overlaps(box)) return true;
      }
    }
  }
  return false;
}

function findGround(x, z, fromY) {
  if (!groundMeshes.length) return 0;
  groundProbeOrigin.set(x, fromY + 1.5, z);
  downRaycaster.set(groundProbeOrigin, groundProbeDirection);
  downRaycaster.far = 14;
  const hits = downRaycaster.intersectObjects(groundMeshes, false);
  let nearestY = null;
  for (const hit of hits) {
    if (hit.point.y <= fromY + 0.8 && (nearestY === null || hit.point.y > nearestY)) {
      nearestY = hit.point.y;
    }
  }
  return nearestY;
}

function moveHorizontal(dx, dz) {
  const distance = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(distance / 0.14));
  const stepX = dx / steps;
  const stepZ = dz / steps;

  for (let step = 0; step < steps; step += 1) {
    const nextX = player.position.x + stepX;
    if (!isBlocked(nextX, player.position.z)) player.position.x = nextX;
    const nextZ = player.position.z + stepZ;
    if (!isBlocked(player.position.x, nextZ)) player.position.z = nextZ;
  }
}

function getLookDirection(target = new THREE.Vector3()) {
  const cosPitch = Math.cos(player.pitch);
  return target.set(
    -Math.sin(player.yaw) * cosPitch,
    Math.sin(player.pitch),
    -Math.cos(player.yaw) * cosPitch,
  ).normalize();
}

function updatePlayer(dt, now) {
  if (state.mode !== 'playing' || state.dialogueOpen || state.loreOpen) return;

  const forwardInput = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'));
  const sideInput = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'));
  const inputLength = Math.hypot(forwardInput, sideInput);
  const moving = inputLength > 0;
  const wantsSprint = moving && (pressed.has('KeyR') || (player.sprintDoubleTap && pressed.has('KeyW')));
  const sprinting = wantsSprint && player.stamina > 0;
  const dashing = player.dashTimeRemaining > 0;

  if (sprinting) player.stamina = Math.max(0, player.stamina - 19 * dt);
  else player.stamina = Math.min(100, player.stamina + 15 * dt);

  moveForward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  moveRight.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  moveDirection.set(0, 0, 0);
  if (moving) {
    moveDirection.addScaledVector(moveForward, forwardInput);
    moveDirection.addScaledVector(moveRight, sideInput).normalize();
  }

  if (dashing) {
    const dashStep = Math.min(dt, player.dashTimeRemaining);
    const dashDistance = 19 * dashStep;
    moveHorizontal(player.dashDirection.x * dashDistance, player.dashDirection.z * dashDistance);
    player.dashTimeRemaining = Math.max(0, player.dashTimeRemaining - dt);
    if (player.dashTimeRemaining === 0) player.dashDirection.set(0, 0, 0);
  } else if (moving) {
    const speed = sprinting ? 6.8 : 4.1;
    moveHorizontal(moveDirection.x * speed * dt, moveDirection.z * speed * dt);
  }

  groundSampleTimer += dt;
  const groundMoved = Math.hypot(
    player.position.x - lastGroundSample.x,
    player.position.z - lastGroundSample.y,
  ) > 0.45;
  if (groundSampleTimer >= 0.12 || groundMoved) {
    cachedGroundHeight = findGround(player.position.x, player.position.z, player.position.y);
    lastGroundSample.set(player.position.x, player.position.z);
    groundSampleTimer = 0;
  }

  const ground = cachedGroundHeight;
  player.velocityY -= 22 * dt;
  player.position.y += player.velocityY * dt;
  if (ground !== null && player.position.y <= ground + 0.035 && player.velocityY <= 0) {
    player.position.y = ground;
    player.velocityY = 0;
    player.grounded = true;
  } else {
    player.grounded = false;
    if (ground !== null && player.position.y <= ground) {
      player.position.y = ground;
      player.velocityY = 0;
      player.grounded = true;
    }
  }

  if (player.position.y < -8) {
    player.position.copy(spawn);
    player.velocityY = 0;
    cachedGroundHeight = null;
    groundSampleTimer = 1;
    notify('You find your footing back on the village road.');
  }

  const bobTarget = moving && player.grounded && !dashing ? 1 : 0;
  player.bobAmount = THREE.MathUtils.damp(player.bobAmount, bobTarget, 10, dt);
  player.bobPhase += dt * (sprinting ? 14 : 10);
  const bob = Math.sin(player.bobPhase * 2) * 0.042 * player.bobAmount;
  const sway = Math.cos(player.bobPhase) * 0.016 * player.bobAmount;

  camera.position.set(player.position.x + sway, player.position.y + 1.62 + bob, player.position.z);
  camera.rotation.set(player.pitch, player.yaw, Math.sin(player.bobPhase) * 0.006 * player.bobAmount, 'YXZ');
  camera.updateMatrixWorld();

  if (keepsake?.visible) {
    keepsake.position.y = keepsakePosition.y + Math.sin(now * 2.1) * 0.1;
    keepsake.rotation.y += dt * 0.45;
  }
  if (villager) {
    villager.marker.rotation.y += dt * 1.2;
    villager.marker.position.y = 2.16 + Math.sin(now * 2.4) * 0.07;
    villager.group.position.y = villager.baseY + Math.sin(now * 1.4) * 0.012;
  }

  updateObjectiveProgress();
  updateVitals();

  interactionRefreshTimer -= dt;
  if (interactionRefreshTimer <= 0) {
    updateInteractionHint();
    updateNpcNameplate();
    interactionRefreshTimer = 0.05;
  }
}
function updateVitals() {
  const healthWidth = Math.round(player.health) + '%';
  const staminaWidth = Math.round(player.stamina) + '%';
  const health = $('health-fill');
  const stamina = $('stamina-fill');
  if (health.style.width !== healthWidth) health.style.width = healthWidth;
  if (stamina.style.width !== staminaWidth) stamina.style.width = staminaWidth;
}

function updateObjectives() {
  $('objective-villager').classList.toggle('objective-complete', state.metVillager);
  $('objective-explore').classList.toggle('objective-complete', state.explored);
  $('objective-well').classList.toggle('objective-complete', state.foundWell);
  $('objective-token').classList.toggle('objective-complete', state.foundToken);
  $('objective-villager').textContent = `${state.metVillager ? '✓' : '○'}  Meet the village guide`;
  $('objective-explore').textContent = `${state.explored ? '✓' : '○'}  Explore the village`;
  $('objective-well').textContent = `${state.foundWell ? '✓' : '○'}  Find the old market well`;
  $('objective-token').textContent = `${state.foundToken ? '✓' : '○'}  Discover the keepsake`;

  const current = !state.metVillager
    ? 'Speak with the village guide'
    : !state.explored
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

function isLookingAtVillager() {
  if (!villager || player.position.distanceTo(villager.group.position) > 6.2) return false;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  raycaster.far = 6.2;
  return raycaster.intersectObject(villager.group, true).length > 0;
}

function isLookingAtKeepsake() {
  if (!keepsake?.visible || player.position.distanceTo(keepsakePosition) > 3.8) return false;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  raycaster.far = 3.8;
  return raycaster.intersectObject(keepsake, true).length > 0;
}

function updateInteractionHint() {
  const targetingVillager = isLookingAtVillager();
  const targetingKeepsake = !targetingVillager && isLookingAtKeepsake();
  $('interaction-hint').hidden = !(targetingVillager || targetingKeepsake);
  if (targetingVillager) $('interaction-label').textContent = 'Speak with Mara';
  else if (targetingKeepsake) $('interaction-label').textContent = 'Examine keepsake';
}

function updateNpcNameplate() {
  const plate = $('npc-nameplate');
  if (!villager || state.mode !== 'playing' || state.dialogueOpen || player.position.distanceTo(villager.group.position) > 11) {
    plate.hidden = true;
    return;
  }
  const point = npcScreenPosition.copy(villager.group.position).add(npcScreenOffset).project(camera);
  if (point.z < -1 || point.z > 1 || Math.abs(point.x) > 1.15 || Math.abs(point.y) > 1.15) {
    plate.hidden = true;
    return;
  }
  plate.hidden = false;
  plate.style.left = `${(point.x * 0.5 + 0.5) * window.innerWidth}px`;
  plate.style.top = `${(-point.y * 0.5 + 0.5) * window.innerHeight}px`;
}

function openVillagerDialogue() {
  if (state.dialogueOpen) return;
  state.dialogueOpen = true;
  pressed.clear();
  $('npc-dialog-name').textContent = 'Mara — Village Guide';
  $('npc-dialog-text').textContent = state.metVillager
    ? 'The old well is just beyond the stalls. Take your time here, traveler. There is more to this village than first meets the eye.'
    : 'You look new to these roads. I’m Mara. Welcome to the market village. The old well sits near the heart of the place; the road beyond it leads out toward the hills.';
  $('npc-dialog').hidden = false;
  if (!state.metVillager) {
    state.metVillager = true;
    updateObjectives();
    playChime(620);
  }
}

function closeWorldPopups() {
  if (state.dialogueOpen) {
    state.dialogueOpen = false;
    $('npc-dialog').hidden = true;
    return true;
  }
  if (state.loreOpen) {
    state.loreOpen = false;
    $('lore-card').hidden = true;
    return true;
  }
  return false;
}

function examineKeepsake() {
  if (state.mode !== 'playing' || state.foundToken || !isLookingAtKeepsake()) return;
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
  const dashCost = 22;
  if (state.mode !== 'playing' || state.dialogueOpen || state.loreOpen
    || player.stamina < dashCost || player.dashTimeRemaining > 0
    || now < player.dashCooldownUntil) return;

  const forwardInput = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'));
  const sideInput = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'));
  moveForward.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  moveRight.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  player.dashDirection.set(0, 0, 0);

  if (forwardInput || sideInput) {
    player.dashDirection.addScaledVector(moveForward, forwardInput);
    player.dashDirection.addScaledVector(moveRight, sideInput).normalize();
  } else {
    player.dashDirection.copy(moveForward);
  }

  player.stamina = Math.max(0, player.stamina - dashCost);
  player.dashTimeRemaining = 0.22;
  player.dashCooldownUntil = now + 0.38;
  playChime(430);
}

function castSpell() {
  const now = performance.now() / 1000;
  if (state.mode !== 'playing' || state.dialogueOpen || state.loreOpen || now < player.spellCooldownUntil) return;
  player.spellCooldownUntil = now + 0.42;

  const direction = getLookDirection();
  const spell = new THREE.Group();
  const orb = new THREE.Mesh(
    new THREE.SphereGeometry(0.105, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#d9c9ff' }),
  );
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 10, 8),
    new THREE.MeshBasicMaterial({ color: '#9777ed', transparent: true, opacity: 0.24, depthWrite: false }),
  );
  const glow = new THREE.PointLight('#a78bfa', 1.8, 3.8);
  spell.add(orb, halo, glow);
  spell.position.copy(camera.position).addScaledVector(direction, 0.72);
  spell.userData.direction = direction;
  spell.userData.life = 1.15;
  spell.userData.maxLife = 1.15;
  worldScene.add(spell);
  activeSpells.push(spell);
  playChime(590);
}

function updateSpells(dt) {
  if (state.mode !== 'playing') return;
  for (let i = activeSpells.length - 1; i >= 0; i -= 1) {
    const spell = activeSpells[i];
    spell.position.addScaledVector(spell.userData.direction, 19 * dt);
    spell.userData.life -= dt;
    const remaining = Math.max(0, spell.userData.life / spell.userData.maxLife);
    spell.children[1].scale.setScalar(0.75 + (1 - remaining) * 0.9);
    spell.children[1].material.opacity = 0.24 * remaining;
    spell.children[2].intensity = 1.8 * remaining;
    if (spell.userData.life <= 0) {
      worldScene.remove(spell);
      spell.traverse(object => {
        if (object.isMesh) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach(material => material.dispose());
          else object.material.dispose();
        }
      });
      activeSpells.splice(i, 1);
    }
  }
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

document.addEventListener('click', event => {
  if (state.mode === 'playing' && (state.dialogueOpen || state.loreOpen)) {
    closeWorldPopups();
    event.stopPropagation();
  }
}, true);

canvas.addEventListener('click', () => {
  if (state.mode !== 'playing') return;
  if (document.pointerLockElement !== canvas) {
    requestMouseCapture();
    return;
  }
  if (isLookingAtVillager()) openVillagerDialogue();
  else if (isLookingAtKeepsake()) examineKeepsake();
});

document.addEventListener('pointerlockchange', () => {
  if (state.mode === 'playing' && document.pointerLockElement !== canvas) {
    setMode('paused');
  }
});

document.addEventListener('mousemove', (event) => {
  if (state.mode !== 'playing' || document.pointerLockElement !== canvas) return;
  player.yaw -= event.movementX * state.sensitivity * 0.001;
  player.pitch = THREE.MathUtils.clamp(player.pitch - event.movementY * state.sensitivity * 0.001, -1.48, 1.48);
});

document.addEventListener('keydown', (event) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
  if (event.code === 'Escape') {
    if (state.dialogueOpen || state.loreOpen) {
      closeWorldPopups();
      return;
    }
    if (state.mode === 'playing') togglePause();
    else if (state.mode === 'inventory') closeInventory();
    else if (state.mode === 'paused') return;
    else if (state.mode === 'settings') closeSettings();
    return;
  }

  if (state.dialogueOpen || state.loreOpen) return;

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
    } else if ((event.code === 'ShiftLeft' || event.code === 'ShiftRight') && !event.repeat) {
      dash();
    } else if (event.code === 'KeyE' && !event.repeat) {
      castSpell();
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
$('main-menu').addEventListener('click', event => {
  if (event.target.closest('button, a, input, label')) return;
  startGame();
});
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
  player.dashTimeRemaining = 0;
  player.dashDirection.set(0, 0, 0);
  $('lore-card').hidden = true;
  setMode('menu');
});
$('hud-inventory-button').addEventListener('click', openInventory);
$('inventory-close-button').addEventListener('click', closeInventory);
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
  updateSpells(dt);
  updateMenuCamera(now);
  renderer.render(worldScene, camera);
}

updateSettingsLabels();
window.dispatchEvent(new Event('resize'));
loadVillage();
animate();
