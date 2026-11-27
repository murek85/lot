// Maszyny na polach wokół kamery: kombajny w żniwa (lipiec–sierpień) i traktory przy orce (wiosną i jesienią), w dzień
// i na sucho. Jadą pasami po polu tam i z powrotem: przed miedzą zawracają o 180° i przesuwają się o szerokość
// roboczą. Za maszyną kurz (src/smoke.js, rodzaj DUST – kierunek jazdy w parametrze źródła). Logika bez Three.js
// (testowana w Node), widok – instancje brył jak łodzie.
import { Vector2 } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { GeoBuilder } from '../gfx/lit.js';
import { makeKind } from './render.js';

const rng = (seed) => { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; };
export const MACHINES = { combine: { speed: 1.8, swath: 7, dust: 1 }, tractor: { speed: 2.5, swath: 4, dust: 0.6 } };
const COLORS = { combine: [[0.15, 0.4, 0.12], [0.7, 0.12, 0.08], [0.75, 0.7, 0.15]], tractor: [[0.15, 0.4, 0.12], [0.7, 0.12, 0.08], [0.2, 0.3, 0.6]] };

/** Ile maszyn teraz: dzień roku, godzina, mokro (deszcz, rosa) → { combine, tractor }. */
export function machineTargets(day, hour, wet) {
	if (wet || hour < 8 || hour > 20.5) return { combine: 0, tractor: 0 };
	return { combine: day >= 192 && day <= 240 ? 6 : 0, tractor: (day >= 85 && day <= 125) || (day >= 235 && day <= 300) ? 4 : 0 };
}

export class HarvestSim {
	/** opts: { groundAt, coverAt (→ nazwa klasy), radius, seed }. */
	constructor(opts) {
		this.groundAt = opts.groundAt;
		this.coverAt = opts.coverAt;
		this.radius = opts.radius ?? 2500;
		this.random = rng(opts.seed ?? 77);
		this.machines = [];
		this.targets = { combine: 0, tractor: 0 };
	}

	field(x, z) { return this.coverAt(x, z) === 'crop'; }

	spawn(kind, c) {
		const r = this.random, a = r() * Math.PI * 2, d = 200 + r() * (this.radius - 200);
		const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
		const h = r() * Math.PI * 2, hx = Math.sin(h), hz = -Math.cos(h);
		// pole dookoła (nie przy miedzy)
		if (![[0, 0], [hx * 40, hz * 40], [-hx * 40, -hz * 40], [hz * 25, -hx * 25]].every(([dx, dz]) => this.field(x + dx, z + dz))) return;
		const cols = COLORS[kind];
		this.machines.push({ kind, x, z, y: this.groundAt(x, z), hx, hz, side: r() < 0.5 ? 1 : -1, turn: 0, color: cols[Math.floor(r() * cols.length)] });
	}

	step(dt, c) {
		const count = { combine: 0, tractor: 0 };
		for (const m of this.machines) count[m.kind]++;
		for (const k of Object.keys(MACHINES)) for (let i = 0; i < 3 && count[k] < this.targets[k]; i++) { const n = this.machines.length; this.spawn(k, c); if (this.machines.length > n) count[k]++; }
		const R2 = (this.radius * 1.3) ** 2, keep = [];
		for (const m of this.machines) {
			if (!this.targets[m.kind] || (m.x - c.x) ** 2 + (m.z - c.z) ** 2 > R2) continue;
			const K = MACHINES[m.kind];
			if (m.turn > 0) {
				// nawrót: półokrąg o średnicy szerokości roboczej
				const a = Math.min((K.speed / (K.swath / 2)) * dt, m.turn), cs = Math.cos(a * m.side), sn = Math.sin(a * m.side);
				[m.hx, m.hz] = [m.hx * cs - m.hz * sn, m.hx * sn + m.hz * cs]; // skręt ku (−hz, hx)·side
				m.turn -= a;
				if (m.turn <= 0) m.side = -m.side; // następny nawrót w drugą stronę
			} else if (!this.field(m.x + m.hx * 12, m.z + m.hz * 12)) {
				if (!this.field(m.x - m.hz * m.side * K.swath, m.z + m.hx * m.side * K.swath)) m.side = -m.side;
				m.turn = Math.PI;
			}
			m.x += m.hx * K.speed * dt; m.z += m.hz * K.speed * dt;
			if (!this.field(m.x, m.z) && m.turn <= 0) continue; // zjechała z pola – znika
			m.y = this.groundAt(m.x, m.z);
			keep.push(m);
		}
		this.machines = keep;
	}

	/** Źródła kurzu dla SmokeSet: [x, y, z, rodzaj, promień, kierunek] co 6. */
	dust(kind, out = []) {
		for (const m of this.machines) out.push(m.x - m.hx * 6, m.y + 1.5, m.z - m.hz * 6, kind, 2.2 * MACHINES[m.kind].dust, Math.atan2(m.hx, -m.hz));
		return out;
	}
}

function machineGeometry(kind) {
	const b = new GeoBuilder(), P = [1, 1, 1], D = [0.08, 0.08, 0.09], G = [0.1, 0.12, 0.14], Y = [0.85, 0.75, 0.2];
	const box = (x0, x1, y0, y1, z0, z1, col) => b.beam((x0 + x1) / 2, z0, (x0 + x1) / 2, z1, x1 - x0, y0, y1, col);
	if (kind === 'combine') {
		box(-1.6, 1.6, 0.9, 3.2, -4, 2.5, P); // korpus
		box(-1.2, 1.2, 3.2, 4.4, 0.2, 2.4, G); // kabina
		box(-1.4, 1.4, 3.2, 3.9, -3.8, -0.3, P); // zbiornik ziarna
		box(-3.6, 3.6, 0.3, 1.2, 2.5, 5.5, Y); // heder (szeroki)
		box(1.4, 1.7, 3.6, 3.9, -3, 1, D); // rura wyładowcza
		box(-1.7, 1.7, 0, 1.4, 0.8, 2.2, D); // koła
	} else {
		box(-0.9, 0.9, 0.8, 1.8, -1, 2.4, P); // maska i podwozie
		box(-0.8, 0.8, 1.8, 3, -1, 0.6, G); // kabina
		box(-1.1, 1.1, 0, 1.6, -1.2, 0, D); // tylne koła
		box(-0.9, 0.9, 0, 0.9, 1.6, 2.4, D); // przednie koła
		box(-1.8, 1.8, 0.1, 0.6, -4.5, -2.2, [0.25, 0.25, 0.26]); // pług / brona
	}
	return b;
}

export function createHarvestView(sim, atmo, clouds, plane, cap = 32) {
	const camXZ = uniform(new Vector2());
	const kinds = Object.fromEntries(Object.keys(MACHINES).map((k) => [k, makeKind(k, cap, atmo, clouds, plane, camXZ, machineGeometry(k))]));
	return {
		objects: Object.values(kinds).map((k) => k.mesh),
		update(camera) {
			camXZ.value.set(camera.position.x, camera.position.z);
			const n = { combine: 0, tractor: 0 };
			for (const m of sim.machines) {
				const k = kinds[m.kind], i = n[m.kind];
				if (i >= cap) continue;
				n[m.kind]++;
				k.pos.array.set([m.x, m.y, m.z], i * 3);
				k.dir.array.set([m.hx, m.hz], i * 2);
				k.col.array.set(m.color, i * 3);
			}
			for (const [t, k] of Object.entries(kinds)) {
				k.g.instanceCount = n[t];
				for (const at of [k.pos, k.dir, k.col]) { at.needsUpdate = true; at.clearUpdateRanges?.(); at.addUpdateRange?.(0, n[t] * at.itemSize); }
				k.mesh.visible = n[t] > 0;
			}
		},
	};
}
