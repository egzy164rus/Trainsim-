import * as THREE from 'three';
import type { StopData } from './types';
import type { World } from './world';

interface WalkingPassenger {
  root: THREE.Group;
  target: THREE.Vector3;
  life: number;
}

interface CrowdTransform {
  position: THREE.Vector3;
  rotation: number;
  scale: number;
  color: THREE.Color;
}

export class PassengerSystem {
  private walkers: WalkingPassenger[] = [];
  private readonly crowdTransforms: CrowdTransform[][] = [];
  private readonly bodyInstances: THREE.InstancedMesh;
  private readonly headInstances: THREE.InstancedMesh;
  private readonly bodyGeometry = new THREE.CapsuleGeometry(0.2, 0.62, 3, 7);
  private readonly headGeometry = new THREE.SphereGeometry(0.17, 8, 6);
  private readonly skinMaterial = new THREE.MeshStandardMaterial({ color: '#d5aa83', roughness: 1 });
  private readonly bodyMaterials = ['#35556e', '#8a4c42', '#59633e', '#5c4b70', '#8b763f'].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 1 }),
  );
  private readonly dummy = new THREE.Object3D();

  constructor(private world: World) {
    const perStop = 12;
    this.bodyInstances = new THREE.InstancedMesh(
      this.bodyGeometry,
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1 }),
      world.stops.length * perStop,
    );
    this.headInstances = new THREE.InstancedMesh(
      this.headGeometry,
      this.skinMaterial,
      world.stops.length * perStop,
    );
    this.bodyInstances.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.headInstances.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    this.bodyInstances.name = 'Waiting passengers';
    this.headInstances.name = 'Waiting passenger heads';
    world.scene.add(this.bodyInstances, this.headInstances);

    world.stops.forEach((stop, stopIndex) => {
      stop.group.updateWorldMatrix(true, false);
      const transforms: CrowdTransform[] = [];
      for (let i = 0; i < perStop; i++) {
        transforms.push({
          position: new THREE.Vector3(-0.7 + Math.random() * 1.4, 0.23, -3 + Math.random() * 6),
          rotation: (Math.random() - 0.5) * 1.5,
          scale: 0.88 + Math.random() * 0.17,
          color: new THREE.Color(this.bodyMaterials[(stopIndex * perStop + i) % this.bodyMaterials.length].color),
        });
      }
      this.crowdTransforms.push(transforms);
    });
    this.sync(world.stops);
  }

  private createPerson(index: number) {
    const person = new THREE.Group();
    const body = new THREE.Mesh(this.bodyGeometry, this.bodyMaterials[index % this.bodyMaterials.length]);
    body.position.y = 0.58;
    const head = new THREE.Mesh(this.headGeometry, this.skinMaterial);
    head.position.y = 1.12;
    person.add(body, head);
    const scale = 0.88 + Math.random() * 0.17;
    person.scale.setScalar(scale);
    return person;
  }

  sync(stops: StopData[]) {
    const yAxis = new THREE.Vector3(0, 1, 0);
    let instance = 0;
    stops.forEach((stop, stopIndex) => {
      stop.group.updateWorldMatrix(true, false);
      this.crowdTransforms[stopIndex].forEach((transform, personIndex) => {
        const visible = personIndex < Math.min(stop.waiting, 12);
        const scale = visible ? transform.scale : 0.0001;
        const worldPosition = stop.group.localToWorld(transform.position.clone());
        const rotation = new THREE.Quaternion().setFromAxisAngle(
          yAxis,
          stop.group.rotation.y + transform.rotation,
        );
        this.dummy.position.copy(worldPosition);
        this.dummy.position.y += 0.58 * scale;
        this.dummy.quaternion.copy(rotation);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        this.bodyInstances.setMatrixAt(instance, this.dummy.matrix);
        this.dummy.position.y = worldPosition.y + 1.12 * scale;
        this.dummy.updateMatrix();
        this.headInstances.setMatrixAt(instance, this.dummy.matrix);
        this.bodyInstances.setColorAt(instance, transform.color);
        instance += 1;
      });
    });
    this.bodyInstances.instanceMatrix.needsUpdate = true;
    this.headInstances.instanceMatrix.needsUpdate = true;
    if (this.bodyInstances.instanceColor) this.bodyInstances.instanceColor.needsUpdate = true;
  }

  spawnAlighting(origin: THREE.Vector3, stop: StopData, count: number) {
    for (let i = 0; i < Math.min(count, 6); i++) {
      const root = this.createPerson(Math.floor(Math.random() * 20));
      root.position.copy(origin);
      root.position.z += (Math.random() - 0.5) * 1.8;
      root.position.y = 0;
      const target = stop.group.localToWorld(
        new THREE.Vector3(-0.4 + Math.random(), 0.23, -2.5 + Math.random() * 5),
      );
      this.world.scene.add(root);
      this.walkers.push({ root, target, life: 9 });
    }
  }

  update(dt: number) {
    this.walkers = this.walkers.filter((walker) => {
      walker.life -= dt;
      const flatTarget = walker.target.clone();
      flatTarget.y = walker.root.position.y;
      const direction = flatTarget.sub(walker.root.position);
      const distance = direction.length();
      if (distance > 0.12) {
        direction.normalize();
        walker.root.position.addScaledVector(direction, Math.min(distance, dt * 1.45));
        walker.root.rotation.y = Math.atan2(direction.x, direction.z);
        walker.root.position.y = Math.abs(Math.sin(walker.life * 7)) * 0.035;
      }
      if (walker.life <= 0) {
        this.world.scene.remove(walker.root);
        return false;
      }
      return true;
    });
  }
}
