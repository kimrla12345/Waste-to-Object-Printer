import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const PRODUCTS = {
  comb: { file: 'comb.glb', name: 'Comb', required: 8, flat: true, fill: 0.84, rotation: [0, 0, 0] },
  phone: { file: 'phone case.glb', name: 'Phone case', required: 10, flat: true, fill: 0.8, rotation: [0, 0, 0] },
  basket: { file: 'basket.glb', name: 'Basket', required: 20, flat: false, fill: 0.87, rotation: [0, 0, 0] },
};

const PROCESS_SECONDS = 4;
const INSERT_SECONDS = 0.32;
const ROCK_ANGLE = THREE.MathUtils.degToRad(3);

const COLOR_OPTIONS = {
  chalk: { name: 'Chalk', hex: '#e7eee8' },
  mint: { name: 'Mint', hex: '#65d7ad' },
  coral: { name: 'Coral', hex: '#ed9676' },
  blue: { name: 'Cobalt', hex: '#4e8edc' },
  graphite: { name: 'Graphite', hex: '#48545e' },
};

const $ = (selector) => document.querySelector(selector);
const productButtons = [...document.querySelectorAll('[data-product]')];
const colorButtons = [...document.querySelectorAll('[data-color]')];
const viewer = $('#viewer');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 200);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });

renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x000000, 0);
renderer.localClippingEnabled = true;
viewer.prepend(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enablePan = false;
controls.minPolarAngle = 0.1;
controls.maxPolarAngle = Math.PI / 2 - 0.03;

const pmrem = new THREE.PMREMGenerator(renderer);
const room = new RoomEnvironment();
const environment = pmrem.fromScene(room, 0.04);
scene.environment = environment.texture;
room.dispose();
pmrem.dispose();

scene.add(new THREE.HemisphereLight(0xffffff, 0x28394d, 2.5));

const keyLight = new THREE.DirectionalLight(0xffffff, 3);
keyLight.position.set(4, 7, 5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.normalBias = 0.02;
Object.assign(keyLight.shadow.camera, {
  left: -6, right: 6, top: 6, bottom: -6, near: 0.1, far: 30,
});
keyLight.shadow.camera.updateProjectionMatrix();
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xe0edff, 1.5);
fillLight.position.set(-4, 3, -3);
scene.add(fillLight);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(100, 100),
  new THREE.ShadowMaterial({ opacity: 0.25 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.01;
floor.receiveShadow = true;
scene.add(floor);

const rockingRoot = new THREE.Group();
scene.add(rockingRoot);

const chamberLight = new THREE.PointLight(0xffffff, 0, 5, 2);
rockingRoot.add(chamberLight);

const platform = new THREE.Group();
for (const radius of [1.75, 2.05]) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius, radius + 0.012, 96),
    new THREE.MeshBasicMaterial({
      color: 0x36dcff,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.005;
  platform.add(ring);
}
scene.add(platform);

const scanner = new THREE.Mesh(
  new THREE.RingGeometry(1.55, 1.58, 96),
  new THREE.MeshBasicMaterial({
    color: 0x68edff,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
);
scanner.rotation.x = -Math.PI / 2;
scanner.visible = false;
scene.add(scanner);

let mixer, drawer, door, chamber, machineSphere, product, productSphere;
let state = 'loading', selected = null, count = 0, elapsed = 0;
let insertion = null, cameraTween = null, viewMode = 'overview';
let bag = [], lastWaste = -1;
let selectedColor = null;

const machineCasing = new THREE.Group();
rockingRoot.add(machineCasing);

const chamberShellMaterials = [];
const chamberOpenings = [];
const actions = {};
const templates = {};
const wastePool = [];
const inserted = [];
const errors = [];

const loader = new GLTFLoader();
const homeDirection = new THREE.Vector3(5, 3, 7).normalize();
const load = (file) => loader.loadAsync(encodeURI(`./${file}`));

function report(message, error) {
  console.warn(message, error || '');
  if (!errors.includes(message)) errors.push(message);
  $('#error-message').textContent = errors.join(' ');
  $('#error-message').hidden = false;
}

function refreshUI() {
  const spec = PRODUCTS[selected];

  productButtons.forEach((button) => {
    const key = button.dataset.product;
    button.disabled = state !== 'choose' || !templates[key];
    button.setAttribute('aria-pressed', String(key === selected));
  });

  $('#requirement').textContent = spec
    ? selectedColor
      ? `${spec.required} items required`
      : `${spec.required} items required · choose a colour`
    : 'Choose an object to begin.';

  $('#waste-note').textContent = spec ? `${count} / ${spec.required} items` : '';
  $('#open-input').disabled =
    !spec || !selectedColor || !product || !['choose', 'readyInput'].includes(state);
  $('#close-input').disabled = state !== 'inputOpen';
  $('#add-waste').disabled =
    !(state === 'inputOpen' && wastePool.length && count < spec.required);
  $('#open-output').disabled = state !== 'readyOutput';
  $('#make-another').disabled = state !== 'inspecting' || !!cameraTween;
  $('#view-product').disabled = state !== 'inspecting' || !!cameraTween;
  $('#reset-view').disabled = !machineSphere || !!cameraTween;

  const labels = {
    loading: ['—', '—'],
    error: ['Unavailable', 'Unavailable'],
    choose: ['Closed', 'Closed'],
    readyInput: ['Closed', 'Closed'],
    openingInput: ['Opening', 'Closed'],
    inputOpen: ['Open', 'Closed'],
    inserting: ['Loading', 'Closed'],
    closingInput: ['Closing', 'Closed'],
    processing: ['Processing', 'Processing'],
    readyOutput: ['Closed', 'Ready'],
    openingOutput: ['Closed', 'Opening'],
    inspecting: ['Closed', 'Open'],
    resetting: ['Closed', 'Closing'],
  };

  const [inputLabel, outputLabel] = labels[state];
  $('#input-state').textContent = inputLabel;
  $('#output-state').textContent = outputLabel;
  $('#output-state').dataset.active =
    String(['processing', 'readyOutput'].includes(state));

  $('#result-name').textContent = spec?.name || '';
  $('#result-controls').hidden = state !== 'inspecting';

  colorButtons.forEach((button) => {
    button.disabled = !spec || state !== 'choose';
    button.setAttribute('aria-pressed', String(button.dataset.color === selectedColor));
  });

  $('#color-name').textContent =
    selectedColor ? COLOR_OPTIONS[selectedColor].name : 'Choose colour';
  $('#color-note').textContent = selectedColor
    ? 'Colour locked when the cycle starts.'
    : 'Choose a product, then its colour.';

  updateHUD();
}

function updateHUD() {
  const spec = PRODUCTS[selected];

  const phase = {
    loading: 'Loading',
    error: 'Check files',
    choose: 'Select product',
    readyInput: 'Load material',
    openingInput: 'Opening drawer',
    inputOpen: 'Load material',
    inserting: 'Adding material',
    closingInput: 'Closing drawer',
    processing: 'Processing',
    readyOutput: 'Ready to collect',
    openingOutput: 'Opening chamber',
    inspecting: 'Product ready',
    resetting: 'Resetting',
  }[state];

  const values = {
    '#hud-phase': phase,
    '#hud-count': spec ? `${count} / ${spec.required}` : '0 / 0',
    '#hud-product': spec?.name || '—',
  };

  for (const [selector, text] of Object.entries(values)) {
    if ($(selector).textContent !== text) $(selector).textContent = text;
  }
}

function clonePlastic(root) {
  const copies = new Map();

  root.traverse((node) => {
    if (!node.isMesh) return;

    const make = (source) => {
      if (!copies.has(source)) {
        const material = new THREE.MeshPhysicalMaterial({
          color: COLOR_OPTIONS[selectedColor].hex,
          roughness: 0.38,
          metalness: 0.02,
          clearcoat: 0.18,
          clearcoatRoughness: 0.4,
          normalMap: source.normalMap || null,
          side: source.side,
        });

        if (source.normalScale) {
          material.normalScale.copy(source.normalScale);
        }

        material.userData.ownedPlastic = true;
        copies.set(source, material);
      }
      return copies.get(source);
    };

    node.material = Array.isArray(node.material)
      ? node.material.map(make)
      : make(node.material);
  });
}

function tintPlastic(root, hex) {
  root?.traverse((node) => {
    if (!node.isMesh) return;

    const materials = Array.isArray(node.material)
      ? node.material
      : [node.material];

    for (const material of materials) {
      if (material.userData.ownedPlastic) material.color.set(hex);
    }
  });
}

function disposePlastic(root) {
  if (!root) return;

  const materials = new Set();

  root.traverse((node) => {
    if (!node.isMesh) return;

    const list = Array.isArray(node.material)
      ? node.material
      : [node.material];

    for (const material of list) {
      if (material.userData.ownedPlastic) materials.add(material);
    }
  });

  materials.forEach((material) => material.dispose());
  root.removeFromParent();
}

colorButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const key = button.dataset.color;
    if (!COLOR_OPTIONS[key] || !selected || state !== 'choose') return;

    selectedColor = key;

    try {
      if (!product) {
        product = prepareProduct(selected);
      } else {
        tintPlastic(product, COLOR_OPTIONS[key].hex);
      }

      productSphere = measure(product).box.getBoundingSphere(new THREE.Sphere());
      warmProduct();
      refreshUI();
    } catch (error) {
      report(`Unable to prepare ${PRODUCTS[selected].name}.`, error);
    }
  });
});

function stylizeMachine(root) {
  const meshes = [];
  root.traverse((node) => {
    if (node.isMesh) meshes.push(node);
  });

  const doorBounds = new THREE.Box3().setFromObject(door, true);

  for (const node of meshes) {
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(node.geometry, 24),
      new THREE.LineBasicMaterial({
        color: 0x64e9ff,
        transparent: true,
        opacity: 0.85,
        toneMapped: false,
      }),
    );

    edges.userData.hologramEdge = true;
    node.add(edges);

    const shell = new THREE.MeshPhysicalMaterial({
      color: 0x183a50,
      emissive: 0x0a5470,
      emissiveIntensity: 0.3,
      metalness: 0.6,
      roughness: 0.34,
      transparent: false,
      side: THREE.DoubleSide,
    });

    node.material = shell;
    node.castShadow = false;
    node.receiveShadow = false;

    if (node !== drawer && node !== door) {
      const bounds = new THREE.Box3().setFromObject(node, true);

      if (
        bounds.max.y > doorBounds.min.y &&
        bounds.min.y < doorBounds.max.y &&
        bounds.max.x > doorBounds.min.x &&
        bounds.min.x < doorBounds.max.x &&
        bounds.max.z >= doorBounds.min.z - 0.2
      ) {
        chamberShellMaterials.push(shell);
        // A permanent opening behind the moving door; all walls stay opaque.
        const margin = Math.min(doorBounds.max.x - doorBounds.min.x,
          doorBounds.max.y - doorBounds.min.y) * 0.015;
        const limits = [
          [new THREE.Vector3(1, 0, 0), -(doorBounds.min.x + margin)],
          [new THREE.Vector3(-1, 0, 0), doorBounds.max.x - margin],
          [new THREE.Vector3(0, 1, 0), -(doorBounds.min.y + margin)],
          [new THREE.Vector3(0, -1, 0), doorBounds.max.y - margin],
          [new THREE.Vector3(0, 0, 1), -(bounds.max.z - 0.025)],
          [new THREE.Vector3(0, 0, -1), bounds.max.z + 0.025],
        ];
        // Three.js clips the negative side of a plane.
        const local = limits.map(([normal, constant]) =>
          new THREE.Plane(normal, constant).negate());
        const world = local.map(plane => plane.clone());
        shell.clippingPlanes = world;
        shell.clipIntersection = true;
        chamberOpenings.push({ local, world });
      }
    }
  }

  drawer.geometry.computeBoundingBox();
  const box = drawer.geometry.boundingBox;
  const size = box.getSize(new THREE.Vector3());

  const panelGeometry = new THREE.BoxGeometry(
    size.x * 0.95,
    size.y * 0.88,
    0.018,
  );

  const panelMaterial = drawer.material.clone();
  panelMaterial.color.set(0x1b4053);
  panelMaterial.emissiveIntensity = 0.36;

  const panel = new THREE.Mesh(panelGeometry, panelMaterial);
  panel.position.set(
    (box.min.x + box.max.x) / 2,
    (box.min.y + box.max.y) / 2,
    box.max.z + 0.013,
  );

  panel.add(new THREE.LineSegments(
    new THREE.EdgesGeometry(panelGeometry),
    new THREE.LineBasicMaterial({
      color: 0x64e9ff,
      toneMapped: false,
      transparent: true,
      opacity: 0.8,
    }),
  ));

  drawer.add(panel);
}

function updateChamberOpening() {
  rockingRoot.updateWorldMatrix(true, false);
  for (const { local, world } of chamberOpenings) {
    world.forEach((plane, index) =>
      plane.copy(local[index]).applyMatrix4(rockingRoot.matrixWorld));
  }
}

function warmProduct() {
  if (!product || !renderer.compileAsync) return;
  const wasVisible = product.visible;
  product.visible = true;
  // compileAsync gathers materials synchronously; visibility is restored
  // before the next frame, so the preview never flashes on screen.
  try {
    renderer.compileAsync(scene, camera).catch(error =>
      console.warn('Shader warm-up:', error));
  } finally {
    product.visible = wasVisible;
  }
}

function buildCasing(root) {
  machineCasing.clear();

  const { box, size, center } = measure(root);
  const rail = Math.max(0.055, Math.min(size.x, size.z) * 0.055);
  const x = size.x * 0.58;
  const span = x * 2 + rail;
  const front = box.max.z + rail * 0.8;
  const back = box.min.z - rail * 0.8;
  const bottom = box.min.y - rail * 0.35;
  const top = box.max.y + rail * 0.35;

  const shellMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x0c2939,
    metalness: 0.72,
    roughness: 0.32,
  });

  const edgeMaterial = new THREE.LineBasicMaterial({
    color: 0x5cddf2,
    toneMapped: false,
    transparent: true,
    opacity: 0.76,
  });

  const addRail = (w, h, d, px, py, pz) => {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geometry, shellMaterial);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      edgeMaterial,
    ));
    machineCasing.add(mesh);
  };

  for (const px of [center.x - x, center.x + x]) {
    for (const pz of [back, front]) {
      addRail(rail, top - bottom, rail, px, (top + bottom) / 2, pz);
    }
  }

  for (const py of [bottom, top]) {
    addRail(span, rail, rail, center.x, py, front);
    addRail(span, rail, rail, center.x, py, back);

    for (const px of [center.x - x, center.x + x]) {
      addRail(rail, rail, front - back, px, py, (front + back) / 2);
    }
  }

  addRail(
    span,
    rail * 0.6,
    front - back + rail,
    center.x,
    top + rail * 0.2,
    (front + back) / 2,
  );

  machineCasing.visible = true;
}

function setState(next) {
  state = next;
  elapsed = 0;
  refreshUI();
}

function cameraPose(mode) {
  const sphere = mode === 'product' ? productSphere : machineSphere;
  const vertical = THREE.MathUtils.degToRad(camera.fov);
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
  const distance =
    sphere.radius / Math.sin(Math.min(vertical, horizontal) / 2) * 1.2;

  const direction = mode === 'product'
    ? new THREE.Vector3(0.12, 0.08, 1).normalize()
    : homeDirection;

  const position = sphere.center.clone().addScaledVector(direction, distance);

  if (mode === 'product') {
    position.z = Math.max(position.z, chamber.front + 0.6);
  }

  return {
    target: sphere.center.clone(),
    position,
    distance,
    radius: sphere.radius,
  };
}

function setView(mode, animate = true) {
  if (!machineSphere || (mode === 'product' && !productSphere)) return;

  viewMode = mode;
  controls.enableDamping = false;
  controls.update();

  const pose = cameraPose(mode);
  controls.minDistance = pose.radius * 0.75;
  controls.maxDistance = Math.max(pose.distance * 3, 10);
  camera.far = Math.max(200, controls.maxDistance * 2);
  camera.updateProjectionMatrix();

  if (animate && !reducedMotion) {
    cameraTween = {
      from: camera.position.clone(),
      fromTarget: controls.target.clone(),
      to: pose,
      time: 0,
    };
    controls.enabled = false;
  } else {
    cameraTween = null;
    camera.position.copy(pose.position);
    controls.target.copy(pose.target);
    controls.update();
    controls.enabled = true;
    controls.enableDamping = true;
  }

  refreshUI();
}

function resize() {
  const { width, height } = viewer.getBoundingClientRect();
  if (!width || !height) return;

  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);

  // Layout changes must not reset the user's current camera position.
  if (cameraTween) cameraTween.to = cameraPose(viewMode);
}

new ResizeObserver(resize).observe(viewer);
resize();

$('#reset-view').addEventListener('click', () => setView('overview'));

$('#view-product').addEventListener('click', () => {
  if (state !== 'inspecting' || cameraTween) return;
  resize();
  setView('product');
});

function cloneSource(source) {
  source.updateWorldMatrix(true, true);
  const copy = source.clone(true);
  source.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
  copy.matrixAutoUpdate = true;
  return copy;
}

function measure(object) {
  const box = new THREE.Box3().setFromObject(object, true);
  const size = box.getSize(new THREE.Vector3());

  if (box.isEmpty() || !Number.isFinite(size.length()) || size.length() === 0) {
    throw new Error('The model contains no visible geometry.');
  }

  return {
    box,
    size,
    center: box.getCenter(new THREE.Vector3()),
  };
}

function fitObject(source, limit) {
  const { size, center } = measure(source);

  const scale = Math.min(
    ...['x', 'y', 'z'].map(
      (axis) => limit[axis] / Math.max(size[axis], 0.000001),
    ),
  );

  const fitted = new THREE.Group();
  fitted.add(source);
  fitted.scale.setScalar(scale);
  fitted.position.copy(center).multiplyScalar(-scale);

  const item = new THREE.Group();
  item.add(fitted);

  item.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });

  return {
    item,
    size: size.multiplyScalar(scale),
  };
}

function prepareProduct(key) {
  const spec = PRODUCTS[key];
  const oriented = new THREE.Group();
  oriented.add(cloneSource(templates[key]));

  if (spec.flat) {
    const { size } = measure(oriented);
    const thin = ['x', 'y', 'z'].sort((a, b) => size[a] - size[b])[0];

    if (thin === 'x') oriented.rotation.y = Math.PI / 2;
    if (thin === 'y') oriented.rotation.x = Math.PI / 2;
  }

  const upright = new THREE.Group();
  upright.add(oriented);

  const size = measure(upright).size;
  if (spec.flat && size.x > size.y) {
    upright.rotation.z = Math.PI / 2;
  }

  const adjusted = new THREE.Group();
  adjusted.add(upright);
  adjusted.rotation.set(...spec.rotation.map(THREE.MathUtils.degToRad));

  const fitted = fitObject(
    adjusted,
    chamber.size.clone().multiplyScalar(spec.fill),
  );

  clonePlastic(fitted.item);

  // Keep the finished object behind the closed door.
  fitted.item.position.set(
    chamber.centerX,
    chamber.bottom + fitted.size.y / 2,
    chamber.front - fitted.size.z / 2 - 0.06,
  );

  fitted.item.visible = false;
  rockingRoot.add(fitted.item);
  return fitted.item;
}

productButtons.forEach((button) => {
  button.addEventListener('click', () => {
    if (state !== 'choose' || !templates[button.dataset.product]) return;

    const key = button.dataset.product;
    disposePlastic(product);

    product = null;
    productSphere = null;
    selected = key;
    selectedColor = null;

    refreshUI();
  });
});

function playDoor(key, open) {
  const action = actions[key];
  action.enabled = true;
  action.paused = false;
  action.setEffectiveTimeScale(open ? 1 : -1);
  action.play();
}

function reached(key, open) {
  const action = actions[key];
  return action.paused &&
    Math.abs(action.time - (open ? action.getClip().duration : 0)) < 0.0001;
}

$('#open-input').addEventListener('click', () => {
  if (!selected || !product || !['choose', 'readyInput'].includes(state)) return;
  playDoor('input', true);
  setState('openingInput');
});

$('#close-input').addEventListener('click', () => {
  if (state !== 'inputOpen') return;
  playDoor('input', false);
  setState('closingInput');
});

$('#open-output').addEventListener('click', () => {
  if (state !== 'readyOutput') return;
  playDoor('output', true);
  setState('openingOutput');
});

$('#make-another').addEventListener('click', () => {
  if (state !== 'inspecting' || cameraTween) return;

  $('#app').classList.remove('is-inspecting');
  chamberLight.intensity = 0;

  disposePlastic(product);
  product = null;
  productSphere = null;

  inserted.forEach(disposePlastic);
  inserted.length = 0;

  count = 0;
  insertion = null;
  rockingRoot.rotation.z = 0;
  viewMode = 'overview';

  playDoor('output', false);
  setState('resetting');
  resize();
  setView('overview');
});

function randomWaste() {
  if (!bag.length) {
    bag = wastePool.map((_, index) => index);

    for (let index = bag.length - 1; index > 0; index--) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [bag[index], bag[randomIndex]] = [bag[randomIndex], bag[index]];
    }

    if (bag.length > 1 && bag[0] === lastWaste) {
      [bag[0], bag[1]] = [bag[1], bag[0]];
    }
  }

  lastWaste = bag.shift();
  return wastePool[lastWaste];
}

$('#add-waste').addEventListener('click', () => {
  const spec = PRODUCTS[selected];

  if (
    state !== 'inputOpen' ||
    !spec ||
    !wastePool.length ||
    count >= spec.required
  ) return;

  drawer.updateWorldMatrix(true, false);
  drawer.geometry.computeBoundingBox();

  const box = drawer.geometry.boundingBox.clone().applyMatrix4(drawer.matrixWorld);
  const size = box.getSize(new THREE.Vector3());
  const columns = spec.required > 10 ? 5 : 4;
  const rows = Math.ceil(spec.required / columns);
  const cellX = size.x * 0.82 / columns;
  const cellZ = size.z * 0.72 / rows;
  const width = Math.min(cellX, cellZ, size.y * 0.65) * 0.68;

  const fitted = fitObject(
    cloneSource(randomWaste()),
    new THREE.Vector3(width, width, width),
  );

  const item = fitted.item;
  item.rotation.y = (Math.random() - 0.5) * Math.PI;

  const center = box.getCenter(new THREE.Vector3());

  const end = new THREE.Vector3(
    center.x + (count % columns - (columns - 1) / 2) * cellX,
    box.min.y + size.y * 0.12 + fitted.size.y / 2,
    center.z + (Math.floor(count / columns) - (rows - 1) / 2) * cellZ,
  );

  const start = end.clone().add(
    new THREE.Vector3(0, size.y + 0.6, size.z * 0.6),
  );

  item.position.copy(start);
  scene.add(item);
  inserted.push(item);

  insertion = { item, start, end };
  setState('inserting');
});

async function loadAssets() {
  const jobs = Object.entries(PRODUCTS).map(async ([key, spec]) => {
    try {
      const gltf = await load(spec.file);
      measure(gltf.scene);
      templates[key] = gltf.scene;
      refreshUI();
    } catch (error) {
      report(`Could not load ${spec.file}.`, error);
    }
  });

  jobs.push((async () => {
    const results = await Promise.allSettled([
      load('cup1.glb'),
      load('trash.glb'),
    ]);

    if (results[0].status === 'fulfilled') {
      try {
        measure(results[0].value.scene);
        wastePool.push(results[0].value.scene);
      } catch (error) {
        report('cup1.glb contains no usable object.', error);
      }
    } else {
      report('Could not load cup1.glb.', results[0].reason);
    }

    if (results[1].status === 'fulfilled') {
      const meshes = [];
      results[1].value.scene.updateMatrixWorld(true);

      results[1].value.scene.traverse((node) => {
        if (node.isMesh) meshes.push(node);
      });

      const named = meshes.filter(
        (node) => /^trashes(?:[._]?\d+)?$/i.test(node.name),
      );

      const candidates = named.length ? named : meshes;
      const before = wastePool.length;

      candidates.forEach((node) => {
        for (let parent = node.parent; parent; parent = parent.parent) {
          if (candidates.includes(parent)) return;
        }

        try {
          measure(node);
          wastePool.push(node);
        } catch (error) {
          console.warn(error);
        }
      });

      if (before === wastePool.length) {
        report('No separate objects found in trash.glb.');
      }
    } else {
      report('Could not load trash.glb.', results[1].reason);
    }

    console.table(
      wastePool.map((node, index) => ({
        index,
        object: node.name,
      })),
    );

    refreshUI();
  })());

  await Promise.allSettled(jobs);
}

async function loadMachine() {
  try {
    const gltf = await load('machine.glb');

    drawer = gltf.scene.getObjectByName('wastedoor');
    door = gltf.scene.getObjectByName('opendoor1');

    if (!drawer?.isMesh || !door) {
      throw new Error('Machine door objects were not found.');
    }

    const modelRoot = new THREE.Group();
    modelRoot.add(gltf.scene);
    rockingRoot.add(modelRoot);

    gltf.scene.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
    });

    mixer = new THREE.AnimationMixer(gltf.scene);

    console.table(
      gltf.animations.map((clip) => ({
        name: clip.name,
        seconds: clip.duration,
      })),
    );

    const animationNames = {
      input: 'InputDoor_Open',
      output: 'OutputDoor_Open',
    };

    for (const [key, name] of Object.entries(animationNames)) {
      const matches = gltf.animations.filter((clip) => clip.name === name);

      if (matches.length !== 1 || matches[0].duration <= 0) {
        throw new Error(`Check animation: ${name}`);
      }

      const action = mixer.clipAction(matches[0]);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      action.paused = true;
      action.time = 0;
      actions[key] = action;
    }

    mixer.update(0);

    const rest = measure(modelRoot);
    const scale = 3.6 / Math.max(rest.size.x, rest.size.y, rest.size.z);

    modelRoot.scale.setScalar(scale);
    modelRoot.position.set(
      -rest.center.x * scale,
      -rest.box.min.y * scale,
      -rest.center.z * scale,
    );
    modelRoot.updateMatrixWorld(true);

    const opening = measure(door);
    const body = measure(modelRoot);

    chamber = {
      centerX: opening.center.x,
      bottom: opening.box.min.y + opening.size.y * 0.05,
      front: opening.box.min.z - 0.12,
      size: new THREE.Vector3(
        opening.size.x * 0.84,
        opening.size.y * 0.86,
        body.size.z * 0.62,
      ),
    };

    chamberLight.position.set(
      chamber.centerX + chamber.size.x * 0.32,
      chamber.bottom + chamber.size.y * 0.9,
      chamber.front - 0.03,
    );

    const fullBox = new THREE.Box3();

    for (let step = 0; step <= 16; step++) {
      Object.values(actions).forEach((action) => {
        action.time = action.getClip().duration * step / 16;
      });

      mixer.update(0);
      fullBox.union(new THREE.Box3().setFromObject(modelRoot, true));
    }

    Object.values(actions).forEach((action) => {
      action.time = 0;
    });

    mixer.update(0);
    buildCasing(modelRoot);
    fullBox.union(new THREE.Box3().setFromObject(machineCasing, true));

    machineSphere = fullBox
      .expandByScalar(0.18)
      .getBoundingSphere(new THREE.Sphere());

    stylizeMachine(modelRoot);

    $('#loading').hidden = true;
    setState('choose');
    setView('overview', false);
    loadAssets();
  } catch (error) {
    setState('error');
    $('#loading').textContent =
      'Unable to load machine.glb. Open this page with Live Server.';
    report(error.message, error);
  }
}

function updateSequence(dt) {
  elapsed += dt;

  if (state === 'openingInput' && reached('input', true)) {
    setState('inputOpen');
  } else if (state === 'inserting') {
    const t = Math.min(elapsed / INSERT_SECONDS, 1);
    const eased = t * t * (3 - 2 * t);

    insertion.item.position.lerpVectors(
      insertion.start,
      insertion.end,
      eased,
    );

    if (t === 1) {
      drawer.attach(insertion.item);
      insertion = null;
      count++;
      setState('inputOpen');
    }
  } else if (state === 'closingInput' && reached('input', false)) {
    if (count === PRODUCTS[selected].required && product) {
      inserted.forEach((item) => {
        item.visible = false;
      });
      setState('processing');
    } else {
      setState('readyInput');
    }
  } else if (state === 'processing') {
    const t = Math.min(elapsed / PROCESS_SECONDS, 1);

    rockingRoot.rotation.z =
      Math.sin(t * Math.PI * 10) *
      Math.sin(t * Math.PI) *
      ROCK_ANGLE *
      (reducedMotion ? 0.2 : 1);

    if (t === 1) {
      rockingRoot.rotation.z = 0;
      product.visible = true;
      setState('readyOutput');
    }
  } else if (state === 'openingOutput') {
    if (reached('output', true)) {
      setState('inspecting');
    }
  } else if (
    state === 'resetting' &&
    reached('output', false) &&
    !cameraTween
  ) {
    selected = null;
    selectedColor = null;
    setState('choose');
  }
}

const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);

  mixer?.update(dt);
  updateSequence(dt);
  updateChamberOpening();
  updateHUD();

  scanner.visible = state === 'processing' && !reducedMotion;

  if (scanner.visible) {
    scanner.position.y = 0.15 + (elapsed % 1.5) / 1.5 * 3.3;
  }

  const desiredLight = product?.visible ? 0.85 : 0;

  chamberLight.intensity = THREE.MathUtils.lerp(
    chamberLight.intensity,
    desiredLight,
    1 - Math.exp(-dt * 5),
  );

  if (cameraTween) {
    cameraTween.time += dt;
    const t = Math.min(cameraTween.time / 0.9, 1);
    const eased = t * t * (3 - 2 * t);

    camera.position.lerpVectors(
      cameraTween.from,
      cameraTween.to.position,
      eased,
    );

    controls.target.lerpVectors(
      cameraTween.fromTarget,
      cameraTween.to.target,
      eased,
    );

    if (t === 1) {
      cameraTween = null;
      controls.enabled = true;
      controls.enableDamping = true;
      refreshUI();
    }
  }

  controls.update();
  renderer.render(scene, camera);
});

loadMachine();