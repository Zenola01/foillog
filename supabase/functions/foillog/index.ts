// FoilLog in Claude: la funzione «foillog» di Supabase.
// La scrive `npm run build:claude` a partire da src/claude: non va cambiata qui.
// @ts-nocheck
import { McpServer, createMcpHandler } from "npm:@modelcontextprotocol/server@2.6.0";
import { pipeline } from "npm:@supabase/middleware@1.0.0";
import { fromSupabaseUrl, withOAuthProtectedResource, withSupabase } from "npm:@supabase/server@1.10.0";
import { z } from "npm:zod@4.6.7";
// src/config.ts
var SUPABASE_URL = "https://fgofyropcjrshvnkbpah.supabase.co";
var SUPABASE_KEY = "sb_publishable_rIPXDOeNRfwF8B2D3pyorw_afhxjIj-";
/** The address a rider gives Claude to connect it to their FoilLog: the function in supabase/functions/foillog. */
var CLAUDE_URL = `${SUPABASE_URL}/functions/v1/foillog`;
// src/lib/units.ts
var MS_TO_KN = 3600 / 1852;
var MS_TO_KMH = 3.6;
var SPEED_SHORT = {
	kn: "kn",
	kmh: "km/h",
	ms: "m/s"
};
function toUnit(ms, unit) {
	return unit === "kn" ? ms * MS_TO_KN : unit === "kmh" ? ms * MS_TO_KMH : ms;
}
var it1 = new Intl.NumberFormat("it-IT", {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1
});
var it0 = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 });
var it2 = new Intl.NumberFormat("it-IT", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});
function fmtNum(v, digits = 1) {
	if (!Number.isFinite(v)) return "–";
	const s = (digits === 0 ? it0 : digits === 2 ? it2 : it1).format(v);
	return /^[-−]0([,.]0+)?$/.test(s) ? s.slice(1) : s;
}
function fmtSpeed(ms, unit, digits = 1) {
	if (ms == null || !Number.isFinite(ms)) return "–";
	return fmtNum(toUnit(ms, unit), digits);
}
function fmtDist(m, unit) {
	if (m == null || !Number.isFinite(m)) return "–";
	if (unit === "nm") return `${fmtNum(m / 1852, m < 18520 ? 2 : 1)} mn`;
	return m < 1e3 ? `${fmtNum(m, 0)} m` : `${fmtNum(m / 1e3, m < 1e4 ? 2 : 1)} km`;
}
/** "1 h 23 min", "12 min", "45 s" */
function fmtDuration(s) {
	if (s == null || !Number.isFinite(s)) return "–";
	const total = Math.round(s);
	const h = Math.floor(total / 3600);
	const m = Math.floor(total % 3600 / 60);
	if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
	if (m > 0) return `${m} min`;
	return `${total} s`;
}
var timeZone;
/** Days and times in this zone instead of the device's, for a server. To be called before any is written. */
var setTimeZone = (zone) => {
	timeZone = zone;
};
/** Writes a time. A dash for a missing one: Intl throws on NaN, which would take the whole page down. */
function dateFormat(options, locale = "it-IT") {
	let format;
	return (ms) => Number.isFinite(ms) ? (format ??= new Intl.DateTimeFormat(locale, {
		...options,
		timeZone
	})).format(ms) : "–";
}
/** «3 mar 2026». */
var fmtDayYear = dateFormat({
	day: "numeric",
	month: "short",
	year: "numeric"
});
var fmtTime = dateFormat({
	hour: "2-digit",
	minute: "2-digit"
});
/** «2026-03-09»: Sweden writes its days so. */
var isoDay = dateFormat({
	year: "numeric",
	month: "2-digit",
	day: "2-digit"
}, "sv-SE");
var COMPASS = [
	"N",
	"NNE",
	"NE",
	"ENE",
	"E",
	"ESE",
	"SE",
	"SSE",
	"S",
	"SSO",
	"SO",
	"OSO",
	"O",
	"ONO",
	"NO",
	"NNO"
];
/** Italian 16-point compass label. */
function compass(deg) {
	return COMPASS[Math.round((deg % 360 + 360) % 360 / 22.5) % 16];
}
function fmtPct(share) {
	if (share == null || !Number.isFinite(share)) return "–";
	return `${Math.round(share * 100)}%`;
}
// src/lib/polars.ts
/** Wind strengths the polars are kept apart by: each from its lower bound (kn) to the next one. */
var WIND_BANDS = [
	{
		id: "light",
		name: "Vento leggero",
		short: "Leggero",
		fromKn: 7
	},
	{
		id: "medium",
		name: "Vento medio",
		short: "Medio",
		fromKn: 12
	},
	{
		id: "strong",
		name: "Vento forte",
		short: "Forte",
		fromKn: 18
	}
];
/**
* The band of the mean wind the rider typed in for a session. Never the weather model's: near the
* coast it is often far from the wind on the water, and one session in the wrong band would set a
* best polar nobody can reach.
*/
function bandOfSpeed(ms) {
	if (ms == null || !Number.isFinite(ms)) return null;
	const kn = Math.round(ms * MS_TO_KN * 100) / 100;
	let band = "calm";
	for (const b of WIND_BANDS) if (kn >= b.fromKn) band = b.id;
	return band;
}
/** «16», «15,5»: a wind speed as the rider would type it. */
function windValue(ms, unit) {
	const v = Math.round(toUnit(ms, unit) * 10) / 10;
	return fmtNum(v, Number.isInteger(v) ? 0 : 1);
}
/** «16 kn» */
var windText = (ms, unit) => `${windValue(ms, unit)} ${SPEED_SHORT[unit]}`;
/** With fewer parts than this, an overall score would only repeat them. */
var MIN_PARTS_FOR_OVERALL = 2;
/**
* The top values in a medium wind, in knots and degrees (the angle off the wind upwind, off dead
* downwind downwind). The VMG upwind and downwind was fitted again on 2026-12-19, downwind from 115°
* and the worst third left out, on two real sessions with known scores, in the test file. The VMG
* through the turns was set on a real session of 22/10/2026 so that its turns keep about the scores
* they had when the lowest speed was scored instead (78 and 82).
*/
var FULL_MARKS = {
	up: {
		vmg: 15.1,
		angle: 39.9
	},
	down: {
		vmg: 23,
		angle: 27.4
	},
	tack: 8.2,
	jibe: 17.9
};
/** On a course, VMG weighs this much; the angle to the wind the rest. */
var VMG_WEIGHT = .85;
/**
* How much of those top values each wind asks for, as the user set it (2026-12-19): a strong wind
* asks no more than a medium one, a light one 5% less.
*/
var WIND_DEMAND = {
	calm: .95,
	light: .95,
	medium: 1,
	strong: 1
};
/** Legs are most of the sailing, so they weigh more than the turns. */
var OVERALL_WEIGHT = {
	up: .3,
	down: .3,
	tack: .2,
	jibe: .2
};
/**
* `windSpeed`: the mean wind the rider typed in (m/s); without it the session counts as a medium
* wind. Null when there is nothing to score. The overall counts only the parts that have a score.
*/
var sessionScores = (perf, windSpeed) => scoresInBand(perf, bandOfSpeed(windSpeed));
/** As `sessionScores`, from the band of the wind typed in (null: none typed in). */
function scoresInBand(perf, band) {
	if (perf?.v !== 8) return null;
	const demand = WIND_DEMAND[band ?? "medium"];
	const shareOf = (ratio) => Math.max(0, Math.min(1, ratio / demand));
	const course = (p, full, angle) => p && p.seconds >= 60 ? 100 * Math.sqrt(VMG_WEIGHT * shareOf(p.vmg * MS_TO_KN / full.vmg) + .15000000000000002 * shareOf(full.angle / angle(p.twa))) : null;
	const turn = (p, full) => p && p.n >= 3 ? 100 * Math.sqrt(shareOf(p.vmg * MS_TO_KN / full)) : null;
	const parts = {
		up: course(perf.up, FULL_MARKS.up, (twa) => twa),
		down: course(perf.down, FULL_MARKS.down, (twa) => 180 - twa),
		tack: turn(perf.tack, FULL_MARKS.tack),
		jibe: turn(perf.jibe, FULL_MARKS.jibe)
	};
	let total = 0;
	let weight = 0;
	let count = 0;
	for (const k of [
		"up",
		"down",
		"tack",
		"jibe"
	]) {
		const v = parts[k];
		if (v == null) continue;
		total += v * OVERALL_WEIGHT[k];
		weight += OVERALL_WEIGHT[k];
		count++;
	}
	if (!count) return null;
	const shown = (v) => v == null ? null : Math.max(1, Math.round(v));
	return {
		overall: count >= MIN_PARTS_FOR_OVERALL ? shown(total / weight) : null,
		up: shown(parts.up),
		down: shown(parts.down),
		tack: shown(parts.tack),
		jibe: shown(parts.jibe)
	};
}
// src/lib/gear.ts
var GEAR_KINDS = [
	{
		id: "wing",
		name: "Ala",
		plural: "Ali",
		unit: "m²",
		nameHint: "Marca e modello",
		sizeHint: "5"
	},
	{
		id: "board",
		name: "Tavola",
		plural: "Tavole",
		unit: "L",
		nameHint: "Marca e modello",
		sizeHint: "85"
	},
	{
		id: "foil",
		name: "Foil",
		plural: "Foil",
		unit: "cm²",
		nameHint: "Ala anteriore: marca e modello",
		sizeHint: "1100"
	},
	{
		id: "other",
		name: "Altro",
		plural: "Altro",
		unit: "",
		nameHint: "Albero, stabilizzatore, trapezio…",
		sizeHint: "85 cm"
	}
];
var kindInfo = (k) => GEAR_KINDS.find((x) => x.id === k) ?? GEAR_KINDS[3];
var NUMBER = /^\d+(?:[.,]\d+)?$/;
/** «5 m²» from «5»; anything else as typed. */
function sizeText(g) {
	const s = g.size.trim();
	const unit = kindInfo(g.kind).unit;
	return unit && NUMBER.test(s) ? `${s.replace(".", ",")} ${unit}` : s;
}
/** «Duotone Unit 5 m²», or «Ala 5 m²» without a name. */
var gearLabel = (g) => [g.name.trim() || kindInfo(g.kind).name, sizeText(g)].filter(Boolean).join(" ");
var toSessionGear = ({ id, kind, name, size }) => ({
	id,
	kind,
	name,
	size
});
/** In list order: wings, boards, foils, the rest; by name within each. */
function sortGear(items) {
	const rank = (k) => GEAR_KINDS.findIndex((x) => x.id === k);
	return [...items].sort((a, b) => rank(a.kind) - rank(b.kind) || gearLabel(a).localeCompare(gearLabel(b), "it"));
}
/** A session's gear as it reads now: renamed items take their new name, removed ones keep the old. */
var currentGear = (gear, list) => sortGear(gear.map((g) => {
	const now = list.find((x) => x.id === g.id);
	return now ? toSessionGear(now) : g;
}));
/** How much each piece of gear was used, by id. */
function gearUse(items) {
	const use = /* @__PURE__ */ new Map();
	for (const it of items) for (const g of it.gear ?? []) {
		const u = use.get(g.id) ?? {
			sessions: 0,
			duration: 0,
			foilTime: 0,
			distance: 0,
			best10s: null,
			first: 1e400,
			last: 0
		};
		use.set(g.id, {
			sessions: u.sessions + 1,
			duration: u.duration + it.duration,
			foilTime: u.foilTime + it.foilTime,
			distance: u.distance + it.distance,
			best10s: it.s10 != null && (u.best10s == null || it.s10 > u.best10s) ? it.s10 : u.best10s,
			first: Math.min(u.first, it.start),
			last: Math.max(u.last, it.start)
		});
	}
	return use;
}
// src/lib/noteKinds.ts
var NOTE_KINDS = [
	{
		key: "manovre",
		label: "Manovre",
		title: "Strambate",
		body: "Guardo l’uscita prima di cambiare mani."
	},
	{
		key: "andature",
		label: "Andature",
		title: "Bolina",
		body: "Peso avanti, stringo solo quando sono in volo."
	},
	{
		key: "setting",
		label: "Setting",
		title: "Ala 5 con 18 nodi",
		body: "Piedi un po’ più indietro sulla tavola."
	},
	{
		key: "meteo",
		label: "Meteo",
		title: "Termica",
		body: "Entra verso le 13 e cala dopo le 17."
	},
	{
		key: "spot",
		label: "Spot",
		title: "Spiaggia del porto",
		body: "Si entra a sinistra del molo, attenzione agli scogli."
	},
	{
		key: "altro",
		label: "Altro",
		title: "Da comprare",
		body: "Leash nuovo."
	}
];
/** A kind as stored: anything unknown, or missing in notes written before there were kinds, is «Altro». */
var noteKind = (k) => NOTE_KINDS.find((x) => x.key === k)?.key ?? "altro";
/** The notes kind by kind, in the page's order, the latest changed first; kinds with none are left out. */
function byKind(notes) {
	return NOTE_KINDS.map((k) => ({
		...k,
		notes: notes.filter((n) => noteKind(n.kind) === k.key).sort((a, b) => b.updatedAt - a.updatedAt)
	})).filter((g) => g.notes.length > 0);
}
// src/lib/sessionLine.ts
/** The name the app gives a session it was given none for: nothing to show, the day and time say it already. */
var ownTitle = (title) => title.startsWith("Uscita del ") ? "" : title;
// src/lib/water.ts
/** The heights of the waves the rider picks from (m): half metres, the last one «3 or more». */
var WAVE_STEPS = [
	0,
	.5,
	1,
	1.5,
	2,
	2.5,
	3
];
var MAX_WAVES = WAVE_STEPS[WAVE_STEPS.length - 1];
var metres = (m) => String(m).replace(".", ",");
/** The water as read back from this device or the crew: anything else is left out. */
function waterState(x) {
	if (!x || typeof x !== "object" || Array.isArray(x)) return {};
	const o = x;
	const w = {};
	if (typeof o.waves === "number" && Number.isFinite(o.waves) && o.waves >= 0) w.waves = Math.min(MAX_WAVES, Math.round(o.waves * 2) / 2);
	if (o.crossWaves === true && w.waves !== 0) w.crossWaves = true;
	if (o.strongCurrent === true) w.strongCurrent = true;
	if (o.seaweed === true) w.seaweed = true;
	return w;
}
/**
* «onde 1,5 m, da una direzione diversa dal vento; corrente forte; tante alghe», «piatta»: what the
* rider said, null when nothing.
*/
function waterText(x) {
	const w = waterState(x);
	const parts = [
		w.waves === 0 ? "piatta" : w.waves != null ? `onde ${metres(w.waves)} m${w.waves >= MAX_WAVES ? " o più" : ""}${w.crossWaves ? ", da una direzione diversa dal vento" : ""}` : w.crossWaves ? "onda da una direzione diversa dal vento" : null,
		w.strongCurrent && "corrente forte",
		w.seaweed && "tante alghe"
	].filter(Boolean);
	return parts.length ? parts.join("; ") : null;
}
// src/lib/exportText.ts
var fromRow = (r, place, gear) => ({
	title: r.title,
	place,
	notes: r.notes,
	windSpeed: r.wind_speed,
	gear: currentGear(r.gear ?? [], gear),
	water: r.water,
	summary: r.summary
});
var RECORDS = [
	{
		key: "s2",
		label: "su 2 s"
	},
	{
		key: "s5",
		label: "su 5 s"
	},
	{
		key: "s10",
		label: "su 10 s"
	},
	{
		key: "s5x10",
		label: "su 5×10 s"
	},
	{
		key: "m100",
		label: "su 100 m"
	},
	{
		key: "m200",
		label: "su 200 m"
	},
	{
		key: "m500",
		label: "su 500 m"
	},
	{
		key: "nm",
		label: "su 1 miglio"
	}
];
/** How to read what follows: where the numbers come from and what they are measured against. */
var READING = ["Il vento in acqua (quello medio), l’altezza delle onde (a mezzo metro), la corrente e le alghe sono scritti dal rider; la direzione del vento è quella da cui soffia. Il VMG è la velocità guadagnata verso il vento in bolina o sottovento in poppa; l’angolo è quello rispetto al vento.", "I punteggi vanno da 1 a 100 rispetto a quello che quel vento permetteva: contano soprattutto il VMG in bolina e in poppa e quello guadagnato nelle virate e nelle strambate."];
/** Kind by kind, as the gear page lists it; what is no longer used apart. */
var gearInOrder = (gear) => ({
	inUse: sortGear(gear.filter((g) => !g.retired)),
	retired: sortGear(gear.filter((g) => g.retired))
});
var gearLine = (g) => `- ${kindInfo(g.kind).name}: ${gearLabel(g)}`;
/** «15 kn in acqua, da O (270°)»: what is known of a session's wind, but for the weather model's. */
var windOf = (s, unit) => [s.windSpeed != null && `${windText(s.windSpeed, unit)} in acqua`, s.summary.windDir != null && `da ${compass(s.summary.windDir)} (${(Math.round(s.summary.windDir) + 360) % 360}°)`].filter(Boolean).join(", ");
/** «complessivo 74, bolina 78…»; null when there is nothing to score. */
function scoresOf(s) {
	const sc = sessionScores(s.summary.perf, s.windSpeed);
	if (!sc) return null;
	return [
		["complessivo", sc.overall],
		["bolina", sc.up],
		["poppa", sc.down],
		["virate", sc.tack],
		["strambate", sc.jibe]
	].filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(", ");
}
/** All there is to say of a session, under its day, time and place. */
function sessionLines(s, { speedUnit, distUnit }) {
	const sp = (ms) => `${fmtSpeed(ms, speedUnit)} ${SPEED_SHORT[speedUnit]}`;
	const m = s.summary;
	const perf = m.perf;
	const out = [`### ${[`${fmtDayYear(m.start)}, ${fmtTime(m.start)}`, s.place].filter(Boolean).join(" · ")}`];
	const own = ownTitle(s.title);
	if (own) out.push(`- Titolo: ${own}`);
	const wind = [windOf(s, speedUnit), m.modelWindSpeed != null && `modello meteo ${sp(m.modelWindSpeed)}${m.modelGust != null ? `, raffiche ${sp(m.modelGust)}` : ""}`].filter(Boolean);
	out.push(`- Vento: ${wind.length ? wind.join("; ") : "non noto"}`);
	out.push(`- Acqua: ${waterText(s.water) ?? "non inserita"}`);
	out.push(`- Attrezzatura: ${s.gear.length ? sortGear(s.gear).map(gearLabel).join(", ") : "non scelta"}`);
	out.push(`- ${[
		`Durata ${fmtDuration(m.duration)}`,
		`distanza ${fmtDist(m.distance, distUnit)}`,
		`in foil ${fmtPct(m.foilShare)} (${fmtDuration(m.foilTime)})`,
		m.avgFoilSpeed != null && `media in foil ${sp(m.avgFoilSpeed)}`,
		m.takeoffs === 1 ? "1 decollo" : `${m.takeoffs} decolli`,
		m.longestFlight && `volo più lungo ${fmtDuration(m.longestFlight.duration)}`
	].filter(Boolean).join(", ")}`);
	const records = RECORDS.filter((r) => m.records[r.key] != null).map((r) => `${r.label} ${sp(m.records[r.key])}`);
	if (records.length) out.push(`- Velocità massima ${records.join(", ")}`);
	for (const [name, c] of [["Bolina", perf?.up], ["Poppa", perf?.down]]) if (c) out.push(`- ${name}: VMG ${sp(c.vmg)}, angolo ${Math.round(c.twa)}°, velocità ${sp(c.sog)}, per ${fmtDuration(c.seconds)}`);
	const turns = [
		m.tacks ? `virate ${m.tacks}, ${m.tacksFoiled} in foil${perf?.tack ? `, VMG nella virata ${sp(perf.tack.vmg)}` : ""}` : null,
		m.jibes ? `strambate ${m.jibes}, ${m.jibesFoiled} in foil${perf?.jibe ? `, VMG nella strambata ${sp(perf.jibe.vmg)}` : ""}` : null,
		m.windDir != null ? `cadute ${m.falls}` : null
	].filter(Boolean);
	if (turns.length) out.push(`- ${turns.join("; ").replace(/^./, (c) => c.toUpperCase())}`);
	const scores = scoresOf(s);
	if (scores) out.push(`- Punteggi: ${scores}`);
	if (m.avgHr != null) out.push(`- Battito medio ${fmtNum(m.avgHr, 0)} bpm${m.maxHr != null ? `, massimo ${fmtNum(m.maxHr, 0)} bpm` : ""}`);
	const notes = s.notes.trim();
	if (notes) out.push(`- Note: ${notes.split(/\r?\n/).join("\n  ")}`);
	return out;
}
/** The notes under a heading for each kind, the latest changed first. */
var noteLines = (notes) => byKind(notes).flatMap((g) => [
	"",
	`### ${g.label}`,
	...g.notes.flatMap((n) => [
		"",
		`#### ${n.title.trim() || "Senza titolo"} (${fmtDayYear(n.updatedAt)})`,
		...n.body.trim() ? [n.body.trim()] : []
	])
]);
// src/lib/advice.ts
/**
* How far from the forecast (kn) a session's wind may be: the narrow span when it holds enough
* sessions with their gear, else the wide one.
*/
var SPANS_KN = [3, 5];
var ENOUGH = 2;
/** Kn, rounded: 12 kn typed in and turned into m/s comes back as 11.999…, which is not 12. */
var kn$1 = (ms) => Math.round(ms * MS_TO_KN * 100) / 100;
function gearAdvice(all, windMs, list) {
	const want = kn$1(windMs);
	const within = (span) => all.filter((s) => s.windSpeed != null && Number.isFinite(s.windSpeed) && Math.abs(kn$1(s.windSpeed) - want) <= span);
	const span = SPANS_KN.find((sp) => within(sp).filter((s) => s.gear?.length).length >= ENOUGH) ?? SPANS_KN[SPANS_KN.length - 1];
	const inWind = within(span);
	const sets = /* @__PURE__ */ new Map();
	for (const s of inWind) {
		if (!s.gear?.length) continue;
		const key = [...new Set(s.gear.map((g) => g.id))].sort().join("+");
		sets.set(key, [...sets.get(key) ?? [], s]);
	}
	const combos = [...sets].map(([key, of]) => comboOf$1(key, of, list)).sort(best);
	return {
		from: Math.max(0, want - span) / MS_TO_KN,
		to: (want + span) / MS_TO_KN,
		combos,
		noGear: inWind.filter((s) => !s.gear?.length).length
	};
}
function comboOf$1(key, of, list) {
	const newest = of.reduce((a, b) => b.start > a.start ? b : a);
	const scores = of.flatMap((s) => sessionScores(s.perf, s.windSpeed)?.overall ?? []);
	const s10 = of.flatMap((s) => s.s10 != null && Number.isFinite(s.s10) ? [s.s10] : []);
	const moving = of.reduce((a, s) => a + s.movingTime, 0);
	return {
		key,
		gear: currentGear(newest.gear ?? [], list),
		sessions: of.length,
		score: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
		vmgUp: vmgOver(of.map((s) => s.perf?.up)),
		vmgDown: vmgOver(of.map((s) => s.perf?.down)),
		best10s: s10.length ? Math.max(...s10) : null,
		foilShare: moving > 0 ? Math.min(1, of.reduce((a, s) => a + s.foilTime, 0) / moving) : null,
		last: newest.start
	};
}
/** The VMG of all that sailing together: each session counts for the time it sailed that way. */
function vmgOver(courses) {
	const sailed = courses.filter((c) => c != null && c.seconds > 0 && Number.isFinite(c.vmg));
	const time = sailed.reduce((a, c) => a + c.seconds, 0);
	return time > 0 ? sailed.reduce((a, c) => a + c.vmg * c.seconds, 0) / time : null;
}
/** The higher score first; then what was sailed more often, then more lately. */
function best(a, b) {
	if (a.score != null || b.score != null) {
		if (a.score == null) return 1;
		if (b.score == null) return -1;
		if (a.score !== b.score) return b.score - a.score;
	}
	return b.sessions - a.sessions || b.last - a.last;
}
// src/claude/answers.ts
var kn = (ms) => `${fmtSpeed(ms, "kn")} kn`;
/** Rounded: 12 kn typed in and turned into m/s comes back as 11.999…, which is not 12. */
var knots = (ms) => Math.round(ms * MS_TO_KN * 10) / 10;
var count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
var sessionsN = (n) => count(n, "uscita", "uscite");
var total = (list, of) => list.reduce((a, x) => a + of(x), 0);
var dayOf = (s) => isoDay(s.summary.start);
var newestFirst = (all) => [...all].sort((a, b) => b.summary.start - a.summary.start);
/** An answer longer than this (characters) is cut: Claude takes about 150,000. */
var LONGEST = 1e5;
var answer = (lines) => {
	const text = lines.join("\n");
	return text.length <= LONGEST ? text : `${text.slice(0, text.lastIndexOf("\n", LONGEST))}\n\nIl resto non ci sta: chiedi meno cose alla volta.`;
};
var plain = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Whether every word asked for is somewhere in `texts`, whatever its accents and capitals. */
var has = (asked, texts) => {
	const text = plain(texts.filter(Boolean).join(" "));
	return plain(asked ?? "").split(/\s+/).every((w) => text.includes(w));
};
/** The sessions asked for, one on each line, the newest first. */
function sessionList(all, q, now) {
	const inDays = newestFirst(all).filter((s) => (!q.dal || dayOf(s) >= q.dal) && (!q.al || dayOf(s) <= q.al));
	const named = inDays.filter((s) => has(q.cerca, [
		s.title,
		s.named ? s.place : null,
		s.notes,
		waterText(s.water),
		...s.gear.map(gearLabel)
	]));
	const byWind = q.vento_min != null || q.vento_max != null;
	const found = named.filter((s) => !byWind || s.windSpeed != null && knots(s.windSpeed) >= (q.vento_min ?? 0) && knots(s.windSpeed) <= (q.vento_max ?? 1e400));
	const left = found.length - q.quante;
	const noWind = byWind ? named.filter((s) => s.windSpeed == null).length : 0;
	const unnamed = q.cerca ? inDays.filter((s) => !s.named && !named.includes(s)).length : 0;
	return answer([
		`Oggi è il ${isoDay(now)}. ${found.length ? `${sessionsN(found.length)}: ${fmtDuration(total(found, (s) => s.summary.duration))} in acqua, ${fmtDist(total(found, (s) => s.summary.distance), "km")}.` : "Nessuna uscita trovata."}`,
		...noWind ? [`Senza contare ${sessionsN(noWind)} in cui il rider non ha scritto il vento.`] : [],
		...unnamed ? [`Di ${sessionsN(unnamed)} si conosce solo la posizione, non il nome del posto: la ricerca non le trova.`] : [],
		...found.length ? [...READING, ""] : [],
		...found.slice(0, q.quante).map(sessionLine),
		...left > 0 ? ["", `Ce ne sono altre ${left}, più vecchie: chiedile con «quante» o con «al».`] : []
	]);
}
function sessionLine(s) {
	const m = s.summary;
	const own = ownTitle(s.title);
	const course = (name, c) => c && `${name} VMG ${kn(c.vmg)} a ${Math.round(c.twa)}°`;
	const scores = scoresOf(s);
	const facts = [
		`vento ${windOf(s, "kn") || "non noto"}`,
		s.windSpeed == null && m.modelWindSpeed != null && `modello meteo ${kn(m.modelWindSpeed)}`,
		waterText(s.water),
		`${fmtDuration(m.duration)}, ${fmtDist(m.distance, "km")}, in foil ${fmtPct(m.foilShare)}`,
		course("bolina", m.perf?.up),
		course("poppa", m.perf?.down),
		m.records.s2 != null && `velocità massima ${kn(m.records.s2)} su 2 s, ${kn(m.records.s10)} su 10 s`,
		[
			m.tacks && `virate ${m.tacks} (${m.tacksFoiled} in foil)`,
			m.jibes && `strambate ${m.jibes} (${m.jibesFoiled} in foil)`,
			m.windDir != null && `cadute ${m.falls}`
		].filter(Boolean).join(", "),
		scores && `punteggi: ${scores}`,
		s.gear.length > 0 && `attrezzatura: ${s.gear.map(gearLabel).join(", ")}`,
		s.notes.trim() && "ha delle note"
	];
	return `- ${[
		`${dayOf(s)} ${fmtTime(m.start)}`,
		s.place,
		own && `«${own}»`
	].filter(Boolean).join(", ")}: ${facts.filter(Boolean).join("; ")}`;
}
/** All there is to say of the sessions of a day, or of some days. */
function sessionDetails(all, q) {
	const to = q.fino_a ?? q.giorno;
	const sorted = newestFirst(all);
	const found = sorted.filter((s) => dayOf(s) >= q.giorno && dayOf(s) <= to);
	if (!found.length) {
		const near = [sorted.find((s) => dayOf(s) < q.giorno), sorted.findLast((s) => dayOf(s) > to)].filter((s) => s != null).map(dayOf);
		return `Nessuna uscita ${to === q.giorno ? `il ${to}` : `dal ${q.giorno} al ${to}`}.${near.length ? ` Le più vicine: ${near.join(" e ")}.` : ""}`;
	}
	const left = found.length - 10;
	return answer([
		...READING,
		...found.slice(0, 10).flatMap((s) => ["", ...sessionLines(s, {
			speedUnit: "kn",
			distUnit: "km"
		})]),
		...left > 0 ? ["", `In quei giorni ce ne sono altre ${left}, più vecchie: chiedile con giorni più stretti.`] : []
	]);
}
var history = (all) => all.map(({ gear, windSpeed, summary: m }) => ({
	id: String(m.start),
	start: m.start,
	windSpeed,
	gear,
	perf: m.perf,
	s10: m.records.s10,
	duration: m.duration,
	foilTime: m.foilTime,
	movingTime: m.movingTime,
	distance: m.distance
}));
/** The rider's gear, and how much each piece was used. */
function gearList(gear, all) {
	if (!gear.length) return "Il rider non ha ancora inserito la sua attrezzatura.";
	const use = gearUse(history(all));
	const { inUse, retired } = gearInOrder(gear);
	const line = (g) => `${gearLine(g)}: ${wearOf(use.get(g.id))}`;
	return answer([...inUse.map(line), ...retired.length ? [
		"",
		"Non più in uso:",
		...retired.map(line)
	] : []]);
}
function wearOf(u) {
	if (!u) return "mai scelta in un’uscita";
	const [first, last] = [fmtDayYear(u.first), fmtDayYear(u.last)];
	return [
		sessionsN(u.sessions),
		`${fmtDuration(u.duration)} in acqua di cui ${fmtDuration(u.foilTime)} in foil`,
		fmtDist(u.distance, "km"),
		u.best10s != null && `velocità massima ${kn(u.best10s)} su 10 s`,
		first === last ? `il ${last}` : `dal ${first} al ${last}`
	].filter(Boolean).join(", ");
}
/** «Che attrezzatura metto?»: the gear that went best in a wind like that one (kn), and the rider's own notes on settings. */
function gearFor(wind, gear, all, notes) {
	const a = gearAdvice(history(all), wind / MS_TO_KN, gear);
	const range = `tra ${windValue(a.from, "kn")} e ${windValue(a.to, "kn")} kn`;
	const setting = notes.filter((n) => noteKind(n.kind) === "setting");
	return answer([
		a.combos.length ? `Combinazioni usate dal rider con un vento ${range}, da quella andata meglio (punteggio medio delle uscite):` : `Nessuna uscita con un vento ${range} e l’attrezzatura scelta.`,
		...a.combos.map((c, k) => `${k + 1}. ${comboOf(c)}`),
		...a.noGear ? [`Con quel vento anche ${sessionsN(a.noGear)} senza l’attrezzatura.`] : [],
		...setting.length ? [
			"",
			"I suoi appunti di setting:",
			...noteLines(withPhotos(setting))
		] : []
	]);
}
var comboOf = (c) => `${c.gear.map(gearLabel).join(", ")}: ${[
	sessionsN(c.sessions),
	c.score != null && `punteggio ${c.score}`,
	c.vmgUp != null && `VMG in bolina ${kn(c.vmgUp)}`,
	c.vmgDown != null && `VMG in poppa ${kn(c.vmgDown)}`,
	c.best10s != null && `velocità massima ${kn(c.best10s)} su 10 s`,
	c.foilShare != null && `in foil ${fmtPct(c.foilShare)}`,
	`l’ultima il ${fmtDayYear(c.last)}`
].filter(Boolean).join(", ")}`;
/** The photos stay in the app: Claude is told that there are some. */
var withPhotos = (notes) => notes.map((n) => n.photos.length ? {
	...n,
	body: [n.body.trim(), `(${n.photos.length} foto, da guardare in FoilLog)`].filter(Boolean).join("\n")
} : n);
/** The rider's notes, of a kind or with some words. */
function noteList(notes, q) {
	if (!notes.length) return "Il rider non ha ancora scritto appunti.";
	const found = notes.filter((n) => (!q.tipo || noteKind(n.kind) === q.tipo) && has(q.cerca, [n.title, n.body]));
	if (found.length) return answer([`${count(found.length, "appunto", "appunti")}, con il giorno dell’ultima modifica.`, ...noteLines(withPhotos(found))]);
	const kinds = NOTE_KINDS.map((k) => ({
		k,
		n: notes.filter((n) => noteKind(n.kind) === k.key).length
	})).filter((x) => x.n);
	return `Nessun appunto così. Il rider ne ha ${notes.length}: ${kinds.map((x) => `${x.k.label} ${x.n}`).join(", ")}.`;
}
// src/claude/handler.ts
setTimeZone("Europe/Rome");
var SITE = "https://zenola01.github.io/foillog/";
var INSTRUCTIONS = [
	"FoilLog è il diario di wing foil della persona che ti scrive: le sue uscite analizzate dalla traccia GPS, la sua attrezzatura e i suoi appunti. Qui si può solo leggere, e i dati della sua crew non ci sono.",
	"Quando ti chiede delle sue uscite, della sua tecnica o di che cosa usare, guarda prima i suoi dati e rispondi da lì, dicendo il giorno delle uscite su cui ti basi. Se i dati non bastano, dillo. Se aggiungi un consiglio generale, fai capire che non viene dai suoi dati.",
	"Un’uscita si giudica prima di tutto dal VMG, in bolina, in poppa e nelle manovre; a parità di VMG è meglio un angolo più stretto con meno velocità di uno più largo con più velocità. La velocità massima conta poco. Confronta tra loro uscite con un vento simile.",
	"Le velocità sono in nodi (kn), le distanze in chilometri, i giorni e gli orari quelli italiani."
].join("\n");
var READS = {
	readOnlyHint: true,
	openWorldHint: false
};
/** What Claude can ask for on behalf of the rider signed in. */
function foillog(supabase, userId) {
	const server = new McpServer({
		name: "foillog",
		title: "FoilLog",
		version: "1.0.0",
		websiteUrl: SITE,
		icons: [{
			src: `${SITE}pwa-192x192.png`,
			mimeType: "image/png",
			sizes: ["192x192"]
		}]
	}, { instructions: INSTRUCTIONS });
	const say = (text) => ({ content: [{
		type: "text",
		text
	}] });
	const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
	const wind = z.number().positive().max(70);
	server.registerTool("uscite", {
		title: "Uscite",
		description: "Le uscite in wing foil del rider, una per riga dalla più recente: giorno, posto, vento, onde, durata, VMG e angolo in bolina e in poppa, velocità massima, manovre, cadute, punteggi e attrezzatura. Per cercarle, contarle, confrontarle o vedere come cambiano nel tempo.",
		inputSchema: z.object({
			dal: day.optional().describe("Primo giorno, AAAA-MM-GG"),
			al: day.optional().describe("Ultimo giorno, AAAA-MM-GG"),
			vento_min: wind.optional().describe("Vento medio minimo in acqua, in nodi"),
			vento_max: wind.optional().describe("Vento medio massimo in acqua, in nodi"),
			cerca: z.string().max(100).optional().describe("Parole da trovare nel posto, nel titolo, nelle note, nell’acqua o nell’attrezzatura"),
			quante: z.number().int().min(1).max(200).default(50).describe("Quante al massimo")
		}),
		annotations: READS
	}, async (q) => say(sessionList((await sailed(supabase, userId)).sessions, q, Date.now())));
	server.registerTool("dettagli_uscita", {
		title: "Dettagli di un’uscita",
		description: `Tutto quello che si sa delle uscite di un giorno, o di più giorni (al massimo 10 uscite): oltre ai dati dell’elenco, le raffiche, i voli, le velocità su più tempi e distanze, il VMG nelle manovre, il battito e le note del rider.`,
		inputSchema: z.object({
			giorno: day.describe("Il giorno, AAAA-MM-GG"),
			fino_a: day.optional().describe("L’ultimo giorno, se sono più di uno, AAAA-MM-GG")
		}),
		annotations: READS
	}, async (q) => say(sessionDetails((await sailed(supabase, userId)).sessions, q)));
	server.registerTool("attrezzatura", {
		title: "Attrezzatura",
		description: "L’attrezzatura del rider (ali, tavole, foil) e quanto l’ha usata. Con «vento», invece, le combinazioni che ha usato con un vento simile, da quella andata meglio, e i suoi appunti di setting: per quando chiede che attrezzatura mettere.",
		inputSchema: z.object({ vento: wind.optional().describe("Il vento previsto o in acqua, in nodi") }),
		annotations: READS
	}, async ({ vento }) => {
		if (vento == null) {
			const { gear, sessions } = await sailed(supabase, userId);
			return say(gearList(gear, sessions));
		}
		const [{ gear, sessions }, notes] = await Promise.all([sailed(supabase, userId), written(supabase, userId)]);
		return say(gearFor(vento, gear, sessions, notes));
	});
	server.registerTool("appunti", {
		title: "Appunti",
		description: "Gli appunti scritti dal rider: manovre, andature, setting, meteo, spot e altro.",
		inputSchema: z.object({
			tipo: z.enum(NOTE_KINDS.map((k) => k.key)).optional().describe("Solo gli appunti di questo tipo"),
			cerca: z.string().max(100).optional().describe("Parole da trovare nel titolo o nel testo")
		}),
		annotations: READS
	}, async (q) => say(noteList(await written(supabase, userId), q)));
	return server;
}
/** The rows of a query; an error goes to the function's log, and in plain words to Claude. */
async function read(query) {
	const { data, error } = await query;
	if (error) {
		console.error("FoilLog: lettura non riuscita", error);
		throw new Error("FoilLog non riesce a leggere i dati in questo momento: riprova tra poco.");
	}
	return data;
}
/** The rider's sessions and gear. */
async function sailed(supabase, userId) {
	const [rows, profile] = await Promise.all([read(supabase.from("sessions").select("title, notes, wind_speed, gear, water, summary, center_lat, center_lon, spot:spots(name)").eq("user_id", userId).order("started_at", { ascending: false })), read(supabase.from("profiles").select("gear").eq("id", userId))]);
	const gear = profile[0]?.gear ?? [];
	return {
		gear,
		sessions: rows.map((r) => ({
			...fromRow(r, r.spot?.name ?? position(r), gear),
			named: r.spot != null
		}))
	};
}
/** «45.70° N 13.75° E», to a kilometre: enough for Claude to know the place. */
var position = (r) => `${Math.abs(r.center_lat).toFixed(2)}° ${r.center_lat < 0 ? "S" : "N"} ${Math.abs(r.center_lon).toFixed(2)}° ${r.center_lon < 0 ? "W" : "E"}`;
/** The rider's notes. */
async function written(supabase, userId) {
	return (await read(supabase.from("notes").select("id, kind, title, body, photos, created_at, updated_at").eq("user_id", userId))).map(({ created_at, updated_at, ...n }) => ({
		...n,
		createdAt: Date.parse(created_at),
		updatedAt: Date.parse(updated_at)
	}));
}
/**
* Answers Claude's requests. Without a sign-in it says where to get one (the first middleware); the
* second lets in only riders of FoilLog, with their own rights on the database.
*/
var handler = pipeline([withOAuthProtectedResource({
	resourceServer: CLAUDE_URL,
	authorizationServer: fromSupabaseUrl(SUPABASE_URL)
}), withSupabase({
	auth: "user",
	env: {
		url: SUPABASE_URL,
		publishableKeys: { default: SUPABASE_KEY }
	}
})], (req, { supabase, userClaims }) => createMcpHandler(() => foillog(supabase, userClaims.id), { onerror: (e) => console.error("FoilLog: richiesta non riuscita", e) }).fetch(req));
// src/claude/index.ts
Deno.serve((req) => handler(req));
