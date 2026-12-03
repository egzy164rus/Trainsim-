import * as THREE from 'three';
import { AudioEngine } from './audio';
import { BUSES, Trolleybus, type DriveInput } from './bus';
import { PassengerSystem } from './passengers';
import { TrafficSystem } from './traffic';
import { UI } from './ui';
import { World } from './world';
import type {
  BusConfig,
  CareerSave,
  EnvironmentState,
  GameSettings,
  GameState,
  HudData,
} from './types';

const SAVE_KEY = 'get-driver-career-v1';
const SETTINGS_KEY = 'get-driver-settings-v1';
const ENV_KEY = 'get-driver-environment-v1';
const SHIFT_KEY = 'get-driver-shift-v1';

export interface FareRecord {
  stop: string;
  leg: 'outbound' | 'inbound' | 'depot';
  passengers: number;
  alighting: number;
  fare: number;
}

interface ShiftState {
  passengers: number;
  served: number;
  money: number;
  comfort: number;
  distance: number;
  fares: FareRecord[];
  nextStop: number;
  harshCooldown: number;
  collisionCooldown: number;
  hintCooldown: number;
  speedingTime: number;
  leg: 'outbound' | 'inbound' | 'depot';
  depotArmed: boolean;
  brakeHold: number;
  planStartedAt: number;
  scheduleScore: number;
  onTimeStops: number;
  lateStops: number;
  earlyStops: number;
  stopRequests: number;
  answeredRequests: number;
}

interface BoardingState {
  stopId: number;
  elapsed: number;
  duration: number;
  alighting: number;
  boarding: number;
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? { ...fallback, ...JSON.parse(value) } : fallback;
  } catch {
    return fallback;
  }
}

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(62, 1, 0.08, 1400);
  private readonly clock = new THREE.Clock();
  private readonly ui: UI;
  private readonly audio = new AudioEngine();
  private readonly keys = new Set<string>();
  private world!: World;
  private bus!: Trolleybus;
  private traffic!: TrafficSystem;
  private passengers!: PassengerSystem;
  private state: GameState = 'loading';
  private settings: GameSettings = readJSON(SETTINGS_KEY, {
    quality: 'medium',
    volume: 0.65,
    sensitivity: 1,
    leftHanded: false,
    controlsMode: 'wheel',
    autoQuality: true,
    cameraShake: true,
  });
  private environment: EnvironmentState = readJSON(ENV_KEY, {
    season: 'summer',
    weather: 'clear',
    time: 8,
  });
  private career: CareerSave = readJSON(SAVE_KEY, {
    money: 0,
    totalPassengers: 0,
    shifts: 0,
    reputation: 50,
    selectedBus: 'tg5280',
    odometer: 0,
  });
  private shift: ShiftState = this.newShift();
  private boarding?: BoardingState;
  private cameraMode = 0;
  private headlights = false;
  private tutorialVisible = false;
  private hudTimer = 0;
  private saveTimer = 0;
  private menuTime = 0;
  private wakeLock?: { release: () => Promise<void> };
  private lastPowered = true;
  private wasDewired = false;
  private accumulator = 0;
  private readonly fixedStep = 1 / 60;

  constructor(root: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(innerWidth, innerHeight);
    this.ui = new UI(root);
    root.querySelector('#viewport')!.appendChild(this.renderer.domElement);
    this.bindUI();
    this.bindInput();
    this.ui.setSettings(this.settings);
    this.ui.setCareer(this.career);
    this.audio.setVolume(this.settings.volume);
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
  }

  async init() {
    this.setState('loading');
    this.ui.setLoading(0.08, 'Строим город и контактную сеть…');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    this.world = new World();
    this.world.setSeason(this.environment.season);
    this.world.setWeather(this.environment.weather);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.applyQuality();
    this.ui.setMinimapRoute(
      Array.from({ length: 181 }, (_, i) => this.world.route.getPointAt((i % 180) / 180)),
      this.world.stops,
    );
    this.passengers = new PassengerSystem(this.world);
    await this.world.loadExternalCity((progress) =>
      this.ui.setLoading(0.12 + progress * 0.15, 'Расставляем здания из открытого city kit…'),
    );
    this.traffic = new TrafficSystem(this.world);
    const config = this.getSelectedConfig();
    this.bus = new Trolleybus(config);
    this.ui.setLoading(0.28, 'Загружаем троллейбус из открытой библиотеки…');
    await Promise.all([
      this.bus.load((progress) => this.ui.setLoading(0.28 + progress * 0.48, 'Загружаем модель и материалы…')),
      this.traffic.load(),
    ]);
    this.world.scene.add(this.bus.root);
    this.traffic.spawn();
    this.resetBus();
    this.ui.setLoading(0.9, 'Настраиваем пассажиров, трафик и PWA…');
    this.ui.setBus(config);
    this.ui.setCareer(this.career);
    this.savedShift = readJSON<typeof this.savedShift>(SHIFT_KEY, undefined) as typeof this.savedShift;
    if (this.savedShift && this.savedShift.served > 0) {
      this.ui.toast(`Есть незавершённая смена: ${this.savedShift.served} остановок`, true);
    }
    this.ui.setHasSavedShift(this.hasSavedShift());
    this.setHeadlights(this.environment.time < 7 || this.environment.time > 20);
    await new Promise((resolve) => setTimeout(resolve, 350));
    this.ui.setLoading(1, 'Депо готово');
    this.setState('menu');
    this.renderer.setAnimationLoop(() => this.animate());
  }

  private bindUI() {
    this.ui.onAction = (action) => void this.handleAction(action);
    this.ui.onSettingsInput = (partial) => {
      this.settings = { ...this.settings, ...partial };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      this.ui.setSettings(this.settings);
      this.audio.setVolume(this.settings.volume);
      if (partial.quality) {
        this.applyQuality();
        this.autoQualityApplied = true;
      }
      if (partial.autoQuality) this.autoQualityApplied = false;
    };
    this.ui.onEnvironmentInput = (partial) => {
      this.environment = { ...this.environment, ...partial };
      localStorage.setItem(ENV_KEY, JSON.stringify(this.environment));
      this.world?.setSeason(this.environment.season);
      this.world?.setWeather(this.environment.weather);
    };
  }

  private bindInput() {
    window.addEventListener('keydown', (event) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((event.target as HTMLElement)?.tagName)) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
      if (!event.repeat) {
        if (event.code === 'Enter' && (this.state === 'menu' || this.state === 'summary')) this.startShift();
        if (event.code === 'Escape') {
          if (this.state === 'playing') this.pause();
          else if (this.state === 'paused') this.resume();
        }
        if (this.state === 'playing') {
          if (event.code === 'KeyE') this.performBusAction('doors');
          if (event.code === 'KeyP') this.performBusAction('parking');
          if (event.code === 'KeyL') this.performBusAction('lights');
          if (event.code === 'KeyC') this.performBusAction('camera');
          if (event.code === 'KeyH') this.performBusAction('horn');
          if (event.code === 'KeyQ') this.performBusAction('poles');
          if (event.code === 'KeyK') this.performBusAction('power');
        }
      }
      this.keys.add(event.code);
    });
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('contextmenu', (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest('.game-shell')) event.preventDefault();
    });
    document.addEventListener('gesturestart', (event: Event) => event.preventDefault());
  }

  private shiftTimer = 0;
  private savedShift?: { leg: ShiftState['leg']; served: number; nextStop: number; passengers: number; money: number; comfort: number; distance: number; routeT: number; fares: FareRecord[] };

  private saveShiftProgress() {
    if (this.state !== 'playing' || this.shift.served === 0) return;
    const routeT = this.world.nearestRoute(this.bus.root.position).t;
    const snapshot = {
      leg: this.shift.leg,
      served: this.shift.served,
      nextStop: this.shift.nextStop,
      passengers: this.shift.passengers,
      money: this.shift.money,
      comfort: this.shift.comfort,
      distance: this.shift.distance,
      routeT,
      fares: this.shift.fares,
    };
    this.savedShift = snapshot;
    localStorage.setItem(SHIFT_KEY, JSON.stringify(snapshot));
  }

  private clearShiftProgress() {
    this.savedShift = undefined;
    localStorage.removeItem(SHIFT_KEY);
  }

  hasSavedShift() {
    return Boolean(this.savedShift && this.savedShift.served > 0);
  }

  private resumeSavedShift(snapshot?: NonNullable<Game['savedShift']>) {
    const saved = snapshot ?? this.savedShift;
    if (!saved) return false;
    const frame = this.world.getRouteFrame(saved.routeT);
    this.bus.reset(frame.position, frame.heading, frame.lateral);
    this.bus.setPassengerVisualCount(saved.passengers);
    this.cameraMode = 0;
    this.lastPowered = true;
    this.wasDewired = false;
    this.ui.updateWheel(0);
    this.shift = {
      ...this.newShift(),
      planStartedAt: this.environment.time - 0.05 * saved.served,
      leg: saved.leg,
      served: saved.served,
      nextStop: saved.nextStop,
      passengers: saved.passengers,
      money: saved.money,
      comfort: saved.comfort,
      distance: saved.distance,
      fares: saved.fares,
    };
    this.boarding = undefined;
    this.traffic.reset();
    return true;
  }

  private async handleAction(action: string) {
    if (action.startsWith('selectBus:')) {
      await this.selectBus(action.split(':')[1]);
      return;
    }
    switch (action) {
      case 'start':
      case 'continue':
        this.startShift();
        break;
      case 'loadShift':
        this.startShift(true);
        break;
      case 'pause':
        this.pause();
        break;
      case 'resume':
        this.resume();
        break;
      case 'finish':
        this.finishShift();
        break;
      case 'menu':
        this.setState('menu');
        this.resetBus();
        break;
      case 'settings':
        this.ui.openSettings(this.settings);
        break;
      case 'garage':
        this.ui.openGarage(this.career);
        break;
      case 'help':
        this.ui.openHelp();
        break;
      case 'close-modal':
        this.ui.closeModal();
        break;
      case 'dismissTutorial':
        this.tutorialVisible = false;
        this.ui.setTutorialVisible(false);
        break;
      case 'install':
        await this.ui.install();
        break;
      default:
        if (this.state === 'playing') this.performBusAction(action);
    }
  }

  private performBusAction(action: string) {
    let message = '';
    switch (action) {
      case 'doors':
        message = this.bus.toggleDoors();
        break;
      case 'parking':
        message = this.bus.toggleParkingBrake();
        break;
      case 'power':
        message = this.bus.togglePower();
        break;
      case 'poles': {
        const nearest = this.world.nearestRoute(this.bus.root.position);
        if (nearest.distance > 8) message = 'Здесь нет контактной сети над троллейбусом';
        else message = this.bus.installPoles();
        break;
      }
      case 'lights':
        this.setHeadlights(!this.headlights);
        message = this.headlights ? 'Ближний свет включён' : 'Свет выключен';
        break;
      case 'camera':
        this.cameraMode = (this.cameraMode + 1) % 4;
        message = ['Камера: следование', 'Камера: кабина водителя', 'Камера: панорамная', 'Камера: бампер'][this.cameraMode];
        break;
      case 'horn':
        this.audio.horn();
        break;
      case 'wipers':
        this.bus.wipersOn = !this.bus.wipersOn;
        this.ui.setWipersActive(this.bus.wipersOn);
        message = this.bus.wipersOn ? 'Стеклоочистители включены' : 'Стеклоочистители выключены';
        break;
    }
    if (message) this.ui.toast(message, action === 'poles');
    this.audio.beep(action === 'doors' ? 420 : 560);
  }

  private async selectBus(id: string) {
    const config = BUSES.find((bus) => bus.id === id);
    if (!config || this.career.totalPassengers < config.unlockAt) return;
    this.ui.closeModal();
    this.ui.toast(`Готовим ${config.name}…`);
    const nextBus = new Trolleybus(config);
    await nextBus.load();
    this.world.scene.remove(this.bus.root);
    this.bus = nextBus;
    this.world.scene.add(this.bus.root);
    this.career.selectedBus = id;
    this.saveCareer();
    this.resetBus();
    this.ui.setBus(config);
    this.setHeadlights(this.headlights);
    this.ui.toast(`${config.name} готов к выезду`);
  }

  private startShift(resume = false) {
    this.audio.init();
    const snapshot = resume ? (this.savedShift ?? readJSON<typeof this.savedShift>(SHIFT_KEY, undefined)) : undefined;
    const resumed = snapshot ? Boolean(this.resumeSavedShift(snapshot)) : false;
    if (!resumed) this.resetShift();
    resume = resumed;
    // синхронизируем визуальные пассажиры
    this.bus.setPassengerVisualCount(this.shift.passengers);
    this.setState('playing');
    this.tutorialVisible = this.career.shifts === 0;
    this.ui.setTutorialVisible(this.tutorialVisible);
    this.ui.toast(
      resume ? `Продолжаем смену: ${this.shift.served} из ${this.world.stops.length * 2 - 1} остановок` : 'Маршрут Т1. Счастливого пути!',
    );
    void this.requestWakeLock();
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    orientation.lock?.('landscape').catch(() => undefined);
  }

  private pause() {
    this.saveShiftProgress();
    if (this.state !== 'playing') return;
    this.setState('paused');
    this.ui.openPause(this.environment);
    this.audio.suspend();
    this.saveCareer();
  }

  private resume() {
    if (this.state !== 'paused') return;
    this.audio.init();
    this.setState('playing');
    this.clock.getDelta();
  }

  private finishShift() {
    const completedShift = { ...this.shift };
    const routeComplete = completedShift.leg === 'depot' || completedShift.leg === 'inbound';
    this.career.money += this.shift.money;
    this.career.totalPassengers += this.shift.passengers;
    this.career.shifts += 1;
    this.career.odometer += this.shift.distance;
    this.career.reputation = THREE.MathUtils.clamp(
      this.career.reputation * 0.72 + this.shift.comfort * 0.28,
      0,
      100,
    );
    this.saveCareer();
    this.clearShiftProgress();
    this.ui.setHasSavedShift(false);
    this.ui.setCareer(this.career);
    this.ui.showSummary({
      passengers: completedShift.passengers,
      served: completedShift.served,
      money: completedShift.money,
      comfort: completedShift.comfort,
      distance: completedShift.distance / 1000,
      reputation: this.career.reputation,
      fares: completedShift.fares,
      routeComplete,
      returnToDepot: completedShift.leg === 'depot',
      condition: this.bus?.condition ?? 100,
    });
    this.setState('summary');
    void this.wakeLock?.release();
  }

  private newShift(): ShiftState {
    return {
      passengers: 0,
      served: 0,
      money: 0,
      comfort: 100,
      distance: 0,
      fares: [],
      nextStop: 0,
      harshCooldown: 0,
      collisionCooldown: 0,
      hintCooldown: 0,
      speedingTime: 0,
      leg: 'outbound',
      depotArmed: false,
      brakeHold: 0,
      planStartedAt: this.environment.time,
      scheduleScore: 100,
      onTimeStops: 0,
      lateStops: 0,
      earlyStops: 0,
      stopRequests: 0,
      answeredRequests: 0,
    };
  }

  private resetShift(resetBus = true) {
    this.shift = this.newShift();
    this.boarding = undefined;
    this.clearShiftProgress();
    if (resetBus) this.resetBus();
    this.traffic.reset();
    this.environment.time = 8;
    this.cameraMode = 0;
    this.lastPowered = true;
    this.wasDewired = false;
    this.ui.updateWheel(0);
    this.ui.setWipersActive(false);
  }

  private resetBus() {
    const frame = this.world.getRouteFrame(0);
    this.bus.reset(frame.position, frame.heading, frame.lateral);
    this.bus.setPassengerVisualCount(0);
    const cameraTarget = this.bus.root.position.clone();
    this.camera.position.copy(cameraTarget).add(new THREE.Vector3(14, 8, -14));
    this.camera.lookAt(cameraTarget);
  }

  private setState(state: GameState) {
    this.state = state;
    this.ui.setState(state);
  }

  private getSelectedConfig() {
    return BUSES.find((bus) => bus.id === this.career.selectedBus) || BUSES[0];
  }

  private saveCareer() {
    localStorage.setItem(SAVE_KEY, JSON.stringify(this.career));
  }

  private applyQuality() {
    const ratio =
      this.settings.quality === 'high'
        ? Math.min(devicePixelRatio, 2)
        : this.settings.quality === 'medium'
          ? Math.min(devicePixelRatio, 1.5)
          : 1;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = this.settings.quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (this.world) {
      this.world.sun.castShadow = this.settings.quality === 'high';
      this.world.sun.shadow.mapSize.set(2048, 2048);
      this.world.sun.shadow.camera.left = -90;
      this.world.sun.shadow.camera.right = 90;
      this.world.sun.shadow.camera.top = 90;
      this.world.sun.shadow.camera.bottom = -90;
      this.world.sun.shadow.camera.far = 450;
      this.world.sun.shadow.bias = -0.00025;
    }
  }

  private setHeadlights(on: boolean) {
    this.headlights = on;
    this.bus.setHeadlights(on);
    this.ui.setLightsActive(on);
  }

  private readInput(): DriveInput {
    let throttle = Math.max(this.ui.input.throttle, this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);
    let brake = Math.max(this.ui.input.brake, this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.keys.has('Space') ? 1 : 0);
    let steer =
      this.ui.input.steer +
      ((this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? -1 : 0) +
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0));
    const gamepads = navigator.getGamepads?.();
    const gamepad = gamepads?.[0] ?? gamepads?.find((pad) => pad?.connected);
    if (gamepad && !gamepad.id.includes('__hidden')) {
      steer = Math.abs(gamepad.axes[0]) > 0.08 ? gamepad.axes[0] : steer;
      throttle = Math.max(throttle, gamepad.buttons[7]?.value || 0);
      brake = Math.max(brake, gamepad.buttons[6]?.value || 0);
    }
    return {
      throttle,
      brake,
      steer: THREE.MathUtils.clamp(steer * this.settings.sensitivity, -1, 1),
    };
  }

  private updatePlaying(dt: number) {
    const input = this.readInput();
    const previousPosition = this.bus.root.position.clone();
    const nearestBefore = this.world.nearestRoute(this.bus.root.position);
    const result = this.bus.update(dt, input, {
      wireDistance: nearestBefore.distance,
      offRoad: nearestBefore.distance > 7.5,
      grip: this.weatherGrip(),
    });
    this.shift.distance += result.distance;
    this.shift.harshCooldown -= dt;
    this.shift.collisionCooldown -= dt;
    this.shift.hintCooldown -= dt;

    let collided = this.traffic.update(dt, this.bus, nearestBefore.t);
    const p = this.bus.root.position;
    if (Math.abs(p.x) > 590 || Math.abs(p.z) > 590) collided = true;
    for (const collider of this.world.colliders) {
      if (
        Math.abs(p.x - collider.x) < collider.hx + 1.3 &&
        Math.abs(p.z - collider.z) < collider.hz + 1.3
      ) {
        collided = true;
        break;
      }
    }
    if (collided) {
      this.bus.root.position.copy(previousPosition);
      this.bus.speed *= -0.08;
      if (this.shift.collisionCooldown <= 0) {
        this.bus.condition = Math.max(0, this.bus.condition - 6);
        this.shift.comfort = Math.max(0, this.shift.comfort - 7);
        this.ui.toast('Столкновение! Проверьте состояние машины', true);
        this.audio.beep(120, 0.3, 0.08);
        this.shift.collisionCooldown = 2;
      }
    }

    const nearest = this.world.nearestRoute(this.bus.root.position);
    this.ui.updateWheel(input.steer);
    if (!result.powered && this.lastPowered) {
      this.ui.toast(this.bus.dewired ? 'Штанги соскочили! Остановитесь и нажмите Q' : 'Нет питания: вернитесь под контактную сеть', true);
    }
    this.lastPowered = result.powered;
    if (this.bus.dewired && !this.wasDewired) this.audio.beep(140, 0.35, 0.07);
    this.wasDewired = this.bus.dewired;

    const deceleration = -result.acceleration;
    if (deceleration > 3.8 && this.bus.speed > 3 && this.shift.harshCooldown <= 0) {
      this.shift.comfort = Math.max(0, this.shift.comfort - Math.min(4, deceleration - 2.5));
      this.ui.toast('Резкое торможение — пассажирам некомфортно', true);
      this.shift.harshCooldown = 3;
    }
    if (this.bus.speed * 3.6 > 60) {
      this.shift.speedingTime += dt;
      if (this.shift.speedingTime > 7) {
        this.shift.comfort = Math.max(0, this.shift.comfort - 2);
        this.ui.toast('Превышение скорости на маршруте', true);
        this.shift.speedingTime = 0;
      }
    } else {
      this.shift.speedingTime = Math.max(0, this.shift.speedingTime - dt);
    }

    if (input.throttle > 0.2 && this.bus.speed < 0.05 && this.shift.hintCooldown <= 0) {
      let hint = '';
      if (this.bus.parkingBrake) hint = 'Отпустите стояночный тормоз';
      else if (this.bus.doorsOpen) hint = 'Движение заблокировано: закройте двери';
      else if (this.bus.airPressure <= 0.32) hint = 'Недостаточное давление в пневмосистеме';
      else if (!this.bus.powered) hint = 'Нет питания 600 В — проверьте штанги и контактную сеть';
      if (hint) {
        this.ui.toast(hint, true);
        this.shift.hintCooldown = 4;
      }
    }
    if (input.throttle > 0.1 && this.tutorialVisible) {
      this.tutorialVisible = false;
      this.ui.setTutorialVisible(false);
    }

    this.updateStops(dt, nearest.t);
    this.passengers.update(dt);
    this.environment.time = (this.environment.time + dt / 600) % 24;
    this.world.update(dt, this.environment, this.bus.root.position);
    this.updateCamera(dt);
    this.audio.update(
      this.bus.speed,
      input.throttle,
      input.brake,
      this.bus.powered,
      this.bus.airPressure,
      this.environment.weather === 'rain' || this.environment.weather === 'snow',
      this.bus.slip,
    );

    this.shiftTimer += dt;
    if (this.shiftTimer > 10) {
      this.shiftTimer = 0;
      this.saveShiftProgress();
    }

    this.monitorQuality(dt);

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.updateHud(nearest.t);
      const nextStop = this.world.stops[this.shift.nextStop];
      this.ui.drawMinimap(
        this.bus.root.position,
        this.bus.heading,
        this.shift.leg === 'depot' ? undefined : (nextStop.t + (this.shift.leg === 'inbound' ? this.world.reverseOffset : 0)) % 1,
        this.shift.leg === 'outbound' ? null : { x: this.world.depotPosition.x, z: this.world.depotPosition.z },
      );
      this.hudTimer = 0.1;
    }
    this.saveTimer += dt;
    if (this.saveTimer > 20) {
      this.saveCareer();
      this.saveTimer = 0;
    }
  }

  /** Отклонение от расписания: 3 минуты игрового времени на остановку. */
  scheduleState() {
    const perStop = 3.2 / 60;
    const expected = this.shift.planStartedAt + perStop * this.shift.served;
    let delta = this.environment.time - expected;
    while (delta > 12) delta -= 24;
    while (delta < -12) delta += 24;
    const deltaMin = delta * 60;
    return {
      deltaMin,
      state: (deltaMin > 1.2 ? 'late' : deltaMin < -1.2 ? 'early' : 'ontime') as 'late' | 'early' | 'ontime',
    };
  }

  private weatherGrip() {
    const weather = this.environment.weather;
    const season = this.environment.season;
    const ice = season === 'winter' ? 0.62 : 0.72;
    if (weather === 'snow') return ice;
    if (weather === 'rain') return 0.82;
    return 1;
  }

  private updateStops(dt: number, routeT: number) {
    this.shift.brakeHold = this.bus.speed < 0.18 ? this.shift.brakeHold + dt : 0;
    const stop = this.world.stops[this.shift.nextStop];
    const goingBack = this.shift.leg === 'inbound';
    const stopPosition = goingBack
      ? this.world.getRouteFrame(stop.t + this.world.reverseOffset).position
      : stop.position;
    const distance = this.bus.root.position.distanceTo(stopPosition);
    const atStop = distance < 7.5 && this.shift.brakeHold > 0.25;

    if (this.shift.leg === 'depot' && this.shift.served > 0) {
      const depot = this.world.depotPosition;
      const atDepot = this.bus.root.position.distanceTo(depot) < 22 && this.shift.brakeHold > 1;
      if (atDepot && this.shift.brakeHold > 2.4) {
        this.finishShift();
        return;
      }
      this.shift.depotArmed = atDepot;
      if (atDepot && this.shift.brakeHold > 1 && this.shift.hintCooldown <= 0) {
        this.ui.toast('Удержание на территории парка: завершаем смену…');
        this.shift.hintCooldown = 2;
      }
      return;
    }

    if (!this.boarding && atStop && this.bus.doorsOpen) {
      const alighting = Math.min(this.shift.passengers, Math.floor(Math.random() * 8));
      const availableCapacity = this.bus.config.capacity - this.shift.passengers + alighting;
      const boarding = Math.min(stop.waiting, availableCapacity, 4 + Math.floor(Math.random() * 10));
      this.boarding = {
        stopId: stop.id,
        elapsed: 0,
        duration: 2.7 + (alighting + boarding) * 0.18,
        alighting,
        boarding,
      };
      this.audio.beep(660, 0.13);
      if (alighting) this.passengers.spawnAlighting(this.bus.getDoorPosition(), stop, alighting);
      if (Math.random() < 0.55) {
        this.shift.stopRequests += 1;
      }
    }

    if (this.boarding) {
      if (this.boarding.stopId !== stop.id || !atStop || !this.bus.doorsOpen) {
        this.boarding = undefined;
        this.ui.toast('Посадка прервана: троллейбус не готов к отправлению', true);
        return;
      }
      // держим выдержку стояночного тормоза до конца посадки, иначе она сбрасывается
      this.shift.brakeHold = Math.max(this.shift.brakeHold, 0.3);
      this.boarding.elapsed += dt;
      if (this.boarding.elapsed >= this.boarding.duration) {
        const finished = this.boarding;
        this.shift.passengers = this.shift.passengers - finished.alighting + finished.boarding;
        this.bus.setPassengerVisualCount(this.shift.passengers);
        stop.waiting = Math.max(0, stop.waiting - finished.boarding);
        this.shift.passengers = Math.max(0, this.shift.passengers);
        const fare = finished.boarding * 36 + 45;
        this.shift.money += fare;
        this.shift.fares.push({
          stop: stop.name,
          leg: this.shift.leg,
          passengers: finished.boarding,
          alighting: finished.alighting,
          fare,
        });
        const plan = this.scheduleState();
        if (plan.deltaMin > 1.2) this.shift.lateStops += 1;
        else if (plan.deltaMin < -1.2) this.shift.earlyStops += 1;
        else this.shift.onTimeStops += 1;
        this.shift.scheduleScore = Math.max(
          0,
          this.shift.scheduleScore + (plan.state === 'ontime' ? 1.5 : plan.state === 'late' ? -3 : -1.5),
        );
        this.shift.served += 1;
        this.shift.comfort = Math.min(100, this.shift.comfort + 0.7);
        if (this.shift.stopRequests > this.shift.answeredRequests) {
          this.shift.answeredRequests = this.shift.stopRequests;
        }
        this.passengers.sync(this.world.stops);
        this.ui.toast(`${stop.name}: вышло ${finished.alighting}, вошло ${finished.boarding}`);
        this.audio.beep(780, 0.18);

        if (this.shift.served === this.world.stops.length) {
          this.shift.leg = 'inbound';
          this.shift.nextStop = this.world.stops.length - 1;
          this.ui.toast('Разворот у диспетчерской: начат обратный рейс до парка');
        } else {
          this.shift.nextStop = goingBack ? this.shift.nextStop - 1 : this.shift.nextStop + 1;
        }

        if (this.shift.leg === 'inbound' && this.shift.nextStop < 1) {
          this.boarding = undefined;
          this.shift.leg = 'depot';
          this.shift.nextStop = 0;
          this.shift.depotArmed = true;
          this.ui.toast('Обратный рейс завершён! Вернитесь в парк и удерживайте тормоз');
        }
      }
    }
  }

  private updateHud(routeT: number) {
    const stop = this.world.stops[this.shift.nextStop];
    const toDepot = this.shift.leg === 'depot';
    const stopFrame = this.world.getRouteFrame(
      stop.t + (this.shift.leg === 'inbound' ? this.world.reverseOffset : 0),
    );
    const distance = toDepot
      ? this.bus.root.position.distanceTo(this.world.depotPosition)
      : this.bus.root.position.distanceTo(stopFrame.position);
    const labels = { clear: 'Ясно', cloudy: 'Облачно', rain: 'Дождь', snow: 'Снег' };
    let boardingProgress = 0;
    let message = '';
    if (this.boarding) {
      boardingProgress = (this.boarding.elapsed / this.boarding.duration) * 100;
      message = `Выходит ${this.boarding.alighting} · входит ${this.boarding.boarding}`;
    }
    const data: HudData = {
      speed: this.bus.speed * 3.6,
      air: this.bus.airPressure,
      power: this.bus.powered,
      doorsOpen: this.bus.doorsOpen,
      parkingBrake: this.bus.parkingBrake,
      dewired: this.bus.dewired,
      passengers: this.shift.passengers,
      capacity: this.bus.config.capacity,
      nextStop: toDepot ? 'Троллейбусный парк' : stop.name,
      leg: this.shift.leg,
      distanceToStop: distance,
      routeProgress: Math.min(this.shift.served / (this.world.stops.length * 2 - 1), 1),
      depotArmed: this.shift.depotArmed,
      money: this.career.money + this.shift.money,
      served: this.shift.served,
      totalStops: this.world.stops.length * 2 - 1,
      time: this.ui.formatTime(this.environment.time),
      weatherLabel: labels[this.environment.weather],
      message,
      boarding: boardingProgress,
      comfort: this.shift.comfort,
      turn: this.world.upcomingTurn(routeT),
      grip: this.weatherGrip(),
      timetable: this.scheduleState(),
      stopRequested: this.shift.stopRequests > this.shift.answeredRequests,
    };
    this.ui.updateHUD(data);
  }

  private updateCamera(dt: number) {
    const bus = this.bus;
    const forward = bus.getForward();
    let desired: THREE.Vector3;
    let target: THREE.Vector3;
    bus.setCabMode(this.cameraMode === 1);
    if (this.cameraMode === 1) {
      const pose = bus.getCabinPose();
      desired = pose.position;
      target = pose.target;
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 68, 5, dt);
    } else if (this.cameraMode === 2) {
      desired = bus.root.localToWorld(new THREE.Vector3(0, 3.1, 5.25));
      target = bus.root.position.clone().addScaledVector(forward, 35).add(new THREE.Vector3(0, 2, 0));
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 64, 5, dt);
    } else if (this.cameraMode === 3) {
      desired = bus.root.localToWorld(new THREE.Vector3(0, 1.0, 5.92));
      target = bus.root.position.clone().addScaledVector(forward, 28).add(new THREE.Vector3(0, 0.8, 0));
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 72, 5, dt);
    } else {
      desired = bus.root.position.clone().addScaledVector(forward, -14).add(new THREE.Vector3(0, 7.2, 0));
      target = bus.root.position.clone().addScaledVector(forward, 8).add(new THREE.Vector3(0, 1.4, 0));
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 60, 5, dt);
    }
    if (this.cameraMode === 1) this.camera.position.copy(desired);
    else this.camera.position.lerp(desired, 1 - Math.exp(-dt * 5.5));
    if (this.settings.cameraShake && this.cameraMode !== 1 && bus.speed > 1) {
      this.camera.position.y += Math.sin(performance.now() * 0.018) * 0.012 * Math.min(bus.speed / 8, 1);
    }
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
  }

  private qualityMonitor = 0;
  private qualityFrames = 0;
  private autoQualityApplied = false;

  private monitorQuality(dt: number) {
    if (!this.settings.autoQuality || this.autoQualityApplied) return;
    this.qualityMonitor += dt;
    this.qualityFrames += 1;
    if (this.qualityMonitor < 4) return;
    const fps = this.qualityFrames / this.qualityMonitor;
    this.qualityMonitor = 0;
    this.qualityFrames = 0;
    if (fps < 26 && this.settings.quality !== 'low') {
      this.settings = { ...this.settings, quality: 'low' };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      this.applyQuality();
      this.ui.setSettings(this.settings);
      this.ui.toast('Графика упрощена для плавности: низкое качество', true);
    } else if (fps > 45 && this.settings.quality === 'low') {
      this.settings = { ...this.settings, quality: 'medium' };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      this.applyQuality();
      this.ui.setSettings(this.settings);
    }
    this.autoQualityApplied = fps >= 26 && fps <= 45;
  }

  private updateMenu(dt: number) {
    this.menuTime += dt;
    this.world.update(dt * 0.2, this.environment, this.bus.root.position);
    const angle = this.menuTime * 0.075 + 0.65;
    const target = this.bus.root.position.clone().add(new THREE.Vector3(0, 1.5, 0));
    const desired = target.clone().add(new THREE.Vector3(Math.cos(angle) * 16, 6.5, Math.sin(angle) * 16));
    this.camera.position.lerp(desired, 1 - Math.exp(-dt * 2));
    this.camera.lookAt(target);
  }

  private animate() {
    const frameDt = Math.min(this.clock.getDelta(), 0.25);
    if (this.state === 'playing') {
      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= this.fixedStep && steps < 15) {
        this.updatePlaying(this.fixedStep);
        this.accumulator -= this.fixedStep;
        steps += 1;
      }
      if (steps === 15) this.accumulator = 0;
    } else {
      this.accumulator = 0;
      if (this.state === 'menu' || this.state === 'summary') this.updateMenu(frameDt);
    }
    this.renderer.render(this.world.scene, this.camera);
  }

  private resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
  }

  private async requestWakeLock() {
    try {
      const navigatorWithWakeLock = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      this.wakeLock = await navigatorWithWakeLock.wakeLock?.request('screen');
    } catch {
      // Wake Lock is optional and may be denied by the browser.
    }
  }
}
