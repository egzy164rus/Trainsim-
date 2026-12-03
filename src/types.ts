import type * as THREE from 'three';

export type GameState = 'loading' | 'menu' | 'playing' | 'paused' | 'summary';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type Weather = 'clear' | 'cloudy' | 'rain' | 'snow';
export type Quality = 'low' | 'medium' | 'high';

export interface GameSettings {
  quality: Quality;
  volume: number;
  sensitivity: number;
  leftHanded: boolean;
  controlsMode: 'wheel' | 'arrows';
  autoQuality: boolean;
  cameraShake: boolean;
}

export interface EnvironmentState {
  season: Season;
  weather: Weather;
  time: number;
}

export interface BusConfig {
  id: string;
  name: string;
  subtitle: string;
  color: string;
  maxSpeed: number;
  acceleration: number;
  braking: number;
  capacity: number;
  unlockAt: number;
}

export interface CareerSave {
  money: number;
  totalPassengers: number;
  shifts: number;
  reputation: number;
  selectedBus: string;
  odometer: number;
}

export interface StopData {
  id: number;
  name: string;
  t: number;
  position: THREE.Vector3;
  group: THREE.Group;
  waiting: number;
}

export interface HudData {
  speed: number;
  air: number;
  power: boolean;
  doorsOpen: boolean;
  parkingBrake: boolean;
  dewired: boolean;
  passengers: number;
  capacity: number;
  nextStop: string;
  leg: 'outbound' | 'inbound' | 'depot';
  depotArmed: boolean;
  distanceToStop: number;
  routeProgress: number;
  money: number;
  served: number;
  totalStops: number;
  time: string;
  weatherLabel: string;
  message: string;
  boarding: number;
  comfort: number;
  turn?: { distance: number; direction: 'left' | 'right'; angle: number };
  grip: number;
  timetable: { deltaMin: number; state: 'ontime' | 'early' | 'late' };
  stopRequested: boolean;
}
