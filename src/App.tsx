/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Trophy, 
  RotateCcw, 
  Play, 
  Pause, 
  Maximize, 
  Volume2, 
  VolumeX, 
  Cpu,
  Monitor
} from 'lucide-react';

// --- Constants & Config ---
const CAR_WIDTH = 2.0;
const CAR_HEIGHT = 1.0;
const CAR_LENGTH = 4.0;
const WHEEL_RADIUS = 0.4;
const NITRO_MAX = 100;
const NITRO_CONSUMPTION = 40; // per second
const NITRO_RECHARGE = 10; // per second
const DRIFT_POINTS_MULTIPLIER = 100;

// --- Physics Engine Interface ---
interface UserControls {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  brake: boolean;
  drift: boolean;
  nitro: boolean;
}

// --- Game Logic Class ---
class NitroDriftGame {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private world: CANNON.World;
  private carBody: CANNON.Body;
  private vehicle: CANNON.RaycastVehicle;
  private wheels: THREE.Group[] = [];
  private carGroup: THREE.Group;
  private controls: UserControls = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    brake: false,
    drift: false,
    nitro: false
  };

  private particles: THREE.Points[] = [];
  private nitroFlames: THREE.Mesh[] = [];
  private trailMeshes: THREE.Mesh[] = [];
  
  public speed: number = 0;
  public driftScore: number = 0;
  public currentNitro: number = NITRO_MAX;
  public isDrifting: boolean = false;
  public combo: number = 1;
  public fps: number = 0;

  private clock: THREE.Clock;
  private lastTime: number = 0;
  private frameCount: number = 0;
  private isPaused: boolean = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 2000);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
    this.world = new CANNON.World();
    this.carGroup = new THREE.Group();
    this.clock = new THREE.Clock();

    this.init();
  }

  private init() {
    // Renderer setup
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.container.appendChild(this.renderer.domElement);

    // Physics setup
    this.world.gravity.set(0, -9.82, 0);
    this.world.allowSleep = true;
    this.world.defaultContactMaterial.friction = 0.4;

    // Environment
    this.createEnvironment();
    this.createCar();
    this.createLights();

    // Start Loop
    this.animate();

    window.addEventListener('resize', this.onResize);
  }

  private createLights() {
    this.scene.background = new THREE.Color(0x050510);
    this.scene.fog = new THREE.FogExp2(0x050510, 0.002);

    const ambientLight = new THREE.AmbientLight(0x4040ff, 0.4);
    this.scene.add(ambientLight);

    const sunLight = new THREE.DirectionalLight(0xff00ff, 0.8);
    sunLight.position.set(100, 100, 50);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    this.scene.add(sunLight);
  }

  private createEnvironment() {
    // Floor
    const groundMat = new CANNON.Material('ground');
    const groundBody = new CANNON.Body({
      mass: 0,
      shape: new CANNON.Plane(),
      material: groundMat
    });
    groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(groundBody);

    const groundGeo = new THREE.PlaneGeometry(2000, 2000);
    const groundMaterial = new THREE.MeshStandardMaterial({ 
      color: 0x111111,
      roughness: 0.2,
      metalness: 0.8
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMaterial);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.receiveShadow = true;
    this.scene.add(groundMesh);

    // Grid effect
    const grid = new THREE.GridHelper(2000, 100, 0xff00ff, 0x333333);
    grid.position.y = 0.01;
    this.scene.add(grid);

    // Procedural City
    this.spawnBuildings();
  }

  private spawnBuildings() {
    const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
    const count = 400;
    for (let i = 0; i < count; i++) {
        const h = 5 + Math.random() * 50;
        const w = 5 + Math.random() * 10;
        const d = 5 + Math.random() * 10;
        
        const mesh = new THREE.Mesh(buildingGeo, new THREE.MeshStandardMaterial({
            color: new THREE.Color().setHSL(0.7 + Math.random() * 0.2, 0.8, 0.2),
            emissive: new THREE.Color().setHSL(0.7 + Math.random() * 0.2, 0.8, 0.1),
            roughness: 0.1
        }));
        
        mesh.scale.set(w, h, d);
        
        const angle = Math.random() * Math.PI * 2;
        const radius = 60 + Math.random() * 400;
        mesh.position.set(Math.cos(angle) * radius, h / 2, Math.sin(angle) * radius);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.scene.add(mesh);

        // Add neon windows
        if (Math.random() > 0.5) {
            const glow = new THREE.PointLight(Math.random() > 0.5 ? 0x00ffff : 0xff00ff, 50, 40);
            glow.position.copy(mesh.position);
            glow.position.y += h / 4;
            this.scene.add(glow);
        }
    }
  }

  private createCar() {
    // Body Physics
    const chassisShape = new CANNON.Box(new CANNON.Vec3(CAR_LENGTH / 2, CAR_HEIGHT / 2, CAR_WIDTH / 2));
    this.carBody = new CANNON.Body({ mass: 1500, shape: chassisShape });
    this.carBody.position.set(0, 4, 0);
    this.world.addBody(this.carBody);

    // Chassis Mesh
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.9, roughness: 0.2 });
    const chassisMesh = new THREE.Mesh(new THREE.BoxGeometry(CAR_LENGTH, CAR_HEIGHT, CAR_WIDTH), bodyMat);
    chassisMesh.castShadow = true;
    this.carGroup.add(chassisMesh);

    // Windshield
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x00ffff, transparent: true, opacity: 0.5 });
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.6, 1.8), glassMat);
    windshield.position.set(0.5, 0.6, 0);
    this.carGroup.add(windshield);

    // Spoiler
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.8, 1.8), bodyMat);
    spoiler.position.set(-1.8, 0.6, 0);
    this.carGroup.add(spoiler);

    // Headlights
    const headlightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2 });
    const hl1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.4), headlightMat);
    hl1.position.set(2, 0, 0.7);
    this.carGroup.add(hl1);
    const hl2 = hl1.clone();
    hl2.position.set(2, 0, -0.7);
    this.carGroup.add(hl2);

    const hlLight1 = new THREE.SpotLight(0xffffff, 50, 100, Math.PI / 6);
    hlLight1.position.set(2.1, 0, 0.7);
    hlLight1.target.position.set(30, -5, 0.7);
    this.carGroup.add(hlLight1);
    this.carGroup.add(hlLight1.target);

    // Raycast Vehicle
    this.vehicle = new CANNON.RaycastVehicle({
      chassisBody: this.carBody,
      indexForwardAxis: 0,
      indexRightAxis: 2,
      indexUpAxis: 1
    });

    const wheelOptions = {
      radius: WHEEL_RADIUS,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      suspensionStiffness: 30,
      suspensionRestLength: 0.3,
      frictionSlip: 5,
      dampingRelaxation: 2.3,
      dampingCompression: 4.4,
      maxSuspensionForce: 100000,
      rollInfluence: 0.01,
      axleLocal: new CANNON.Vec3(0, 0, 1),
      chassisConnectionPointLocal: new CANNON.Vec3(1, 1, 0),
      maxSuspensionTravel: 0.3,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true
    };

    // Front Left
    wheelOptions.chassisConnectionPointLocal.set(1.5, -0.2, 1);
    this.vehicle.addWheel(wheelOptions);
    // Front Right
    wheelOptions.chassisConnectionPointLocal.set(1.5, -0.2, -1);
    this.vehicle.addWheel(wheelOptions);
    // Rear Left
    wheelOptions.chassisConnectionPointLocal.set(-1.5, -0.2, 1);
    this.vehicle.addWheel(wheelOptions);
    // Rear Right
    wheelOptions.chassisConnectionPointLocal.set(-1.5, -0.2, -1);
    this.vehicle.addWheel(wheelOptions);

    this.vehicle.addToWorld(this.world);

    // Wheel Meshes
    const wheelGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.4, 20);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111 });

    this.vehicle.wheelInfos.forEach(() => {
      const g = new THREE.Group();
      const m = new THREE.Mesh(wheelGeo, wheelMat);
      m.castShadow = true;
      g.add(m);
      this.wheels.push(g);
      this.scene.add(g);
    });

    this.scene.add(this.carGroup);

    // Nitro Flames - Hidden initially
    const flameGeo = new THREE.ConeGeometry(0.1, 0.4, 8);
    flameGeo.rotateX(-Math.PI / 2);
    const flameMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    const f1 = new THREE.Mesh(flameGeo, flameMat);
    f1.position.set(-2, -0.2, 0.5);
    f1.visible = false;
    this.carGroup.add(f1);
    const f2 = f1.clone();
    f2.position.set(-2, -0.2, -0.5);
    this.carGroup.add(f2);
    this.nitroFlames = [f1, f2];
  }

  private updatePhysics(dt: number) {
    if (this.isPaused) return;

    let engineForce = 0;
    let brakeForce = 0;
    let steering = 0;

    const maxSteer = 0.5;
    const maxForce = 2500;
    const nitroForce = 5000;

    if (this.controls.forward) engineForce = maxForce;
    if (this.controls.backward) engineForce = -maxForce / 2;
    if (this.controls.brake) brakeForce = 150;

    if (this.controls.left) steering = maxSteer;
    if (this.controls.right) steering = -maxSteer;

    // Nitro handling
    if (this.controls.nitro && this.currentNitro > 0) {
      engineForce += nitroForce;
      this.currentNitro -= NITRO_CONSUMPTION * dt;
      this.nitroFlames.forEach(f => f.visible = true);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 90, 0.1);
    } else {
      this.currentNitro = Math.min(NITRO_MAX, this.currentNitro + NITRO_RECHARGE * dt);
      this.nitroFlames.forEach(f => f.visible = false);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 75, 0.05);
    }
    this.camera.updateProjectionMatrix();

    // Drifting logic - decrease rear friction
    this.isDrifting = this.controls.drift && Math.abs(this.speed) > 10;
    const friction = this.isDrifting ? 1.5 : 4.5;
    this.vehicle.wheelInfos[2].frictionSlip = friction;
    this.vehicle.wheelInfos[3].frictionSlip = friction;

    this.vehicle.applyEngineForce(engineForce, 2);
    this.vehicle.applyEngineForce(engineForce, 3);
    this.vehicle.setSteeringValue(steering, 0);
    this.vehicle.setSteeringValue(steering, 1);
    this.vehicle.setBrake(brakeForce, 0);
    this.vehicle.setBrake(brakeForce, 1);
    this.vehicle.setBrake(brakeForce, 2);
    this.vehicle.setBrake(brakeForce, 3);

    this.world.step(1 / 60, dt);

    // Update Visuals
    this.carGroup.position.copy(this.carBody.position as any);
    this.carGroup.quaternion.copy(this.carBody.quaternion as any);

    for (let i = 0; i < this.vehicle.wheelInfos.length; i++) {
        this.vehicle.updateWheelTransform(i);
        const t = this.vehicle.wheelInfos[i].worldTransform;
        this.wheels[i].position.copy(t.position as any);
        this.wheels[i].quaternion.copy(t.quaternion as any);
    }

    this.speed = Math.floor(this.carBody.velocity.length() * 3.6);
    
    // Drift Scoring
    if (this.isDrifting) {
       this.driftScore += Math.floor(Math.abs(steering) * this.speed * dt * DRIFT_POINTS_MULTIPLIER);
       this.spawnSmoke();
    }
  }

  private spawnSmoke() {
      // Very simple particle spawn for performance
      const smokeGeo = new THREE.SphereGeometry(0.1, 4, 4);
      const smokeMat = new THREE.MeshBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.5 });
      const smoke = new THREE.Mesh(smokeGeo, smokeMat);
      smoke.position.copy(this.carBody.position as any);
      smoke.position.y -= 0.5;
      this.scene.add(smoke);
      
      const startScale = 1;
      let age = 0;
      const animateSmoke = () => {
          age += 0.05;
          smoke.scale.setScalar(startScale + age);
          smoke.material.opacity = 0.5 - age/2;
          if (age < 1) {
              requestAnimationFrame(animateSmoke);
          } else {
              this.scene.remove(smoke);
              smoke.geometry.dispose();
              (smoke.material as THREE.Material).dispose();
          }
      };
      animateSmoke();
  }

  private onResize = () => {
    this.camera.aspect = this.container.clientWidth / this.container.clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
  };

  private animate = () => {
    const time = performance.now();
    const dt = (time - this.lastTime) / 1000;
    this.lastTime = time;

    this.frameCount++;
    if (time > this.lastTime + 1000) {
        this.fps = this.frameCount;
        this.frameCount = 0;
    }

    if (!this.isPaused) {
        this.updatePhysics(dt || 1/60);
        this.updateCamera();
    }

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(this.animate);
  };

  private updateCamera() {
      const relativeCameraOffset = new THREE.Vector3(-10, 5, 0);
      const cameraOffset = relativeCameraOffset.applyMatrix4(this.carGroup.matrixWorld);
      
      this.camera.position.lerp(cameraOffset, 0.1);
      this.camera.lookAt(this.carGroup.position);
      
      // Dynamic FOV based on speed
      const targetFov = 75 + (this.speed / 200) * 20;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 0.1);
      
      // Camera shake at high speed
      if (this.speed > 150) {
          this.camera.position.x += (Math.random() - 0.5) * 0.1;
          this.camera.position.y += (Math.random() - 0.5) * 0.1;
      }
      
      this.camera.updateProjectionMatrix();
  }

  public setControl(key: keyof UserControls, value: boolean) {
    this.controls[key] = value;
  }

  public resetGame() {
      this.carBody.position.set(0, 4, 0);
      this.carBody.velocity.set(0, 0, 0);
      this.carBody.angularVelocity.set(0, 0, 0);
      this.carBody.quaternion.set(0, 0, 0, 1);
      this.driftScore = 0;
  }

  public togglePause() {
      this.isPaused = !this.isPaused;
      return this.isPaused;
  }

  public dispose() {
      window.removeEventListener('resize', this.onResize);
      this.renderer.dispose();
      if (this.container.contains(this.renderer.domElement)) {
          this.container.removeChild(this.renderer.domElement);
      }
  }
}

// --- React GUI Component ---
export default function App() {
    const containerRef = useRef<HTMLDivElement>(null);
    const gameRef = useRef<NitroDriftGame | null>(null);
    
    const [speed, setSpeed] = useState(0);
    const [nitro, setNitro] = useState(100);
    const [score, setScore] = useState(0);
    const [isPaused, setIsPaused] = useState(false);
    const [isLandscape, setIsLandscape] = useState(true);
    const [isDrifting, setIsDrifting] = useState(false);

    useEffect(() => {
        if (!containerRef.current) return;
        
        const game = new NitroDriftGame(containerRef.current);
        gameRef.current = game;

        const handleKeyDown = (e: KeyboardEvent) => {
            switch(e.code) {
                case 'KeyW': game.setControl('forward', true); break;
                case 'KeyS': game.setControl('backward', true); break;
                case 'KeyA': game.setControl('left', true); break;
                case 'KeyD': game.setControl('right', true); break;
                case 'Space': game.setControl('drift', true); break;
                case 'ShiftLeft': game.setControl('nitro', true); break;
                case 'Escape': setIsPaused(game.togglePause()); break;
            }
        };

        const handleKeyUp = (e: KeyboardEvent) => {
            switch(e.code) {
                case 'KeyW': game.setControl('forward', false); break;
                case 'KeyS': game.setControl('backward', false); break;
                case 'KeyA': game.setControl('left', false); break;
                case 'KeyD': game.setControl('right', false); break;
                case 'Space': game.setControl('drift', false); break;
                case 'ShiftLeft': game.setControl('nitro', false); break;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);

        const checkOrientation = () => {
            setIsLandscape(window.innerWidth > window.innerHeight);
        };
        checkOrientation();
        window.addEventListener('resize', checkOrientation);

        const updateInterval = setInterval(() => {
            setSpeed(game.speed);
            setNitro(game.currentNitro);
            setScore(game.driftScore);
            setIsDrifting(game.isDrifting);
        }, 50);

        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
            window.removeEventListener('resize', checkOrientation);
            clearInterval(updateInterval);
            game.dispose();
        };
    }, []);

    const handleTouch = useCallback((control: keyof UserControls, value: boolean) => {
        gameRef.current?.setControl(control, value);
    }, []);

    const togglePause = () => {
        if (gameRef.current) {
            setIsPaused(gameRef.current.togglePause());
        }
    };

    const restart = () => {
        gameRef.current?.resetGame();
        setIsPaused(false);
    };

    return (
        <div className="relative w-full h-screen bg-black overflow-hidden select-none touch-none">
            {/* Game Canvas */}
            <div ref={containerRef} className="absolute inset-0 z-0" />

            {/* UI Overlay */}
            <AnimatePresence>
                {!isLandscape && (
                    <motion.div 
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center text-white text-center p-8"
                    >
                        <RotateCcw className="w-16 h-16 mb-4 animate-spin-slow" />
                        <h2 className="text-2xl font-bold mb-2 uppercase tracking-tighter">Please Rotate Your Device</h2>
                        <p className="opacity-70">Nitro Drift 3D requires landscape mode for the best experience.</p>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* HUD */}
            <div className={`absolute inset-0 p-4 flex flex-col justify-between pointer-events-none transition-opacity duration-300 ${isPaused ? 'opacity-0' : 'opacity-100'}`}>
                {/* Top Bar */}
                <div className="flex justify-between items-start">
                    <div className="flex flex-col gap-2">
                        <div className="bg-black/50 backdrop-blur-md border-l-4 border-cyan-500 p-3 rounded-r-lg">
                            <div className="text-[10px] text-cyan-400 font-bold uppercase tracking-widest">Drift Score</div>
                            <div className="text-3xl font-black text-white italic">
                                {score.toLocaleString()}
                                {isDrifting && (
                                    <motion.span 
                                        animate={{ scale: [1, 1.2, 1] }}
                                        transition={{ repeat: Infinity, duration: 0.5 }}
                                        className="ml-2 text-yellow-400 text-sm not-italic"
                                    >
                                        DRIFTING!
                                    </motion.span>
                                )}
                            </div>
                        </div>
                    </div>

                    <button 
                        onClick={togglePause}
                        className="bg-black/50 backdrop-blur-md p-3 rounded-full border border-white/20 pointer-events-auto hover:bg-white/10 active:scale-95"
                    >
                        {isPaused ? <Play className="text-white" /> : <Pause className="text-white" />}
                    </button>
                </div>

                {/* Bottom Bar: Speed & Nitro */}
                <div className="flex flex-col items-center mb-4">
                    <div className="relative flex flex-col items-center">
                        <div className="text-6xl font-black text-white italic tracking-tighter drop-shadow-[0_0_10px_rgba(0,255,255,0.5)]">
                            {speed} <span className="text-sm not-italic font-bold opacity-50 uppercase">km/h</span>
                        </div>
                        
                        {/* Nitro Bar */}
                        <div className="w-64 h-2 bg-black/50 border border-white/10 rounded-full mt-2 overflow-hidden backdrop-blur-sm">
                            <motion.div 
                                className="h-full bg-linear-to-r from-cyan-600 via-blue-400 to-white shadow-[0_0_15px_rgba(6,182,212,0.8)]"
                                initial={{ width: '100%' }}
                                animate={{ width: `${nitro}%` }}
                                transition={{ ease: "easeOut" }}
                            />
                        </div>
                        <div className="text-[10px] text-cyan-400 font-bold uppercase tracking-widest mt-1">Nitro Boost</div>
                    </div>
                </div>

                {/* Mobile Controls */}
                <div className="absolute inset-0 flex justify-between items-end p-8 sm:hidden px-12 pb-12">
                    {/* Steer Side */}
                    <div className="flex gap-4 pointer-events-auto">
                        <ControlButton icon={null} label="L" onDown={() => handleTouch('left', true)} onUp={() => handleTouch('left', false)} />
                        <ControlButton icon={null} label="R" onDown={() => handleTouch('right', true)} onUp={() => handleTouch('right', false)} />
                    </div>

                    {/* Action Side */}
                    <div className="grid grid-cols-2 gap-4 pointer-events-auto translate-y-4">
                         <ControlButton wide color="bg-red-500/20 border-red-500/50" icon={null} label="BRAKE" onDown={() => handleTouch('backward', true)} onUp={() => handleTouch('backward', false)} />
                         <ControlButton wide color="bg-green-500/20 border-green-500/50" icon={null} label="GAS" onDown={() => handleTouch('forward', true)} onUp={() => handleTouch('forward', false)} />
                         <ControlButton wide color="bg-orange-500/20 border-orange-500/50" icon={null} label="DRIFT" onDown={() => handleTouch('drift', true)} onUp={() => handleTouch('drift', false)} />
                         <ControlButton wide color="bg-cyan-500/20 border-cyan-500/50" icon={null} label="NITRO" onDown={() => handleTouch('nitro', true)} onUp={() => handleTouch('nitro', false)} />
                    </div>
                </div>
            </div>

            {/* Pause Menu */}
            <AnimatePresence>
                {isPaused && (
                    <motion.div 
                        initial={{ opacity: 0, scale: 1.1 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 1.1 }}
                        className="fixed inset-0 z-40 bg-black/80 backdrop-blur-xl flex flex-col items-center justify-center"
                    >
                        <h1 className="text-7xl font-black text-white italic tracking-tighter mb-12 drop-shadow-[0_0_20px_rgba(255,0,255,0.8)]">
                            NITRO <span className="text-cyan-400">DRIFT</span> 3D
                        </h1>
                        
                        <div className="flex flex-col gap-4 w-64">
                            <MenuButton label="Resume" onClick={togglePause} primary />
                            <MenuButton label="Restart" onClick={restart} />
                            <div className="grid grid-cols-2 gap-4 mt-8 opacity-50">
                                <ControlHint label="W/GAS" icon={<Cpu className="w-4 h-4" />} />
                                <ControlHint label="S/BRK" icon={<Cpu className="w-4 h-4" />} />
                                <ControlHint label="SPACE/DRIFT" icon={<Cpu className="w-4 h-4" />} />
                                <ControlHint label="SHIFT/NITRO" icon={<Cpu className="w-4 h-4" />} />
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
}

// --- UI Sub-components ---

function ControlButton({ label, onDown, onUp, color, wide }: { label: string, onDown: () => void, onUp: () => void, color?: string, icon?: any, wide?: boolean }) {
    return (
        <div 
            onTouchStart={(e) => { e.preventDefault(); onDown(); }}
            onTouchEnd={(e) => { e.preventDefault(); onUp(); }}
            onMouseDown={onDown}
            onMouseUp={onUp}
            className={`
                ${wide ? 'w-24 h-16' : 'w-20 h-20'} 
                ${color || 'bg-white/5 border-white/20'} 
                flex items-center justify-center rounded-2xl border-2 backdrop-blur-md
                active:scale-90 transition-transform duration-75
            `}
        >
            <span className="text-white font-black italic tracking-tighter text-xs">{label}</span>
        </div>
    );
}

function MenuButton({ label, onClick, primary }: { label: string, onClick: () => void, primary?: boolean }) {
    return (
        <button 
            onClick={onClick}
            className={`
                w-full py-4 rounded-xl font-black italic uppercase tracking-tighter text-xl transition-all
                ${primary ? 'bg-cyan-500 text-black hover:bg-cyan-400' : 'bg-white/10 text-white hover:bg-white/20 border border-white/10'}
                active:scale-95
            `}
        >
            {label}
        </button>
    );
}

function ControlHint({ label, icon }: { label: string, icon: React.ReactNode }) {
    return (
        <div className="flex flex-col items-center">
            <div className="bg-white/10 p-2 rounded-lg mb-1">{icon}</div>
            <span className="text-[10px] text-white/70 font-bold uppercase tracking-widest">{label}</span>
        </div>
    );
}
