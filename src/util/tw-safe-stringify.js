const circularReplacer = () => {
    const seen = new WeakSet();
    return (_, value) => {
        if (typeof value === 'object' && value !== null) {
            if (seen.has(value)) {
                return Array.isArray(value) ? '[...]' : '{...}';
            }
            seen.add(value);
        }
        return value;
    };
};
const safeStringify = input => {
    if (typeof input === 'object' && input !== null) {
        return JSON.stringify(input, circularReplacer());
    }
    if (Object.is(input, -0)) {
        return '-0';
    }
    return `${input}`;
};
module.exports = safeStringify;
