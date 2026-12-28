class VariablePool {
    constructor (prefix) {
        if (prefix.trim().length === 0) {
            throw new Error('prefix cannot be empty');
        }
        this.prefix = prefix;
        this.count = 0;
    }
    next () {
        return `${this.prefix}${this.count++}`;
    }
}
module.exports = VariablePool;
