// Run with: node --test tests/
// Generates thousands of facing programs and checks each one the way a
// careful machinist would before pressing cycle start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    generateFacing, DEFAULTS, MACHINES, CUTTERS, TRAVELS, APPROACH_ABOVE, RETRACT_Z,
    overhangFor, rpmFor,
} from '../src/facing.js';
import { parseProgram } from '../src/parse.js';

const EPS = 0.0011; // 3-decimal rounding on both ends of a distance

// ---------- helpers ----------
const DECIMAL_WORDS = /([XYZIJKRF])([-+]?[0-9.]+)/g;
const stripComments = (line) => line.replace(/\([^)]*\)/g, '');

const numericWords = (program) => {
    const words = [];
    program.split('\n').forEach((raw, i) => {
        if (raw.trim().startsWith('#')) return; // #105=30 macro variable line
        const line = stripComments(raw).replace(/IF \[[^\]]*\] THEN #\d+=\d+/, '').replace(/#\d+=\d+/, '');
        for (const m of line.matchAll(DECIMAL_WORDS)) {
            words.push({ address: m[1], text: m[2], lineNo: i + 1, line: raw });
        }
    });
    return words;
};

const distToRect = (x, y, s) => {
    const dx = Math.max(s.xMin - x, 0, x - s.xMax);
    const dy = Math.max(s.yMin - y, 0, y - s.yMax);
    return Math.hypot(dx, dy);
};

const distToSeg = (px, py, a, b) => {
    const vx = b.x - a.x, vy = b.y - a.y;
    const L2 = vx * vx + vy * vy;
    let t = L2 ? ((px - a.x) * vx + (py - a.y) * vy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (a.x + t * vx), py - (a.y + t * vy));
};

const stockRect = (p) => {
    const Lx = p.stockX, Ly = p.stockY;
    switch (p.zeroXY) {
        case 'front-left': return { xMin: 0, xMax: Lx, yMin: 0, yMax: Ly };
        case 'back-left': return { xMin: 0, xMax: Lx, yMin: -Ly, yMax: 0 };
        case 'front-right': return { xMin: -Lx, xMax: 0, yMin: 0, yMax: Ly };
        case 'back-right': return { xMin: -Lx, xMax: 0, yMin: -Ly, yMax: 0 };
        default: return { xMin: -Lx / 2, xMax: Lx / 2, yMin: -Ly / 2, yMax: Ly / 2 };
    }
};

// Seeded random so a failure can be reproduced.
const rng = (seed) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

// Checks one program end to end. Returns nothing; throws on the first problem.
const checkProgram = (input, res) => {
    const p = res.params;
    const tag = JSON.stringify(input);
    assert.equal(res.errors.length, 0, `${tag}: unexpected errors ${res.errors}`);
    const prog = res.program;
    const lines = prog.split('\n');
    const big = p.machine === MACHINES.BIG_MILLS;
    const R = p.diameter / 2;
    const s = stockRect(p);
    const single = p.depthMode === 'single';
    const top = single ? 0 : (p.zeroZ === 'top' ? 0 : p.totalStock);
    const bottom = single ? 0 : top - p.totalStock;
    const approach = top + APPROACH_ABOVE;

    // 1. Every coordinate and feed carries a decimal point; no negative zero.
    for (const w of numericWords(prog)) {
        assert.ok(w.text.includes('.'), `${tag}: line ${w.lineNo} "${w.line}" ${w.address}${w.text} has no decimal point`);
        assert.ok(!/^-0\.0*$/.test(w.text), `${tag}: line ${w.lineNo} "${w.line}" has negative zero`);
        assert.ok(Number.isFinite(parseFloat(w.text)), `${tag}: line ${w.lineNo} bad number`);
    }
    assert.ok(!/NaN|undefined|Infinity/.test(prog), `${tag}: program has NaN/undefined`);

    // 2. Start and end of program match the Bolt Slots layout.
    if (big) {
        assert.equal(lines[0], '%');
        assert.equal(lines[lines.length - 1], '%');
        assert.match(lines[lines.length - 2], /^N\d+ M30$/);
        assert.ok(lines.includes(`#105=${p.tool}`));
        assert.ok(lines.some((l) => l.includes(`IF [#${10000 + p.tool} NE 0]`)), 'tool wear check');
        assert.ok(lines.some((l) => l === `N8 /T${p.tool}`));
        assert.ok(lines.some((l) => /G43 Z4\. H(\d+)$/.test(l) && l.endsWith(`H${p.tool}`)));
        for (const l of lines.filter((l) => l.includes('('))) {
            assert.ok(!stripComments(l).includes(':') && !l.match(/\(([^)]*)\)/)[1].includes(':'), `${tag}: Big Mills comment with a colon: ${l}`);
        }
        assert.ok(!lines.some((l) => /\bG[01]\b/.test(stripComments(l))), 'Big Mills uses G00/G01');
        for (const macro of ['P8506', 'P8504', 'P8501', 'P8502', 'P8505']) {
            assert.ok(lines.some((l) => l.endsWith(`M98 ${macro}`)), `missing ${macro}`);
        }
    } else {
        assert.equal(lines[0], `O${p.programNumber}`);
        assert.equal(lines[lines.length - 1], '%');
        assert.match(lines[lines.length - 2], /^N\d+ M30$/);
        assert.ok(lines.some((l) => l === `N10 T${p.tool}T0 M6`));
        assert.ok(lines.some((l) => l.endsWith(`G43 Z4. H${p.tool}`)));
        assert.ok(!lines.some((l) => /\bG0[01]\b/.test(stripComments(l))), 'Mazak uses G0/G1');
        // GOTO targets exist
        for (const l of lines) {
            const m = l.match(/GOTO (\d+)/);
            if (m) assert.ok(lines.some((x) => x.startsWith(`N${m[1]} `)), `GOTO ${m[1]} target`);
        }
    }
    assert.ok(lines.some((l) => new RegExp(`^N\\d+ S${rpmFor(p.sfm, p.diameter)} M0?3$`).test(l)), `${tag}: rpm line`);

    // 3. N numbers run 1, 2, 3... with no gaps or repeats.
    const ns = lines.map((l) => l.match(/^N(\d+) /)).filter(Boolean).map((m) => +m[1]);
    ns.forEach((n, i) => assert.equal(n, i + 1, `${tag}: N numbers out of order at N${n}`));

    // 4. Walk every motion.
    const segs = parseProgram(prog);
    assert.ok(segs.length > 4);
    const first = segs[0];
    assert.equal(first.motion, 'rapid');
    assert.ok(distToRect(first.to.x, first.to.y, s) >= R + p.clearance - EPS, `${tag}: first rapid lands over the stock`);
    let minZ = Infinity;
    const cuts = []; // feed XY moves below the top
    for (const g of segs) {
        const { from, to } = g;
        const movesXY = from.x !== to.x || from.y !== to.y;
        const goesDown = from.z !== null && to.z < from.z;
        if (to.z !== null) minZ = Math.min(minZ, to.z);
        if (g.motion === 'rapid') {
            // rapids never go below the approach plane
            if (to.z !== null) assert.ok(to.z >= approach - EPS, `${tag}: line ${g.line} "${g.text}" rapids below Z${approach}`);
            // XY rapids only at the retract height (or before the G43 line)
            if (movesXY && from.z !== null) {
                assert.ok(from.z >= RETRACT_Z - 1e-9, `${tag}: line ${g.line} "${g.text}" rapids across at Z${from.z}`);
            }
            if (goesDown) {
                assert.ok(distToRect(to.x, to.y, s) >= R + p.clearance - EPS, `${tag}: line ${g.line} "${g.text}" rapids down over the stock`);
            }
        } else {
            assert.ok(g.feed === p.feed || (p.finishPass && g.feed === p.finishFeed), `${tag}: line ${g.line} feed F${g.feed}`);
            if (goesDown) {
                // plunges only where the whole cutter is off the stock, plus clearance
                assert.ok(!movesXY, `${tag}: line ${g.line} ramps in XY and Z together`);
                assert.ok(distToRect(to.x, to.y, s) >= R + p.clearance - EPS, `${tag}: line ${g.line} "${g.text}" plunges onto the stock`);
            }
            if (!goesDown && to.z > from.z) assert.fail(`${tag}: line ${g.line} feeds up`);
            if (movesXY) {
                assert.ok(from.z === to.z, `${tag}: line ${g.line} XY feed with Z change`);
                assert.ok(to.z < top + 1e-9, `${tag}: line ${g.line} feeds in air above the stock`);
                cuts.push(g);
            }
        }
        // stay inside the machine envelope numbers
        for (const v of [to.x, to.y, to.z]) if (v !== null) assert.ok(Math.abs(v) < 300, `${tag}: value out of range ${v}`);
    }
    assert.equal(minZ.toFixed(3), bottom.toFixed(3), `${tag}: final depth`);
    assert.ok(minZ >= bottom - 1e-9, `${tag}: cuts below final depth`);
    assert.equal(segs[segs.length - 1].to.z, RETRACT_Z, `${tag}: ends retracted`);

    // 5. Depth levels: first from the top, even steps, never more than depth per pass.
    const levels = [...new Set(cuts.map((c) => c.to.z))].sort((a, b) => b - a);
    if (single) {
        assert.deepEqual(levels, [0], `${tag}: single pass must cut only at Z0`);
        assert.ok(!p.finishPass, `${tag}: single pass has no finish pass`);
    }
    const roughs = single ? [] : p.finishPass ? levels.slice(0, -1) : levels;
    let prev = top;
    for (const z of roughs) {
        assert.ok(prev - z <= p.depthPerPass + EPS, `${tag}: rough step ${prev - z} deeper than ${p.depthPerPass}`);
        assert.ok(prev - z > 0, `${tag}: level not below the one before`);
        prev = z;
    }
    if (p.finishPass) {
        assert.equal(levels[levels.length - 1].toFixed(3), bottom.toFixed(3), `${tag}: finish level`);
        const lastRough = roughs.length ? roughs[roughs.length - 1] : top;
        assert.ok(Math.abs(lastRough - bottom - p.finishStock) <= EPS, `${tag}: finish stock ${lastRough - bottom} vs ${p.finishStock}`);
        const finishCuts = cuts.filter((c) => c.to.z === levels[levels.length - 1]);
        assert.ok(finishCuts.every((c) => c.feed === p.finishFeed), `${tag}: finish feed`);
    }

    // 6. Each level: step-over within the limit, every pass starts and ends off the stock,
    //    and the whole stock face is covered (no lip left at any edge).
    const ov = overhangFor(p.diameter);
    const reach = R - ov / 2;
    const alongX = p.direction === 'x';
    for (const z of levels) {
        const lv = cuts.filter((c) => c.to.z === z);
        const passes = lv.filter((c) => (alongX ? c.from.y === c.to.y && c.from.x !== c.to.x : c.from.x === c.to.x && c.from.y !== c.to.y));
        const bVals = passes.map((c) => (alongX ? c.to.y : c.to.x)).sort((a, b) => a - b);
        for (let i = 1; i < bVals.length; i++) {
            assert.ok(bVals[i] - bVals[i - 1] <= (p.stepoverPct / 100) * p.diameter + EPS, `${tag}: step-over ${bVals[i] - bVals[i - 1]} too big`);
        }
        for (const c of passes) {
            const a0 = alongX ? c.from.x : c.from.y, a1 = alongX ? c.to.x : c.to.y;
            const lo = alongX ? s.xMin : s.yMin, hi = alongX ? s.xMax : s.yMax;
            assert.ok(Math.min(a0, a1) <= lo - R - p.clearance + EPS && Math.max(a0, a1) >= hi + R + p.clearance - EPS, `${tag}: pass does not clear both ends`);
        }
        const N = 24;
        for (let i = 0; i <= N; i++) {
            for (let j = 0; j <= N; j++) {
                const px = s.xMin + ((s.xMax - s.xMin) * i) / N;
                const py = s.yMin + ((s.yMax - s.yMin) * j) / N;
                const ok = lv.some((c) => distToSeg(px, py, c.from, c.to) <= reach + 1e-6);
                assert.ok(ok, `${tag}: level Z${z} leaves stock uncut at X${px.toFixed(3)} Y${py.toFixed(3)}`);
            }
        }
    }

    // 7. Fits at least one machine's travel (spindle centre path).
    const xs = segs.map((g) => g.to.x).filter((v) => v !== null);
    const ys = segs.map((g) => g.to.y).filter((v) => v !== null);
    const mx = (a) => a.reduce((m, v) => Math.max(m, v), -Infinity);
    const mn = (a) => a.reduce((m, v) => Math.min(m, v), Infinity);
    const spanX = mx(xs) - mn(xs), spanY = mx(ys) - mn(ys);
    assert.ok(TRAVELS[p.machine].some((t) => spanX <= t.x + 1e-9 && spanY <= t.y + 1e-9), `${tag}: does not fit any machine`);
};

// ---------- tests ----------
test('parser reads a small hand-written program', () => {
    const segs = parseProgram('O1\nN1 G90 G0 X-1.000 Y2.000\nN2 G43 Z4. H22\nN3 G0 Z0.250\nN4 G1 Z-0.020 F60.0\nN5 X1.000\nN6 G0 Z4.\n%');
    assert.equal(segs.length, 6);
    assert.deepEqual(segs[4].to, { x: 1, y: 2, z: -0.02 });
    assert.equal(segs[4].motion, 'feed');
    assert.equal(segs[4].feed, 60);
    assert.equal(segs[5].motion, 'rapid');
});

test('defaults: 450 SFM and 60 IPM, rpm from cutter size', () => {
    assert.equal(DEFAULTS.sfm, 450);
    assert.equal(DEFAULTS.feed, 60);
    assert.equal(rpmFor(450, 3), 573);
    assert.equal(rpmFor(450, 4), 430);
    assert.equal(rpmFor(450, 6), 287);
    const r = generateFacing({ ...DEFAULTS });
    assert.deepEqual(r.errors, []);
    assert.ok(r.program.includes('N13 S573 M03'));
    assert.ok(r.program.includes('F60.0'));
});

test('default programs pass every check on both machines', () => {
    for (const machine of Object.values(MACHINES)) {
        const c = CUTTERS[machine][0];
        const input = { ...DEFAULTS, machine, cutter: c.id, depthPerPass: c.depth };
        checkProgram(input, generateFacing(input));
    }
});

test('grid: every zero, direction, method and finish option', () => {
    let count = 0;
    for (const machine of Object.values(MACHINES)) {
        for (const zeroXY of ['center', 'front-left', 'back-left', 'front-right', 'back-right']) {
            for (const zeroZ of ['top', 'finish']) {
                for (const direction of ['x', 'y']) {
                    for (const method of ['zigzag', 'oneway']) {
                        for (const finishPass of [true, false]) {
                          for (const depthMode of ['levels', 'single']) {
                            // Single pass ignores Z zero and finish, so run it once per XY setup.
                            if (depthMode === 'single' && (zeroZ !== 'top' || !finishPass)) continue;
                            for (const [stockX, stockY] of [[12, 6], [10, 10], [24.5, 3.25], [1, 1], [36, 18]]) {
                                for (const c of CUTTERS[machine]) {
                                    const input = {
                                        ...DEFAULTS, machine, zeroXY, zeroZ, direction, method, finishPass, depthMode,
                                        stockX, stockY, cutter: c.id, depthPerPass: c.depth,
                                    };
                                    const res = generateFacing(input);
                                    if (res.errors.length && res.errors.every((e) => /travel/.test(e))) {
                                        assert.equal(res.program, '');
                                        continue;
                                    }
                                    checkProgram(input, res);
                                    count++;
                                }
                            }
                          }
                        }
                    }
                }
            }
        }
    }
    assert.ok(count > 800, `ran ${count}`);
});

test('random: 20,000 mixed jobs', () => {
    const r = rng(20261128);
    let written = 0, refused = 0;
    for (let i = 0; i < 20000; i++) {
        const machine = pick(r, Object.values(MACHINES));
        const preset = pick(r, CUTTERS[machine]);
        const maxDoc = preset.maxDoc;
        const totalStock = pick(r, [0.001, 0.005, 0.01, 0.015, 0.02, 0.03, 0.05, 0.06, 0.1, 0.125, 0.2, 0.25, 0.5, 1]);
        const finishPass = r() < 0.6;
        const finishStock = pick(r, [0.002, 0.005, 0.01, 0.015, 0.02, 0.03]);
        const input = {
            machine,
            stockX: pick(r, [0.5, 1, 2, 3, 4.125, 6, 8, 10, 12, 12.5, 13, 18, 24, 36.25, 48, 60, 96, 120, 200]),
            stockY: pick(r, [0.5, 1, 2, 3, 3.5, 4, 6, 8, 9.875, 12, 16, 20, 24, 40, 55, 100]),
            zeroXY: pick(r, ['center', 'front-left', 'back-left', 'front-right', 'back-right']),
            zeroZ: pick(r, ['top', 'finish']),
            cutter: preset.id,
            stepoverPct: pick(r, [10, 25, 40, 50, 60, 65, 70, 75, 80]),
            totalStock,
            depthPerPass: Math.min(maxDoc, pick(r, [0.005, 0.01, 0.02, 0.025, 0.03, 0.035, 0.04, 0.05, 0.1, 0.25])),
            finishPass: finishPass && finishStock <= totalStock,
            finishStock,
            feed: pick(r, [20, 45, 60, 60, 60, 100, 150]),
            finishFeed: pick(r, [30, 40, 60]),
            sfm: pick(r, [300, 400, 450, 450, 500, 700]),
            clearance: pick(r, [0.1, 0.25, 0.5, 0.5, 1, 2]),
            direction: pick(r, ['x', 'y']),
            method: pick(r, ['zigzag', 'oneway']),
            programNumber: pick(r, [1, 1111, 1112, 2500, 7999]),
            depthMode: r() < 0.2 ? 'single' : 'levels',
        };
        const res = generateFacing(input);
        if (res.errors.length) {
            // Only travel and spindle limits may refuse a valid-looking job here.
            assert.equal(res.program, '');
            assert.ok(res.errors.every((e) => /travel|rpm|too long/.test(e)), `${JSON.stringify(input)}: ${res.errors}`);
            refused++;
            continue;
        }
        checkProgram(input, res);
        written++;
    }
    assert.ok(written > 15000, `wrote ${written}, refused ${refused}`);
});

test('bad inputs are refused with a message and no program', () => {
    const base = { ...DEFAULTS };
    const bad = [
        { stockX: 0 }, { stockX: -5 }, { stockY: 300 }, { stockX: 'abc' }, { stockY: '' },
        { cutter: 'custom' }, { cutter: 'T30' }, { cutter: '' }, { cutter: 'FM5' },
        { stepoverPct: 5 }, { stepoverPct: 95 },
        { totalStock: 0 }, { totalStock: 3 },
        { depthPerPass: 0 }, { depthPerPass: 0.3 }, // face mills max .250
        { finishStock: 0.2, totalStock: 0.1 }, { finishStock: 0.06 },
        { feed: 0 }, { feed: 900 }, { sfm: 0 }, { sfm: 5000 },
        { clearance: 0 }, { programNumber: 8501 }, { programNumber: 9000 }, { programNumber: 0 }, { programNumber: 12.5 },
        { zeroXY: 'middle' }, { zeroZ: 'bottom' }, { direction: 'z' }, { method: 'spiral' }, { machine: 'Okuma' },
        { cutter: 'FM6', sfm: 50 }, // 32 rpm
        { machine: MACHINES.MAZAK, cutter: 'FM3', stockX: 80 }, // past Mazak X travel
        { machine: MACHINES.MAZAK, cutter: 'FM3', stockY: 30 }, // past Mazak Y travel (3" mill reaches 1.5" past each side)
        { stockX: 250, stockY: 200 }, // past every Big Mill
        { depthMode: 'double' }, { depthMode: '' }, { depthMode: 'SINGLE' },
        // single pass still checks everything that isn't depth
        { depthMode: 'single', stockX: 0 }, { depthMode: 'single', stockY: '' }, { depthMode: 'single', feed: 0 },
        { depthMode: 'single', programNumber: 8501 }, { depthMode: 'single', cutter: 'FM5' },
        { depthMode: 'single', clearance: 0 }, { depthMode: 'single', stepoverPct: 95 },
        { depthMode: 'single', machine: MACHINES.MAZAK, stockY: 30 },
    ];
    for (const b of bad) {
        const res = generateFacing({ ...base, ...b });
        assert.ok(res.errors.length > 0, `should refuse ${JSON.stringify(b)}`);
        assert.equal(res.program, '', `wrote a program for ${JSON.stringify(b)}`);
    }
});

test('Big Mills travel warning names the machines that fit', () => {
    const res = generateFacing({ ...DEFAULTS, stockX: 150, stockY: 40 });
    assert.deepEqual(res.errors, []);
    assert.ok(res.warnings.some((w) => /only fits/.test(w) && /MVR30/.test(w) && !/Sigma #1/.test(w)), res.warnings.join());
});

test('Z0 on the finished face keeps the stock above zero', () => {
    const res = generateFacing({ ...DEFAULTS, zeroZ: 'finish', totalStock: 0.125 });
    assert.deepEqual(res.errors, []);
    assert.ok(res.program.includes('G00 Z0.375'), 'approach 0.25 above the stock top');
    assert.ok(res.program.includes('G01 Z0.000'), 'finish at Z0');
    assert.ok(!/Z-0\.\d*[1-9]/.test(res.program), 'never below Z0');
});

test('one-way passes all cut in the climb direction', () => {
    for (const direction of ['x', 'y']) {
        const res = generateFacing({ ...DEFAULTS, method: 'oneway', direction });
        const segs = parseProgram(res.program).filter((g) => g.motion === 'feed' && (g.from.x !== g.to.x || g.from.y !== g.to.y));
        for (const g of segs) {
            if (direction === 'x') assert.ok(g.to.x > g.from.x, 'cuts toward X+ while stepping toward Y-');
            else assert.ok(g.to.y > g.from.y, 'cuts toward Y+ while stepping toward X+');
        }
    }
});

test('face mills are always Tool 1, picked by 3, 4 or 6 inch, rpm from 450 SFM', () => {
    const rpm = { FM3: 573, FM4: 430, FM6: 287 };
    for (const machine of Object.values(MACHINES)) {
        assert.deepEqual(CUTTERS[machine].map((c) => [c.id, c.tool, c.diameter]), [['FM3', 1, 3], ['FM4', 1, 4], ['FM6', 1, 6]]);
        for (const c of CUTTERS[machine]) {
            const res = generateFacing({ ...DEFAULTS, machine, cutter: c.id, tool: 30, diameter: 2 });
            assert.deepEqual(res.errors, []);
            const big = machine === MACHINES.BIG_MILLS;
            assert.ok(res.program.includes(big ? '\nN8 /T1\n' : '\nN10 T1T0 M6\n'), `${machine} ${c.id}: tool change`);
            assert.ok(res.program.includes(' H1\n'), `${machine} ${c.id}: H1`);
            if (big) assert.ok(res.program.includes('#105=1\n') && res.program.includes('#10001 NE 0'), `${c.id}: Big Mills tool vars`);
            assert.ok(res.program.includes(`S${rpm[c.id]} M`), `${machine} ${c.id}: rpm`);
            assert.ok(res.program.includes(`T1 D=${c.diameter.toFixed(3)}`), `${machine} ${c.id}: header`);
        }
    }
});

test('single pass at Z0: one level, same XY path, depth fields ignored', () => {
    for (const machine of Object.values(MACHINES)) {
        for (const c of CUTTERS[machine]) {
            for (const direction of ['x', 'y']) {
                for (const method of ['zigzag', 'oneway']) {
                    const base = { ...DEFAULTS, machine, cutter: c.id, direction, method };
                    // Stock, depth, finish and Z zero don't matter in single pass mode, even if blank or wrong.
                    const input = { ...base, depthMode: 'single', totalStock: '', depthPerPass: 'x', finishPass: true, finishStock: 9, zeroZ: 'nope' };
                    const res = generateFacing(input);
                    checkProgram(input, res);
                    const prog = res.program;
                    const big = machine === MACHINES.BIG_MILLS;
                    assert.ok(prog.includes(big ? '(JOB DESCRIPTION BIG MILLS FACE 12.000 X 6.000 - SINGLE PASS AT Z0)' : '(JOB DESCRIPTION: MAZAK FACE 12.000 X 6.000 - SINGLE PASS AT Z0)'));
                    assert.ok(prog.includes(big ? '(Z0 CUT HEIGHT - LOWER G54 Z AND RE-RUN FOR EACH CUT)' : '(Z0: CUT HEIGHT - LOWER G54 Z AND RE-RUN FOR EACH CUT)'));
                    assert.ok(prog.includes('ZMIN=0.000'));
                    assert.ok(!/FINISH/.test(prog), 'no finish in single pass');
                    // Plunges: one per entry, all straight to Z0 from the Z0.25 approach.
                    const segs = parseProgram(prog);
                    const downs = segs.filter((g) => g.motion === 'feed' && g.to.z < g.from.z);
                    assert.ok(downs.length >= 1 && downs.every((g) => g.to.z === 0 && g.from.z === APPROACH_ABOVE));
                    if (method === 'zigzag') assert.equal(downs.length, 1, 'zigzag plunges once');
                    assert.ok(!/Z-/.test(prog), 'never below Z0');
                    // Same XY cutting path as the first level of the step-down program.
                    const stepRes = generateFacing({ ...base, depthMode: 'levels' });
                    const xyCuts = (r, z) => parseProgram(r.program)
                        .filter((g) => g.motion === 'feed' && (g.from.x !== g.to.x || g.from.y !== g.to.y) && g.to.z === z)
                        .map((g) => [g.from.x, g.from.y, g.to.x, g.to.y].join(','));
                    assert.deepEqual(xyCuts(res, 0), xyCuts(stepRes, stepRes.plan.levels[0].z));
                    assert.equal(res.summary.levels.length, 1);
                    assert.equal(res.summary.levels[0].kind, 'single');
                }
            }
        }
    }
    // Leaving depthMode out keeps the old step-down behaviour.
    const { depthMode, ...noMode } = DEFAULTS;
    assert.equal(generateFacing(noMode).program, generateFacing(DEFAULTS).program);
    assert.equal(DEFAULTS.depthMode, 'levels');
});
