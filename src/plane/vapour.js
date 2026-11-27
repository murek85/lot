// Kondensacja na końcówkach skrzydeł: przy ostrym manewrze (duże przeciążenie) w wilgotnym powietrzu za końcówkami
// zostają krótkie białe smugi (wiry brzegowe). Punkty z ostatniej ~sekundy w buforze; każdy rośnie i blednie.
// Przeciążenie z ruchu (zakręt i zmiana kąta toru) – bez osobnego modelu w src/plane/flight.js.
import { Sprite, SpriteNodeMaterial, InstancedBufferAttribute, NormalBlending, Vector3, Box3 } from 'three/webgpu';
import { instancedBufferAttribute, uv, dot, clamp, float, vec3, vec4, max } from 'three/tsl';

const N = 64; // punktów na końcówkę
const LIFE = 0.9; // s

/** Przeciążenie (g) z prędkości (m/s), prędkości zakrętu (rad/s) i zmiany kąta toru (rad/s). */
export function loadFactor(speed, turnRate, gammaRate) {
	return Math.hypot((speed * turnRate) / 9.81, 1 + (speed * gammaRate) / 9.81);
}

/** Natężenie smug 0..1: przeciążenie powyżej progu, niższego przy dużej wilgotności (0..1). */
export function vapourAmount(n, humid) {
	const thr = 3.4 - 1.6 * humid;
	return Math.min(1, Math.max(0, (n - thr) / 1.2));
}

export class WingVapour {
	constructor(atmo) {
		this.pos = new InstancedBufferAttribute(new Float32Array(2 * N * 4), 4); // x, y, z, krycie
		this.pos.setUsage(35048);
		this.pts = []; // { x, y, z, a, t }
		this.tips = new WeakMap(); // model → lokalne położenie końcówki (+x)
		this.lastGamma = null;
		const m = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: NormalBlending });
		const P = instancedBufferAttribute(this.pos);
		m.positionNode = P.xyz;
		const age = clamp(P.w.oneMinus(), 0, 1); // w – pozostałe życie 0..1
		const s = float(0.35).add(age.mul(1.6));
		m.scaleNode = vec3(s, s, 1).xy;
		const q = uv().sub(0.5).mul(2), r2 = dot(q, q);
		const light = atmo.sunLight(float(500)).mul(max(0, atmo.u.lightDir.y)).add(atmo.skyIrradiance()).div(Math.PI);
		m.colorNode = vec4(vec3(0.95).mul(light), clamp(float(1).sub(r2), 0, 1).mul(P.w).mul(0.55));
		this.sprite = new Sprite(m);
		this.sprite.count = 0;
		this.sprite.frustumCulled = false;
		this.sprite.renderOrder = 16;
	}

	tipOf(model) {
		let t = this.tips.get(model);
		if (!t) {
			const b = new Box3().setFromObject(model, true), inv = model.matrixWorld.clone().invert();
			// skrajny punkt w +x (lokalnie) – połówka rozpiętości; wysokość i położenie wzdłuż kadłuba – środek skrzydła
			const c = b.getCenter(new Vector3()).applyMatrix4(inv), max = b.max.clone().applyMatrix4(inv), min = b.min.clone().applyMatrix4(inv);
			t = new Vector3(Math.max(Math.abs(max.x), Math.abs(min.x)) * 0.97, c.y, c.z);
			this.tips.set(model, t);
		}
		return t;
	}

	/** s – stan lotu, humid 0..1 (chmury, deszcz, mgła), model – bryła samolotu (po ustawieniu w klatce). */
	update(dt, s, humid, model) {
		const gr = this.lastGamma == null || dt <= 0 ? 0 : (s.gamma - this.lastGamma) / dt;
		this.lastGamma = s.gamma;
		const a = s.onGround ? 0 : vapourAmount(loadFactor(s.speed, s.turnRate, gr), humid);
		if (a > 0.02 && model) {
			const t = this.tipOf(model);
			for (const sx of [1, -1]) {
				const p = new Vector3(t.x * sx, t.y, t.z).applyMatrix4(model.matrixWorld);
				this.pts.push({ x: p.x, y: p.y, z: p.z, a, t: 0 });
			}
		}
		const P = this.pos.array;
		let n = 0;
		this.pts = this.pts.filter((p) => (p.t += dt) < LIFE).slice(-2 * N);
		for (const p of this.pts) { P[n * 4] = p.x; P[n * 4 + 1] = p.y; P[n * 4 + 2] = p.z; P[n * 4 + 3] = p.a * (1 - p.t / LIFE); n++; }
		this.sprite.count = n;
		this.sprite.visible = n > 0;
		this.pos.needsUpdate = true;
	}

	/** Przesunięcie początku układu (otwarty świat). */
	shift(dx, dz) { for (const p of this.pts) { p.x -= dx; p.z -= dz; } }
}
