import * as THREE from 'three';
import { BUSES } from './bus';
import type {
  BusConfig,
  CareerSave,
  EnvironmentState,
  GameSettings,
  GameState,
  HudData,
  StopData,
} from './types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const icons: Record<string, string> = {
  play: '<path d="M8 5v14l11-7z"/>',
  garage: '<path d="M3 21V8l9-5 9 5v13h-6v-7h-6v7H3zm4-3h2v-4h6v4h2V9.3l-5-2.8-5 2.8V18z"/>',
  settings: '<path d="M19.4 13a7.7 7.7 0 0 0 .1-2l2-1.5-2-3.4-2.4 1a8 8 0 0 0-1.7-1L15 3.6h-4L10.6 6a8 8 0 0 0-1.7 1l-2.4-1-2 3.4L6.6 11a7.7 7.7 0 0 0 0 2l-2.1 1.5 2 3.4 2.4-1a8 8 0 0 0 1.7 1l.4 2.5h4l.4-2.5a8 8 0 0 0 1.7-1l2.4 1 2-3.4-2.1-1.5zM13 16a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>',
  help: '<path d="M11 18h2v-2h-2v2zm1-16a6 6 0 0 0-6 6h2a4 4 0 1 1 5 3.9c-1.2.4-2 1.3-2 2.6V16h2v-1.5c0-.5.2-.7.7-1A6 6 0 0 0 12 2z"/>',
  pause: '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>',
  camera: '<path d="M17 10.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5l5 4v-11l-5 4z"/>',
  door: '<path d="M4 21V3h13v18h3v2H2V3h2zm8-9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/>',
  power: '<path d="M11 2h2v10h-2V2zm-3.5.6 1.4 1.4A7 7 0 1 0 17 8a7 7 0 0 0-2.9-5.4L15.5 1A9 9 0 1 1 6.5 2.6z"/>',
  brake: '<path d="M12 2 2 7v10l10 5 10-5V7L12 2zm0 4 6 3v6l-6 3-6-3V9l6-3z"/>',
  light: '<path d="M9 21h6v-2H9v2zm3-19a7 7 0 0 0-4 12.7c.6.5 1 1.4 1 2.3h6c0-.9.4-1.8 1-2.3A7 7 0 0 0 12 2z"/>',
  horn: '<path d="M3 9v6h4l5 4V5L7 9H3zm13.5 3a3.5 3.5 0 0 0-1.5-2.9v5.8a3.5 3.5 0 0 0 1.5-2.9zm-1.5-8v2.1a7 7 0 0 1 0 11.8V20a9 9 0 0 0 0-16z"/>',
  poles: '<path d="m4 20 5-5 3 3-2 2H4v-2l3-3-3-3 12-9 2 2-9 12-3-3-2 2 2 2H4z"/>',
  wheel: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 0 1 7.8 6.2h-4.3A4 4 0 0 0 12 8a4 4 0 0 0-3.5 2.2H4.2A8 8 0 0 1 12 4zM4 12h4.2a4 4 0 0 0 2.8 3.3V21A8 8 0 0 1 4 12zm9 9v-5.7a4 4 0 0 0 2.8-3.3H20A8 8 0 0 1 13 21z"/>',
};

function icon(name: string) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.help}</svg>`;
}

export class UI {
  readonly input = { throttle: 0, brake: 0, steer: 0 };
  onAction: (action: string) => void = () => {};
  onSettingsInput: (settings: Partial<GameSettings>) => void = () => {};
  onEnvironmentInput: (environment: Partial<EnvironmentState>) => void = () => {};
  private installEvent?: BeforeInstallPromptEvent;
  private toastTimer?: number;
  private wheelCenterTimer?: number;
  private steerHold: [boolean, boolean] = [false, false];
  private mapRoute: THREE.Vector3[] = [];
  private mapStops: StopData[] = [];
  private settings: GameSettings = {
    quality: 'medium',
    volume: 0.65,
    sensitivity: 1,
    leftHanded: false,
    cameraShake: true,
    controlsMode: 'wheel',
    autoQuality: true,
  };

  constructor(private root: HTMLElement) {
    this.root.innerHTML = this.template();
    this.bind();
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.installEvent = event as BeforeInstallPromptEvent;
      this.element<HTMLButtonElement>('installBtn').classList.remove('hidden');
    });
  }

  private template() {
    return `
      <div class="game-shell">
        <div id="viewport" aria-label="3D игровой мир"></div>
        <div class="cinematic-vignette"></div>

        <section id="loadingScreen" class="screen loading-screen">
          <div class="loading-card">
            <div class="brand-mark">ГЭТ</div>
            <div class="loading-line"><span id="loadingBar"></span></div>
            <h1>Городской водитель</h1>
            <p id="loadingText">Подготовка депо и маршрута…</p>
          </div>
        </section>

        <section id="menuScreen" class="screen menu-screen hidden">
          <header class="menu-header">
            <div class="brand"><span class="brand-mark">ГЭТ</span><span>ГОРОДСКОЙ ЭЛЕКТРОТРАНСПОРТ</span></div>
            <div class="menu-status"><i></i> СИМУЛЯТОР · МАРШРУТ Т1</div>
          </header>
          <div class="menu-layout">
            <div class="hero-panel">
              <div class="eyebrow">СМЕНА НАЧИНАЕТСЯ В ДЕПО</div>
              <h1>Городской<br><span>водитель</span></h1>
              <p class="hero-copy">Живой город. Настоящий маршрут.<br>Ответственность за каждого пассажира.</p>
              <div class="menu-buttons">
                <button class="primary-button" data-action="start">${icon('play')}<span>Начать смену</span><kbd>Enter</kbd></button>
                <button id="resumeShiftBtn" class="secondary-button hidden" data-action="loadShift">${icon('play')}<span>Продолжить смену</span></button>
                <button class="secondary-button hidden" data-action="continue">${icon('play')}<span>Продолжить карьеру</span></button>
                <div class="button-row">
                  <button class="secondary-button" data-action="garage">${icon('garage')}<span>Автопарк</span></button>
                  <button class="secondary-button" data-action="settings">${icon('settings')}<span>Настройки</span></button>
                  <button class="icon-button" data-action="help" title="Как играть">${icon('help')}</button>
                </div>
                <button id="installBtn" class="install-button hidden" data-action="install">Установить на Android</button>
              </div>
            </div>
            <aside class="vehicle-card">
              <div class="card-topline"><span>ВАШ ТРОЛЛЕЙБУС</span><span class="online-dot">ГОТОВ К ВЫЕЗДУ</span></div>
              <div class="vehicle-visual"><div class="bus-silhouette">Т1</div></div>
              <h2 id="menuBusName">ТГ-5280</h2>
              <p id="menuBusSubtitle">Городской · тиристорно-импульсный</p>
              <div class="spec-grid">
                <div><span>ВМЕСТИМОСТЬ</span><strong id="menuCapacity">82</strong></div>
                <div><span>ПИТАНИЕ</span><strong>600 В</strong></div>
                <div><span>МАРШРУТ</span><strong>10 остановок</strong></div>
              </div>
              <div class="career-strip">
                <div><span>Репутация</span><strong id="menuReputation">50%</strong></div>
                <div><span>Пассажиры</span><strong id="menuPassengers">0</strong></div>
                <div><span>Баланс</span><strong id="menuMoney">0 ₽</strong></div>
              </div>
            </aside>
          </div>
          <footer class="menu-footer"><span>WebGL · PWA · офлайн после загрузки</span><span>CC0 assets · локальные сохранения</span></footer>
        </section>

        <section id="hud" class="hud hidden">
          <div class="hud-top">
            <div class="route-badge"><b>Т1</b><span>ЦЕНТРАЛЬНАЯ</span></div>
            <div class="next-stop-card"><span>СЛЕДУЮЩАЯ ОСТАНОВКА</span><strong><span id="stopRequestIcon" class="stop-request hidden" title="Пассажир просит остановку">◉</span><span id="nextStop">Площадь Мира</span></strong><small id="stopDistance">0 м</small></div>
            <div class="hud-spacer"></div>
            <div class="time-card"><strong id="hudTime">08:00</strong><span id="hudWeather">Ясно</span></div>
            <button class="hud-icon-button" data-action="pause" title="Пауза">${icon('pause')}</button>
          </div>

          <div class="shift-objective"><span>РЕЙС</span><strong id="servedStops">0 / 10</strong><div><i id="routeProgress"></i></div></div>
          <div id="tutorial" class="tutorial-card">
            <b>Добро пожаловать в кабину</b>
            <ol><li>Отпустите стояночный тормоз</li><li>Закройте двери</li><li>Плавно нажмите «Ход»</li></ol>
            <button data-action="dismissTutorial">Понятно</button>
          </div>
          <div id="turnCard" class="turn-card hidden"><span id="turnArrow" class="turn-arrow">↑</span><div><b id="turnText">Прямо</b><small id="turnDistance">—</small></div></div>
          <div id="toast" class="toast hidden"></div>
          <div id="boardingCard" class="boarding-card hidden"><span>ПОСАДКА ПАССАЖИРОВ</span><strong id="boardingText">Открываем двери…</strong><div><i id="boardingProgress"></i></div></div>

          <div class="minimap-wrap"><canvas id="minimap" width="210" height="210"></canvas><span>МАРШРУТ Т1</span></div>

          <div class="telemetry">
            <div class="speed-gauge">
              <svg viewBox="0 0 120 120"><circle class="gauge-track" cx="60" cy="60" r="51"/><circle id="speedRing" class="gauge-value" cx="60" cy="60" r="51"/></svg>
              <div><strong id="speedValue">0</strong><span>км/ч</span></div>
            </div>
            <div class="system-readouts">
              <div><span>ПНЕВМОСИСТЕМА</span><b><i id="airBar"></i></b><strong id="airValue">0.82 МПа</strong></div>
              <div class="readout-row"><span id="powerState" class="status-ok">● 600 В</span><span id="passengerState">0 / 82</span></div>
              <div class="readout-row"><span>СЦЕПЛЕНИЕ</span><span id="gripState" class="status-ok">сухо</span></div>
              <div class="readout-row"><span>РАСПИСАНИЕ</span><span id="scheduleState" class="status-ok">по графику</span></div>
              <div class="readout-row money"><span id="moneyState">0 ₽</span><span id="conditionState">100%</span></div>
            </div>
          </div>

          <div class="driving-controls">
            <div class="steering-zone">
              <div class="control-label">РУЛЬ</div>
              <div id="steeringWheel" class="steering-wheel"><div class="wheel-marker"></div><div id="wheelTrack" class="wheel-track"></div><div id="wheelRotor" class="wheel-rotor"><i></i><i></i><i></i><b>ГЭТ</b></div></div>
              <div class="wheel-hint">КРУТИТЕ ПО ОБОДУ</div>
              <div id="wheelIndicator" class="wheel-indicator">0°</div>
              <div class="steer-arrows-buttons">
                <button id="steerLeftBtn" class="steer-arrow" aria-label="Влево">◀</button>
                <button id="steerRightBtn" class="steer-arrow" aria-label="Вправо">▶</button>
              </div>
            </div>
            <div class="action-dock">
              <button data-hud="camera" title="Сменить камеру">${icon('camera')}<span>Камера</span></button>
              <button id="steerModeBtn" title="Руль или кнопки">${icon('wheel')}<span>Руль</span></button>
              <button data-hud="doors" id="doorsButton">${icon('door')}<span>Двери</span></button>
              <button data-hud="parking" id="parkingButton" class="active">${icon('brake')}<span>Ручник</span></button>
              <button data-hud="power" id="powerButton" class="active">${icon('power')}<span>Сеть</span></button>
              <button data-hud="lights" id="lightsButton">${icon('light')}<span>Свет</span></button>
              <button data-hud="wipers" id="wipersButton">${icon('light')}<span>Дворники</span></button>
              <button data-hud="poles" id="polesButton">${icon('poles')}<span>Штанги</span></button>
              <button data-hud="horn">${icon('horn')}<span>Сигнал</span></button>
            </div>
            <div class="pedal-zone">
              <button id="brakePedal" class="pedal brake-pedal"><span>ТОРМОЗ</span><b></b></button>
              <button id="throttlePedal" class="pedal throttle-pedal"><span>ХОД</span><b></b></button>
            </div>
          </div>
        </section>

        <section id="pauseScreen" class="screen overlay-screen hidden">
          <div class="modal pause-modal">
            <div class="modal-heading"><div><span>СМЕНА ПРИОСТАНОВЛЕНА</span><h2>Пауза</h2></div><button class="icon-button" data-action="resume">×</button></div>
            <div class="pause-grid">
              <button class="pause-main" data-action="resume">${icon('play')}<span>Вернуться на маршрут</span></button>
              <button data-action="settings">${icon('settings')}<span>Настройки</span></button>
              <button data-action="help">${icon('help')}<span>Управление</span></button>
              <button class="danger" data-action="finish">Завершить смену</button>
            </div>
            <div class="environment-panel">
              <h3>Условия на линии</h3>
              <label>Время года<select data-env="season"><option value="spring">Весна</option><option value="summer">Лето</option><option value="autumn">Осень</option><option value="winter">Зима</option></select></label>
              <label>Погода<select data-env="weather"><option value="clear">Ясно</option><option value="cloudy">Облачно</option><option value="rain">Дождь</option><option value="snow">Снег</option></select></label>
              <label>Время суток<input data-env="time" type="range" min="0" max="24" step="0.1" value="8"><output id="timeOutput">08:00</output></label>
            </div>
          </div>
        </section>

        <section id="summaryScreen" class="screen overlay-screen hidden">
          <div class="modal summary-modal">
            <div class="eyebrow">РЕЙС ЗАВЕРШЁН</div><h2>Отчёт о смене</h2>
            <div id="summaryStats" class="summary-stats"></div>
            <p id="summaryComment" class="summary-comment"></p>
            <div class="summary-grade-row"><span>ОЦЕНКА СМЕНЫ</span><b id="summaryGrade" class="summary-grade ok">ЗАЧЁТ</b><span>СОСТОЯНИЕ МАШИНЫ</span><b id="summaryCondition">100%</b></div>
            <div id="summaryLedger" class="summary-ledger"></div>
            <div class="summary-actions"><button class="secondary-button" data-action="menu">В главное меню</button><button class="primary-button" data-action="start">Новый рейс</button></div>
          </div>
        </section>

        <div id="modal" class="modal-backdrop hidden"><div class="modal generic-modal"><div id="modalContent"></div></div></div>
        <div class="rotate-device"><div>↻</div><b>Поверните устройство</b><span>Игра рассчитана на горизонтальную ориентацию</span></div>
      </div>`;
  }

  private bind() {
    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const button = target.closest<HTMLElement>('[data-action], [data-hud], [data-bus]');
      if (!button) return;
      if (button.dataset.bus) {
        this.onAction(`selectBus:${button.dataset.bus}`);
        return;
      }
      const action = button.dataset.action || button.dataset.hud;
      if (action) this.onAction(action);
    });

    this.root.addEventListener('input', (event) => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target.dataset.setting) {
        const key = target.dataset.setting as keyof GameSettings;
        let value: string | number | boolean = target.value;
        if (target instanceof HTMLInputElement && target.type === 'checkbox') value = target.checked;
        if (target instanceof HTMLInputElement && target.type === 'range') value = Number(target.value);
        this.onSettingsInput({ [key]: value });
        if (key === 'volume') this.element('volumeOutput').textContent = `${Math.round(Number(value) * 100)}%`;
      }
      if (target.dataset.env) {
        const key = target.dataset.env;
        const value = key === 'time' ? Number(target.value) : target.value;
        this.onEnvironmentInput({ [key]: value });
        if (key === 'time') this.element('timeOutput').textContent = this.formatTime(Number(value));
      }
    });

    this.bindHoldPedal('throttlePedal', 'throttle');
    this.bindHoldPedal('brakePedal', 'brake');
    this.bindSteering();
    this.root.addEventListener('contextmenu', (event) => {
      if ((event.target as HTMLElement).closest('.driving-controls')) event.preventDefault();
    });
  }

  private bindSteering() {
    const wheel = this.element('steeringWheel');
    const modeButton = this.element('steerModeBtn');

    const setModeLabel = () => {
      const arrows = this.settings.controlsMode === 'arrows';
      this.root.classList.toggle('steer-arrows', arrows);
      wheel.style.display = arrows ? 'none' : '';
      modeButton.classList.toggle('active', arrows);
      modeButton.querySelector('span')!.textContent = arrows ? 'Кнопки' : 'Руль';
    };
    modeButton.addEventListener('click', (event) => {
      event.preventDefault();
      this.onSettingsInput({ controlsMode: this.settings.controlsMode === 'arrows' ? 'wheel' : 'arrows' });
      setModeLabel();
    });
    this.applySteerMode = setModeLabel;
    setModeLabel();

    // Кнопки-стрелки: держите — руль уходит в сторону, отпустили — возвращается.
    for (const dir of [-1, 1] as const) {
      const button = this.element(dir < 0 ? 'steerLeftBtn' : 'steerRightBtn');
      const press = (event: PointerEvent) => {
        event.preventDefault();
        button.classList.add('pressed');
        button.setPointerCapture?.(event.pointerId);
        this.steerHold[dir < 0 ? 0 : 1] = true;
      };
      const release = () => {
        button.classList.remove('pressed');
        this.steerHold[dir < 0 ? 0 : 1] = false;
      };
      button.addEventListener('pointerdown', press);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    }

    // ----- Руль с ограничением угла -----
    // Полный ход руля: 135° в каждую сторону (как у настоящего троллейбуса).
    const MAX_ANGLE = (135 * Math.PI) / 180;

    /** Приводит угол к диапазону (-π, π]. */
    const wrap = (value: number) => {
      let v = value;
      while (v <= -Math.PI) v += Math.PI * 2;
      while (v > Math.PI) v -= Math.PI * 2;
      return v;
    };
    /** Разница углов с учётом перехода через ±π. */
    const angleDiff = (a: number, b: number) => wrap(a - b);

    const center = () => {
      const rect = wheel.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };
    const angleAt = (clientX: number, clientY: number) => {
      const c = center();
      // 0 — «верх» руля, по часовой стрелке положительно
      return Math.atan2(clientX - c.x, c.y - clientY);
    };

    let pointerId: number | null = null;
    let wheelAngle = 0;     // текущий угол обода, радианы, ±MAX_ANGLE
    let grabAngle = 0;      // угол пальца в момент касания
    let grabWheel = 0;      // угол руля в момент касания

    const applyWheel = (uiSteer: number) => {
      this.input.steer = THREE.MathUtils.clamp(uiSteer, -1, 1);
      wheelAngle = this.input.steer * MAX_ANGLE;
      this.renderWheelAngle(wheelAngle);
    };

    const down = (event: PointerEvent) => {
      if (pointerId !== null) return;
      event.preventDefault();
      pointerId = event.pointerId;
      grabAngle = angleAt(event.clientX, event.clientY);
      grabWheel = wheelAngle;
      wheel.setPointerCapture(pointerId);
      wheel.classList.add('touching');
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      event.preventDefault();
      const delta = angleDiff(angleAt(event.clientX, event.clientY), grabAngle);
      // ограничение хода: руль упирается, дальше не крутится
      const target = THREE.MathUtils.clamp(wheelAngle + delta, -MAX_ANGLE, MAX_ANGLE);
      const forced = grabWheel + delta; // куда «тянет» палец без упора
      grabWheel = target;
      grabAngle = angleAt(event.clientX, event.clientY);
      wheelAngle = target;
      if (Math.abs(forced) > MAX_ANGLE + 0.0001) wheel.classList.add('at-limit');
      else wheel.classList.remove('at-limit');
      this.input.steer = wheelAngle / MAX_ANGLE;
      this.renderWheelAngle(wheelAngle);
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      pointerId = null;
      wheel.classList.remove('touching');
      wheel.classList.remove('at-limit');
    };

    wheel.addEventListener('pointerdown', down);
    wheel.addEventListener('pointermove', move);
    wheel.addEventListener('pointerup', release);
    wheel.addEventListener('pointercancel', release);
    wheel.addEventListener('lostpointercapture', release);
    wheel.addEventListener('contextmenu', (event) => event.preventDefault());

    // Плавный возврат в ноль и обработка кнопок-стрелок
    this.wheelCenterTimer = window.setInterval(() => {
      const [left, right] = this.steerHold;
      if (pointerId !== null) return;
      if (left || right) {
        const dir = left && right ? 0 : right ? 1 : -1;
        applyWheel(this.input.steer + dir * 0.06);
        return;
      }
      if (wheelAngle !== 0) {
        // плавное затухание к центру, без рывка
        wheelAngle = Math.abs(wheelAngle) < 0.004 ? 0 : wheelAngle * 0.955;
        this.input.steer = wheelAngle / MAX_ANGLE;
        this.renderWheelAngle(wheelAngle);
      }
    }, 33);
  }

  /** Рисует обод с учётом ограничения угла. */
  private renderWheelAngle(angle: number) {
    const MAX = (135 * Math.PI) / 180;
    const deg = (angle * 180) / Math.PI;
    const rotor = this.element('wheelRotor');
    rotor.style.transform = `rotate(${deg.toFixed(2)}deg)`;
    const indicator = this.element('wheelIndicator');
    indicator.textContent = Math.abs(deg) < 2 ? '0°' : `${deg > 0 ? '→' : '←'} ${Math.round(Math.abs(deg))}°`;
    indicator.className = `wheel-indicator${Math.abs(deg) >= 133 ? ' limit' : ''}`;
    const track = this.element('wheelTrack');
    if (track) {
      const pct = (angle / MAX) * 50;
      track.style.setProperty('--wheel-fill', `${Math.abs(pct)}%`);
      track.style.setProperty('--wheel-side', pct >= 0 ? 'right' : 'left');
    }
  }

  applySteerMode?: () => void;

  private bindHoldPedal(id: string, key: 'throttle' | 'brake') {
    const pedal = this.element(id);
    const release = () => {
      this.input[key] = 0;
      pedal.classList.remove('pressed');
    };
    pedal.addEventListener('pointerdown', (event) => {
      this.input[key] = 1;
      pedal.classList.add('pressed');
      pedal.setPointerCapture(event.pointerId);
    });
    pedal.addEventListener('pointerup', release);
    pedal.addEventListener('pointercancel', release);
    pedal.addEventListener('lostpointercapture', release);
  }

  setSettings(settings: GameSettings) {
    this.settings = { ...settings };
    this.root.classList.toggle('left-handed', settings.leftHanded);
    this.applySteerMode?.();
  }

  setState(state: GameState) {
    const hidden = (id: string, value: boolean) => this.element(id).classList.toggle('hidden', value);
    hidden('loadingScreen', state !== 'loading');
    hidden('menuScreen', state !== 'menu');
    hidden('hud', !(state === 'playing' || state === 'paused'));
    hidden('pauseScreen', state !== 'paused');
    hidden('summaryScreen', state !== 'summary');
    if (state !== 'paused') this.closeModal();
  }

  setLoading(progress: number, text: string) {
    this.element('loadingBar').style.width = `${Math.round(progress * 100)}%`;
    this.element('loadingText').textContent = text;
  }

  setHasSavedShift(has: boolean) {
    this.element<HTMLButtonElement>('resumeShiftBtn')?.classList.toggle('hidden', !has);
  }

  setCareer(career: CareerSave) {
    this.element('menuReputation').textContent = `${Math.round(career.reputation)}%`;
    this.element('menuPassengers').textContent = career.totalPassengers.toLocaleString('ru-RU');
    this.element('menuMoney').textContent = `${career.money.toLocaleString('ru-RU')} ₽`;
    this.element<HTMLButtonElement>('continueBtn')?.classList.toggle('hidden', career.shifts === 0);
    const continueButton = this.root.querySelector<HTMLElement>('[data-action="continue"]');
    continueButton?.classList.toggle('hidden', career.shifts === 0);
  }

  setBus(config: BusConfig) {
    this.element('menuBusName').textContent = config.name;
    this.element('menuBusSubtitle').textContent = config.subtitle;
    this.element('menuCapacity').textContent = String(config.capacity);
    this.root.style.setProperty('--bus-color', config.color);
  }

  setTutorialVisible(visible: boolean) {
    this.element('tutorial').classList.toggle('hidden', !visible);
  }

  updateHUD(data: HudData) {
    this.element('speedValue').textContent = String(Math.round(data.speed));
    const circumference = 320.4;
    this.element('speedRing').style.strokeDashoffset = String(
      circumference * (1 - Math.min(data.speed / 80, 1)),
    );
    this.element('airBar').style.width = `${Math.min(data.air / 0.85, 1) * 100}%`;
    this.element('airValue').textContent = `${data.air.toFixed(2)} МПа`;
    this.element('airValue').classList.toggle('warning-text', data.air < 0.35);
    this.element('powerState').textContent = data.dewired ? '● ШТАНГИ' : data.power ? '● 600 В' : '● НЕТ СЕТИ';
    this.element('powerState').className = data.power ? 'status-ok' : 'status-bad';
    this.element('passengerState').textContent = `${data.passengers} / ${data.capacity}`;
    this.element('nextStop').textContent = data.nextStop;
    this.element('stopDistance').textContent = data.distanceToStop < 1000 ? `${Math.round(data.distanceToStop)} м` : `${(data.distanceToStop / 1000).toFixed(1)} км`;
    this.element('servedStops').textContent = `${data.served} / ${data.totalStops}`;
    this.element('routeProgress').style.width = `${data.routeProgress * 100}%`;
    this.element('hudTime').textContent = data.time;
    this.element('hudWeather').textContent = data.weatherLabel;
    this.element('moneyState').textContent = `${data.money.toLocaleString('ru-RU')} ₽`;
    this.element('conditionState').textContent = `${Math.round(data.comfort)}%`;
    const turnCard = this.element('turnCard');
    if (data.turn) {
      turnCard.classList.remove('hidden');
      const arrow = data.turn.direction === 'right' ? '↱' : '↰';
      this.element('turnArrow').textContent = arrow;
      this.element('turnArrow').className = `turn-arrow ${data.turn.direction}`;
      this.element('turnText').textContent = data.turn.direction === 'right' ? 'Поворот направо' : 'Поворот налево';
      this.element('turnDistance').textContent = `через ${data.turn.distance} м`;
      turnCard.classList.toggle('urgent', data.turn.distance < 45);
    } else {
      turnCard.classList.add('hidden');
    }
    const sched = data.timetable;
    const schedEl = this.element('scheduleState');
    if (sched.state === 'late') {
      schedEl.textContent = `опоздание ${Math.abs(Math.round(sched.deltaMin))} мин`;
      schedEl.className = 'status-bad';
    } else if (sched.state === 'early') {
      schedEl.textContent = `раньше на ${Math.abs(Math.round(sched.deltaMin))} мин`;
      schedEl.className = 'warning-text';
    } else {
      schedEl.textContent = 'по графику';
      schedEl.className = 'status-ok';
    }
    this.element('stopRequestIcon').classList.toggle('hidden', !data.stopRequested);
    const gripLabel = data.grip > 0.95 ? 'сухо' : data.grip > 0.75 ? 'мокро' : 'скользко';
    this.element('gripState').textContent = gripLabel;
    this.element('gripState').className = data.grip > 0.95 ? 'status-ok' : data.grip > 0.75 ? 'warning-text' : 'status-bad';
    this.element('conditionState').parentElement!.title = 'Комфорт поездки';
    this.element('doorsButton').classList.toggle('active', data.doorsOpen);
    this.element('parkingButton').classList.toggle('active', data.parkingBrake);
    this.element('powerButton').classList.toggle('active', data.power);
    this.element('polesButton').classList.toggle('warning', data.dewired);
    if (data.boarding > 0) {
      this.element('boardingCard').classList.remove('hidden');
      this.element('boardingProgress').style.width = `${data.boarding}%`;
      this.element('boardingText').textContent = data.message;
    } else {
      this.element('boardingCard').classList.add('hidden');
    }
  }

  updateWheel(value: number) {
    const clamped = THREE.MathUtils.clamp(value, -1, 1);
    this.renderWheelAngle((clamped * 135 * Math.PI) / 180);
  }

  setLightsActive(active: boolean) {
    this.element('lightsButton').classList.toggle('active', active);
  }

  setWipersActive(active: boolean) {
    this.element('wipersButton').classList.toggle('active', active);
  }

  setMinimapRoute(points: THREE.Vector3[], stops: StopData[]) {
    this.mapRoute = points;
    this.mapStops = stops;
  }

  drawMinimap(
    player: THREE.Vector3,
    heading: number,
    nextStopT?: number,
    depot?: { x: number; z: number } | null,
  ) {
    const canvas = this.element<HTMLCanvasElement>('minimap');
    const ctx = canvas.getContext('2d');
    if (!ctx || !this.mapRoute.length) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(6,15,23,.82)';
    ctx.fillRect(0, 0, w, h);
    const map = (p: THREE.Vector3) => ({
      x: ((p.x + 500) / 1000) * w,
      y: ((p.z + 450) / 950) * h,
    });
    ctx.strokeStyle = 'rgba(126,161,174,.22)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(i * w / 5, 0);
      ctx.lineTo(i * w / 5, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * h / 5);
      ctx.lineTo(w, i * h / 5);
      ctx.stroke();
    }
    ctx.beginPath();
    this.mapRoute.forEach((point, index) => {
      const p = map(point);
      if (index === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.strokeStyle = '#4ac6d1';
    ctx.lineWidth = 4;
    ctx.stroke();
    this.mapStops.forEach((stop, index) => {
      const p = map(stop.position);
      ctx.beginPath();
      ctx.arc(p.x, p.y, index === 0 ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = index === 0 ? '#f3bb3f' : '#d7e7eb';
      ctx.fill();
    });
    if (depot) {
      const d = map({ x: depot.x, y: 0, z: depot.z } as THREE.Vector3);
      ctx.beginPath();
      ctx.rect(d.x - 4, d.y - 4, 8, 8);
      ctx.fillStyle = '#8be0a4';
      ctx.fill();
    }
    if (nextStopT !== undefined) {
      const route = this.mapRoute;
      const target = route[Math.round(((nextStopT % 1) + 1) % 1 * (route.length - 1) % route.length)];
      if (target) {
        const t = map(target);
        ctx.beginPath();
        ctx.arc(t.x, t.y, 6.5, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffcc45';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    const p = map(player);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-heading);
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fillStyle = '#ffcc45';
    ctx.fill();
    ctx.restore();
  }

  toast(message: string, warning = false) {
    const toast = this.element('toast');
    toast.textContent = message;
    toast.className = `toast ${warning ? 'warning' : ''}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => toast.classList.add('hidden'), 2800);
  }

  openSettings(settings: GameSettings) {
    this.openModal(`
      <div class="modal-heading"><div><span>ПАРАМЕТРЫ</span><h2>Настройки</h2></div><button class="icon-button" data-action="close-modal">×</button></div>
      <div class="settings-list">
        <label>Качество графики<select data-setting="quality"><option value="low" ${settings.quality === 'low' ? 'selected' : ''}>Экономичное</option><option value="medium" ${settings.quality === 'medium' ? 'selected' : ''}>Среднее</option><option value="high" ${settings.quality === 'high' ? 'selected' : ''}>Высокое</option></select></label>
        <label>Громкость <output id="volumeOutput">${Math.round(settings.volume * 100)}%</output><input data-setting="volume" type="range" min="0" max="1" step="0.05" value="${settings.volume}"></label>
        <label>Чувствительность руля <input data-setting="sensitivity" type="range" min="0.6" max="1.5" step="0.05" value="${settings.sensitivity}"></label>
        <label>Режим руля<select data-setting="controlsMode"><option value="wheel" ${settings.controlsMode !== 'arrows' ? 'selected' : ''}>Крутить руль пальцем</option><option value="arrows" ${settings.controlsMode === 'arrows' ? 'selected' : ''}>Кнопки влево / вправо</option></select></label>
        <label class="toggle-row">Автоподбор качества под устройство<input data-setting="autoQuality" type="checkbox" ${settings.autoQuality ? 'checked' : ''}></label>
        <label class="toggle-row">Управление для левши<input data-setting="leftHanded" type="checkbox" ${settings.leftHanded ? 'checked' : ''}></label>
        <label class="toggle-row">Покачивание камеры<input data-setting="cameraShake" type="checkbox" ${settings.cameraShake ? 'checked' : ''}></label>
      </div>
      <p class="modal-note">На сенсорном экране руль и педали можно использовать одновременно. Поддерживаются клавиатура и геймпад.</p>`);
  }

  openGarage(career: CareerSave) {
    const cards = BUSES.map((bus) => {
      const locked = career.totalPassengers < bus.unlockAt;
      return `<button class="bus-card ${career.selectedBus === bus.id ? 'selected' : ''} ${locked ? 'locked' : ''}" data-bus="${bus.id}" ${locked ? 'disabled' : ''}>
        <i style="--card-bus:${bus.color}"></i><span>${locked ? `Откроется после ${bus.unlockAt} пассажиров` : bus.subtitle}</span>
        <b>${bus.name}</b><div><em>${bus.capacity} мест</em><em>${(bus.maxSpeed * 3.6).toFixed(0)} км/ч</em></div>
      </button>`;
    }).join('');
    this.openModal(`<div class="modal-heading"><div><span>ДЕПО · СТОЙЛО 03</span><h2>Выбор троллейбуса</h2></div><button class="icon-button" data-action="close-modal">×</button></div><div class="bus-grid">${cards}</div><p class="modal-note">Базовая модель распространяется по CC0 и доработана: добавлены токоприёмники, кабина, двери и транспортная конфигурация.</p>`);
  }

  openHelp() {
    this.openModal(`<div class="modal-heading"><div><span>ПАМЯТКА ВОДИТЕЛЯ</span><h2>Управление</h2></div><button class="icon-button" data-action="close-modal">×</button></div>
      <div class="help-grid"><div><b>Сенсорное управление</b><p>Поворачивайте руль влево и вправо. Педали можно удерживать одновременно с рулём. Кнопки оборудования находятся справа.</p></div><div><b>Клавиатура</b><p>WASD / стрелки — движение и руль<br>Пробел — тормоз · E — двери<br>P — ручник · L — свет · C — камера<br>H — сигнал · Q — установить штанги</p></div><div><b>На маршруте</b><p>Остановитесь у жёлтой зоны, включите ручник и откройте двери. Дождитесь посадки и высадки. Для движения двери должны быть закрыты.</p><p>Не уезжайте далеко от контактной сети. При соскакивании штанг остановитесь и нажмите Q.</p></div></div>`);
  }

  openPause(environment: EnvironmentState) {
    const season = this.root.querySelector<HTMLSelectElement>('[data-env="season"]');
    const weather = this.root.querySelector<HTMLSelectElement>('[data-env="weather"]');
    const time = this.root.querySelector<HTMLInputElement>('[data-env="time"]');
    if (season) season.value = environment.season;
    if (weather) weather.value = environment.weather;
    if (time) time.value = String(environment.time);
    this.element('timeOutput').textContent = this.formatTime(environment.time);
  }

  showSummary(stats: {
    passengers: number;
    served: number;
    money: number;
    comfort: number;
    distance: number;
    reputation: number;
    fares: { stop: string; leg: string; passengers: number; alighting: number; fare: number }[];
    routeComplete: boolean;
    returnToDepot: boolean;
    condition: number;
  }) {
    this.element('summaryStats').innerHTML = `
      <div><span>ПАССАЖИРЫ</span><b>${stats.passengers}</b></div><div><span>ОСТАНОВКИ</span><b>${stats.served}</b></div>
      <div><span>ПРОБЕГ</span><b>${stats.distance.toFixed(1)} км</b></div><div><span>КОМФОРТ</span><b>${Math.round(stats.comfort)}%</b></div>
      <div><span>ДОХОД</span><b>${stats.money} ₽</b></div><div><span>РЕПУТАЦИЯ</span><b>${Math.round(stats.reputation)}%</b></div>`;
    const status = stats.routeComplete
      ? 'Рейс закрыт: диспетчер принял отчёт по маршруту Т1, машина в парке.'
      : 'Смена завершена досрочно, часть остановок не обслужена.';
    const verdict = stats.comfort > 90
      ? 'Отличная смена: плавный ход, точные остановки и довольные пассажиры.'
      : stats.comfort > 70
        ? 'Хорошая работа. Старайтесь тормозить раньше и избегать резких манёвров.'
        : 'Пассажиры запомнят резкую езду — в следующий раз попробуйте вести плавнее.';
    this.element('summaryComment').textContent = `${status} ${verdict}`;
    const grade = this.element('summaryGrade');
    grade.textContent = stats.routeComplete && stats.comfort > 80 ? 'ЗАЧЁТ' : stats.served > 0 ? 'ЧАСТИЧНО' : 'НЕ ЗАЧТЕНО';
    grade.className = `summary-grade ${stats.routeComplete && stats.comfort > 80 ? 'ok' : 'weak'}`;
    this.element('summaryCondition').textContent = `${Math.round(stats.condition)}%`;
    this.element('summaryLedger').innerHTML = stats.fares.length
      ? `<h3>ПУТЕВОЙ ЛИСТ</h3>${stats.fares
          .map(
            (entry) =>
              `<div class="ledger-row"><span>${entry.stop}</span><span>${entry.leg === 'outbound' ? 'туда' : 'обратно'}</span><span>${entry.passengers} вошло · ${entry.alighting} вышло</span><b>+${entry.fare} ₽</b></div>`,
          )
          .join('')}`
      : '<p class="modal-note">Остановки не обслужены.</p>';
  }

  private openModal(content: string) {
    this.element('modalContent').innerHTML = content;
    this.element('modal').classList.remove('hidden');
  }

  closeModal() {
    this.element('modal').classList.add('hidden');
  }

  async install() {
    if (!this.installEvent) return;
    await this.installEvent.prompt();
    this.installEvent = undefined;
    this.element('installBtn').classList.add('hidden');
  }

  formatTime(value: number) {
    const hours = Math.floor(value) % 24;
    const minutes = Math.floor((value - Math.floor(value)) * 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  private element<T extends HTMLElement = HTMLElement>(id: string) {
    return this.root.querySelector<T>(`#${id}`)!;
  }
}
