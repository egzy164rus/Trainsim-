import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { BusConfig } from './types';

export const BUSES: BusConfig[] = [
  {
    id: 'tg5280',
    name: 'ТГ-5280',
    subtitle: 'Городской · тиристорно-импульсный',
    color: '#168ca0',
    maxSpeed: 22.2,
    acceleration: 1.18,
    braking: 3.25,
    capacity: 82,
    unlockAt: 0,
  },
  {
    id: 'tg6210',
    name: 'ТГ-6210',
    subtitle: 'Большой · реостатно-контакторный',
    color: '#d76838',
    maxSpeed: 20.8,
    acceleration: 0.98,
    braking: 3.05,
    capacity: 105,
    unlockAt: 60,
  },
  {
    id: 'tg5298',
    name: 'ТГ-5298',
    subtitle: 'Сочленённый · асинхронный привод',
    color: '#4269a8',
    maxSpeed: 23.5,
    acceleration: 1.08,
    braking: 3.4,
    capacity: 135,
    unlockAt: 150,
  },
];

export interface DriveInput {
  throttle: number;
  brake: number;
  steer: number;
}

export interface BusEnvironment {
  wireDistance: number;
  offRoad: boolean;
  grip?: number;
}

export class Trolleybus {
  readonly root = new THREE.Group();
  readonly config: BusConfig;
  speed = 0;
  steer = 0;
  heading = 0;
  airPressure = 0.82;
  electricalOn = true;
  slip = 0;
  turnDemand = 0;
  parkingBrake = true;
  doorsOpen = false;
  doorAmount = 0;
  polesOn = true;
  dewired = false;
  powered = true;
  condition = 100;
  odometer = 0;
  private model?: THREE.Group;
  private steeringWheel?: THREE.Object3D;
  /** Положение руля управления (-1..1) — для синхронизации руля в салоне. */
  inputSteer = 0;
  /** Полный ход руля, радианы (135°). */
  static readonly WHEEL_LOCK = (135 * Math.PI) / 180;
  private polePivots: THREE.Group[] = [];
  private doors: { node: THREE.Object3D; position: THREE.Vector3 }[] = [];
  private headlights: THREE.SpotLight[] = [];
  private headlampMaterial?: THREE.MeshStandardMaterial;
  private brakeMaterial?: THREE.MeshStandardMaterial;
  private wiperPivots: THREE.Group[] = [];
  private interior?: THREE.Group;
  private passengerVisuals: THREE.Group[] = [];
  private wiperPhase = 0;
  private smoothed = 0;
  wipersOn = false;

  constructor(config: BusConfig) {
    this.config = config;
    this.root.name = 'Player trolleybus';
  }

  async load(onProgress?: (value: number) => void) {
    const loader = new GLTFLoader();
    try {
      const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/models/city-bus.glb`, (event) => {
        if (event.total) onProgress?.(event.loaded / event.total);
      });
      this.model = gltf.scene;
      this.model.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          object.receiveShadow = true;
          const material = object.material as THREE.MeshStandardMaterial;
          if (material?.name === 'lamp') {
            material.emissive = new THREE.Color('#fff2c0');
            material.emissiveIntensity = 0.25;
            this.headlampMaterial = material;
          }
          if (material?.name === 'tail') {
            material.emissive = new THREE.Color('#ff2418');
            material.emissiveIntensity = 0.4;
            this.brakeMaterial = material;
          }
        }
      });
      this.root.add(this.model);
      for (const name of ['Passenger door', 'Passenger door.001']) {
        const node = this.model.getObjectByName(name);
        if (node) this.doors.push({ node, position: node.position.clone() });
      }
      this.applyLivery();
      this.collectWheels();
    } catch (error) {
      console.warn('External bus model unavailable, using built-in fallback.', error);
      this.createFallbackModel();
    }
    this.createInterior();
    this.createWipers();
    this.createPoleBases();
    this.createLights();
    this.createShadow();
  }

  private applyLivery() {
    if (!this.model) return;
    this.model.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (material.name === 'blue') material.color.set(this.config.color);
        if (material.name === 'white') material.color.set('#eef1ed');
        if (material.name === 'glass') {
          material.transparent = true;
          material.opacity = 0.64;
          material.metalness = 0.25;
          material.roughness = 0.12;
        }
      }
    });
  }

  private createFallbackModel() {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(2.55, 2.35, 11.8),
      new THREE.MeshStandardMaterial({ color: this.config.color, metalness: 0.15, roughness: 0.5 }),
    );
    body.position.y = 1.75;
    group.add(body);
    const upper = new THREE.Mesh(
      new THREE.BoxGeometry(2.48, 0.85, 11.2),
      new THREE.MeshStandardMaterial({ color: '#eaf0ed', metalness: 0.1, roughness: 0.5 }),
    );
    upper.position.y = 2.75;
    group.add(upper);
    const glass = new THREE.MeshPhysicalMaterial({
      color: '#183b4b',
      transparent: true,
      opacity: 0.72,
      roughness: 0.1,
    });
    for (const side of [-1, 1]) {
      for (let z = -4.5; z <= 4.2; z += 1.45) {
        const windowMesh = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.72, 1.15), glass);
        windowMesh.position.set(side * 1.26, 2.55, z);
        group.add(windowMesh);
      }
    }
    for (const x of [-0.95, 0.95]) {
      for (const z of [-3.8, 3.8]) {
        const wheel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.48, 0.48, 0.3, 20),
          new THREE.MeshStandardMaterial({ color: '#17191a', roughness: 0.9 }),
        );
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, 0.52, z);
        group.add(wheel);
      }
    }
    this.model = group;
    this.root.add(group);
  }

  private createInterior() {
    const cabin = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: '#202a30', roughness: 0.72 });
    const plastic = new THREE.MeshStandardMaterial({ color: '#35444b', roughness: 0.62 });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.1, 4.2), dark);
    floor.position.set(0, 0.48, 3.3);
    cabin.add(floor);
    const dash = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.55, 0.48), plastic);
    dash.position.set(0, 1.52, 4.65);
    dash.rotation.x = -0.12;
    cabin.add(dash);
    const console = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.85, 0.62), dark);
    console.position.set(-0.77, 1.15, 4.25);
    cabin.add(console);

    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(-0.58, 1.67, 4.12);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.035, 10, 30), dark);
    wheelGroup.add(rim);
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.045, 0.04), dark);
    wheelGroup.add(spoke);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.62, 10), plastic);
    column.rotation.x = Math.PI / 2.7;
    column.position.set(-0.58, 1.38, 4.38);
    cabin.add(column);
    cabin.add(wheelGroup);
    this.steeringWheel = wheelGroup;

    const seatMaterial = new THREE.MeshStandardMaterial({ color: '#334c5b', roughness: 0.9 });
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.18, 0.7), seatMaterial);
    seat.position.set(-0.58, 0.9, 3.15);
    cabin.add(seat);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.9, 0.18), seatMaterial);
    seatBack.position.set(-0.58, 1.35, 2.82);
    seatBack.rotation.x = -0.12;
    cabin.add(seatBack);

    const displayCanvas = document.createElement('canvas');
    displayCanvas.width = 512;
    displayCanvas.height = 160;
    const ctx = displayCanvas.getContext('2d')!;
    ctx.fillStyle = '#071a20';
    ctx.fillRect(0, 0, 512, 160);
    ctx.fillStyle = '#69e6df';
    ctx.font = 'bold 48px monospace';
    ctx.fillText('Т1  ЦЕНТРАЛЬНАЯ', 24, 62);
    ctx.font = '28px monospace';
    ctx.fillText('БОРТОВАЯ СИСТЕМА  •  600 В', 24, 115);
    const displayTexture = new THREE.CanvasTexture(displayCanvas);
    displayTexture.colorSpace = THREE.SRGBColorSpace;
    const display = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 0.32),
      new THREE.MeshBasicMaterial({ map: displayTexture }),
    );
    display.position.set(0.15, 1.66, 4.395);
    display.rotation.x = -0.12;
    display.rotation.y = Math.PI;
    cabin.add(display);
    this.createSaloon(cabin);
    this.interior = cabin;
    this.root.add(cabin);
  }

  private createSaloon(cabin: THREE.Group) {
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 0.08, 9.1),
      new THREE.MeshStandardMaterial({ color: '#30393a', roughness: 0.95 }),
    );
    floor.position.set(0, 0.5, -0.75);
    cabin.add(floor);
    const seatMaterial = new THREE.MeshStandardMaterial({ color: '#356176', roughness: 0.9 });
    const metal = new THREE.MeshStandardMaterial({ color: '#a5b1b1', metalness: 0.75, roughness: 0.35 });
    const bodyGeometry = new THREE.CapsuleGeometry(0.15, 0.42, 3, 6);
    const headGeometry = new THREE.SphereGeometry(0.13, 8, 6);
    const bodyMaterials = ['#547286', '#85544d', '#6d704c', '#6b587c'].map(
      (color) => new THREE.MeshStandardMaterial({ color, roughness: 1 }),
    );
    const skin = new THREE.MeshStandardMaterial({ color: '#d2a17d', roughness: 1 });

    for (const x of [-1.01, 1.01]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 8.6, 8), metal);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(x, 2.05, -0.8);
      cabin.add(rail);
    }
    for (let row = 0; row < 5; row++) {
      const z = 2.15 - row * 1.65;
      for (const x of [-0.78, 0.78]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.14, 0.52), seatMaterial);
        seat.position.set(x, 0.88, z);
        cabin.add(seat);
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.58, 0.12), seatMaterial);
        back.position.set(x, 1.17, z - 0.23);
        cabin.add(back);
        if (this.passengerVisuals.length < 24) {
          const passenger = new THREE.Group();
          const body = new THREE.Mesh(bodyGeometry, bodyMaterials[this.passengerVisuals.length % 4]);
          body.position.set(x, 1.34, z);
          const head = new THREE.Mesh(headGeometry, skin);
          head.position.set(x, 1.72, z + 0.02);
          passenger.add(body, head);
          passenger.visible = false;
          cabin.add(passenger);
          this.passengerVisuals.push(passenger);
        }
      }
    }
  }

  private wheels: THREE.Object3D[] = [];

  private collectWheels() {
    this.model?.traverse((object) => {
      if (/wheel_tire|wheel_rim/i.test(object.name)) this.wheels.push(object);
    });
  }

  setPassengerVisualCount(count: number) {
    const visible = Math.min(this.passengerVisuals.length, Math.ceil(count / 4));
    this.passengerVisuals.forEach((passenger, index) => {
      passenger.visible = index < visible;
    });
  }

  private createWipers() {
    const material = new THREE.MeshStandardMaterial({ color: '#151a1c', metalness: 0.65, roughness: 0.4 });
    for (const x of [-0.56, 0.56]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 1.42, 5.48);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.72, 0.035), material);
      arm.position.y = 0.34;
      pivot.add(arm);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.56, 0.045), material);
      blade.position.y = 0.67;
      pivot.add(blade);
      this.root.add(pivot);
      this.wiperPivots.push(pivot);
    }
  }

  private createPoleBases() {
    for (const x of [-0.67, 0.67]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 3.05, -3.55);
      pivot.rotation.x = -0.72;
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.045, 4.15, 8),
        new THREE.MeshStandardMaterial({ color: '#313a3c', metalness: 0.8, roughness: 0.32 }),
      );
      pole.position.y = 2.075;
      pivot.add(pole);
      const shoe = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.09, 0.28),
        new THREE.MeshStandardMaterial({ color: '#17191a', metalness: 0.4, roughness: 0.6 }),
      );
      shoe.position.y = 4.15;
      pivot.add(shoe);
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.2, 0.24, 12),
        new THREE.MeshStandardMaterial({ color: '#4e5a5d', metalness: 0.7 }),
      );
      base.position.set(x, 3.08, -3.55);
      this.root.add(base, pivot);
      this.polePivots.push(pivot);
    }
  }

  private createLights() {
    for (const x of [-0.78, 0.78]) {
      const light = new THREE.SpotLight('#fff2cf', 0, 85, 0.48, 0.6, 1.4);
      light.position.set(x, 1.0, 5.65);
      light.target.position.set(x, 0.2, 35);
      this.root.add(light, light.target);
      this.headlights.push(light);
    }
  }

  private createShadow() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(64, 128, 15, 64, 128, 80);
    gradient.addColorStop(0, 'rgba(0,0,0,.48)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 256);
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.1, 13.5),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(canvas),
        transparent: true,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.035;
    this.root.add(shadow);
  }

  reset(position: THREE.Vector3, heading: number, lateral: THREE.Vector3) {
    this.root.position.copy(position).addScaledVector(lateral, 2.7);
    this.root.position.y = 0;
    this.heading = heading;
    this.root.rotation.set(0, heading, 0);
    this.speed = 0;
    this.steer = 0;
    this.airPressure = 0.82;
    this.electricalOn = true;
    this.parkingBrake = true;
    this.doorsOpen = false;
    this.doorAmount = 0;
    this.polesOn = true;
    this.dewired = false;
    this.powered = true;
    this.condition = 100;
    this.wipersOn = false;
    this.wiperPhase = 0;
  }

  toggleDoors() {
    if (Math.abs(this.speed) > 0.25) return 'Остановите троллейбус перед открытием дверей';
    this.doorsOpen = !this.doorsOpen;
    return this.doorsOpen ? 'Двери открыты' : 'Двери закрыты';
  }

  togglePower() {
    this.electricalOn = !this.electricalOn;
    return this.electricalOn ? 'Бортовая сеть включена' : 'Бортовая сеть отключена';
  }

  toggleParkingBrake() {
    this.parkingBrake = !this.parkingBrake;
    return this.parkingBrake ? 'Стояночный тормоз включён' : 'Стояночный тормоз отпущен';
  }

  installPoles() {
    if (Math.abs(this.speed) > 0.15) return 'Для установки штанг нужна полная остановка';
    if (!this.polesOn || !this.dewired) return 'Штанги уже установлены на провода';
    this.dewired = false;
    this.polesOn = true;
    return 'Штанги установлены. Питание восстановлено';
  }

  setHeadlights(on: boolean) {
    this.headlights.forEach((light) => (light.intensity = on ? 110 : 0));
    if (this.headlampMaterial) this.headlampMaterial.emissiveIntensity = on ? 3 : 0.25;
  }

  update(dt: number, input: DriveInput, environment: BusEnvironment) {
    // Руль управления: положение руля в салоне доводится до цели без «залипания».
    const wheelTarget = THREE.MathUtils.clamp(input.steer, -1, 1);
    const wheelDelta = wheelTarget - this.inputSteer;
    const wheelStep = Math.sign(wheelDelta) * Math.min(Math.abs(wheelDelta), dt * 3.6);
    this.inputSteer = THREE.MathUtils.clamp(this.inputSteer + wheelStep, -1, 1);
    const steerLimit = 0.42 * (1 - Math.min(Math.abs(this.speed) / 30, 0.45));
    const targetSteer = this.inputSteer * steerLimit;
    const steerRate = Math.abs(this.inputSteer) < 0.02 ? 6.5 : 3.4;
    this.steer = THREE.MathUtils.damp(this.steer, targetSteer, steerRate, dt);
    this.smoothed = THREE.MathUtils.damp(this.smoothed, input.throttle, 2.8, dt);

    this.powered =
      this.electricalOn && this.polesOn && !this.dewired && environment.wireDistance < 8.7;
    if (this.electricalOn && this.airPressure < 0.84) {
      this.airPressure = Math.min(0.84, this.airPressure + dt * 0.035);
    }
    this.airPressure = Math.max(0.12, this.airPressure - input.brake * dt * 0.018);

    const driveEnabled =
      this.powered && !this.parkingBrake && !this.doorsOpen && this.airPressure > 0.32;
    const throttle = driveEnabled ? this.smoothed : 0;
    const speedRatio = Math.min(Math.abs(this.speed) / this.config.maxSpeed, 1);
    let acceleration = throttle * this.config.acceleration * (1 - speedRatio * 0.78);
    // Сцепление: дождь/снег/лёд уменьшают тормозной путь и уводят машину в занос
    const grip = THREE.MathUtils.clamp(environment.grip ?? 1, 0.35, 1);
    const brakePower = this.config.braking * (this.airPressure > 0.25 ? 1 : 0.35) * (0.42 + grip * 0.58);
    const braking = input.brake * brakePower;
    acceleration -= braking;

    if (this.speed > 0.03) {
      acceleration -= 0.11 + 0.012 * this.speed + 0.0022 * this.speed * this.speed;
      if (throttle < 0.03) acceleration -= 0.16;
    } else {
      acceleration -= Math.min(this.speed * 2.5, 0.25);
    }
    if (environment.offRoad && this.speed > 6) acceleration -= 0.75;
    if (grip < 0.95) acceleration += Math.abs(this.speed) * (1 - grip) * 0.25;
    if (this.parkingBrake) acceleration -= this.speed > 0 ? 3.5 : acceleration;

    const oldSpeed = this.speed;
    this.speed = Math.max(0, this.speed + acceleration * dt);
    if (this.speed < 0.015 && throttle === 0) this.speed = 0;
    if (this.speed > 0.05) {
      const yaw = (this.speed / 6.7) * Math.tan(this.steer);
      this.heading -= yaw * dt;
      // на скользкой дороге машину слегка сносит наружу поворота
      if (grip < 0.85) {
        this.slip = THREE.MathUtils.damp(this.slip, yaw * (1 - grip) * 1.6, 3, dt);
      } else {
        this.slip = THREE.MathUtils.damp(this.slip, 0, 4, dt);
      }
      this.turnDemand = THREE.MathUtils.damp(this.turnDemand, Math.abs(yaw) * 1.4, 6, dt);
    } else {
      this.slip = THREE.MathUtils.damp(this.slip, 0, 5, dt);
      this.turnDemand = THREE.MathUtils.damp(this.turnDemand, 0, 6, dt);
    }
    const forward = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const side = new THREE.Vector3(Math.cos(this.heading), 0, -Math.sin(this.heading));
    this.root.position.addScaledVector(forward, this.speed * dt);
    this.root.position.addScaledVector(side, -this.slip * this.speed * dt * 0.35);
    this.root.rotation.y = this.heading;
    this.odometer += this.speed * dt;

    if (environment.wireDistance > 11.5 && Math.abs(this.speed) > 1 && !this.dewired) {
      this.dewired = true;
    }

    this.doorAmount = THREE.MathUtils.damp(
      this.doorAmount,
      this.doorsOpen ? 1 : 0,
      5,
      dt,
    );
    this.doors.forEach(({ node, position }, index) => {
      node.position.x = position.x + this.doorAmount * 0.18;
      node.position.z = position.z - this.doorAmount * (index === 0 ? 0.62 : 0.58);
    });
    this.polePivots.forEach((pivot) => {
      const target = this.dewired ? -1.14 : this.polesOn ? -0.72 : -1.03;
      pivot.rotation.x = THREE.MathUtils.damp(pivot.rotation.x, target, 2.7, dt);
    });
    if (this.wheels.length) {
      const spin = (this.speed * dt) / 0.48;
      this.wheels.forEach((wheel) => {
        wheel.rotation.x -= spin;
      });
    }
    if (this.steeringWheel) {
      // 1:1 с рулём управления: ±135°, знак — «право = по часовой»
      const target = -this.inputSteer * Trolleybus.WHEEL_LOCK;
      this.steeringWheel.rotation.z = target;
    }
    this.wiperPhase += dt * (this.wipersOn ? 4.5 : 0);
    this.wiperPivots.forEach((pivot, index) => {
      const target = this.wipersOn ? Math.sin(this.wiperPhase + index * 0.25) * 0.62 : 0;
      pivot.rotation.z = THREE.MathUtils.damp(pivot.rotation.z, target, this.wipersOn ? 14 : 5, dt);
    });
    if (this.brakeMaterial) {
      this.brakeMaterial.emissiveIntensity = input.brake > 0.05 || this.parkingBrake ? 3.8 : 0.45;
    }

    return {
      acceleration: (this.speed - oldSpeed) / Math.max(dt, 0.001),
      powered: this.powered,
      distance: this.speed * dt,
    };
  }

  getForward() {
    return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  getDoorPosition() {
    return this.root.localToWorld(new THREE.Vector3(1.5, 0.15, 4.55));
  }

  setCabMode(active: boolean) {
    if (this.model) this.model.visible = !active;
    if (this.interior) this.interior.visible = true;
  }

  getCabinPose() {
    const position = this.root.localToWorld(new THREE.Vector3(-0.52, 2.22, 3.15));
    const target = this.root.localToWorld(new THREE.Vector3(-0.45, 1.72, 40));
    return { position, target };
  }
}
