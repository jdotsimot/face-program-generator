// Reads a generated program back into motion segments, for the preview
// and the tests. Handles only what the facing generator writes.
export const parseProgram = (text) => {
    const segments = [];
    const pos = { x: null, y: null, z: null };
    let motion = null; // 'rapid' | 'feed'
    let feed = null;
    text.split('\n').forEach((raw, i) => {
        const line = raw.replace(/\([^)]*\)/g, '').trim();
        if (!line || line.startsWith('%') || line.startsWith('#') || /^O\d+$/.test(line)) return;
        if (/IF\s*\[/.test(line) || /G28/.test(line) || /M98/.test(line)) return;
        const body = line.replace(/^N\d+\s*/, '');
        const g = body.match(/G0*([0-3])(?!\d)/g) || [];
        for (const w of g) {
            const n = parseInt(w.slice(1), 10);
            if (n === 0) motion = 'rapid';
            if (n === 1) motion = 'feed';
        }
        const word = (a) => {
            const m = body.match(new RegExp(`${a}(-?[0-9]*\\.?[0-9]*)`));
            return m ? parseFloat(m[1]) : undefined;
        };
        const f = word('F');
        if (f !== undefined) feed = f;
        const x = word('X'), y = word('Y'), z = word('Z');
        if (x === undefined && y === undefined && z === undefined) return;
        const from = { ...pos };
        if (x !== undefined) pos.x = x;
        if (y !== undefined) pos.y = y;
        if (z !== undefined) pos.z = z;
        segments.push({ from, to: { ...pos }, motion, feed: motion === 'feed' ? feed : null, line: i + 1, text: raw });
    });
    return segments;
};
