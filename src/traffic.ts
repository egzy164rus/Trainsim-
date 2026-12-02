import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { World } from './world';
import type { Trolleybus } from './bus';

interface Vehicle {
  root: THREE.Group;
  t: number;
  lane: number;
  direction: 1 | -1;
  speed: number;
  cruise: number;
  length: number;
  bus: boolean;
}

export class TrafficSystem {
  readonly group = new THREE.Group();
  private vehicles: Vehicle[] = [];
  private busModel?: THREE.Group;
  private readonly carColors = ['#d7d9d6', '#315571', '#9e3f3b', '#d2a43b', '#30363b', '#697d68'];

  constructor(private world: World) {
    this.group.name = 'City traffic';
    world.scene.add(this.group);
  }

  async load() {
    try {
      const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}assets/models/city-bus-lowpoly.glb`);
      this.busModel = gltf.scene;
    } catch {
      console.warn('Traffic bus model could not be loaded.');
    }
  }

  spawn() {
    for (let i = 0; i < 15; i++) {
      const bus = i === 3 || i === 11;
      const direction: 1 | -1 = i % 3 === 0 ? -1 : 1;
      const lane = direction === 1 ? 2.7 : -2.7;
      const root = bus ? this.createBus(i) : this.createCar(i);
      this.group.add(root);
      this.vehicles.push({
        root,
        t: (i + 0.7) / 15,
        lane: lane + (Math.random() - 0.5) * 0.25,
        direction,
        speed: 7 + Math.random() * 5,
        cruise: bus ? 9 + Math.random() * 3 : 10 + Math.random() * 6,
        length: bus ? 8 : 4.3,
        bus,
      });
    }
  }

  private createCar(index: number) {
    const group = new THREE.Group();
    const color = this.carColors[index % this.carColors.length];
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.78, 0.62, 4.25),
      new THREE.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.38 }),
    );
    body.position.y = 0.72;
    group.add(body);
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 0.62, 2.05),
      new THREE.MeshStandardMaterial({
        color: '#233b47',
        metalness: 0.55,
        roughness: 0.16,
      }),
    );
    cabin.position.set(0, 1.27, -0.2);
    group.add(cabin);
    const bumperMat = new THREE.MeshStandardMaterial({ color: '#202529', roughness: 0.65 });
    for (const z of [-2.13, 2.13]) {
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.16, 0.12), bumperMat);
      bumper.position.set(0, 0.53, z);
      group.add(bumper);
    }
    const wheelGeometry = new THREE.CylinderGeometry(0.34, 0.34, 0.2, 12);
    const wheelMaterial = new THREE.MeshStandardMaterial({ color: '#151719', roughness: 0.95 });
    for (const x of [-0.86, 0.86]) {
      for (const z of [-1.35, 1.35]) {
        const wheel = new THREE.Mesh(wheelGeometry, wheelMaterial);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, 0.4, z);
        group.add(wheel);
      }
    }
    const lightMaterial = new THREE.MeshStandardMaterial({
      color: '#fff2c4',
      emissive: '#ffedba',
      emissiveIntensity: 0.35,
    });
    for (const x of [-0.58, 0.58]) {
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.17, 0.05), lightMaterial);
      light.position.set(x, 0.83, 2.14);
      group.add(light);
    }
    return group;
  }

  private createBus(index: number) {
    const group = new THREE.Group();
    if (this.busModel) {
      const model = this.busModel.clone(true);
      model.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          const material = object.material as THREE.MeshStandardMaterial;
          if (material?.name === 'Kit terracotta') {
            const livery = material.clone();
            livery.color.set(index === 3 ? '#d6d9d2' : '#d3a43b');
            object.material = livery;
          }
        }
      });
      group.add(model);
    } else {
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(2.5, 2.75, 7.9),
        new THREE.MeshStandardMaterial({ color: '#c8d0ca', roughness: 0.55 }),
      );
      body.position.y = 1.55;
      group.add(body);
    }
    return group;
  }

  update(dt: number, player: Trolleybus, playerT: number) {
    let collision = false;
    for (const vehicle of this.vehicles) {
      let targetSpeed = vehicle.cruise;
      const playerDelta = (playerT - vehicle.t + 1) % 1;
      const playerAhead = playerDelta * this.world.routeLength;
      if (
        vehicle.direction === 1 &&
        Math.abs(vehicle.lane - 2.7) < 1.25 &&
        playerAhead > 0 &&
        playerAhead < 18
      ) {
        targetSpeed = Math.min(targetSpeed, Math.max(0, player.speed - 1));
        if (playerAhead < 8) targetSpeed = 0;
      }
      for (const other of this.vehicles) {
        if (other === vehicle || other.direction !== vehicle.direction) continue;
        if (Math.abs(other.lane - vehicle.lane) > 0.8) continue;
        const delta = ((other.t - vehicle.t) * vehicle.direction + 1) % 1;
        const distance = delta * this.world.routeLength;
        if (distance > 0 && distance < vehicle.length + 7) {
          targetSpeed = Math.min(targetSpeed, Math.max(0, other.speed - 1));
          if (distance < vehicle.length + 2) targetSpeed = 0;
        }
      }
      vehicle.speed = THREE.MathUtils.damp(vehicle.speed, targetSpeed, 1.7, dt);
      vehicle.t =
        (vehicle.t + (vehicle.direction * vehicle.speed * dt) / this.world.routeLength + 1) % 1;
      const frame = this.world.getRouteFrame(vehicle.t);
      vehicle.root.position.copy(frame.position).addScaledVector(frame.lateral, vehicle.lane);
      vehicle.root.rotation.y = frame.heading + (vehicle.direction === -1 ? Math.PI : 0);
      const distanceToPlayer = vehicle.root.position.distanceTo(player.root.position);
      if (distanceToPlayer < vehicle.length / 2 + 1 && Math.abs(player.speed) > 0.5) {
        collision = true;
      }
    }
    return collision;
  }

  reset() {
    this.vehicles.forEach((vehicle, index) => {
      vehicle.t = (index + 0.7) / this.vehicles.length;
      vehicle.speed = 0;
    });
  }
}
