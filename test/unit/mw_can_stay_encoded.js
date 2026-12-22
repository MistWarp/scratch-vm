const {test} = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const canStayEncoded = require('../../src/import/can-stay-encoded');

const chunk = (type, data = Buffer.alloc(0)) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
};

const png = (...extraChunks) => {
    const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    return new Uint8Array(Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header),
        ...extraChunks,
        chunk('IDAT', zlib.deflateSync(Buffer.alloc(5))),
        chunk('IEND')
    ]));
};

const gamma = chunk('gAMA', Buffer.from([0, 1, 0x86, 0xa0]));

test('an intact PNG in standard color can stay encoded', () => {
    assert.strictEqual(canStayEncoded(png()), true);
    assert.strictEqual(canStayEncoded(png(chunk('sRGB', Buffer.from([0])), gamma)), true);
});

test('color managed PNGs are decoded up front', () => {
    assert.strictEqual(canStayEncoded(png(gamma)), false);
    assert.strictEqual(canStayEncoded(png(chunk('iCCP', Buffer.from('x')))), false);
});

test('damaged and non-PNG files are decoded up front so their errors are still found', () => {
    const intact = png();
    assert.strictEqual(canStayEncoded(intact.slice(0, intact.length - 6)), false);
    const corrupt = intact.slice();
    corrupt[corrupt.length - 20] ^= 0xff;
    assert.strictEqual(canStayEncoded(corrupt), false);
    assert.strictEqual(canStayEncoded(new Uint8Array(100)), false);
    assert.strictEqual(canStayEncoded(null), false);
});

test('a PNG that is a view into a larger buffer is read at its own offset', () => {
    const intact = png();
    const padded = new Uint8Array(intact.length + 7);
    padded.set(intact, 7);
    assert.strictEqual(canStayEncoded(padded.subarray(7)), true);
});
