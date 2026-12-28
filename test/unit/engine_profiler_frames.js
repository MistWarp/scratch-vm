const {test} = require('node:test');
const assert = require('node:assert/strict');
const Profiler = require('../../src/engine/profiler');

test('profiler decodes nested records and preserves distinct arguments', () => {
    const frames = [];
    const profiler = new Profiler(frame => frames.push({...frame}));
    const marker = {opcode: 'operator_add'};
    profiler.records.push(Profiler.START, 1, marker, 3, Profiler.START, 2, 'child', 5,
        Profiler.STOP, 9, Profiler.STOP, 15);
    profiler.increment(3);
    profiler.frame(4, marker).count += 2;
    profiler.reportFrames();
    assert.deepEqual(frames.map(frame => [frame.id, frame.totalTime, frame.selfTime, frame.count]), [
        [2, 4, 4, 1], [1, 12, 8, 1], [3, 0, 0, 1], [4, 0, 0, 2]
    ]);
    assert.equal(frames[1].arg, marker);
    assert.equal(frames[3].arg, marker);
    profiler.reportFrames();
    assert.equal(frames.length, 4);
});

test('missing and string profiler IDs do not prevent later reports', () => {
    const ids = [];
    const profiler = new Profiler(frame => ids.push(frame.id));
    for (const id of [undefined, 'custom', 3]) {
        profiler.records.push(Profiler.START, id, null, 1, Profiler.STOP, 2);
        profiler.reportFrames();
        assert.equal(profiler.records.length, 0);
    }
    assert.deepEqual(ids, [undefined, 'custom', 3]);
});
