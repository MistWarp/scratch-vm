const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const UNSAFE_CHUNKS = new Set(['iCCP', 'cICP', 'eXIf', 'acTL']);
const GAMMA_CHUNKS = new Set(['gAMA', 'cHRM']);

let crcTable = null;
const getCrcTable = () => {
    if (crcTable === null) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            crcTable[n] = c;
        }
    }
    return crcTable;
};

const crcMatches = (data, start, end, expected) => {
    const table = getCrcTable();
    let crc = 0xffffffff;
    for (let i = start; i < end; i++) crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    return ((crc ^ 0xffffffff) >>> 0) === expected;
};

const canStayEncoded = data => {
    if (!data || data.length < 45 || SIGNATURE.some((byte, i) => data[i] !== byte)) return false;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 8;
    let isStandardColor = false;
    let hasGamma = false;
    while (offset + 12 <= data.length) {
        const length = view.getUint32(offset);
        const typeStart = offset + 4;
        const dataEnd = typeStart + 4 + length;
        if (dataEnd + 4 > data.length) return false;
        const type = String.fromCharCode(...data.subarray(typeStart, typeStart + 4));
        if (UNSAFE_CHUNKS.has(type)) return false;
        if (type === 'sRGB') isStandardColor = true;
        if (GAMMA_CHUNKS.has(type)) hasGamma = true;
        if (!crcMatches(data, typeStart, dataEnd, view.getUint32(dataEnd))) return false;
        if (type === 'IEND') return isStandardColor || !hasGamma;
        offset = dataEnd + 4;
    }
    return false;
};

module.exports = canStayEncoded;
