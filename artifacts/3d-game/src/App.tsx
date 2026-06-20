import { Suspense, useRef, useState, useEffect, useMemo, useCallback } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, KeyboardControls, useKeyboardControls } from "@react-three/drei";
import * as THREE from "three";

// ─── Types ────────────────────────────────────────────────────────────────────
type GameState = "TAP_TO_BEGIN" | "INTRO" | "EXPLORATION" | "MEASURING" | "COLLAPSED" | "RESULT";

// ─── Audio Engine ─────────────────────────────────────────────────────────────
let audioCtx: AudioContext | null = null;
let droneOsc: OscillatorNode | null = null;
let droneGain: GainNode | null = null;

function initAudio() {
  try {
    audioCtx = new AudioContext();
    droneOsc = audioCtx.createOscillator();
    droneGain = audioCtx.createGain();
    droneOsc.type = "sine";
    droneOsc.frequency.value = 55;
    droneGain.gain.value = 0.018;
    droneOsc.connect(droneGain).connect(audioCtx.destination);
    droneOsc.start();
  } catch {}
}

function heartbeat() {
  if (!audioCtx) return;
  try {
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.3, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
    const o = audioCtx.createOscillator();
    o.frequency.value = 75;
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.25);
    setTimeout(() => {
      if (!audioCtx) return;
      const g2 = audioCtx.createGain();
      g2.gain.setValueAtTime(0.2, audioCtx.currentTime);
      g2.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.2);
      const o2 = audioCtx.createOscillator();
      o2.frequency.value = 60;
      o2.connect(g2).connect(audioCtx.destination);
      o2.start(); o2.stop(audioCtx.currentTime + 0.2);
    }, 200);
  } catch {}
}

function collapseSweep() {
  if (!audioCtx) return;
  try {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.setValueAtTime(150, audioCtx.currentTime);
    o.frequency.linearRampToValueAtTime(700, audioCtx.currentTime + 2.5);
    g.gain.setValueAtTime(0.2, audioCtx.currentTime);
    g.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 2.5);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 2.5);
  } catch {}
}

function successChord() {
  if (!audioCtx) return;
  try {
    [261.6, 329.6, 392.0].forEach((freq, i) => {
      const o = audioCtx!.createOscillator();
      const g = audioCtx!.createGain();
      g.gain.setValueAtTime(0, audioCtx!.currentTime + i * 0.08);
      g.gain.linearRampToValueAtTime(0.12, audioCtx!.currentTime + i * 0.08 + 0.1);
      g.gain.linearRampToValueAtTime(0, audioCtx!.currentTime + 1.8);
      o.frequency.value = freq;
      o.connect(g).connect(audioCtx!.destination);
      o.start(audioCtx!.currentTime + i * 0.08);
      o.stop(audioCtx!.currentTime + 1.8);
    });
  } catch {}
}

function flagPlantSound() {
  if (!audioCtx) return;
  try {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 120;
    g.gain.setValueAtTime(0.3, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.3);
  } catch {}
}

// ─── Stars ────────────────────────────────────────────────────────────────────
function Stars({ count = 600 }: { count?: number }) {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 80;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = r * Math.cos(phi);
    }
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return g;
  }, [count]);

  const mat = useMemo(() => new THREE.PointsMaterial({ color: 0xffffff, size: 0.15, sizeAttenuation: true }), []);

  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);

  return <points geometry={geo} material={mat} />;
}

// ─── Earth (procedural shader) ────────────────────────────────────────────────
const EARTH_VERT = /* glsl */`
  varying vec3 vNorm;
  varying vec3 vPos;
  void main(){
    vNorm = normalize(normalMatrix * normal);
    vPos  = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  }
`;
const EARTH_FRAG = /* glsl */`
  varying vec3 vNorm;
  varying vec3 vPos;
  uniform float uTime;

  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){
    vec2 i=floor(p); vec2 f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
  }
  float fbm(vec2 p){
    float v=0.0,a=0.5;
    for(int i=0;i<6;i++){v+=a*noise(p);p*=2.1;a*=0.5;}
    return v;
  }
  void main(){
    vec3 n = normalize(vPos);
    float lat = asin(clamp(n.y,-1.0,1.0));
    float lon = atan(n.z, n.x);
    vec2 uv = vec2((lon/3.14159+1.0)*0.5, (lat/1.5708+1.0)*0.5);

    // Continent mask
    float cont = fbm(uv*3.2+vec2(1.7,0.9));
    cont = smoothstep(0.44,0.52,cont);

    // Detail land noise
    float detail = fbm(uv*9.0+vec2(3.1,2.7));

    // Colors
    vec3 deepOcean  = vec3(0.03,0.14,0.48);
    vec3 shallowSea = vec3(0.06,0.28,0.62);
    float depthN = fbm(uv*2.0);
    vec3 ocean = mix(deepOcean, shallowSea, depthN*0.6);

    vec3 lowland  = mix(vec3(0.13,0.38,0.09), vec3(0.18,0.42,0.12), detail);
    vec3 highland = mix(vec3(0.28,0.22,0.10), vec3(0.42,0.32,0.14), detail);
    float elev = fbm(uv*5.0+vec2(0.5));
    vec3 land = mix(lowland, highland, smoothstep(0.45,0.65,elev));

    // Desert/sand patches
    float desert = fbm(uv*4.0+vec2(5.0,1.0));
    vec3 desertCol = vec3(0.72,0.60,0.28);
    land = mix(land, desertCol, smoothstep(0.6,0.75,desert)*cont);

    // Ice caps
    float ice = smoothstep(0.68,0.90,abs(n.y));
    vec3 iceCol = vec3(0.88,0.93,1.0);

    vec3 col = mix(ocean, land, cont);
    col = mix(col, iceCol, ice);

    // Lighting from upper-right (fake sun)
    vec3 lightDir = normalize(vec3(2.0,1.0,1.5));
    float diff = max(dot(vNorm, lightDir),0.0);
    float amb  = 0.12;

    // Ocean specular
    float spec = 0.0;
    if(cont<0.3){
      vec3 h = normalize(lightDir + vec3(0,0,1));
      spec = pow(max(dot(vNorm,h),0.0),80.0)*0.5*(1.0-cont);
    }
    // City lights on night side (faint)
    float night = max(0.0, -dot(vNorm,lightDir));
    float cityNoise = fbm(uv*12.0+vec2(7.0));
    float cities = smoothstep(0.65,0.8,cityNoise)*cont*night*0.6;

    col = col*(amb + diff*0.88) + vec3(spec) + vec3(1.0,0.85,0.4)*cities;
    gl_FragColor = vec4(col,1.0);
  }
`;

const CLOUD_VERT = /* glsl */`
  varying vec3 vPos;
  uniform float uTime;
  void main(){
    vPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  }
`;
const CLOUD_FRAG = /* glsl */`
  varying vec3 vPos;
  uniform float uTime;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){
    vec2 i=floor(p); vec2 f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
  }
  float fbm(vec2 p){
    float v=0.0,a=0.5;
    for(int i=0;i<4;i++){v+=a*noise(p);p*=2.0;a*=0.5;}
    return v;
  }
  void main(){
    vec3 n = normalize(vPos);
    float lat = asin(clamp(n.y,-1.0,1.0));
    float lon = atan(n.z, n.x);
    vec2 uv = vec2((lon/3.14159+1.0)*0.5+uTime*0.004, (lat/1.5708+1.0)*0.5);
    float cloud = fbm(uv*4.0);
    float alpha = smoothstep(0.5,0.65,cloud)*0.75;
    gl_FragColor = vec4(1.0,1.0,1.0,alpha);
  }
`;

function Earth({ position = [-6, 2, -15] as [number,number,number], scale = 1 }) {
  const earthRef = useRef<THREE.Mesh>(null);
  const cloudRef = useRef<THREE.Mesh>(null);
  const earthMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: EARTH_VERT,
    fragmentShader: EARTH_FRAG,
    uniforms: { uTime: { value: 0 } },
  }), []);
  const cloudMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
  }), []);

  useFrame((_, dt) => {
    if (earthRef.current) earthRef.current.rotation.y += dt * 0.05;
    if (cloudRef.current) cloudRef.current.rotation.y += dt * 0.03;
    earthMat.uniforms.uTime.value += dt;
    cloudMat.uniforms.uTime.value += dt;
  });

  useEffect(() => () => { earthMat.dispose(); cloudMat.dispose(); }, [earthMat, cloudMat]);

  return (
    <group position={position} scale={scale}>
      {/* Earth surface with procedural continents */}
      <mesh ref={earthRef} material={earthMat}>
        <sphereGeometry args={[2.5, 64, 64]} />
      </mesh>
      {/* Procedural clouds */}
      <mesh ref={cloudRef} material={cloudMat}>
        <sphereGeometry args={[2.56, 48, 48]} />
      </mesh>
      {/* Atmosphere rim glow */}
      <mesh>
        <sphereGeometry args={[2.68, 32, 32]} />
        <meshPhongMaterial color={0x3366ff} transparent opacity={0.13} side={THREE.BackSide} depthWrite={false} />
      </mesh>
      {/* Outer haze */}
      <mesh>
        <sphereGeometry args={[2.75, 24, 24]} />
        <meshPhongMaterial color={0x4488ff} transparent opacity={0.05} side={THREE.BackSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

// ─── Moon Shader (Bloch Sphere surface) ──────────────────────────────────────
const MOON_VERT = /* glsl */`
  varying vec3 vNorm;
  varying vec3 vPos;
  void main(){
    vNorm = normalize(normalMatrix * normal);
    vPos  = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  }
`;
const MOON_FRAG = /* glsl */`
  varying vec3 vNorm;
  varying vec3 vPos;
  uniform float uGlow;   // 0..1 driven by emissiveIntensity

  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123); }
  float noise(vec2 p){
    vec2 i=floor(p); vec2 f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
  }
  float fbm(vec2 p){
    float v=0.0,a=0.5;
    for(int i=0;i<5;i++){v+=a*noise(p);p*=2.3;a*=0.45;}
    return v;
  }

  // soft circular crater
  float crater(vec2 uv, vec2 c, float r){
    float d=length(uv-c)/r;
    float rim = smoothstep(0.85,1.0,d)-smoothstep(1.0,1.15,d);
    float bowl= smoothstep(0.0,0.8,d)*smoothstep(0.8,0.0,d)*0.5;
    return rim*0.4 - bowl*0.25;
  }

  void main(){
    vec3 n = normalize(vPos);
    float lat = asin(clamp(n.y,-1.0,1.0));
    float lon = atan(n.z, n.x);
    vec2 uv = vec2((lon/3.14159+1.0)*0.5, (lat/1.5708+1.0)*0.5);

    // Base rocky albedo
    float base = fbm(uv*4.0+vec2(3.7,1.2));
    float fine = fbm(uv*14.0+vec2(0.9,5.1));
    float surf = mix(base, fine, 0.35);

    // Regolith color: warm gray
    vec3 highland = mix(vec3(0.56,0.54,0.52), vec3(0.68,0.66,0.63), surf);
    // Dark maria (basalt plains)
    float mare = fbm(uv*2.5+vec2(4.2,3.1));
    vec3 maria = mix(vec3(0.30,0.29,0.28), vec3(0.40,0.39,0.37), surf);
    vec3 col = mix(highland, maria, smoothstep(0.48,0.42,mare));

    // Layer multiple craters at different scales
    float cr = 0.0;
    cr += crater(uv, vec2(0.22,0.55), 0.09);
    cr += crater(uv, vec2(0.70,0.38), 0.13);
    cr += crater(uv, vec2(0.45,0.72), 0.06);
    cr += crater(uv, vec2(0.81,0.68), 0.05);
    cr += crater(uv, vec2(0.12,0.80), 0.07);
    cr += crater(uv, vec2(0.58,0.22), 0.08);
    cr += crater(uv, vec2(0.33,0.18), 0.05);
    cr += crater(uv, vec2(0.75,0.82), 0.04);
    cr += crater(uv, vec2(0.90,0.50), 0.06);
    col = clamp(col + vec3(cr)*0.18, 0.0, 1.0);

    // Lighting (two sources: blue key + purple fill, matching scene lights)
    vec3 blueKey    = normalize(vec3(6.0, 6.0, 4.0));
    vec3 purpleFill = normalize(vec3(-4.0,-4.0,-6.0));
    float diffA = max(dot(vNorm, blueKey), 0.0);
    float diffB = max(dot(vNorm, purpleFill), 0.0) * 0.5;
    float amb   = 0.10;

    vec3 lightCol = col*(amb + diffA*0.80 + diffB*0.30);

    // Quantum glow overlay (blue-purple tint from pole lights / measurement phase)
    vec3 glowCol = mix(vec3(0.1,0.2,0.9), vec3(0.45,0.1,0.8), 0.5);
    lightCol = mix(lightCol, lightCol + glowCol*0.18, uGlow);

    // Subtle limb darkening
    float limb = pow(max(dot(vNorm, normalize(vec3(0,1,2))),0.0),0.4);
    lightCol *= (0.7 + 0.3*limb);

    gl_FragColor = vec4(lightCol, 1.0);
  }
`;

// ─── Bloch Sphere Grid Lines ───────────────────────────────────────────────────
function BlochSphereGrid({ radius = 2.2 }) {
  const { latLines, lonLines } = useMemo(() => {
    const latGeo: THREE.BufferGeometry[] = [];
    const lonGeo: THREE.BufferGeometry[] = [];

    for (let lat = -60; lat <= 60; lat += 30) {
      const phi = (lat * Math.PI) / 180;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 64; i++) {
        const theta = (i / 64) * Math.PI * 2;
        const r = radius * Math.cos(phi);
        const y = radius * Math.sin(phi);
        pts.push(new THREE.Vector3(r * Math.cos(theta), y, r * Math.sin(theta)));
      }
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      latGeo.push(g);
    }

    for (let lon = 0; lon < 180; lon += 30) {
      const theta = (lon * Math.PI) / 180;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 64; i++) {
        const phi = (i / 64) * Math.PI * 2 - Math.PI;
        pts.push(new THREE.Vector3(
          radius * Math.sin(phi) * Math.cos(theta),
          radius * Math.cos(phi),
          radius * Math.sin(phi) * Math.sin(theta)
        ));
      }
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      lonGeo.push(g);
    }

    return { latLines: latGeo, lonLines: lonGeo };
  }, [radius]);

  useEffect(() => () => {
    latLines.forEach(g => g.dispose());
    lonLines.forEach(g => g.dispose());
  }, [latLines, lonLines]);

  return (
    <group>
      {latLines.map((geo, i) => (
        <line key={`lat-${i}`} geometry={geo}>
          <lineBasicMaterial color={0x2233aa} transparent opacity={0.4} />
        </line>
      ))}
      {lonLines.map((geo, i) => (
        <line key={`lon-${i}`} geometry={geo}>
          <lineBasicMaterial color={0x441188} transparent opacity={0.3} />
        </line>
      ))}
    </group>
  );
}

// ─── Pole Platform ────────────────────────────────────────────────────────────
function PolePlatform({
  isNorth,
  emissiveIntensity,
  radius = 2.2,
}: {
  isNorth: boolean;
  emissiveIntensity: number;
  radius?: number;
}) {
  const ringRef = useRef<THREE.Mesh>(null);
  const ringMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const ringScale = useRef(1);
  const ringAlpha = useRef(1);

  const y = isNorth ? radius : -radius;
  const color = isNorth ? 0x1133ff : 0x7722bb;
  const emissive = isNorth ? 0x0022dd : 0x6611aa;

  useFrame((_, dt) => {
    ringScale.current += dt * 0.4;
    ringAlpha.current = Math.max(0, 1 - (ringScale.current - 1) / 0.5);
    if (ringScale.current > 1.5) { ringScale.current = 1; ringAlpha.current = 1; }
    if (ringRef.current) {
      ringRef.current.scale.setScalar(ringScale.current);
    }
    if (ringMatRef.current) {
      ringMatRef.current.opacity = ringAlpha.current;
    }
  });

  return (
    <group position={[0, y, 0]}>
      <mesh>
        <cylinderGeometry args={[0.2, 0.2, 0.04, 32]} />
        <meshStandardMaterial color={color} emissive={emissive} emissiveIntensity={emissiveIntensity} />
      </mesh>
      <mesh ref={ringRef} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.22, 0.015, 8, 32]} />
        <meshStandardMaterial ref={ringMatRef} color={color} emissive={emissive} emissiveIntensity={emissiveIntensity} transparent />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[0.015, 0.015, 0.35, 8]} />
        <meshStandardMaterial color={0xaaaacc} />
      </mesh>
    </group>
  );
}

// ─── Flag ─────────────────────────────────────────────────────────────────────
function QuantumFlag({ position }: { position: [number, number, number] }) {
  const flagRef = useRef<THREE.Mesh>(null);
  const scaleX = useRef(0);

  useFrame((_, dt) => {
    scaleX.current = Math.min(1, scaleX.current + dt * 1.5);
    if (flagRef.current) {
      flagRef.current.scale.x = scaleX.current;
      // Wave deformation
      const pos = flagRef.current.geometry.attributes.position;
      const time = performance.now() * 0.001;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const origY = pos.getY(i);
        pos.setZ(i, Math.sin(x * 4 + time * 3) * 0.02 * x);
      }
      pos.needsUpdate = true;
    }
  });

  return (
    <group position={position}>
      <mesh>
        <cylinderGeometry args={[0.012, 0.012, 0.5, 8]} />
        <meshStandardMaterial color={0xccccdd} />
      </mesh>
      <mesh ref={flagRef} position={[0.18, 0.15, 0]}>
        <planeGeometry args={[0.3, 0.2, 8, 1]} />
        <meshStandardMaterial color={0x0022aa} emissive={0x001166} emissiveIntensity={0.8} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

// ─── Astronaut (improved) ────────────────────────────────────────────────────
function Astronaut({
  positionRef,
  gameState,
}: {
  positionRef: React.MutableRefObject<THREE.Vector3>;
  gameState: GameState;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const bobTime = useRef(0);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);

  useFrame((_, dt) => {
    if (!groupRef.current) return;
    bobTime.current += dt;
    const walking = gameState === "EXPLORATION";
    const bob = walking ? Math.sin(bobTime.current * 3) * 0.009 : 0;
    const armSwing = walking ? Math.sin(bobTime.current * 3) * 0.3 : 0;

    if (leftArmRef.current) leftArmRef.current.rotation.x = armSwing;
    if (rightArmRef.current) rightArmRef.current.rotation.x = -armSwing;

    const pos = positionRef.current;
    const normal = pos.clone().normalize();
    const surfacePos = normal.clone().multiplyScalar(2.2 + 0.18);
    groupRef.current.position.copy(surfacePos);
    if (bob !== 0) groupRef.current.position.addScaledVector(normal, bob);

    const up = new THREE.Vector3(0, 1, 0);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, normal);
    groupRef.current.quaternion.copy(quat);
  });

  const suitWhite: [string, number, number] = ["#dce8f5", 0.15, 0.7];
  const suitGray:  [string, number, number] = ["#a8b8c8", 0.25, 0.65];
  const goldVisor: [string, number, number] = ["#d4920a", 1.0,  0.04];

  return (
    <group ref={groupRef}>
      {/* ── Legs ── */}
      <mesh position={[-0.04, -0.17, 0]}>
        <capsuleGeometry args={[0.038, 0.11, 6, 10]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>
      <mesh position={[0.04, -0.17, 0]}>
        <capsuleGeometry args={[0.038, 0.11, 6, 10]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>
      {/* Boots */}
      <mesh position={[-0.04, -0.27, 0.015]}>
        <boxGeometry args={[0.07, 0.04, 0.09]} />
        <meshStandardMaterial color="#9aa2aa" metalness={0.4} roughness={0.55} />
      </mesh>
      <mesh position={[0.04, -0.27, 0.015]}>
        <boxGeometry args={[0.07, 0.04, 0.09]} />
        <meshStandardMaterial color="#9aa2aa" metalness={0.4} roughness={0.55} />
      </mesh>

      {/* ── Torso ── */}
      <mesh position={[0, -0.02, 0]}>
        <capsuleGeometry args={[0.085, 0.14, 8, 16]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>
      {/* Chest panel detail */}
      <mesh position={[0, 0.02, 0.082]}>
        <boxGeometry args={[0.1, 0.09, 0.01]} />
        <meshStandardMaterial color={suitGray[0]} metalness={0.5} roughness={0.4} />
      </mesh>
      {/* Chest indicator lights */}
      <mesh position={[-0.025, 0.035, 0.09]}>
        <sphereGeometry args={[0.01, 6, 6]} />
        <meshStandardMaterial color="#00ff88" emissive="#00ff44" emissiveIntensity={1.5} />
      </mesh>
      <mesh position={[0.025, 0.035, 0.09]}>
        <sphereGeometry args={[0.01, 6, 6]} />
        <meshStandardMaterial color="#ff4400" emissive="#ff2200" emissiveIntensity={1.2} />
      </mesh>

      {/* ── PLSS Backpack ── */}
      <mesh position={[0, 0.01, -0.1]}>
        <boxGeometry args={[0.12, 0.16, 0.07]} />
        <meshStandardMaterial color={suitGray[0]} metalness={0.35} roughness={0.6} />
      </mesh>
      <mesh position={[0, 0.08, -0.12]}>
        <boxGeometry args={[0.06, 0.04, 0.02]} />
        <meshStandardMaterial color="#aab4be" metalness={0.5} roughness={0.5} />
      </mesh>

      {/* ── Shoulders ── */}
      <mesh position={[-0.115, 0.07, 0]}>
        <sphereGeometry args={[0.052, 10, 10]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>
      <mesh position={[0.115, 0.07, 0]}>
        <sphereGeometry args={[0.052, 10, 10]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>

      {/* ── Arms ── */}
      <mesh ref={leftArmRef} position={[-0.13, -0.04, 0]} rotation={[0.15, 0, 0.25]}>
        <capsuleGeometry args={[0.033, 0.12, 6, 10]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>
      <mesh ref={rightArmRef} position={[0.13, -0.04, 0]} rotation={[0.15, 0, -0.25]}>
        <capsuleGeometry args={[0.033, 0.12, 6, 10]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={suitWhite[1]} roughness={suitWhite[2]} />
      </mesh>
      {/* Gloves */}
      <mesh position={[-0.148, -0.12, 0.01]}>
        <sphereGeometry args={[0.033, 8, 8]} />
        <meshStandardMaterial color="#b0bac4" metalness={0.4} roughness={0.5} />
      </mesh>
      <mesh position={[0.148, -0.12, 0.01]}>
        <sphereGeometry args={[0.033, 8, 8]} />
        <meshStandardMaterial color="#b0bac4" metalness={0.4} roughness={0.5} />
      </mesh>

      {/* ── Neck ring ── */}
      <mesh position={[0, 0.115, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.058, 0.018, 8, 20]} />
        <meshStandardMaterial color={suitGray[0]} metalness={0.5} roughness={0.4} />
      </mesh>

      {/* ── Helmet (EMU-style) ── */}
      {/* Main white shell */}
      <mesh position={[0, 0.21, 0]}>
        <sphereGeometry args={[0.1, 20, 20]} />
        <meshStandardMaterial color={suitWhite[0]} metalness={0.2} roughness={0.7} />
      </mesh>
      {/* Gold visor (reflective, convex front) */}
      <mesh position={[0, 0.215, 0.052]}>
        <sphereGeometry args={[0.082, 18, 18]} />
        <meshStandardMaterial
          color={goldVisor[0]}
          metalness={goldVisor[1]}
          roughness={goldVisor[2]}
          emissive="#3a2000"
          emissiveIntensity={0.4}
        />
      </mesh>
      {/* Visor inner dark reflection */}
      <mesh position={[0, 0.215, 0.055]}>
        <sphereGeometry args={[0.075, 16, 16]} />
        <meshStandardMaterial color="#0a1830" metalness={1.0} roughness={0.0} transparent opacity={0.7} />
      </mesh>
      {/* Helmet visor frame */}
      <mesh position={[0, 0.215, 0.04]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.075, 0.012, 8, 24]} />
        <meshStandardMaterial color={suitGray[0]} metalness={0.5} roughness={0.4} />
      </mesh>
      {/* Flag patch on shoulder */}
      <mesh position={[-0.09, 0.07, 0.065]} rotation={[0, -0.7, 0]}>
        <planeGeometry args={[0.05, 0.03]} />
        <meshStandardMaterial color="#cc2200" emissive="#550000" emissiveIntensity={0.3} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

// ─── Controls ─────────────────────────────────────────────────────────────────
enum Controls {
  forward = "forward",
  back = "back",
  left = "left",
  right = "right",
}

// ─── Camera Controller ────────────────────────────────────────────────────────
function CameraController({
  astronautPos,
  gameState,
  introPhase,
  rocketPosRef,
}: {
  astronautPos: React.MutableRefObject<THREE.Vector3>;
  gameState: GameState;
  introPhase: number;
  rocketPosRef: React.MutableRefObject<THREE.Vector3>;
}) {
  const { camera } = useThree();
  const isDragging = useRef(false);
  const lastMouse = useRef({ x: 0, y: 0 });
  const camTheta = useRef(0);
  const camPhi = useRef(0.4);
  const camDist = useRef(5);

  // Intro travel direction: Earth (origin) → Moon (Bloch sphere at origin, same spot)
  // Rocket arcs from beside Earth → approaching sphere
  // Earth at (0,-5,0), Moon at origin — rocket flies UP from Earth toward Moon
  const ROCKET_START = useMemo(() => new THREE.Vector3(1.5, -4.5, 0.5), []);
  const ROCKET_END   = useMemo(() => new THREE.Vector3(0, 2.5, 0), []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      isDragging.current = true;
      lastMouse.current = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: MouseEvent) => {
      if (!isDragging.current) return;
      const dx = e.clientX - lastMouse.current.x;
      const dy = e.clientY - lastMouse.current.y;
      camTheta.current -= dx * 0.005;
      camPhi.current = Math.max(0.1, Math.min(Math.PI - 0.1, camPhi.current + dy * 0.005));
      lastMouse.current = { x: e.clientX, y: e.clientY };
    };
    const onUp = () => { isDragging.current = false; };
    const onWheel = (e: WheelEvent) => {
      camDist.current = Math.max(3.5, Math.min(8, camDist.current + e.deltaY * 0.01));
    };

    window.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("wheel", onWheel);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("wheel", onWheel);
    };
  }, []);

  useFrame((_, dt) => {
    if (gameState === "INTRO") {
      if (introPhase === 0) {
        // Phase 0: Earth close-up. Earth is at (0,-5,0). Camera close below it.
        camera.position.lerp(new THREE.Vector3(0, -2.5, 5), 0.04);
        camera.lookAt(0, -5, 0);
      } else if (introPhase === 1) {
        // Phase 1: Camera locked behind rocket, looking toward Moon at origin.
        // Rocket travels a Bezier arc: Earth top → swings forward → Moon top.
        const rPos = rocketPosRef.current;
        // Camera sits below-and-behind rocket (2 units below, 2.5 units forward), looking ahead
        const camTarget = new THREE.Vector3(rPos.x, rPos.y - 2.0, rPos.z + 2.5);
        camera.position.lerp(camTarget, 0.07);
        // Look slightly ahead of rocket toward Moon
        camera.lookAt(0, rPos.y + 4, 0);
      } else if (introPhase === 2) {
        // Phase 2: Pull back to show the whole Bloch sphere (Moon arrived)
        camera.position.lerp(new THREE.Vector3(0, 2, 8), 0.04);
        camera.lookAt(0, 0, 0);
      } else {
        // Phase 3: Blend to exploration
        camera.position.lerp(new THREE.Vector3(0, 2, 7), 0.06);
        camera.lookAt(0, 0, 0);
      }
      return;
    }

    // EXPLORATION / MEASURING / COLLAPSED
    const aPos = astronautPos.current;

    const offset = new THREE.Vector3(
      Math.sin(camPhi.current) * Math.cos(camTheta.current),
      Math.cos(camPhi.current),
      Math.sin(camPhi.current) * Math.sin(camTheta.current)
    ).multiplyScalar(camDist.current);

    const targetPos = aPos.clone().normalize().multiplyScalar(2.2).add(offset);
    camera.position.lerp(targetPos, 0.08);
    camera.lookAt(aPos.clone().normalize().multiplyScalar(2.2));
  });

  return null;
}

// ─── Player Movement ──────────────────────────────────────────────────────────
function PlayerController({
  astronautPos,
  active,
}: {
  astronautPos: React.MutableRefObject<THREE.Vector3>;
  active: boolean;
}) {
  const { camera } = useThree();
  const [, getKeys] = useKeyboardControls<Controls>();
  const _fwd = useMemo(() => new THREE.Vector3(), []);
  const _right = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, dt) => {
    if (!active) return;
    const keys = getKeys();
    if (!keys.forward && !keys.back && !keys.left && !keys.right) return;

    const pos = astronautPos.current;
    const normal = pos.clone().normalize();

    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    camDir.y = 0;
    camDir.normalize();

    _fwd.crossVectors(normal, camDir).normalize().negate();
    _right.crossVectors(normal, _fwd).normalize();

    const speed = 0.5;
    const move = new THREE.Vector3();
    // W/S = left/right (equatorial, uses _right axis)
    // A/D = top/bottom toward poles (meridional, uses _fwd axis)
    if (keys.forward) move.addScaledVector(_right, speed * dt);   // W = right
    if (keys.back)    move.addScaledVector(_right, -speed * dt);  // S = left
    if (keys.left)    move.addScaledVector(_fwd, speed * dt);     // A = toward north pole
    if (keys.right)   move.addScaledVector(_fwd, -speed * dt);    // D = toward south pole

    astronautPos.current = pos.add(move).normalize().multiplyScalar(2.2);
  });

  return null;
}

// ─── Main 3D Scene ────────────────────────────────────────────────────────────
function Scene({
  gameState,
  onIntroComplete,
  astronautPos,
  introTime,
  introPhase,
  measuredTheta,
  collapseOutcome,
  showFlag,
  flagPos,
}: {
  gameState: GameState;
  onIntroComplete: () => void;
  astronautPos: React.MutableRefObject<THREE.Vector3>;
  introTime: React.MutableRefObject<number>;
  introPhase: number;
  measuredTheta: number | null;
  collapseOutcome: 0 | 1 | null;
  showFlag: boolean;
  flagPos: [number, number, number];
}) {
  const northEmissiveRef = useRef(1.0);
  const southEmissiveRef = useRef(1.0);
  const northMat = useRef<THREE.MeshStandardMaterial>(null);
  const southMat = useRef<THREE.MeshStandardMaterial>(null);
  const sphereRef = useRef<THREE.Mesh>(null);
  const ambientRef = useRef<THREE.AmbientLight>(null);
  const rocketRef = useRef<THREE.Group>(null);
  const rocketExhaust = useRef<THREE.PointLight>(null);
  const introCompleted = useRef(false);
  // Rocket world position shared with CameraController
  const rocketPosRef = useRef(new THREE.Vector3(1.6, -1.6, 0.5));

  // Moon shader material for Bloch Sphere
  const moonMat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: MOON_VERT,
    fragmentShader: MOON_FRAG,
    uniforms: { uGlow: { value: 0.0 } },
  }), []);
  useEffect(() => () => moonMat.dispose(), [moonMat]);

  // Flicker for collapse
  const flickerRef = useRef<{ active: boolean; count: number; timer: number; showing: boolean }>({
    active: false, count: 0, timer: 0, showing: true
  });
  const collapseAstroPos = useRef<THREE.Vector3 | null>(null);
  const slideProgress = useRef(0);

  useFrame((_, dt) => {
    introTime.current += dt;
    const t = introTime.current;

    // Intro sequence complete
    if (gameState === "INTRO" && !introCompleted.current && t > 14) {
      introCompleted.current = true;
      onIntroComplete();
    }

    // Rocket animation during intro — flies from Earth toward Bloch sphere (Moon)
    if (gameState === "INTRO" && rocketRef.current) {
      // introPhase 1 = launch phase (set by App state via setTimeout)
      if (introPhase === 1) {
        const launchT = Math.min(1, Math.max(0, (t - 4) / 9)); // phase 1 starts at t=4, runs 9s
        rocketRef.current.visible = true;
        // Quadratic Bezier arc: P0 = Earth top, P1 = control (swings toward camera), P2 = Moon top
        // Stays outside Moon sphere (radius 2.2) throughout the arc
        const P0 = { x: 0, y: -2.5, z: 0 };   // Earth's north pole
        const P1 = { x: 0, y:  0,   z: 5 };   // control point — swings toward camera
        const P2 = { x: 0, y:  2.5, z: 0 };   // Moon's north pole
        const u = 1 - launchT;
        const rx = u*u*P0.x + 2*u*launchT*P1.x + launchT*launchT*P2.x;
        const ry = u*u*P0.y + 2*u*launchT*P1.y + launchT*launchT*P2.y;
        const rz = u*u*P0.z + 2*u*launchT*P1.z + launchT*launchT*P2.z;
        rocketRef.current.position.set(rx, ry, rz);
        // Update shared ref so CameraController can follow
        rocketPosRef.current.set(rx, ry, rz);
        // Bezier tangent: B'(t) = 2*(1-t)*(P1-P0) + 2*t*(P2-P1)
        const ty = 2*u*(P1.y - P0.y) + 2*launchT*(P2.y - P1.y);
        const tz = 2*u*(P1.z - P0.z) + 2*launchT*(P2.z - P1.z);
        const tLen = Math.sqrt(ty*ty + tz*tz) || 1;
        // Tilt rocket nose in the direction of travel
        rocketRef.current.rotation.x = Math.atan2(-tz / tLen, ty / tLen);
        rocketRef.current.rotation.z = 0;
        if (rocketExhaust.current) {
          rocketExhaust.current.intensity = launchT < 0.1 ? launchT * 30 : Math.max(0, 3 - (launchT - 0.8) * 15);
        }
      } else {
        rocketRef.current.visible = false;
      }
    }

    // Superposition: update pole brightness from theta
    if (gameState === "EXPLORATION" || gameState === "MEASURING") {
      const pos = astronautPos.current;
      const theta = Math.acos(Math.max(-1, Math.min(1, pos.clone().normalize().y)));
      const prob0 = Math.pow(Math.cos(theta / 2), 2);
      const prob1 = Math.pow(Math.sin(theta / 2), 2);

      const targetN = 0.3 + prob0 * 1.5;
      const targetS = 0.3 + prob1 * 1.5;
      northEmissiveRef.current += (targetN - northEmissiveRef.current) * 0.1;
      southEmissiveRef.current += (targetS - southEmissiveRef.current) * 0.1;
    }

    // MEASURING — pulse moon glow
    if (gameState === "MEASURING") {
      moonMat.uniforms.uGlow.value = 0.4 + Math.sin(introTime.current * 2) * 0.3;
    } else if (gameState === "EXPLORATION") {
      moonMat.uniforms.uGlow.value *= 0.95; // fade out glow
    } else if (gameState === "COLLAPSED" || gameState === "RESULT") {
      moonMat.uniforms.uGlow.value = Math.min(1.0, moonMat.uniforms.uGlow.value + 0.01);
    }

    // COLLAPSED — animate astronaut to pole
    if (gameState === "COLLAPSED" && collapseOutcome !== null) {
      if (!flickerRef.current.active && !collapseAstroPos.current) {
        flickerRef.current.active = true;
        flickerRef.current.count = 0;
        flickerRef.current.timer = 0;
      }

      if (flickerRef.current.active && flickerRef.current.count < 10) {
        flickerRef.current.timer += dt;
        if (flickerRef.current.timer > 0.1 + flickerRef.current.count * 0.02) {
          flickerRef.current.timer = 0;
          flickerRef.current.count++;
        }
      } else if (flickerRef.current.active && flickerRef.current.count >= 10) {
        flickerRef.current.active = false;
        collapseAstroPos.current = astronautPos.current.clone();
        slideProgress.current = 0;
      }

      if (collapseAstroPos.current) {
        slideProgress.current = Math.min(1, slideProgress.current + dt * 0.4);
        const targetPos = new THREE.Vector3(0, collapseOutcome === 0 ? 1 : -1, 0).normalize().multiplyScalar(2.2);
        astronautPos.current = collapseAstroPos.current.clone().lerp(targetPos, slideProgress.current);
      }
    }

    if (northMat.current) northMat.current.emissiveIntensity = northEmissiveRef.current;
    if (southMat.current) southMat.current.emissiveIntensity = southEmissiveRef.current;

    // Winning pole blazes on result
    if (gameState === "RESULT" && collapseOutcome !== null) {
      if (northMat.current) northMat.current.emissiveIntensity = collapseOutcome === 0 ? 3.0 : 0.1;
      if (southMat.current) southMat.current.emissiveIntensity = collapseOutcome === 1 ? 3.0 : 0.1;
    }
  });

  const showScene = gameState !== "TAP_TO_BEGIN";
  // showSphere: Moon visible from phase 1 onward (during rocket flight AND after landing)
  const showSphere = gameState !== "INTRO" || introPhase >= 1;
  // showIntroEarth: only during phase 0 (before rocket launches)
  const showIntroEarth = gameState === "INTRO" && introPhase === 0;

  return (
    <>
      <ambientLight ref={ambientRef} color={0xffffff} intensity={0.35} />
      <pointLight position={[6, 6, 4]} color={0x3355ff} intensity={2.5} />
      <pointLight position={[-4, -4, -6]} color={0x7722cc} intensity={1.4} />
      <pointLight position={[0, 8, 0]} color={0xffffff} intensity={1.2} />
      {/* Neutral fill — prevents pure-black shadows on white objects */}
      <pointLight position={[0, 0, 8]} color={0xddddff} intensity={0.8} />

      {showScene && (
        <>
          <Stars count={600} />
          {/* Background Earth (far away during exploration) */}
          {!showIntroEarth && <Earth />}

          {/* Intro: close-up Earth. Positioned below at (0,-5,0), rocket launches from here toward Moon at origin */}
          {showIntroEarth && <Earth position={[0, -5, 0]} />}

          {/* Rocket — bright Saturn-V style: white body, red/orange fins */}
          <group ref={rocketRef} position={[0, -2.5, 0]} visible={false}>
            {/* Main body — bright white with slight cream tint */}
            <mesh>
              <cylinderGeometry args={[0.12, 0.14, 1.0, 16]} />
              <meshStandardMaterial color="#f0ede6" metalness={0.3} roughness={0.4} emissive="#443322" emissiveIntensity={0.15} />
            </mesh>
            {/* Black stripe band near top */}
            <mesh position={[0, 0.28, 0]}>
              <cylinderGeometry args={[0.121, 0.121, 0.07, 16]} />
              <meshStandardMaterial color="#111111" metalness={0.6} roughness={0.3} />
            </mesh>
            {/* USA text stripe (orange band) */}
            <mesh position={[0, 0.0, 0]}>
              <cylinderGeometry args={[0.122, 0.122, 0.06, 16]} />
              <meshStandardMaterial color="#dd5500" metalness={0.2} roughness={0.5} emissive="#441100" emissiveIntensity={0.3} />
            </mesh>
            {/* Nose cone — silver metallic */}
            <mesh position={[0, 0.67, 0]}>
              <coneGeometry args={[0.12, 0.35, 16]} />
              <meshStandardMaterial color="#d0d8e0" metalness={0.8} roughness={0.2} emissive="#223344" emissiveIntensity={0.1} />
            </mesh>
            {/* Fins — bold red */}
            {[0, 1, 2].map(i => (
              <mesh key={i} position={[0, -0.42, 0]} rotation={[0, (i * Math.PI * 2) / 3, 0]}>
                <boxGeometry args={[0.28, 0.22, 0.04]} />
                <meshStandardMaterial color="#cc1100" metalness={0.3} roughness={0.5} emissive="#550000" emissiveIntensity={0.4} />
              </mesh>
            ))}
            {/* Engine bell */}
            <mesh position={[0, -0.58, 0]}>
              <cylinderGeometry args={[0.09, 0.14, 0.12, 16]} />
              <meshStandardMaterial color="#888888" metalness={0.9} roughness={0.15} />
            </mesh>
            {/* Porthole window — blue-tinted glass */}
            <mesh position={[0, 0.15, 0.12]}>
              <sphereGeometry args={[0.046, 10, 10]} />
              <meshStandardMaterial color="#4488ff" metalness={0.9} roughness={0.0} emissive="#1133ff" emissiveIntensity={0.5} />
            </mesh>
            {/* Engine exhaust glow */}
            <pointLight ref={rocketExhaust} position={[0, -0.8, 0]} color={0xff6600} intensity={0} distance={4} />
            {/* Engine flame glow sphere */}
            <mesh position={[0, -0.65, 0]}>
              <sphereGeometry args={[0.07, 8, 8]} />
              <meshStandardMaterial color="#ff4400" emissive="#ff5500" emissiveIntensity={2.0} transparent opacity={0.85} />
            </mesh>
          </group>

          {/* Bloch Sphere — Moon. Only visible when rocket arrives (introPhase >= 2) */}
          {showSphere && (
            <group>
              <mesh ref={sphereRef} material={moonMat}>
                <sphereGeometry args={[2.2, 64, 64]} />
              </mesh>
              <BlochSphereGrid radius={2.2} />

              {/* North pole |0⟩ */}
              <group>
                <mesh position={[0, 2.2, 0]}>
                  <cylinderGeometry args={[0.2, 0.2, 0.04, 32]} />
                  <meshStandardMaterial ref={northMat} color={0x1133ff} emissive={0x0022dd} emissiveIntensity={1.0} />
                </mesh>
                <mesh position={[0, 2.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.25, 0.012, 8, 32]} />
                  <meshStandardMaterial color={0x1133ff} emissive={0x0022dd} emissiveIntensity={0.8} />
                </mesh>
                <mesh position={[0, 2.42, 0]}>
                  <cylinderGeometry args={[0.015, 0.015, 0.35, 8]} />
                  <meshStandardMaterial color={0xaaaacc} />
                </mesh>
              </group>

              {/* South pole |1⟩ */}
              <group>
                <mesh position={[0, -2.2, 0]}>
                  <cylinderGeometry args={[0.2, 0.2, 0.04, 32]} />
                  <meshStandardMaterial ref={southMat} color={0x7722bb} emissive={0x6611aa} emissiveIntensity={1.0} />
                </mesh>
                <mesh position={[0, -2.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.25, 0.012, 8, 32]} />
                  <meshStandardMaterial color={0x7722bb} emissive={0x6611aa} emissiveIntensity={0.8} />
                </mesh>
                <mesh position={[0, -2.42, 0]}>
                  <cylinderGeometry args={[0.015, 0.015, 0.35, 8]} />
                  <meshStandardMaterial color={0xaaaacc} />
                </mesh>
              </group>

              {/* Labels */}
              <Html position={[0.3, 2.6, 0]} center style={{ color: "white", fontFamily: "monospace", fontSize: 14, pointerEvents: "none", whiteSpace: "nowrap" }}>|0⟩</Html>
              <Html position={[0.3, -2.8, 0]} center style={{ color: "white", fontFamily: "monospace", fontSize: 14, pointerEvents: "none", whiteSpace: "nowrap" }}>|1⟩</Html>

              {/* Flag */}
              {showFlag && <QuantumFlag position={flagPos} />}

              {/* Astronaut */}
              <Astronaut positionRef={astronautPos} gameState={gameState} />
            </group>
          )}
        </>
      )}

      <CameraController astronautPos={astronautPos} gameState={gameState} introPhase={introPhase} rocketPosRef={rocketPosRef} />
      <PlayerController
        astronautPos={astronautPos}
        active={gameState === "EXPLORATION"}
      />
    </>
  );
}

// ─── Glass HUD panel ───────────────────────────────────────────────────────────
const glass: React.CSSProperties = {
  background: "rgba(255,255,255,0.06)",
  backdropFilter: "blur(10px)",
  WebkitBackdropFilter: "blur(10px)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: 14,
  color: "white",
  fontFamily: "-apple-system, BlinkMacSystemFont, sans-serif",
};

// ─── SVG Bloch Circle ─────────────────────────────────────────────────────────
function BlochCircle({
  theta,
  outcome = null,
  animate = false,
}: {
  theta: number;
  outcome?: number | null;
  animate?: boolean;
}) {
  const [dotTheta, setDotTheta] = useState(theta);

  useEffect(() => {
    if (animate && outcome !== null) {
      const target = outcome === 0 ? 0 : Math.PI;
      let t = 0;
      const interval = setInterval(() => {
        t += 0.05;
        if (t >= 1) { setDotTheta(target); clearInterval(interval); return; }
        setDotTheta(theta + (target - theta) * t);
      }, 50);
      return () => clearInterval(interval);
    } else {
      setDotTheta(theta);
    }
  }, [animate, outcome, theta]);

  const cx = 50, cy = 50, r = 38;
  const dotX = cx + r * Math.sin(dotTheta);
  const dotY = cy - r * Math.cos(dotTheta);

  return (
    <svg width={100} height={100} style={{ display: "block" }}>
      <circle cx={cx} cy={cy} r={r} stroke="#334488" strokeWidth={1.5} fill="none" />
      <line x1={cx} y1={cy - r} x2={cx} y2={cy + r} stroke="rgba(255,255,255,0.2)" strokeWidth={1} />
      <text x={cx} y={cy - r - 6} textAnchor="middle" fill="white" fontSize={9} fontFamily="monospace">|0⟩</text>
      <text x={cx} y={cy + r + 12} textAnchor="middle" fill="white" fontSize={9} fontFamily="monospace">|1⟩</text>
      <circle cx={dotX} cy={dotY} r={5} fill="#ffaa44" />
      {outcome !== null && animate && (
        <text x={outcome === 0 ? cx : cx} y={outcome === 0 ? cy - r + 3 : cy + r - 3} textAnchor="middle" fontSize={10}>🚩</text>
      )}
    </svg>
  );
}

// ─── Tap To Begin Screen ──────────────────────────────────────────────────────
function TapToBegin({ onTap }: { onTap: () => void }) {
  return (
    <div
      onClick={onTap}
      style={{
        position: "fixed", inset: 0, background: "#00000a", display: "flex",
        flexDirection: "column", alignItems: "center", justifyContent: "center",
        cursor: "pointer", userSelect: "none", zIndex: 100,
      }}
    >
      <style>{`
        @keyframes pulse { 0%,100%{opacity:0.4} 50%{opacity:1} }
        @keyframes dotPulse { 0%,100%{opacity:0.2} 50%{opacity:0.7} }
        @keyframes orbit { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
      `}</style>

      {/* SVG orbit icon */}
      <svg width={60} height={30} style={{ marginBottom: 32 }}>
        <circle cx={30} cy={15} r={6} fill="none" stroke="white" strokeWidth={1} />
        <ellipse cx={30} cy={15} rx={28} ry={10} fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth={1} />
        <circle cx={58} cy={15} r={2.5} fill="white" style={{ animation: "pulse 2s infinite" }} />
        <circle cx={2} cy={15} r={2.5} fill="white" style={{ animation: "pulse 2s 1s infinite" }} />
      </svg>

      <div style={{ fontSize: 48, fontWeight: 100, letterSpacing: "0.5em", color: "#ffffff", marginBottom: 24 }}>
        QUANTUM MOON MISSION
      </div>
      <div style={{ fontSize: 11, fontWeight: 400, letterSpacing: "0.4em", color: "rgba(255,255,255,0.4)", marginBottom: 32 }}>
        COMMANDER BRIEFING
      </div>
      <div style={{ fontSize: 15, fontWeight: 300, color: "rgba(255,255,255,0.7)", marginBottom: 48, textAlign: "center", maxWidth: 400 }}>
        Tap anywhere to begin your mission.
      </div>
      <div style={{ display: "flex", gap: 12 }}>
        {[0, 0.3, 0.6].map((delay, i) => (
          <div key={i} style={{
            width: 6, height: 6, borderRadius: "50%", background: "white",
            animation: `dotPulse 1.5s ${delay}s infinite`
          }} />
        ))}
      </div>
    </div>
  );
}

// ─── Intro HUD ────────────────────────────────────────────────────────────────
function IntroHUD({ t, onSkip }: { t: number; onSkip: () => void }) {
  const lines = [
    { start: 0, text: "Commander..." },
    { start: 1.5, text: "Today you will travel to the Quantum Moon." },
    { start: 3.5, text: "Your objective: plant the Quantum Flag." },
    { start: 6, text: "3 ... 2 ... 1 ... LAUNCH" },
    { start: 11.5, text: "Commander. You have arrived." },
    { start: 12.5, text: "Welcome to the Quantum Moon." },
  ];

  const visibleLines = lines.filter(l => t >= l.start).slice(-2);

  return (
    <>
      {/* Skip button */}
      <button
        onClick={onSkip}
        style={{
          ...glass,
          position: "fixed", top: 20, right: 20,
          padding: "8px 18px", cursor: "pointer",
          fontSize: 12, letterSpacing: "0.2em", zIndex: 50,
          background: "rgba(255,255,255,0.08)",
        }}
      >
        SKIP
      </button>

      {/* Title */}
      <div style={{
        position: "fixed", top: 40, left: "50%", transform: "translateX(-50%)",
        textAlign: "center", zIndex: 50, opacity: t < 2 ? t / 2 : 1, transition: "opacity 0.5s"
      }}>
        <div style={{ fontSize: 28, fontWeight: 100, letterSpacing: "0.4em", color: "white" }}>
          QUANTUM MOON MISSION
        </div>
        <div style={{ fontSize: 11, letterSpacing: "0.3em", color: "rgba(255,255,255,0.5)", marginTop: 6 }}>
          Understanding Quantum Measurement
        </div>
      </div>

      {/* Quantum Moon overlay */}
      {t >= 11.5 && t < 14 && (
        <div style={{
          position: "fixed", top: "35%", left: "50%", transform: "translateX(-50%)",
          fontSize: 36, fontWeight: 100, letterSpacing: "0.5em", color: "white",
          opacity: t >= 12 && t < 13.5 ? 1 : 0, transition: "opacity 1s", zIndex: 50,
        }}>
          QUANTUM MOON
        </div>
      )}

      {/* Mission control captions */}
      <div style={{
        position: "fixed", bottom: 60, left: "50%", transform: "translateX(-50%)",
        textAlign: "center", zIndex: 50,
      }}>
        {visibleLines.map((l, i) => (
          <div key={l.start} style={{
            fontSize: 15, fontWeight: 300, color: "rgba(255,255,255,0.85)",
            marginBottom: 8, opacity: i === visibleLines.length - 1 ? 1 : 0.5,
            transition: "opacity 0.5s",
          }}>
            {l.text}
          </div>
        ))}
      </div>
    </>
  );
}

// ─── Quantum State HUD ────────────────────────────────────────────────────────
function QuantumHUD({ theta }: { theta: number }) {
  const prob0 = Math.pow(Math.cos(theta / 2), 2);
  const prob1 = Math.pow(Math.sin(theta / 2), 2);
  const thetaDeg = Math.round((theta * 180) / Math.PI);

  return (
    <div style={{
      ...glass,
      position: "fixed", bottom: 100, right: 20,
      padding: "14px 18px", zIndex: 40, minWidth: 200,
    }}>
      <div style={{ fontSize: 10, letterSpacing: "0.3em", color: "rgba(255,255,255,0.5)", marginBottom: 10 }}>
        QUANTUM STATE
      </div>
      <div style={{ fontSize: 12, color: "rgba(255,255,255,0.6)", marginBottom: 10 }}>
        θ = {thetaDeg}°
      </div>
      <div style={{ marginBottom: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <span style={{ fontSize: 12, fontFamily: "monospace", color: "#4466ff", width: 30 }}>|0⟩</span>
          <div style={{ flex: 1, height: 6, background: "rgba(255,255,255,0.1)", borderRadius: 3 }}>
            <div style={{ height: "100%", width: `${prob0 * 100}%`, background: "#4466ff", borderRadius: 3, transition: "width 0.1s" }} />
          </div>
          <span style={{ fontSize: 12, color: "white", width: 36, textAlign: "right" }}>{Math.round(prob0 * 100)}%</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, fontFamily: "monospace", color: "#aa44cc", width: 30 }}>|1⟩</span>
          <div style={{ flex: 1, height: 6, background: "rgba(255,255,255,0.1)", borderRadius: 3 }}>
            <div style={{ height: "100%", width: `${prob1 * 100}%`, background: "#aa44cc", borderRadius: 3, transition: "width 0.1s" }} />
          </div>
          <span style={{ fontSize: 12, color: "white", width: 36, textAlign: "right" }}>{Math.round(prob1 * 100)}%</span>
        </div>
      </div>
    </div>
  );
}

// ─── Measuring Screen ─────────────────────────────────────────────────────────
function MeasuringHUD({
  measuredTheta,
  step,
  collapseOutcome,
}: {
  measuredTheta: number;
  step: number;
  collapseOutcome: 0 | 1 | null;
}) {
  const prob0 = Math.pow(Math.cos(measuredTheta / 2), 2);
  const prob1 = Math.pow(Math.sin(measuredTheta / 2), 2);
  const thetaDeg = Math.round((measuredTheta * 180) / Math.PI);

  return (
    <>
      {/* Step 1: freeze text */}
      {step >= 1 && step < 3 && (
        <div style={{
          position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)",
          fontSize: 11, letterSpacing: "0.4em", color: "white", zIndex: 60,
          opacity: step >= 1 ? 1 : 0, transition: "opacity 1s",
        }}>
          OBSERVATION INITIATED
        </div>
      )}

      {/* Step 2: narration */}
      {step >= 2 && step < 4 && (
        <div style={{
          position: "fixed", bottom: 60, left: "50%", transform: "translateX(-50%)",
          textAlign: "center", zIndex: 60, maxWidth: 500,
        }}>
          {[
            "Until this moment...",
            "The astronaut existed in many possible states.",
            "Just like a qubit on the Bloch Sphere.",
            "Now we observe.",
            "The act of measurement will force one definite outcome.",
          ].map((line, i) => (
            <div key={i} style={{
              fontSize: 14, fontWeight: 300, color: "rgba(255,255,255,0.85)",
              marginBottom: 6, opacity: step > 2 + i * 0.4 ? 1 : 0,
              transition: "opacity 0.8s", transitionDelay: `${i * 0.4}s`,
            }}>{line}</div>
          ))}
        </div>
      )}

      {/* Step 3: probability panel */}
      {step >= 3 && step < 5 && (
        <div style={{
          ...glass,
          position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)",
          padding: "28px 36px", zIndex: 60, minWidth: 380, textAlign: "center",
        }}>
          <div style={{ fontSize: 11, letterSpacing: "0.3em", color: "rgba(255,255,255,0.5)", marginBottom: 20 }}>
            QUANTUM MEASUREMENT
          </div>
          <div style={{ display: "flex", gap: 40, marginBottom: 20 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 12, fontFamily: "monospace", color: "#4466ff", marginBottom: 8 }}>|0⟩ NORTH</div>
              <div style={{ height: 8, background: "rgba(255,255,255,0.1)", borderRadius: 4, marginBottom: 6 }}>
                <div style={{ height: "100%", width: `${prob0 * 100}%`, background: "#4466ff", borderRadius: 4, transition: "width 1.5s" }} />
              </div>
              <div style={{ fontSize: 20, fontWeight: 300, color: "white" }}>{Math.round(prob0 * 100)}%</div>
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 12, fontFamily: "monospace", color: "#aa44cc", marginBottom: 8 }}>|1⟩ SOUTH</div>
              <div style={{ height: 8, background: "rgba(255,255,255,0.1)", borderRadius: 4, marginBottom: 6 }}>
                <div style={{ height: "100%", width: `${prob1 * 100}%`, background: "#aa44cc", borderRadius: 4, transition: "width 1.5s" }} />
              </div>
              <div style={{ fontSize: 20, fontWeight: 300, color: "white" }}>{Math.round(prob1 * 100)}%</div>
            </div>
          </div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", marginBottom: 12 }}>
            Position: θ = {thetaDeg}°
          </div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", marginBottom: 8 }}>
            P(|0⟩) = cos²({Math.round(thetaDeg / 2)}°) = {prob0.toFixed(2)}
          </div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)", marginBottom: 20 }}>
            P(|1⟩) = sin²({Math.round(thetaDeg / 2)}°) = {prob1.toFixed(2)}
          </div>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <BlochCircle theta={measuredTheta} />
          </div>
          <div style={{ marginTop: 16, fontSize: 13, color: "rgba(255,255,255,0.6)" }}>
            Based on your position...<br />
            There is a {Math.round(prob0 * 100)}% chance of North.<br />
            And a {Math.round(prob1 * 100)}% chance of South.<br />
            The universe will now decide.
          </div>
        </div>
      )}

      {/* RESULT overlay */}
      {step >= 5 && collapseOutcome !== null && (
        <div style={{
          position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)",
          fontSize: 72, fontWeight: 100, color: "white", zIndex: 60,
          opacity: 1, transition: "opacity 0.5s",
        }}>
          RESULT: |{collapseOutcome === 0 ? "0" : "1"}⟩
        </div>
      )}
    </>
  );
}

// ─── Education Screen ─────────────────────────────────────────────────────────
function EducationScreen({
  measuredTheta,
  outcome,
  onRetry,
  onTeleport,
}: {
  measuredTheta: number;
  outcome: 0 | 1;
  onRetry: () => void;
  onTeleport: (theta: number) => void;
}) {
  const prob0 = Math.pow(Math.cos(measuredTheta / 2), 2);
  const prob1 = Math.pow(Math.sin(measuredTheta / 2), 2);

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(0,0,10,0.85)",
      display: "flex", flexDirection: "column", alignItems: "center",
      justifyContent: "center", zIndex: 70, padding: 20,
      overflowY: "auto",
    }}>
      <div style={{ fontSize: 11, letterSpacing: "0.4em", color: "rgba(255,255,255,0.4)", marginBottom: 24 }}>
        QUANTUM STATE COLLAPSE — MISSION DEBRIEF
      </div>

      <div style={{ display: "flex", gap: 32, marginBottom: 32, flexWrap: "wrap", justifyContent: "center" }}>
        {/* Before */}
        <div style={{ ...glass, padding: "24px 28px", minWidth: 220, textAlign: "center" }}>
          <div style={{ fontSize: 10, letterSpacing: "0.3em", color: "rgba(255,255,255,0.4)", marginBottom: 16 }}>
            BEFORE MEASUREMENT
          </div>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
            <BlochCircle theta={measuredTheta} />
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontFamily: "monospace", color: "#4466ff", width: 30 }}>|0⟩</span>
              <div style={{ flex: 1, height: 5, background: "rgba(255,255,255,0.1)", borderRadius: 3 }}>
                <div style={{ height: "100%", width: `${prob0 * 100}%`, background: "#4466ff", borderRadius: 3 }} />
              </div>
              <span style={{ fontSize: 11, color: "white" }}>{Math.round(prob0 * 100)}%</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, fontFamily: "monospace", color: "#aa44cc", width: 30 }}>|1⟩</span>
              <div style={{ flex: 1, height: 5, background: "rgba(255,255,255,0.1)", borderRadius: 3 }}>
                <div style={{ height: "100%", width: `${prob1 * 100}%`, background: "#aa44cc", borderRadius: 3 }} />
              </div>
              <span style={{ fontSize: 11, color: "white" }}>{Math.round(prob1 * 100)}%</span>
            </div>
          </div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.6)", lineHeight: 1.5, marginTop: 12 }}>
            Many possible states.<br />Position encoded the probabilities.
          </div>
        </div>

        {/* After */}
        <div style={{ ...glass, padding: "24px 28px", minWidth: 220, textAlign: "center" }}>
          <div style={{ fontSize: 10, letterSpacing: "0.3em", color: "rgba(255,255,255,0.4)", marginBottom: 16 }}>
            AFTER MEASUREMENT
          </div>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
            <BlochCircle theta={measuredTheta} outcome={outcome} animate />
          </div>
          <div style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontFamily: "monospace", color: "#4466ff", width: 30 }}>|0⟩</span>
              <div style={{ flex: 1, height: 5, background: "rgba(255,255,255,0.1)", borderRadius: 3 }}>
                <div style={{ height: "100%", width: outcome === 0 ? "100%" : "0%", background: "#4466ff", borderRadius: 3, transition: "width 1s" }} />
              </div>
              <span style={{ fontSize: 11, color: "white" }}>{outcome === 0 ? "100" : "0"}%</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, fontFamily: "monospace", color: "#aa44cc", width: 30 }}>|1⟩</span>
              <div style={{ flex: 1, height: 5, background: "rgba(255,255,255,0.1)", borderRadius: 3 }}>
                <div style={{ height: "100%", width: outcome === 1 ? "100%" : "0%", background: "#aa44cc", borderRadius: 3, transition: "width 1s" }} />
              </div>
              <span style={{ fontSize: 11, color: "white" }}>{outcome === 1 ? "100" : "0"}%</span>
            </div>
          </div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.6)", lineHeight: 1.5, marginTop: 12 }}>
            One observed state.<br />All other possibilities collapsed.
          </div>
        </div>
      </div>

      {/* Explanation */}
      <div style={{ maxWidth: 560, textAlign: "center", marginBottom: 28 }}>
        <div style={{ fontSize: 16, fontWeight: 300, color: "rgba(255,255,255,0.9)", lineHeight: 1.8, marginBottom: 20 }}>
          This is quantum state collapse.
        </div>
        <div style={{ fontSize: 13, color: "rgba(255,255,255,0.6)", lineHeight: 1.8 }}>
          The astronaut's position represented the qubit's quantum state.
          The closer to a pole, the more likely that outcome —
          but never guaranteed until measured.<br /><br />
          The measurement did not reveal a pre-existing answer.{" "}
          <strong style={{ color: "rgba(255,255,255,0.85)" }}>It created one.</strong>
        </div>
      </div>

      {/* Key principle */}
      <div style={{
        ...glass,
        padding: "16px 28px", marginBottom: 32, textAlign: "center",
        borderColor: "rgba(255,255,255,0.2)",
      }}>
        <div style={{ fontSize: 14, color: "rgba(255,255,255,0.9)", lineHeight: 1.7 }}>
          The astronaut did not choose the pole.<br />
          <strong>The measurement did.</strong>
        </div>
      </div>

      {/* Try again */}
      <button
        onClick={onRetry}
        style={{
          ...glass,
          padding: "12px 28px", cursor: "pointer", fontSize: 14,
          letterSpacing: "0.2em", marginBottom: 16, border: "1px solid rgba(255,255,255,0.25)",
        }}
      >
        Try Again — New Position
      </button>

      <div style={{ display: "flex", gap: 12, marginBottom: 20 }}>
        {[
          { label: "Near North Pole", theta: 0.3 },
          { label: "Equator", theta: Math.PI / 2 },
          { label: "Near South Pole", theta: Math.PI - 0.3 },
        ].map(({ label, theta }) => (
          <button
            key={label}
            onClick={() => onTeleport(theta)}
            style={{
              ...glass,
              padding: "8px 14px", cursor: "pointer", fontSize: 11,
              letterSpacing: "0.1em", color: "rgba(255,255,255,0.7)",
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── Key map ──────────────────────────────────────────────────────────────────
const keyMap = [
  { name: Controls.forward, keys: ["ArrowUp", "KeyW"] },
  { name: Controls.back, keys: ["ArrowDown", "KeyS"] },
  { name: Controls.left, keys: ["ArrowLeft", "KeyA"] },
  { name: Controls.right, keys: ["ArrowRight", "KeyD"] },
];

// ─── Root App ─────────────────────────────────────────────────────────────────
export default function App() {
  const [gameState, setGameState] = useState<GameState>("TAP_TO_BEGIN");
  const [introPhase, setIntroPhase] = useState(0);
  const [countdownText, setCountdownText] = useState("");
  const [measuredTheta, setMeasuredTheta] = useState<number | null>(null);
  const [collapseOutcome, setCollapseOutcome] = useState<0 | 1 | null>(null);
  const [showFlag, setShowFlag] = useState(false);
  const [flagPos, setFlagPos] = useState<[number, number, number]>([0, 2.35, 0]);
  const [measureStep, setMeasureStep] = useState(0);
  const [showMeasureWarning] = useState(false);
  const [narrationText, setNarrationText] = useState("");
  const [theta, setTheta] = useState(Math.PI / 3);

  const astronautPos = useRef(new THREE.Vector3(
    Math.sin(Math.PI / 3) * 2.2,
    Math.cos(Math.PI / 3) * 2.2,
    0
  ));
  const introTime = useRef(0);
  const heartbeatInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  // Update theta every frame from astronaut position
  useEffect(() => {
    if (gameState !== "EXPLORATION") return;
    const interval = setInterval(() => {
      const pos = astronautPos.current;
      const t = Math.acos(Math.max(-1, Math.min(1, pos.clone().normalize().y)));
      setTheta(t);
    }, 50);
    return () => clearInterval(interval);
  }, [gameState]);

  const startMeasure = useCallback(() => {
    const pos = astronautPos.current;
    const theta = Math.acos(Math.max(-1, Math.min(1, pos.clone().normalize().y)));
    setMeasuredTheta(theta);
    setGameState("MEASURING");
    setMeasureStep(1);

    // Step 2 narration
    setTimeout(() => setMeasureStep(2), 1500);

    // Step 3 probability panel
    setTimeout(() => setMeasureStep(3), 5000);

    // Start heartbeat
    heartbeatInterval.current = setInterval(heartbeat, 1200);

    // Step 4 collapse
    setTimeout(() => {
      setMeasureStep(4);
      clearInterval(heartbeatInterval.current!);
      const p0 = Math.pow(Math.cos(theta / 2), 2);
      const outcome: 0 | 1 = Math.random() < p0 ? 0 : 1;
      setCollapseOutcome(outcome);
      setGameState("COLLAPSED");
      collapseSweep();
    }, 8000);

    // Show result — flag planted automatically here
    setTimeout(() => {
      setMeasureStep(5);
      setShowFlag(true);
      flagPlantSound();
      successChord();
      setGameState("RESULT");
    }, 12000);
  }, []);

  const handleRetry = useCallback((teleportTheta?: number) => {
    const t = teleportTheta ?? Math.PI / 3;
    astronautPos.current = new THREE.Vector3(
      Math.sin(t) * 2.2,
      Math.cos(t) * 2.2,
      0
    );
    setMeasuredTheta(null);
    setCollapseOutcome(null);
    setShowFlag(false);
    setMeasureStep(0);
    setGameState("EXPLORATION");
    setNarrationText("Welcome back, Commander. Try a different position. See how the probabilities change.");
    setTimeout(() => setNarrationText(""), 5000);
  }, []);

  const handleTap = useCallback(() => {
    initAudio();
    setIntroPhase(0);
    setCountdownText("");
    setGameState("INTRO");
    introTime.current = 0;
    // Countdown during Earth view (phase 0)
    setTimeout(() => setCountdownText("3"), 1000);
    setTimeout(() => setCountdownText("2"), 2000);
    setTimeout(() => setCountdownText("1"), 3000);
    setTimeout(() => setCountdownText("LAUNCH!"), 3700);
    // Phase 1: Rocket launches at t=4s
    setTimeout(() => { setIntroPhase(1); setCountdownText(""); }, 4000);
    // Phase 2: Moon (Bloch Sphere) revealed at t=13s (rocket arriving)
    setTimeout(() => setIntroPhase(2), 13000);
    // Phase 3: Landing complete at t=17s
    setTimeout(() => setIntroPhase(3), 17000);
  }, []);

  const skipIntro = useCallback(() => {
    introTime.current = 999;
    setGameState("EXPLORATION");
  }, []);

  const handleIntroComplete = useCallback(() => {
    setGameState("EXPLORATION");
  }, []);

  // Narration after 8s idle
  useEffect(() => {
    if (gameState !== "EXPLORATION") return;
    const timer = setTimeout(() => {
      setNarrationText("Take your time, Commander. Your position on this moon matters. Notice the probabilities changing as you walk. When ready... press MEASURE.");
      setTimeout(() => setNarrationText(""), 8000);
    }, 8000);
    return () => clearTimeout(timer);
  }, [gameState]);

  const showCanvas = gameState !== "TAP_TO_BEGIN";
  const isExploring = gameState === "EXPLORATION";
  const isMeasuring = gameState === "MEASURING" || gameState === "COLLAPSED";
  const isResult = gameState === "RESULT";

  const updateFlagPos = useCallback(() => {
    if (collapseOutcome !== null) {
      setFlagPos([0, collapseOutcome === 0 ? 2.35 : -2.35, 0]);
    }
  }, [collapseOutcome]);

  useEffect(() => {
    if (showFlag) updateFlagPos();
  }, [showFlag, updateFlagPos]);

  return (
    <KeyboardControls map={keyMap}>
      <div style={{ width: "100vw", height: "100vh", background: "#00000a", overflow: "hidden", fontFamily: "-apple-system, BlinkMacSystemFont, sans-serif" }}>

        {/* Tap to begin */}
        {gameState === "TAP_TO_BEGIN" && <TapToBegin onTap={handleTap} />}

        {/* 3D Canvas */}
        {showCanvas && (
          <Suspense fallback={
            <div style={{ position: "fixed", inset: 0, background: "#00000a", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 14, letterSpacing: "0.3em" }}>
              LOADING QUANTUM MOON...
            </div>
          }>
            <Canvas
              camera={{ fov: 50, position: [0, 0, 8] }}
              style={{ position: "fixed", inset: 0 }}
              gl={{ antialias: true }}
            >
              <Scene
                gameState={gameState}
                onIntroComplete={handleIntroComplete}
                astronautPos={astronautPos}
                introTime={introTime}
                introPhase={introPhase}
                measuredTheta={measuredTheta}
                collapseOutcome={collapseOutcome}
                showFlag={showFlag}
                flagPos={flagPos}
              />
            </Canvas>
          </Suspense>
        )}

        {/* Intro HUD */}
        {gameState === "INTRO" && (
          <IntroHUDWrapper introTime={introTime} onSkip={skipIntro} />
        )}

        {/* Countdown overlay */}
        {gameState === "INTRO" && countdownText && (
          <div style={{
            position: "fixed", top: "50%", left: "50%",
            transform: "translate(-50%, -50%)",
            fontSize: countdownText === "LAUNCH!" ? 52 : 120,
            fontWeight: 100, color: "white", zIndex: 60,
            letterSpacing: countdownText === "LAUNCH!" ? "0.3em" : "0.05em",
            textShadow: "0 0 40px rgba(255,120,0,0.8), 0 0 80px rgba(255,60,0,0.4)",
            transition: "font-size 0.15s ease-out",
            pointerEvents: "none",
          }}>
            {countdownText}
          </div>
        )}

        {/* Exploration HUD */}
        {isExploring && (
          <>
            {/* Mission objective */}
            <div style={{
              ...glass,
              position: "fixed", top: 20, left: "50%", transform: "translateX(-50%)",
              padding: "10px 20px", textAlign: "center", zIndex: 40,
            }}>
              <div style={{ fontSize: 10, letterSpacing: "0.3em", color: "rgba(255,255,255,0.4)", marginBottom: 4 }}>
                MISSION OBJECTIVE
              </div>
              <div style={{ fontSize: 14, fontWeight: 300 }}>Plant the Quantum Flag</div>
            </div>

            {/* Action buttons */}
            <div style={{
              position: "fixed", bottom: 30, left: "50%", transform: "translateX(-50%)",
              display: "flex", gap: 16, zIndex: 40,
            }}>
              <button
                onClick={startMeasure}
                style={{
                  ...glass,
                  padding: "12px 28px", cursor: "pointer",
                  fontSize: 13, letterSpacing: "0.2em",
                  border: "1px solid white",
                  animation: "measurePulse 2s infinite",
                }}
              >
                MEASURE
              </button>
            </div>

            {/* Measure warning */}
            {showMeasureWarning && (
              <div style={{
                ...glass,
                position: "fixed", bottom: 100, left: "50%", transform: "translateX(-50%)",
                padding: "14px 20px", textAlign: "center", zIndex: 50, maxWidth: 300,
              }}>
                <div style={{ fontSize: 12, letterSpacing: "0.2em", marginBottom: 8 }}>MEASUREMENT REQUIRED</div>
                <div style={{ fontSize: 13, color: "rgba(255,255,255,0.7)" }}>Press MEASURE to observe your quantum state first.</div>
              </div>
            )}

            {/* Quantum state HUD */}
            <QuantumHUD theta={theta} />

            {/* Controls hint */}
            <div style={{
              position: "fixed", bottom: 30, left: 20, zIndex: 40,
              fontSize: 11, color: "rgba(255,255,255,0.3)", lineHeight: 1.8,
            }}>
              WASD / Arrow keys to move<br />
              Mouse drag to orbit camera<br />
              Scroll to zoom
            </div>

            {/* Narration */}
            {narrationText && (
              <div style={{
                position: "fixed", bottom: 90, left: "50%", transform: "translateX(-50%)",
                fontSize: 14, fontWeight: 300, color: "rgba(255,255,255,0.75)",
                textAlign: "center", maxWidth: 500, zIndex: 40, lineHeight: 1.7,
              }}>
                {narrationText}
              </div>
            )}
          </>
        )}

        {/* Measuring HUD */}
        {isMeasuring && measuredTheta !== null && (
          <MeasuringHUD
            measuredTheta={measuredTheta}
            step={measureStep}
            collapseOutcome={collapseOutcome}
          />
        )}

        {/* Result screen */}
        {isResult && measuredTheta !== null && collapseOutcome !== null && (
          <EducationScreen
            measuredTheta={measuredTheta}
            outcome={collapseOutcome}
            onRetry={() => handleRetry()}
            onTeleport={(t) => handleRetry(t)}
          />
        )}

        <style>{`
          @keyframes measurePulse {
            0%,100% { box-shadow: 0 0 0 0 rgba(255,255,255,0.3); }
            50% { box-shadow: 0 0 0 6px rgba(255,255,255,0); }
          }
        `}</style>
      </div>
    </KeyboardControls>
  );
}

// Wrapper to read intro time reactively for HUD
function IntroHUDWrapper({ introTime, onSkip }: { introTime: React.MutableRefObject<number>; onSkip: () => void }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setT(introTime.current), 100);
    return () => clearInterval(interval);
  }, [introTime]);
  return <IntroHUD t={t} onSkip={onSkip} />;
}
