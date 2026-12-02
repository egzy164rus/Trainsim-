import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { EnvironmentState, Season, StopData, Weather } from './types';

function filesSafeDenominator() {
  return 9;
}

const STOPS = [
  'Депо «Центральное»',
  'Площадь Мира',
  'Улица Садовая',
  'Вокзал',
  'Проспект Инженеров',
  'Парк Победы',
  'Институт',
  'Речной вокзал',
  'Заводская',
  'Центральная',
];

function seededRandom(seed = 42) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function textTexture(text: string, bg = '#137c8b', fg = '#ffffff') {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.roundRect(0, 0, 256, 128, 20);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.font = 'bold 54px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 66);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class World {
  readonly scene = new THREE.Scene();
  readonly route = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-390, 0, -260),
      new THREE.Vector3(-210, 0, -365),
      new THREE.Vector3(90, 0, -380),
      new THREE.Vector3(330, 0, -300),
      new THREE.Vector3(425, 0, -70),
      new THREE.Vector3(385, 0, 175),
      new THREE.Vector3(210, 0, 340),
      new THREE.Vector3(-70, 0, 375),
      new THREE.Vector3(-330, 0, 285),
      new THREE.Vector3(-430, 0, 30),
    ],
    true,
    'centripetal',
  );
  readonly routeLength: number;
  readonly reverseOffset = 5.4;
  readonly depotPosition = new THREE.Vector3();
  readonly stops: StopData[] = [];
  readonly colliders: { x: number; z: number; hx: number; hz: number }[] = [];
  readonly hemi: THREE.HemisphereLight;
  readonly sun: THREE.DirectionalLight;
  readonly ground: THREE.Mesh;
  readonly treeCrowns: THREE.InstancedMesh;
  readonly lampBulbs: THREE.InstancedMesh;
  readonly precipitation: THREE.Points;
  private readonly random = seededRandom(73);
  private readonly samples: THREE.Vector3[] = [];
  private readonly grassMaterial: THREE.MeshStandardMaterial;
  private readonly textureCache = new Map<string, THREE.Texture>();
  private streetCrowns?: THREE.InstancedMesh;
  private streetLights?: THREE.Group;
  private trunkMaterial!: THREE.MeshStandardMaterial;
  private readonly precipitationPositions: Float32Array;
  private weather: Weather = 'clear';

  constructor() {
    this.scene.background = new THREE.Color('#a9c8dc');
    this.scene.fog = new THREE.Fog('#b8cbd5', 180, 850);
    this.routeLength = this.route.getLength();

    this.hemi = new THREE.HemisphereLight('#dff4ff', '#536148', 1.25);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff3d6', 2.5);
    this.sun.position.set(100, 170, 80);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    const loader = new THREE.TextureLoader();
    const loadTex = (name: string, repeatX: number, repeatY: number, srgb = true) => {
      const texture = loader.load(`${import.meta.env.BASE_URL}assets/textures/${name}.jpg`);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeatX, repeatY);
      texture.anisotropy = 4;
      if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    };

    const grassMap = loadTex('aerial_grass_rock_diff', 75, 75);
    const grassNormal = loadTex('aerial_grass_rock_nor', 75, 75, false);
    this.grassMaterial = new THREE.MeshStandardMaterial({
      map: grassMap,
      normalMap: grassNormal,
      color: '#a8b89b',
      roughness: 1,
    });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1250, 1250), this.grassMaterial);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.08;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    const asphaltMap = loadTex('asphalt_07_diff', 2, 160);
    const asphaltNormal = loadTex('asphalt_07_nor', 2, 160, false);
    const asphaltRough = loadTex('asphalt_07_rough', 2, 160, false);
    const routeMaterial = new THREE.MeshStandardMaterial({
      map: asphaltMap,
      normalMap: asphaltNormal,
      roughnessMap: asphaltRough,
      color: '#777b7c',
      roughness: 1,
    });
    const routeRoad = new THREE.Mesh(this.createRibbon(12.5, 0, 0.015), routeMaterial);
    routeRoad.receiveShadow = true;
    this.scene.add(routeRoad);

    const gridAsphalt = loadTex('asphalt_07_diff', 2, 65);
    const gridNormal = loadTex('asphalt_07_nor', 2, 65, false);
    const gridMaterial = new THREE.MeshStandardMaterial({
      map: gridAsphalt,
      normalMap: gridNormal,
      color: '#777777',
      roughness: 1,
    });
    for (let i = -4; i <= 4; i++) {
      const p = i * 120;
      const horizontal = new THREE.Mesh(new THREE.PlaneGeometry(1120, 10), gridMaterial);
      horizontal.rotation.x = -Math.PI / 2;
      horizontal.position.set(0, -0.015, p);
      this.scene.add(horizontal);
      const vertical = new THREE.Mesh(new THREE.PlaneGeometry(10, 1120), gridMaterial);
      vertical.rotation.x = -Math.PI / 2;
      vertical.position.set(p, -0.01, 0);
      this.scene.add(vertical);
    }

    this.createRoadMarkings();
    this.createCity(loadTex);
    this.createSidewalks();
    this.createDepot(loadTex);
    this.createStops();
    this.createStreetFurniture();
    const poles = this.createPowerNetwork();
    this.lampBulbs = poles.bulbs;
    this.treeCrowns = this.createTrees();
    this.createRouteBeacons();

    const count = 1000;
    this.precipitationPositions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) this.resetDrop(i, true);
    const precipitationGeometry = new THREE.BufferGeometry();
    precipitationGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.precipitationPositions, 3),
    );
    this.precipitation = new THREE.Points(
      precipitationGeometry,
      new THREE.PointsMaterial({
        color: '#dff5ff',
        size: 0.11,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      }),
    );
    this.precipitation.visible = false;
    this.precipitation.frustumCulled = false;
    this.scene.add(this.precipitation);

    for (let i = 0; i <= 1000; i++) this.samples.push(this.route.getPointAt(i / 1000));
  }

  private createRibbon(width: number, offset: number, y: number) {
    const segments = 900;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= segments; i++) {
      const t = (i % segments) / segments;
      const p = this.route.getPointAt(t);
      const tangent = this.route.getTangentAt(t).normalize();
      const lateral = new THREE.Vector3(tangent.z, 0, -tangent.x);
      const center = p.clone().addScaledVector(lateral, offset);
      const left = center.clone().addScaledVector(lateral, -width / 2);
      const right = center.clone().addScaledVector(lateral, width / 2);
      positions.push(left.x, y, left.z, right.x, y, right.z);
      uvs.push(0, (i / segments) * this.routeLength / 9, 1, (i / segments) * this.routeLength / 9);
      if (i < segments) {
        const a = i * 2;
        indices.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  private createRoadMarkings() {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < 900; i++) {
      const t = i / 900;
      const p = this.route.getPointAt(t);
      const tangent = this.route.getTangentAt(t);
      const lateral = new THREE.Vector3(tangent.z, 0, -tangent.x);
      points.push(p.clone().addScaledVector(lateral, 0).setY(0.045));
      points.push(p.clone().addScaledVector(lateral, 0).setY(0.045));
    }
    const dashes: THREE.Vector3[] = [];
    for (let i = 0; i < 180; i += 2) {
      dashes.push(points[i * 5], points[(i * 5 + 2) % points.length]);
    }
    const line = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(dashes),
      new THREE.LineBasicMaterial({ color: '#e6dfb8', transparent: true, opacity: 0.65 }),
    );
    this.scene.add(line);
  }

  private createSidewalks() {
    const pavement = new THREE.MeshStandardMaterial({
      map: this.loadCached('concrete_wall_008_diff', 30, 90),
      normalMap: this.loadCached('concrete_wall_008_nor', 30, 90, false),
      color: '#a8a9a3',
      roughness: 0.96,
    });
    const curbMaterial = new THREE.MeshStandardMaterial({ color: '#b9b7ae', roughness: 0.9 });
    for (const side of [-1, 1]) {
      const walk = new THREE.Mesh(this.createRibbon(4.2, side * 8.4, 0.14), pavement);
      walk.receiveShadow = true;
      this.scene.add(walk);
      const curb = new THREE.Mesh(this.createRibbon(0.4, side * 6.3, 0.16), curbMaterial);
      this.scene.add(curb);
    }
    // solid edge lines
    for (const side of [-1, 1]) {
      const line = new THREE.Mesh(
        this.createRibbon(0.16, side * 5.7, 0.03),
        new THREE.MeshStandardMaterial({ color: '#e8e3cd', roughness: 0.85 }),
      );
      this.scene.add(line);
    }
    // zebra crossings before every stop and at the junction
    const zebraMaterial = new THREE.MeshStandardMaterial({ color: '#ece8d8', roughness: 0.9 });
    const stopTs = this.stops.length ? this.stops.map((stop) => stop.t) : [0.075, 0.17, 0.275];
    for (const t of stopTs) {
      const frame = this.getRouteFrame(t - 0.012);
      for (let i = -3; i <= 3; i++) {
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 4.4), zebraMaterial);
        stripe.rotation.x = -Math.PI / 2;
        stripe.rotation.z = -frame.heading;
        stripe.position
          .copy(frame.position)
          .addScaledVector(frame.lateral, i * 1.05)
          .setY(0.035);
        this.scene.add(stripe);
      }
    }
  }

  private createStreetFurniture() {
    const poleMaterial = new THREE.MeshStandardMaterial({ color: '#2f3d43', metalness: 0.7, roughness: 0.45 });
    const signMaterial = new THREE.MeshStandardMaterial({ color: '#1f6fb2', roughness: 0.6 });
    const treeData: { position: THREE.Vector3; scale: number }[] = [];
    const total = Math.floor(this.routeLength / 26);
    const poleGeometry = new THREE.CylinderGeometry(0.06, 0.08, 3.1, 6);
    const signGeometry = new THREE.PlaneGeometry(0.62, 0.62);
    const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, total);
    const signs = new THREE.InstancedMesh(signGeometry, signMaterial, total);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < total; i++) {
      const frame = this.getRouteFrame((i + 0.5) / total);
      const side = i % 2 === 0 ? 1 : -1;
      const base = frame.position.clone().addScaledVector(frame.lateral, side * 9.8).setY(1.55);
      dummy.position.copy(base);
      dummy.rotation.set(0, frame.heading, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(base).setY(2.85).addScaledVector(frame.lateral, -side * 0.3);
      dummy.rotation.set(0, frame.heading + (side > 0 ? 0 : Math.PI), 0);
      dummy.updateMatrix();
      signs.setMatrixAt(i, dummy.matrix);
      if (i % 2 === 0) {
        treeData.push({
          position: frame.position.clone().addScaledVector(frame.lateral, -side * 11.6),
          scale: 0.85 + ((i * 37) % 10) / 22,
        });
      }
    }
    this.scene.add(poles, signs);
    this.trunkMaterial = new THREE.MeshStandardMaterial({ color: '#5b4634', roughness: 1 });
    const trunkGeometry = new THREE.CylinderGeometry(0.22, 0.3, 3.6, 6);
    const crownGeometry = new THREE.IcosahedronGeometry(2.1, 1);
    const crowns = new THREE.InstancedMesh(
      crownGeometry,
      new THREE.MeshStandardMaterial({ color: '#5f8046', roughness: 1, flatShading: true }),
      treeData.length,
    );
    const trunks = new THREE.InstancedMesh(trunkGeometry, this.trunkMaterial, treeData.length);
    treeData.forEach((tree, index) => {
      dummy.position.copy(tree.position).setY(1.8 * tree.scale);
      dummy.scale.setScalar(tree.scale);
      dummy.rotation.set(0, index * 1.7, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(index, dummy.matrix);
      dummy.position.copy(tree.position).setY(4.3 * tree.scale);
      dummy.scale.setScalar(tree.scale * 0.95);
      dummy.rotation.set(0.2, index * 2.3, 0.1);
      dummy.updateMatrix();
      crowns.setMatrixAt(index, dummy.matrix);
    });
    dummy.scale.setScalar(1);
    crowns.castShadow = true;
    this.scene.add(crowns, trunks);
    this.streetCrowns = crowns;
  }

  private loadCached(name: string, repeatX: number, repeatY: number, srgb = true) {
    const key = `${name}_${repeatX}_${repeatY}`;
    const cached = this.textureCache.get(key);
    if (cached) return cached;
    const texture = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}assets/textures/${name}.jpg`);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    texture.anisotropy = 4;
    if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
    this.textureCache.set(key, texture);
    return texture;
  }

  private createCity(
    loadTex: (name: string, x: number, y: number, srgb?: boolean) => THREE.Texture,
  ) {
    const materials = [
      new THREE.MeshStandardMaterial({
        map: loadTex('red_brick_03_diff', 2, 4),
        normalMap: loadTex('red_brick_03_nor', 2, 4, false),
        color: '#b7a39a',
        roughness: 0.92,
      }),
      new THREE.MeshStandardMaterial({
        map: loadTex('concrete_wall_008_diff', 2, 4),
        normalMap: loadTex('concrete_wall_008_nor', 2, 4, false),
        color: '#b9b9b1',
        roughness: 0.95,
      }),
      new THREE.MeshStandardMaterial({ color: '#78878c', roughness: 0.72, metalness: 0.12 }),
      new THREE.MeshStandardMaterial({ color: '#a79c88', roughness: 0.9 }),
    ];
    const roofMaterial = new THREE.MeshStandardMaterial({ color: '#38434a', roughness: 0.85 });
    const box = new THREE.BoxGeometry(1, 1, 1);

    for (let gx = -4; gx <= 4; gx++) {
      for (let gz = -4; gz <= 4; gz++) {
        if (this.random() < 0.18) continue;
        const x = gx * 120 + 60 + (this.random() - 0.5) * 12;
        const z = gz * 120 + 60 + (this.random() - 0.5) * 12;
        if (this.distanceToRouteXZ(x, z) < 34) continue;
        if (Math.abs(x) > 535 || Math.abs(z) > 535) continue;
        const w = 27 + this.random() * 25;
        const d = 27 + this.random() * 25;
        const centerBoost = Math.max(0, 1 - Math.hypot(x, z) / 650);
        const h = 9 + this.random() * 20 + centerBoost * this.random() * 38;
        const building = new THREE.Mesh(box, materials[Math.floor(this.random() * materials.length)]);
        building.position.set(x, h / 2, z);
        building.scale.set(w, h, d);
        building.castShadow = true;
        building.receiveShadow = true;
        this.scene.add(building);
        const roof = new THREE.Mesh(box, roofMaterial);
        roof.position.set(x, h + 0.45, z);
        roof.scale.set(w + 0.5, 0.9, d + 0.5);
        this.scene.add(roof);
        this.colliders.push({ x, z, hx: w / 2 + 0.8, hz: d / 2 + 0.8 });

        if (this.random() > 0.45) {
          const annexW = w * 0.35;
          const annexH = 3 + this.random() * 4;
          const annex = new THREE.Mesh(box, roofMaterial);
          annex.position.set(x, h + annexH / 2 + 0.8, z);
          annex.scale.set(annexW, annexH, d * 0.35);
          this.scene.add(annex);
        }
      }
    }
  }

  private createDepot(loadTex: (name: string, x: number, y: number) => THREE.Texture) {
    const frame = this.getRouteFrame(0.955);
    const depot = new THREE.Group();
    depot.position.copy(frame.position).addScaledVector(frame.lateral, -39);
    depot.position.y = 0;
    depot.rotation.y = frame.heading;
    const material = new THREE.MeshStandardMaterial({
      map: loadTex('concrete_wall_008_diff', 4, 2),
      color: '#9ca9aa',
      roughness: 0.9,
    });
    const main = new THREE.Mesh(new THREE.BoxGeometry(38, 9, 24), material);
    main.position.y = 4.5;
    depot.add(main);
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(40, 0.8, 26),
      new THREE.MeshStandardMaterial({ color: '#344854', roughness: 0.8 }),
    );
    roof.position.y = 9.3;
    depot.add(roof);
    for (const x of [-11, 0, 11]) {
      const gate = new THREE.Mesh(
        new THREE.BoxGeometry(7.5, 6.5, 0.25),
        new THREE.MeshStandardMaterial({ color: '#263943', metalness: 0.45, roughness: 0.5 }),
      );
      gate.position.set(x, 3.3, 12.1);
      depot.add(gate);
    }
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 2.4),
      new THREE.MeshBasicMaterial({ map: textTexture('ТРОЛЛЕЙБУСНЫЙ ПАРК') }),
    );
    sign.position.set(0, 7.2, 12.25);
    depot.add(sign);
    this.depotPosition.copy(frame.position);
    this.scene.add(depot);
    this.colliders.push({
      x: depot.position.x,
      z: depot.position.z,
      hx: 20,
      hz: 13,
    });
  }

  private createStops() {
    const stopTs = [0.075, 0.17, 0.275, 0.38, 0.485, 0.59, 0.695, 0.79, 0.885, 0.975];
    const glass = new THREE.MeshPhysicalMaterial({
      color: '#9fd5e2',
      transparent: true,
      opacity: 0.32,
      roughness: 0.12,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
    const metal = new THREE.MeshStandardMaterial({ color: '#344b56', metalness: 0.65, roughness: 0.4 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#167f91', metalness: 0.25, roughness: 0.5 });

    stopTs.forEach((t, id) => {
      const frame = this.getRouteFrame(t);
      const group = new THREE.Group();
      group.position.copy(frame.position).addScaledVector(frame.lateral, 9.1);
      group.position.y = 0;
      group.rotation.y = frame.heading;
      const platform = new THREE.Mesh(
        new THREE.BoxGeometry(4.2, 0.22, 13),
        new THREE.MeshStandardMaterial({ color: '#a8a7a0', roughness: 0.95 }),
      );
      platform.position.set(0, 0.11, 0);
      group.add(platform);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, 8), roofMat);
      roof.position.set(0, 3.1, 0);
      group.add(roof);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.5, 7.8), glass);
      back.position.set(1.45, 1.65, 0);
      group.add(back);
      for (const z of [-3.7, 3.7]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 3.1, 8), metal);
        post.position.set(-1.35, 1.55, z);
        group.add(post);
      }
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.13, 4.5), metal);
      bench.position.set(0.9, 0.75, 0);
      group.add(bench);
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(0.95, 1.2),
        new THREE.MeshBasicMaterial({ map: textTexture('Т1', '#f0b632', '#15252d'), side: THREE.DoubleSide }),
      );
      sign.position.set(-0.7, 2.6, -5.4);
      group.add(sign);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 2.5, 8), metal);
      pole.position.set(-0.7, 1.25, -5.4);
      group.add(pole);
      this.scene.add(group);
      this.stops.push({
        id,
        name: STOPS[id],
        t,
        position: frame.position.clone(),
        group,
        waiting: 4 + Math.floor(this.random() * 11),
      });
    });
  }

  private createPowerNetwork() {
    const poleCount = Math.floor(this.routeLength / 25);
    const poleGeometry = new THREE.CylinderGeometry(0.09, 0.15, 8, 7);
    const poleMaterial = new THREE.MeshStandardMaterial({ color: '#4d5b5e', metalness: 0.65, roughness: 0.55 });
    const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, poleCount);
    const bulbGeometry = new THREE.SphereGeometry(0.18, 8, 6);
    const bulbMaterial = new THREE.MeshStandardMaterial({
      color: '#fff2bd',
      emissive: '#ffd77a',
      emissiveIntensity: 0,
    });
    const bulbs = new THREE.InstancedMesh(bulbGeometry, bulbMaterial, poleCount);
    const arms: THREE.Vector3[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < poleCount; i++) {
      const t = i / poleCount;
      const frame = this.getRouteFrame(t);
      const side = i % 2 === 0 ? -1 : 1;
      const base = frame.position.clone().addScaledVector(frame.lateral, side * 8.1);
      dummy.position.copy(base).setY(4);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      dummy.position.copy(base).addScaledVector(frame.lateral, -side * 0.7).setY(7.8);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);
      const top = base.clone().setY(7.8);
      const wireA = frame.position.clone().addScaledVector(frame.lateral, 1.85).setY(6.05);
      const wireB = frame.position.clone().addScaledVector(frame.lateral, 3.55).setY(6.05);
      arms.push(top, wireA, top, wireB);
    }
    this.scene.add(poles, bulbs);
    const armLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(arms),
      new THREE.LineBasicMaterial({ color: '#364348' }),
    );
    this.scene.add(armLines);

    for (const lateralOffset of [1.85, 3.55]) {
      const wirePoints: THREE.Vector3[] = [];
      for (let i = 0; i <= 1200; i++) {
        const frame = this.getRouteFrame((i % 1200) / 1200);
        wirePoints.push(frame.position.clone().addScaledVector(frame.lateral, lateralOffset).setY(6.05));
      }
      this.scene.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(wirePoints),
          new THREE.LineBasicMaterial({ color: '#222b2e' }),
        ),
      );
    }
    this.createStreetLights(poleCount);
    return { poles, bulbs };
  }

  private createStreetLights(poleCount: number) {
    const group = new THREE.Group();
    group.visible = false;
    const spacing = Math.max(1, Math.floor(poleCount / 14));
    for (let i = 0; i < poleCount; i += spacing) {
      const frame = this.getRouteFrame(i / poleCount);
      const side = i % 2 === 0 ? 1 : -1;
      const light = new THREE.PointLight('#ffd9a0', 26, 30, 1.8);
      light.position
        .copy(frame.position)
        .addScaledVector(frame.lateral, side * 7.6)
        .setY(6.6);
      group.add(light);
    }
    const ambient = new THREE.HemisphereLight('#3d5876', '#101418', 0.35);
    group.add(ambient);
    this.scene.add(group);
    this.streetLights = group;
  }

  private createTrees() {
    const positions: THREE.Vector3[] = [];
    for (let i = 0; i < 260; i++) {
      const x = (this.random() - 0.5) * 1080;
      const z = (this.random() - 0.5) * 1080;
      if (this.distanceToRouteXZ(x, z) < 15) continue;
      if (this.colliders.some((c) => Math.abs(x - c.x) < c.hx + 3 && Math.abs(z - c.z) < c.hz + 3)) continue;
      const nearGridRoad =
        Math.abs(((x + 60) % 120 + 120) % 120 - 60) < 8 ||
        Math.abs(((z + 60) % 120 + 120) % 120 - 60) < 8;
      if (nearGridRoad) continue;
      positions.push(new THREE.Vector3(x, 0, z));
    }
    const trunkGeometry = new THREE.CylinderGeometry(0.16, 0.24, 3.2, 7);
    this.trunkMaterial = new THREE.MeshStandardMaterial({ color: '#66503a', roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeometry, this.trunkMaterial, positions.length);
    const crownGeometry = new THREE.IcosahedronGeometry(1.8, 1);
    const crownMaterial = new THREE.MeshStandardMaterial({ color: '#4f7c48', roughness: 0.95 });
    const crowns = new THREE.InstancedMesh(crownGeometry, crownMaterial, positions.length);
    const dummy = new THREE.Object3D();
    positions.forEach((p, i) => {
      const scale = 0.75 + this.random() * 0.7;
      dummy.position.set(p.x, 1.6 * scale, p.z);
      dummy.scale.setScalar(scale);
      dummy.rotation.set(0, this.random() * Math.PI, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p.x, 3.8 * scale, p.z);
      dummy.scale.set(scale, scale * 1.15, scale);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
    });
    this.scene.add(trunks, crowns);
    return crowns;
  }

  private createRouteBeacons() {
    const geometry = new THREE.SphereGeometry(0.22, 8, 6);
    const material = new THREE.MeshBasicMaterial({ color: '#56e0e8' });
    for (let i = 0; i < 80; i++) {
      const frame = this.getRouteFrame(i / 80);
      const marker = new THREE.Mesh(geometry, material);
      marker.position.copy(frame.position).addScaledVector(frame.lateral, 6.4).setY(0.28);
      this.scene.add(marker);
    }
  }

  getRouteFrame(t: number) {
    const wrapped = ((t % 1) + 1) % 1;
    const position = this.route.getPointAt(wrapped);
    const tangent = this.route.getTangentAt(wrapped).normalize();
    const lateral = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
    return {
      position,
      tangent,
      lateral,
      heading: Math.atan2(tangent.x, tangent.z),
    };
  }

  /** Ищет ближайшее заметное изменение курса впереди — для подсказки навигатора. */
  upcomingTurn(routeT: number, lookAheadMeters = 170) {
    const step = lookAheadMeters / Math.max(this.routeLength, 1);
    let best: { distance: number; direction: 'left' | 'right'; angle: number } | undefined;
    const baseHeading = this.getRouteFrame(routeT).heading;
    for (let d = 8; d <= lookAheadMeters; d += 6) {
      const t = (routeT + d / this.routeLength) % 1;
      const heading = this.getRouteFrame(t).heading;
      let delta = heading - baseHeading;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const deg = (delta * 180) / Math.PI;
      if (Math.abs(deg) > 16) {
        // forward = (sin h, cos h): уменьшение h уводит вправо
        best = { distance: Math.round(d), direction: deg < 0 ? 'right' : 'left', angle: Math.round(Math.abs(deg)) };
        break;
      }
    }
    void step;
    return best;
  }

  nearestRoute(position: THREE.Vector3) {
    let best = 0;
    let bestDistanceSq = Infinity;
    for (let i = 0; i < this.samples.length; i++) {
      const p = this.samples[i];
      const dx = p.x - position.x;
      const dz = p.z - position.z;
      const d = dx * dx + dz * dz;
      if (d < bestDistanceSq) {
        bestDistanceSq = d;
        best = i;
      }
    }
    return {
      t: best / this.samples.length,
      distance: Math.sqrt(bestDistanceSq),
      point: this.samples[best],
    };
  }

  private distanceToRouteXZ(x: number, z: number) {
    let best = Infinity;
    for (let i = 0; i < 200; i++) {
      const p = this.route.getPointAt(i / 200);
      best = Math.min(best, Math.hypot(p.x - x, p.z - z));
    }
    return best;
  }

  async loadExternalCity(onProgress?: (progress: number) => void) {
    const files = [
      'low-detail-building-a.glb',
      'low-detail-building-b.glb',
      'low-detail-building-c.glb',
      'low-detail-building-d.glb',
      'low-detail-building-e.glb',
      'low-detail-building-f.glb',
      'low-detail-building-g.glb',
      'low-detail-building-h.glb',
      'building-skyscraper-a.glb',
    ];
    const loader = new GLTFLoader();
    let loaded = 0;
    await Promise.all(
      files.map(async (file, index) => {
        try {
          const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/models/city/${file}`);
          this.placeExternalBuilding(gltf.scene, index, file.includes('skyscraper'));
        } catch (error) {
          console.warn(`City asset ${file} was not loaded`, error);
        } finally {
          loaded += 1;
          onProgress?.(loaded / files.length);
        }
      }),
    );
  }

  private placeExternalBuilding(model: THREE.Group, index: number, skyscraper: boolean) {
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const desiredWidth = skyscraper ? 25 : 16 + (index % 3) * 2;
    const scale = desiredWidth / Math.max(size.x, size.z, 0.01);
    model.position.y = -box.min.y;
    model.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    const wrapper = new THREE.Group();
    wrapper.add(model);
    wrapper.scale.setScalar(scale);

    let placed = false;
    for (let attempt = 0; attempt < 35 && !placed; attempt++) {
      const t = (index / filesSafeDenominator() + attempt * 0.013) % 1;
      const frame = this.getRouteFrame(t);
      const side = (index + attempt) % 2 === 0 ? 1 : -1;
      const offset = 23 + ((index * 7 + attempt * 3) % 13);
      const position = frame.position.clone().addScaledVector(frame.lateral, side * offset);
      const hx = desiredWidth * 0.48;
      const hz = desiredWidth * 0.42;
      if (Math.abs(position.x) > 555 || Math.abs(position.z) > 555) continue;
      const overlaps = this.colliders.some(
        (c) => Math.abs(position.x - c.x) < c.hx + hx + 3 && Math.abs(position.z - c.z) < c.hz + hz + 3,
      );
      if (overlaps) continue;
      wrapper.position.set(position.x, 0, position.z);
      wrapper.rotation.y = frame.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
      this.scene.add(wrapper);
      this.colliders.push({ x: position.x, z: position.z, hx, hz });
      placed = true;
    }
    if (!placed) console.warn('No free city parcel for an external building');
  }

  setSeason(season: Season) {
    const colors: Record<Season, string> = {
      spring: '#87a879',
      summer: '#6f9159',
      autumn: '#a47d45',
      winter: '#dce5e8',
    };
    const treeColors: Record<Season, string> = {
      spring: '#77a963',
      summer: '#426f3e',
      autumn: '#b66b32',
      winter: '#d9e2e3',
    };
    this.grassMaterial.color.set(colors[season]);
    (this.treeCrowns.material as THREE.MeshStandardMaterial).color.set(treeColors[season]);
    if (this.streetCrowns) {
      (this.streetCrowns.material as THREE.MeshStandardMaterial).color.set(treeColors[season]);
    }
  }

  setWeather(weather: Weather) {
    this.weather = weather;
    this.precipitation.visible = weather === 'rain' || weather === 'snow';
    const material = this.precipitation.material as THREE.PointsMaterial;
    material.size = weather === 'snow' ? 0.17 : 0.065;
    material.color.set(weather === 'snow' ? '#ffffff' : '#a9d8ed');
  }

  private resetDrop(index: number, initial: boolean, center?: THREE.Vector3) {
    const i = index * 3;
    this.precipitationPositions[i] = (center?.x ?? 0) + (Math.random() - 0.5) * 110;
    this.precipitationPositions[i + 1] = initial ? Math.random() * 55 : 45 + Math.random() * 12;
    this.precipitationPositions[i + 2] = (center?.z ?? 0) + (Math.random() - 0.5) * 110;
  }

  update(dt: number, environment: EnvironmentState, focus: THREE.Vector3) {
    const sunAngle = ((environment.time - 6) / 24) * Math.PI * 2;
    const elevation = Math.sin(sunAngle);
    const daylight = THREE.MathUtils.clamp(elevation * 1.5 + 0.15, 0, 1);
    this.sun.intensity = 0.05 + daylight * 2.5;
    this.sun.color.set(elevation < 0.2 ? '#ffbd83' : '#fff3d6');
    this.sun.position.copy(focus).add(new THREE.Vector3(Math.cos(sunAngle) * 130, Math.max(15, elevation * 170), 80));
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
    this.hemi.intensity = 0.42 + daylight * 0.9;

    const dayColor = new THREE.Color(
      environment.weather === 'clear' ? '#a8cadd' : environment.weather === 'cloudy' ? '#91a3ad' : '#657b8b',
    );
    const nightColor = new THREE.Color('#07111f');
    (this.scene.background as THREE.Color).copy(nightColor).lerp(dayColor, daylight);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.scene.background as THREE.Color);
      this.scene.fog.near = environment.weather === 'rain' ? 80 : environment.weather === 'snow' ? 65 : 180;
      this.scene.fog.far = environment.weather === 'clear' ? 850 : 520;
    }
    const lampsOn = daylight < 0.32;
    (this.lampBulbs.material as THREE.MeshStandardMaterial).emissiveIntensity = lampsOn ? 5 : 0;
    if (this.streetLights) this.streetLights.visible = lampsOn;

    if (this.precipitation.visible) {
      const snow = this.weather === 'snow';
      for (let i = 0; i < this.precipitationPositions.length / 3; i++) {
        const idx = i * 3;
        this.precipitationPositions[idx + 1] -= dt * (snow ? 3.2 : 22);
        this.precipitationPositions[idx] += dt * (snow ? 0.8 : 2.5);
        if (this.precipitationPositions[idx + 1] < 0) this.resetDrop(i, false, focus);
      }
      this.precipitation.geometry.attributes.position.needsUpdate = true;
    }
  }
}
