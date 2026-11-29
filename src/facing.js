// Facing program generator for the Steel Craft Mazak and Big Mills.
//
// Program layout follows the Bolt Slots Generator's milling section
// (jdotsimot/bolt-slots-app, src/utils/generators/mazak.js and bigmills.js):
// same safety header, tool change, macro calls, G43 Z4. / Z0.25 approach and
// end codes. Every coordinate goes through fmt(), so it always carries a
// decimal point.
//
// Safety rules built into the toolpath:
//  - Every pass starts with the whole cutter off the stock in the pass
//    direction (stock edge + cutter radius + approach clearance), so the tool
//    never rapids or plunges onto the part.
//  - Z goes down with G1 only, and only at those off-stock start points.
//  - Moves back to a start point happen at Z4. (the Bolt Slots retract).
//  - The last step-over pass hangs past the far edge, so no lip is left.
//  - Finish is one pass at full depth, not a repeat of the roughing levels.
//  - Single pass mode cuts one level at Z0, so a machinist can lower the Z
//    offset and run the same program again (Johnathon, Nov 29).
import { fmt } from './format.js';

export const MACHINES = {
    MAZAK: 'Mazak',
    BIG_MILLS: 'Big Mills',
};

// Face mills: always Tool 1, picked by size (Johnathon, Nov 29). maxDoc is a
// sanity cap on depth per pass, not a number from the insert maker.
const FACE_MILLS = [
    { id: 'FM3', tool: 1, diameter: 3.0, name: '3.000 FACE MILL', maxDoc: 0.25, depth: 0.05 },
    { id: 'FM4', tool: 1, diameter: 4.0, name: '4.000 FACE MILL', maxDoc: 0.25, depth: 0.05 },
    { id: 'FM6', tool: 1, diameter: 6.0, name: '6.000 FACE MILL', maxDoc: 0.25, depth: 0.05 },
];
export const CUTTERS = {
    [MACHINES.BIG_MILLS]: FACE_MILLS,
    [MACHINES.MAZAK]: FACE_MILLS,
};

// Spindle-centre travels from the Dashboard's Notes tab (larger number = X).
export const TRAVELS = {
    [MACHINES.MAZAK]: [{ name: 'Mazak', x: 68, y: 24.75 }],
    [MACHINES.BIG_MILLS]: [
        { name: 'Sigma #1', x: 125.98, y: 74.8 },
        { name: 'Sigma #2', x: 204.72, y: 94.49 },
        { name: 'Sigma #3', x: 125.98, y: 59.06 },
        { name: 'MVR30', x: 204, y: 118 },
        { name: 'MVR40', x: 244.09, y: 157.48 },
    ],
};

export const ZERO_XY = {
    center: 'CENTER OF STOCK',
    'front-left': 'FRONT LEFT CORNER',
    'back-left': 'BACK LEFT CORNER',
    'front-right': 'FRONT RIGHT CORNER',
    'back-right': 'BACK RIGHT CORNER',
};

export const DEPTH_MODES = {
    levels: 'STEP DOWN TO DEPTH',
    single: 'SINGLE PASS AT Z0',
};

export const ZERO_Z = {
    top: 'TOP OF STOCK',
    finish: 'FINISHED FACE',
};

export const APPROACH_ABOVE = 0.25; // rapid down to this far above the stock top
export const RETRACT_Z = 4.0;       // Bolt Slots retract / G43 height
export const SFM_FACTOR = 3.82;
export const MAX_LINES = 99000; // N numbers stay within 5 digits

export const DEFAULTS = {
    machine: MACHINES.BIG_MILLS,
    stockX: 12.0,
    stockY: 6.0,
    zeroXY: 'center',
    zeroZ: 'top',
    depthMode: 'levels',
    cutter: 'FM3',
    tool: 1,
    diameter: 3.0,
    stepoverPct: 65,
    totalStock: 0.1,
    depthPerPass: 0.05,
    finishPass: true,
    finishStock: 0.01,
    feed: 60,
    finishFeed: 60,
    sfm: 450,
    clearance: 0.5,
    direction: 'x',
    method: 'zigzag',
    programNumber: 1112,
};

export const cutterFor = (machine, id) =>
    (CUTTERS[machine] || []).find((c) => c.id === id) || null;

export const rpmFor = (sfm, diameter) => Math.round((sfm * SFM_FACTOR) / diameter);

// Y (or X) overhang of the cutter edge past the far stock edge on the last pass.
export const overhangFor = (diameter) => Math.max(0.1, 0.1 * diameter);

const num = (v) => (typeof v === 'number' ? v : parseFloat(v));
const round3 = (v) => Math.round(v * 1000) / 1000;

export const validate = (raw) => {
    const errors = [];
    const p = { ...raw };
    const cutter = cutterFor(p.machine, p.cutter);
    if (cutter) {
        p.tool = cutter.tool;
        p.diameter = cutter.diameter;
        p.toolName = cutter.name;
    } else {
        errors.push('Pick a 3", 4" or 6" face mill.');
    }
    const need = (key, label, min, max, whole = false) => {
        const v = num(p[key]);
        if (!Number.isFinite(v)) {
            errors.push(`${label} is missing.`);
            return false;
        }
        p[key] = v;
        if (whole && !Number.isInteger(v)) {
            errors.push(`${label} must be a whole number.`);
            return false;
        }
        if (v < min || v > max) {
            errors.push(`${label} must be between ${min} and ${max} (you have ${v}).`);
            return false;
        }
        return true;
    };

    if (p.depthMode === undefined) p.depthMode = 'levels';
    const single = p.depthMode === 'single';
    if (!DEPTH_MODES[p.depthMode]) errors.push('Pick step down or a single pass at Z0.');

    if (!Object.values(MACHINES).includes(p.machine)) errors.push('Pick a machine.');
    need('stockX', 'Stock length X', 0.25, 250);
    need('stockY', 'Stock width Y', 0.25, 250);
    need('stepoverPct', 'Stepover %', 10, 80);
    if (!single) need('totalStock', 'Stock to remove', 0.001, 2);
    need('feed', 'Feed', 1, 500);
    need('sfm', 'SFM', 50, 2000);
    need('clearance', 'Approach clearance', 0.1, 6);
    if (num(p.programNumber) >= 8000 && num(p.programNumber) <= 9999) {
        errors.push('Program numbers 8000 to 9999 are the control\'s macro range (the P8501 to P8506 macros live there). Use 1 to 7999.');
    } else {
        need('programNumber', 'Program number', 1, 7999, true);
    }

    // Single pass: depth comes from the Z offset, so stock, depth per pass,
    // finish and Z zero don't apply.
    if (!single) need('depthPerPass', 'Depth per pass', 0.001, cutter ? cutter.maxDoc : 0.25);

    p.finishPass = !single && (p.finishPass === true || p.finishPass === 'true');
    if (p.finishPass) {
        const okStock = need('finishStock', 'Finish stock', 0.001, 0.05);
        need('finishFeed', 'Finish feed', 1, 500);
        if (okStock && Number.isFinite(p.totalStock) && p.finishStock > p.totalStock + 1e-9) {
            errors.push('Finish stock can\'t be more than the total stock to remove.');
        }
    }

    if (!ZERO_XY[p.zeroXY]) errors.push('Pick an XY zero.');
    if (!single && !ZERO_Z[p.zeroZ]) errors.push('Pick a Z zero.');
    if (!['x', 'y'].includes(p.direction)) errors.push('Pick a pass direction.');
    if (!['zigzag', 'oneway'].includes(p.method)) errors.push('Pick a cutting method.');

    if (Number.isFinite(p.sfm) && Number.isFinite(p.diameter) && p.diameter > 0) {
        p.rpm = rpmFor(p.sfm, p.diameter);
        if (p.rpm < 50) errors.push(`Spindle speed works out to ${p.rpm} rpm, too slow. Check SFM and diameter.`);
        if (p.rpm > 10000) errors.push(`Spindle speed works out to ${p.rpm} rpm, too fast. Check SFM and diameter.`);
    }
    return { p, errors };
};

// Plans the toolpath in plain numbers (no G-code yet).
export const planPath = (p) => {
    const R = p.diameter / 2;
    const Lx = p.stockX;
    const Ly = p.stockY;
    let xMin, xMax, yMin, yMax;
    switch (p.zeroXY) {
        case 'front-left': [xMin, xMax, yMin, yMax] = [0, Lx, 0, Ly]; break;
        case 'back-left': [xMin, xMax, yMin, yMax] = [0, Lx, -Ly, 0]; break;
        case 'front-right': [xMin, xMax, yMin, yMax] = [-Lx, 0, 0, Ly]; break;
        case 'back-right': [xMin, xMax, yMin, yMax] = [-Lx, 0, -Ly, 0]; break;
        default: [xMin, xMax, yMin, yMax] = [-Lx / 2, Lx / 2, -Ly / 2, Ly / 2];
    }
    const single = p.depthMode === 'single';
    const top = single ? 0 : (p.zeroZ === 'top' ? 0 : p.totalStock);
    const bottom = single ? 0 : top - p.totalStock;

    const levels = [];
    if (single) {
        // One level at Z0; the machinist sets the depth with the Z offset.
        levels.push({ z: 0, feed: p.feed, kind: 'single' });
    } else {
        // Z levels: roughing split evenly, then one finish level at full depth.
        const roughDepth = p.finishPass ? p.totalStock - p.finishStock : p.totalStock;
        const nRough = roughDepth > 1e-9 ? Math.ceil(roughDepth / p.depthPerPass - 1e-9) : 0;
        for (let k = 1; k <= nRough; k++) {
            const z = k === nRough ? top - roughDepth : top - (roughDepth * k) / nRough;
            levels.push({ z: round3(z), feed: p.feed, kind: 'rough' });
        }
        if (p.finishPass) levels.push({ z: round3(bottom), feed: p.finishFeed, kind: 'finish' });
    }

    // a = pass axis, b = step-over axis.
    const alongX = p.direction === 'x';
    const aMin = alongX ? xMin : yMin;
    const aMax = alongX ? xMax : yMax;
    const bMin = alongX ? yMin : xMin;
    const bMax = alongX ? yMax : xMax;
    const width = bMax - bMin;
    // Along X: step from the back (Y+) toward the front. Along Y: step left to right.
    const sb = alongX ? -1 : 1;
    const bStartEdge = sb < 0 ? bMax : bMin;
    // Climb milling with M3: uncut stock on the right of the direction of travel.
    const climb = alongX ? -sb : sb;

    const S = (p.stepoverPct / 100) * p.diameter;
    const m = overhangFor(p.diameter);
    const nPass = Math.max(1, Math.ceil((width + m) / S - 1e-9));
    const step = (width + m) / nPass;
    const bs = [];
    for (let i = 0; i < nPass; i++) bs.push(round3(bStartEdge + sb * (step - R) + sb * i * step));

    const lineEstimate = levels.length * nPass * (p.method === 'oneway' ? 5 : 2) + 40;
    if (lineEstimate > MAX_LINES) {
        return { tooLong: true, lineEstimate, levels, passes: bs };
    }

    const aLow = round3(aMin - R - p.clearance);
    const aHigh = round3(aMax + R + p.clearance);

    const pt = (a, b) => (alongX ? { x: a, y: b } : { x: b, y: a });

    // Moves: { k: 'rapid' | 'feed', x?, y?, z?, f? }
    const moves = [];
    const approachZ = round3(top + APPROACH_ABOVE);
    levels.forEach((lvl, li) => {
        let dir = climb;
        bs.forEach((b, i) => {
            const aFrom = dir > 0 ? aLow : aHigh;
            const aTo = dir > 0 ? aHigh : aLow;
            const enter = li === 0 && i === 0 ? 'first' : (i === 0 || p.method === 'oneway') ? 'reenter' : 'step';
            if (enter === 'first') {
                moves.push({ k: 'rapid', ...pt(aFrom, b), first: true });
                moves.push({ k: 'rapid', z: RETRACT_Z, g43: true });
                moves.push({ k: 'rapid', z: approachZ });
                moves.push({ k: 'feed', z: lvl.z, f: lvl.feed });
            } else if (enter === 'reenter') {
                moves.push({ k: 'rapid', z: RETRACT_Z });
                moves.push({ k: 'rapid', ...pt(aFrom, b) });
                moves.push({ k: 'rapid', z: approachZ });
                moves.push({ k: 'feed', z: lvl.z, f: lvl.feed });
            } else {
                // zigzag step-over, off the stock at the end of the last pass
                moves.push({ k: 'feed', ...(alongX ? { y: b } : { x: b }), f: lvl.feed });
            }
            moves.push({ k: 'feed', ...(alongX ? { x: aTo } : { y: aTo }), f: lvl.feed });
            if (p.method === 'zigzag') dir = -dir;
        });
    });
    moves.push({ k: 'rapid', z: RETRACT_Z });

    return {
        stock: { xMin, xMax, yMin, yMax, top, bottom },
        levels, passes: bs, stepActual: step, overhang: m, R, approachZ,
        aLow, aHigh, alongX, moves,
    };
};

const spanOf = (moves) => {
    let x = null, y = null;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const mv of moves) {
        if (mv.x !== undefined) x = mv.x;
        if (mv.y !== undefined) y = mv.y;
        if (x !== null) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
        if (y !== null) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return { x: x1 - x0, y: y1 - y0 };
};

const comment = (machine, text) => {
    // Big Mills comments in Bolt Slots carry no colons; keep both safe.
    const clean = text.toUpperCase().replace(/[()]/g, '');
    return `(${machine === MACHINES.BIG_MILLS ? clean.replace(/:/g, '') : clean})`;
};

const emitMoves = (machine, plan, lines, nextN) => {
    const big = machine === MACHINES.BIG_MILLS;
    const G0 = big ? 'G00' : 'G0';
    const G1 = big ? 'G01' : 'G1';
    let modal = null;
    let lastF = null;
    const out = (s) => lines.push(`N${nextN()} ${s}`);
    for (const mv of plan.moves) {
        const words = [];
        const g = mv.k === 'rapid' ? G0 : G1;
        if (mv.first) {
            words.push(big ? G0 : `G90 ${G0}`);
            modal = g;
        } else if (mv.g43) {
            // G43 line: same shape as Bolt Slots, motion stays G0 modal
        } else if (g !== modal) {
            words.push(g);
            modal = g;
        }
        if (mv.x !== undefined) words.push(`X${fmt(mv.x)}`);
        if (mv.y !== undefined) words.push(`Y${fmt(mv.y)}`);
        if (mv.g43) {
            out(`G43 Z4. H${plan.toolNumber}`);
            modal = null; // Bolt Slots writes G0 again on the Z0.25 line after G43
            continue;
        }
        if (mv.z !== undefined) words.push(mv.z === RETRACT_Z ? 'Z4.' : `Z${fmt(mv.z)}`);
        if (mv.k === 'feed' && (mv.z !== undefined || mv.f !== lastF)) {
            words.push(`F${fmt(mv.f, 1)}`);
            lastF = mv.f;
        }
        out(words.join(' '));
    }
};

export const generateFacing = (raw) => {
    const { p, errors } = validate(raw);
    if (errors.length) return { program: '', errors, warnings: [], plan: null, params: p };

    const plan = planPath(p);
    if (plan.tooLong) {
        errors.push(`That would be about ${plan.lineEstimate.toLocaleString('en-US')} lines, too long for the control. Use a bigger depth per pass or stepover, or split the job.`);
        return { program: '', errors, warnings: [], plan: null, params: p };
    }
    plan.toolNumber = p.tool;
    const warnings = [];

    // Machine travel check on the spindle-centre path.
    const span = spanOf(plan.moves);
    const machines = TRAVELS[p.machine];
    const fits = machines.filter((t) => span.x <= t.x + 1e-9 && span.y <= t.y + 1e-9);
    if (!fits.length) {
        const list = machines.map((t) => `${t.name} ${t.x}" x ${t.y}"`).join(', ');
        errors.push(`The toolpath spans X ${fmt(span.x)}" by Y ${fmt(span.y)}", more than the travel on ${p.machine === MACHINES.MAZAK ? 'the Mazak' : 'any Big Mill'} (${list}). Try the other pass direction or split the job.`);
        return { program: '', errors, warnings, plan, params: p };
    }
    if (fits.length < machines.length) {
        warnings.push(`Toolpath spans X ${fmt(span.x)}" by Y ${fmt(span.y)}". It only fits the travel on: ${fits.map((t) => t.name).join(', ')}.`);
    }
    if (p.rpm > 6000) warnings.push(`${p.rpm} rpm is high for a face mill. Check the spindle's max.`);

    const big = p.machine === MACHINES.BIG_MILLS;
    const lines = [];
    const T = `T${p.tool}`;
    const zMin = plan.stock.bottom;
    const rough = plan.levels.filter((l) => l.kind === 'rough');
    const roughDepth = p.totalStock - (p.finishPass ? p.finishStock : 0);
    const passText = [
        rough.length ? `${rough.length} ROUGH ${rough.length === 1 ? 'LEVEL' : 'LEVELS'} ${fmt(roughDepth / rough.length)} DEEP` : '',
        p.finishPass ? `${fmt(p.finishStock)} FINISH` : '',
    ].filter(Boolean).join(' + ');
    const sep = big ? ' ' : ': ';
    const single = p.depthMode === 'single';
    const passCount = `${plan.passes.length} ${plan.passes.length === 1 ? 'PASS' : 'PASSES'}`;

    const header = [
        `DOCUMENT${sep}FACING-APP V1`,
        `JOB DESCRIPTION${sep}${big ? 'BIG MILLS' : 'MAZAK'} FACE ${fmt(p.stockX)} X ${fmt(p.stockY)} - ${single ? 'SINGLE PASS AT Z0' : `REMOVE ${fmt(p.totalStock)}`}`,
        `${T} D=${fmt(p.diameter)} - ZMIN=${fmt(zMin)} - ${p.toolName}`,
        `XY ZERO${sep}${ZERO_XY[p.zeroXY]}`,
        single
            ? `Z0${sep}CUT HEIGHT - LOWER G54 Z AND RE-RUN FOR EACH CUT`
            : `Z0${sep}${ZERO_Z[p.zeroZ]}${p.zeroZ === 'finish' ? ` - STOCK TOP AT Z${fmt(plan.stock.top)}` : ''}`,
        single
            ? `ONE LEVEL AT Z0 - ${passCount} ALONG ${p.direction.toUpperCase()}`
            : `${passText} - ${passCount} PER LEVEL ALONG ${p.direction.toUpperCase()}`,
    ];

    if (big) {
        lines.push('%');
        header.forEach((h) => lines.push(comment(p.machine, h)));
        lines.push('N1 G90 G94 G17 G49 G40 G80');
        lines.push('N2 G20');
        lines.push('N3 G28 G91 Z0.');
        lines.push('N4 G90');
        lines.push('N5 IF [#2500 NE 0] THEN #3006=1 (CHECK X SHIFT)');
        lines.push('N6 IF [#2600 NE 0] THEN #3006=1 (CHECK Y SHIFT)');
        lines.push('N7 IF [#2700 NE 0] THEN #3006=1 (CHECK Z SHIFT)');
        lines.push('');
        lines.push('(FACE TOP)');
        lines.push(`N8 /${T}`);
        lines.push('N9 /M6');
        lines.push(`#105=${p.tool}`);
        lines.push('N10 M98 P8506');
        lines.push('N11 M98 P8504');
        lines.push('N12 M98 P8501');
        lines.push(`N13 S${p.rpm} M03`);
        lines.push('N14 G54');
        lines.push(`N15 IF [#${10000 + p.tool} NE 0] THEN #3006=1 (CHECK TOOL LENGTH WEAR)`);
        lines.push('N16 M98 P8502');
        let n = 17;
        emitMoves(p.machine, plan, lines, () => n++);
        lines.push('');
        lines.push(`N${n++} M09`);
        lines.push(`N${n++} G28 G91 Z0.`);
        lines.push(`N${n++} G90`);
        lines.push(`N${n++} G49`);
        lines.push(`N${n++} M98 P8505`);
        lines.push(`N${n++} M30`);
        lines.push('%');
        if (n > 99999) errors.push('Program is too long for the control. Split the job.');
    } else {
        lines.push(`O${p.programNumber}`);
        header.forEach((h) => lines.push(comment(p.machine, h)));
        lines.push('N1 G90 G94 G17 G49 G40 G80');
        lines.push('N2 G20');
        lines.push('N3 G91 G28 G0 Z0.');
        lines.push('N4 IF [#5201 EQ 0] GOTO 6');
        lines.push('N5 #3006=1(CHECK X SHIFT)');
        lines.push('N6 IF [#5202 EQ 0] GOTO 8');
        lines.push('N7 #3006=1(CHECK Y SHIFT)');
        lines.push('N8 IF [#5203 EQ 0] GOTO 10');
        lines.push('N9 #3006=1(CHECK Z SHIFT)');
        lines.push('');
        lines.push('(FACE TOP)');
        lines.push(`N10 ${T}T0 M6`);
        lines.push('N11 G91G28Z0.');
        lines.push('N12 G91G28Y0.');
        lines.push('N13 M39');
        lines.push(`N14 S${p.rpm} M3`);
        lines.push('N15 G54 G90');
        lines.push('N16 M50');
        let n = 17;
        emitMoves(p.machine, plan, lines, () => n++);
        lines.push('');
        lines.push(`N${n++} M5`);
        lines.push(`N${n++} M9`);
        lines.push(`N${n++} G91 G28 Z0.`);
        lines.push(`N${n++} G28 Y0.`);
        lines.push(`N${n++} M30`);
        lines.push('%');
        if (n > 99999) errors.push('Program is too long for the control. Split the job.');
    }
    if (errors.length) return { program: '', errors, warnings, plan, params: p };

    // Feed-move time for the summary.
    let cutMin = 0;
    let pos = { x: null, y: null, z: null };
    for (const mv of plan.moves) {
        const next = { x: mv.x ?? pos.x, y: mv.y ?? pos.y, z: mv.z ?? pos.z };
        if (mv.k === 'feed' && pos.x !== null && pos.z !== null) {
            const d = Math.hypot(next.x - pos.x, next.y - pos.y, next.z - pos.z);
            cutMin += d / mv.f;
        }
        pos = next;
    }

    return {
        program: lines.join('\n'),
        errors: [],
        warnings,
        plan,
        params: p,
        filename: big ? `O${p.programNumber}` : `${p.programNumber}.eia`,
        summary: {
            rpm: p.rpm,
            levels: plan.levels,
            passesPerLevel: plan.passes.length,
            stepActual: plan.stepActual,
            overhang: plan.overhang,
            span,
            feedMinutes: cutMin,
            fits: fits.map((t) => t.name),
        },
    };
};
