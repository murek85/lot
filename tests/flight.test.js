import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlight, stepFlight, propRpm, DROMADER } from '../src/plane/flight.js';
import { airfoil, profileSection } from '../src/plane/geo.js';

const flat = () => 100;
const run = (s, input, seconds, ground = flat) => {
	let ev = null;
	for (let t = 0; t < seconds; t += 1 / 60) ev = stepFlight(s, input, 1 / 60, ground) || ev;
	return ev;
};
const idle = { roll: 0, pitch: 0, throttle: 0 };

test('lot poziomy: kurs i wysokość stałe, prędkość dąży do przelotowej', () => {
	const s = createFlight({ y: 600, heading: 1 });
	run(s, idle, 20);
	assert.ok(Math.abs(s.heading - 1) < 1e-6);
	assert.ok(Math.abs(s.y - 600) < 1);
	assert.ok(s.speed > DROMADER.minSpeed && s.speed < DROMADER.maxSpeed);
});

test('przechył w prawo skręca w prawo (kurs rośnie), zakręt skoordynowany', () => {
	const s = createFlight({ y: 800, heading: 0 });
	run(s, { roll: 1, pitch: 0, throttle: 0 }, 3);
	assert.ok(s.bank > 0.9);
	assert.ok(s.heading > 0.2 && s.heading < Math.PI);
	const omega = (9.81 * Math.tan(s.bank)) / s.speed;
	assert.ok(omega > 0.15 && omega < 0.5, `prędkość kątowa ${omega}`);
});

test('puszczone lotki – samolot sam się poziomuje', () => {
	const s = createFlight({ y: 800, bank: 0.8 });
	run(s, idle, 2);
	assert.ok(Math.abs(s.bank) < 0.05);
});

test('wznoszenie kosztuje prędkość, nurkowanie ją daje', () => {
	const up = createFlight({ y: 500 }), down = createFlight({ y: 2000 });
	run(up, { roll: 0, pitch: 1, throttle: 0 }, 6);
	run(down, { roll: 0, pitch: -1, throttle: 0 }, 6);
	assert.ok(up.y > 570 && up.speed < DROMADER.cruise);
	assert.ok(down.y < 1900 && down.speed > DROMADER.cruise);
});

test('za wolno – nos opada (przeciągnięcie), a po nabraniu prędkości samolot z niego wychodzi', () => {
	const s = createFlight({ y: 1500, speed: 31, throttle: 0 });
	let minGamma = 1;
	for (let t = 0; t < 4; t += 1 / 60) {
		stepFlight(s, { roll: 0, pitch: 1, throttle: 0 }, 1 / 60, flat);
		minGamma = Math.min(minGamma, s.gamma);
	}
	assert.ok(minGamma < -0.05, `najmniejszy kąt ścieżki ${minGamma}`);
	assert.ok(s.speed > 33);
});

test('łagodne przyziemienie i kraksa przy stromym zderzeniu', () => {
	const soft = createFlight({ y: 103, gamma: -0.02, speed: 40 });
	assert.equal(run(soft, { roll: 0, pitch: -0.15, throttle: 0 }, 3), 'touchdown');
	assert.ok(soft.onGround && !soft.crashed);
	const hard = createFlight({ y: 200, gamma: -0.5, speed: 70 });
	assert.equal(run(hard, { roll: 0, pitch: -1, throttle: 0 }, 5), 'crash');
	assert.ok(hard.crashed);
	assert.equal(propRpm(hard), 0);
});

test('gaz w granicach 0..1', () => {
	const s = createFlight();
	run(s, { roll: 0, pitch: 0, throttle: 1 }, 5);
	assert.equal(s.throttle, 1);
	run(s, { roll: 0, pitch: 0, throttle: -1 }, 5);
	assert.equal(s.throttle, 0);
});

test('profil skrzydła: zamknięty obrys, grubość ~15% cięciwy', () => {
	const pts = profileSection(airfoil(24, 0.15), 0, 1);
	const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
	assert.ok(Math.min(...xs) >= 0 && Math.max(...xs) <= 1);
	const t = Math.max(...ys) - Math.min(...ys);
	assert.ok(t > 0.13 && t < 0.2, `grubość ${t}`);
});

test('część profilu (lotka): obrys tylko między zadanymi ułamkami cięciwy', () => {
	const pts = profileSection(airfoil(24, 0.15), 0.765, 1);
	assert.ok(pts.every(([x]) => x >= 0.765 - 1e-9 && x <= 1 + 1e-9));
	assert.ok(pts.length > 6);
});

test('stroboskop: dwa krótkie błyski na okres, błyskacz: impuls raz na okres', async () => {
	const { strobeAt, beaconAt } = await import('../src/plane/lights.js');
	let flashes = 0, prev = 0;
	for (let t = 0; t < 1.1; t += 0.005) { const v = strobeAt(t); if (v && !prev) flashes++; prev = v; }
	assert.equal(flashes, 2);
	assert.ok(beaconAt(0.108) > 0.9 && beaconAt(0.5) < 0.01);
});

test('Extra 330: pełna beczka przy trzymanych lotkach, po puszczeniu w pobliżu poziomu wraca do poziomu', async () => {
	const { createFlight, stepFlight, EXTRA } = await import('../src/plane/flight.js');
	const s = createFlight({ y: 1000, speed: 70, heading: 0 });
	let turned = 0, prev = 0;
	for (let i = 0; i < 160; i++) { // 1,6 s × 300°/s ≈ 480°
		stepFlight(s, { roll: 1, pitch: 0, throttle: 0 }, 0.01, () => 0, EXTRA);
		let d = s.bank - prev; d = Math.atan2(Math.sin(d), Math.cos(d));
		turned += d; prev = s.bank;
	}
	assert.ok(turned > 2 * Math.PI, `obrót ${turned}`);
	// puszczone po ~120° nadmiaru – przechył zostaje (lot nożowy/na plecach), aż pilot sam wyprowadzi
	for (let i = 0; i < 200 && Math.abs(s.bank) > 0.9; i++) stepFlight(s, { roll: 1, pitch: 0, throttle: 0 }, 0.01, () => 0, EXTRA);
	for (let i = 0; i < 300; i++) stepFlight(s, { roll: 0, pitch: 0, throttle: 0 }, 0.01, () => 0, EXTRA);
	assert.ok(Math.abs(s.bank) < 0.05, `poziom ${s.bank}`);
	assert.ok(Number.isFinite(s.heading) && Number.isFinite(s.turnRate));
});

test('Wilga leci wolniej niż Dromader, zanim przeciągnie', async () => {
	const { createFlight, stepFlight, WILGA, DROMADER } = await import('../src/plane/flight.js');
	const slow = (P) => {
		const s = createFlight({ y: 1000, speed: P.cruise, throttle: 0 });
		for (let i = 0; i < 3000; i++) stepFlight(s, { roll: 0, pitch: 0.4, throttle: -1 }, 0.02, () => 0, P);
		return s.speed;
	};
	assert.ok(slow(WILGA) < slow(DROMADER) - 8);
});

test('hangar: każda maszyna ma spójne parametry lotu, akrobacyjne – prędkość beczki', async () => {
	const { AIRCRAFT } = await import('../src/plane/aircraft.js');
	for (const a of Object.values(AIRCRAFT)) {
		const P = a.flight;
		assert.ok(P.minSpeed < P.cruise && P.cruise < P.maxSpeed && P.maxSpeed < P.vne, a.id);
		assert.ok(P.rpm[0] < P.rpm[1] && P.gearHeight > 1, a.id);
		if (P.aerobatic) assert.ok(P.rollRate > 1, a.id);
	}
});

test('An-2 leci najwolniej w hangarze, Orlik najszybciej', async () => {
	const { AIRCRAFT } = await import('../src/plane/aircraft.js');
	const all = Object.values(AIRCRAFT).map((a) => a.flight);
	assert.equal(Math.min(...all.map((P) => P.minSpeed)), AIRCRAFT.an2.flight.minSpeed);
	assert.equal(Math.max(...all.map((P) => P.maxSpeed)), AIRCRAFT.orlik.flight.maxSpeed);
});

test('ruch w tle: liniowce przelatują, podejście schodzi 3° do progu, łodzie trzymają się wody', async () => {
	const { AirSim, airTargets } = await import('../src/traffic/air.js');
	const { BoatSim, boatTargets } = await import('../src/traffic/boats.js');
	assert.ok(airTargets({ day: 180, hour: 13, sunY: 0.6, wind: 2, cover: 0.3 }).glider > 0);
	assert.equal(airTargets({ day: 20, hour: 13, sunY: 0.3, wind: 2, cover: 0.3 }).glider, 0);
	const sim = new AirSim({ groundAt: () => 0, seed: 7 });
	sim.runways = [{ x: 0, z: 0, ux: 1, uz: 0, len: 2500 }];
	sim.targets = { airliner: 0, light: 0, heli: 0, glider: 0, balloon: 0 };
	sim.random = () => 0.1; // zawsze podejście
	sim.spawn('airliner', { x: 0, z: 0 });
	const a = sim.agents[0];
	assert.equal(a.mode, 'approach');
	for (let t = 0; t < 120; t++) sim.step(1, { x: 0, z: 0 });
	const d = -a.x;
	assert.ok(Math.abs(a.y - d * Math.tan((3 * Math.PI) / 180)) < 5 || a.y < 1, 'na ścieżce schodzenia');
	// łódź: woda dla x < 500, brzeg dalej – nie wypływa na ląd
	const boats = new BoatSim({ groundAt: () => 0, coverAt: (x) => (Math.abs(x) < 500 ? 'water' : 'grass'), radius: 400 });
	boats.targets = boatTargets(180, 0.6);
	for (let t = 0; t < 600; t++) boats.step(0.5, { x: 0, z: 0 });
	assert.ok(boats.boats.length > 0 && boats.boats.every((b) => Math.abs(b.x) < 500));
});

test('komunikacja miejska: tramwaj jedzie po torze i przechodzi na następny odcinek, autobus stoi na przystanku', async () => {
	const { TransitSim } = await import('../src/traffic/transit.js');
	const sim = new TransitSim({ groundAt: () => 0, seed: 3 });
	// dwa odcinki toru stykające się w (1000, 0)
	sim.setTracks([[0, 0, 500, 0, 1000, 0], [1000, 0, 1000, 800]]);
	sim.stops = [{ x: 0, z: 50, hx: 1, hz: 0 }];
	for (let t = 0; t < 400; t++) sim.step(0.5, { x: 0, z: 0 });
	assert.ok(sim.trams.length >= 1);
	for (const a of sim.trams) assert.ok(Math.abs(a.z) < 1 || Math.abs(a.x - 1000) < 1, 'tramwaj na torze');
	// przystanek: autobus ~12% czasu
	let seen = 0;
	for (let t = 0; t < 2400; t++) { sim.step(0.5, { x: 0, z: 0 }); seen += sim.buses.length; }
	assert.ok(seen > 100 && seen < 1000, `autobus na przystanku ${seen}`);
});

test('komunikacja miejska: odświeżenie tych samych torowisk nie kasuje tramwajów', async () => {
	const { TransitSim } = await import('../src/traffic/transit.js');
	const sim = new TransitSim({ groundAt: () => 0, seed: 5 });
	const lines = () => [[0, 0, 1500, 0], [1500, 0, 1500, 1500]];
	sim.setTracks(lines());
	for (let t = 0; t < 100; t++) sim.step(0.5, { x: 0, z: 0 });
	const n = sim.trams.length;
	assert.ok(n > 0);
	sim.setTracks(lines());
	assert.equal(sim.trams.length, n);
});

test('maszyny rolnicze: kombajn w żniwa jeździ pasami po polu i nie wyjeżdża za miedzę', async () => {
	const { HarvestSim, machineTargets } = await import('../src/traffic/harvest.js');
	assert.equal(machineTargets(210, 13, false).combine, 6);
	assert.equal(machineTargets(210, 13, true).combine, 0);
	assert.equal(machineTargets(150, 13, false).combine, 0);
	// pole 600 × 600 m wokół środka
	const sim = new HarvestSim({ groundAt: () => 0, coverAt: (x, z) => (Math.abs(x) < 300 && Math.abs(z) < 300 ? 'crop' : 'grass'), radius: 300 });
	sim.targets = { combine: 3, tractor: 0 };
	let turned = false;
	for (let t = 0; t < 2000; t++) {
		sim.step(0.5, { x: 0, z: 0 });
		turned ||= sim.machines.some((m) => m.turn > 0);
		for (const m of sim.machines) assert.ok(Math.abs(m.x) < 310 && Math.abs(m.z) < 310, 'na polu (nawrót najwyżej kilka metrów za miedzą)');
	}
	assert.ok(sim.machines.length > 0 && turned, 'jeździ i zawraca');
	assert.equal(sim.dust(3).length, sim.machines.length * 6);
});
