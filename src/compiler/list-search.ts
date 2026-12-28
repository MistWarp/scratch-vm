import type Variable = require('../engine/variable');

type Index = NonNullable<Variable['_searchIndex']>;
type Item = NonNullable<Index['array']>[number];
type BuiltIndex = Index & {
    numbers: Map<number, number>;
    strings: Map<string, number>;
    snapshot: Item[];
};
type List = Pick<Variable, '_monitorUpToDate' | '_searchIndex'> & {value: Item[]};
type Runtime = {targets: {variables: Record<string, Pick<Variable, 'type' | 'value'>>}[]};
type Thread = {target: {runtime: Runtime}};
const hasIndex = (index: Index): index is BuiltIndex => index.numbers !== null;

const COMBINING_DOT_ABOVE = '\u0307';
const NEARBY_ITEMS = 256;

const numericValue = (value: Item) => {
    if (value === null) return 0;
    if (typeof value === 'undefined') return NaN;
    return +value;
};

const isNotActuallyZero = (val: Item) => {
    if (typeof val !== 'string') return false;
    for (let i = 0; i < val.length; i++) {
        const code = val.charCodeAt(i);
        if ((code >= 48 && code <= 57) || code === 9) {
            return false;
        }
    }
    return true;
};

const listScanGeneric = (list: Item[], item: Item, start: number) => {
    const itemNumber = numericValue(item);
    const itemString = ('' + item).toLowerCase();
    if (itemNumber !== itemNumber || (itemNumber === 0 && isNotActuallyZero(item))) {
        for (let i = start; i < list.length; i++) {
            const value = list[i];
            if (value === item || ('' + value).toLowerCase() === itemString) {
                return i;
            }
        }
        return -1;
    }
    for (let i = start; i < list.length; i++) {
        const value = list[i];
        if (typeof value === 'number') {
            if (value === itemNumber) {
                return i;
            }
            continue;
        }
        const n = numericValue(value);
        if (n !== n || (n === 0 && isNotActuallyZero(value))) {
            if (('' + value).toLowerCase() === itemString) {
                return i;
            }
        } else if (n === itemNumber) {
            return i;
        }
    }
    return -1;
};
const listScanUncased = (list: Item[], itemString: string, start: number) => {
    const found = list.indexOf(itemString, start);
    const end = found === -1 ? list.length : found;
    for (let i = start; i < end; i++) {
        const value = list[i];
        if (typeof value === 'object' && ('' + value).toLowerCase() === itemString) {
            return i;
        }
    }
    return found;
};
const listScanCased = (list: Item[], item: Item, itemString: string, start: number, end: number, lengthIsStable: boolean) => {
    const first = itemString.charCodeAt(0);
    for (let i = start; i < end; i++) {
        const value = list[i];
        if (typeof value === 'string') {
            if (value === item) {
                return i;
            }
            if (lengthIsStable && value.length !== itemString.length) {
                continue;
            }
            const code = value.charCodeAt(0);
            if (code < 128 && (code > 64 && code < 91 ? code + 32 : code) !== first) {
                continue;
            }
            if (value.toLowerCase() === itemString) {
                return i;
            }
        } else if (typeof value === 'number') {
            if (value - value !== 0 && ('' + value).toLowerCase() === itemString) {
                return i;
            }
        } else if (value === item || ('' + value).toLowerCase() === itemString) {
            return i;
        }
    }
    return -1;
};
const listScanText = (list: Item[], item: Item, start: number) => {
    const itemString = ('' + item).toLowerCase();
    const nearby = Math.min(list.length, start + NEARBY_ITEMS);
    const found = listScanCased(list, item, itemString, start, nearby, false);
    if (found !== -1 || nearby === list.length) return found;
    if (itemString === itemString.toUpperCase()) {
        return listScanUncased(list, itemString, nearby);
    }
    const lengthIsStable = !itemString.includes(COMBINING_DOT_ABOVE);
    return listScanCased(list, item, itemString, nearby, list.length, lengthIsStable);
};
const listScanNumber = (list: Item[], itemNumber: number, start: number) => {
    for (let i = start; i < list.length; i++) {
        const value = list[i];
        if (typeof value === 'number') {
            if (value === itemNumber) {
                return i;
            }
        } else if (typeof value === 'string') {
            const code = value.charCodeAt(0);
            if (code > 57 && code < 128) {
                continue;
            }
            if (+value === itemNumber && (itemNumber !== 0 || !isNotActuallyZero(value))) {
                return i;
            }
        } else if (numericValue(value) === itemNumber) {
            return i;
        }
    }
    return -1;
};
const listScan = (list: Item[], item: Item, start: number) => {
    if (typeof item === 'number') {
        if (item - item === 0) {
            return listScanNumber(list, item, start);
        }
        if (item !== item) {
            return listScanText(list, item, start);
        }
    } else if (typeof item === 'string') {
        const itemNumber = +item;
        if (itemNumber !== itemNumber || (itemNumber === 0 && isNotActuallyZero(item))) {
            return listScanText(list, item, start);
        }
        if (itemNumber - itemNumber === 0) {
            return listScanNumber(list, itemNumber, start);
        }
    }
    return listScanGeneric(list, item, start);
};
const search: {epoch: number; sharedEpoch: number; shared: Set<Variable['value'] | Item[]> | null} = {
    epoch: 0,
    sharedEpoch: -1,
    shared: null
};
const listsMayHaveChanged = () => {
    search.epoch++;
};
const findSharedArrays = (runtime: Runtime) => {
    search.sharedEpoch = search.epoch;
    search.shared = null;
    const seen = new Set<Variable['value'] | Item[]>();
    const targets = runtime.targets;
    let cost = 0;
    for (let i = 0; i < targets.length; i++) {
        const variables = targets[i].variables;
        for (const id in variables) {
            const variable = variables[id];
            if (variable.type !== 'list') {
                cost += 60;
                continue;
            }
            cost += 200;
            const value = variable.value;
            if (seen.has(value)) {
                if (search.shared === null) search.shared = new Set<Variable['value'] | Item[]>();
                search.shared.add(value);
            } else {
                seen.add(value);
            }
        }
    }
    return cost;
};
const isShared = (index: Index, array: Item[], thread?: Thread | null) => {
    if (!thread) return false;
    if (search.sharedEpoch !== search.epoch) index.saved -= findSharedArrays(thread.target.runtime);
    return search.shared !== null && search.shared.has(array);
};
const listIndexDrop = (index: Index) => {
    index.numbers = null;
    index.strings = null;
    index.snapshot = null;
    index.scanned = -Infinity;
};
const listIndexUnchanged = (index: BuiltIndex, array: Item[]) => {
    const snapshot = index.snapshot;
    const count = index.indexed;
    for (let i = 0; i < count; i++) {
        if (array[i] !== snapshot[i]) {
            const now = array[i];
            const then = snapshot[i];
            if (now === now || then === then) return false;
        }
    }
    return true;
};
const listIndexExtend = (index: BuiltIndex, array: Item[]) => {
    const numbers = index.numbers;
    const strings = index.strings;
    const snapshot = index.snapshot;
    for (let i = index.indexed; i < array.length; i++) {
        const value = array[i];
        snapshot.push(value);
        if (typeof value === 'number') {
            if (value - value === 0) {
                if (numbers.get(value) === undefined) {
                    numbers.set(value, i);
                }
                continue;
            }
            const key = ('' + value).toLowerCase();
            if (strings.get(key) === undefined) {
                strings.set(key, i);
            }
            if (value === value && numbers.get(value) === undefined) {
                numbers.set(value, i);
            }
        } else if (typeof value === 'string') {
            index.texts++;
            const key = value.toLowerCase();
            if (strings.get(key) === undefined) {
                strings.set(key, i);
            }
            const code = value.charCodeAt(0);
            if (code > 57 && code < 128 && code !== 73) {
                continue;
            }
            const n = +value;
            if (n === n && !(n === 0 && isNotActuallyZero(value)) && numbers.get(n) === undefined) {
                numbers.set(n, i);
            }
        } else if (typeof value === 'boolean') {
            const key = value ? 'true' : 'false';
            if (strings.get(key) === undefined) {
                strings.set(key, i);
            }
            if (numbers.get(+value) === undefined) {
                numbers.set(+value, i);
            }
        } else {
            return false;
        }
    }
    index.indexed = array.length;
    return true;
};
const listIndexLookup = (index: BuiltIndex, item: string | number) => {
    if (typeof item === 'number') {
        if (item - item === 0) {
            const found = index.numbers.get(item);
            return found === undefined ? -1 : found;
        }
        if (item !== item) {
            const found = index.strings.get('nan');
            return found === undefined ? -1 : found;
        }
    }
    const itemNumber = +item;
    if (itemNumber !== itemNumber || (itemNumber === 0 && isNotActuallyZero(item))) {
        const found = index.strings.get(('' + item).toLowerCase());
        return found === undefined ? -1 : found;
    }
    const byNumber = index.numbers.get(itemNumber);
    if (itemNumber - itemNumber === 0) {
        return byNumber === undefined ? -1 : byNumber;
    }
    const byString = index.strings.get(('' + item).toLowerCase());
    if (byNumber === undefined) {
        return byString === undefined ? -1 : byString;
    }
    return byString === undefined || byNumber < byString ? byNumber : byString;
};
const listFind = (list: List, item: Item, thread?: Thread | null) => {
    const array = list.value;
    const length = array.length;
    if (length < 32 || (typeof item !== 'number' && typeof item !== 'string')) {
        return listScan(array, item, 0);
    }
    let index = list._searchIndex;
    const state = list._monitorUpToDate;
    if (!index) {
        index = list._searchIndex = {
            array: null,
            length: 0,
            indexed: 0,
            scanned: 0,
            patience: 16,
            hits: 0,
            numbers: null,
            strings: null,
            snapshot: null,
            texts: 0,
            saved: 0,
            epochs: 0,
            epoch: search.epoch
        };
    }
    let stale = !(typeof state === 'number' && state > 1) || index.array !== array || index.length > length;
    let edited = false;
    let unprofitable = false;
    if (!stale && hasIndex(index) && index.epoch !== search.epoch) {
        const textual = index.texts * 2 > index.indexed;
        index.saved = Math.min(index.saved, index.indexed * 16) - (index.indexed * (textual ? 4 : 3));
        edited = !listIndexUnchanged(index, array);
        stale = edited || isShared(index, array, thread);
        if (!stale && index.saved < 0) {
            stale = true;
            unprofitable = true;
        }
    }
    if (stale) {
        if (unprofitable) {
            index.patience = Math.min(Math.max(index.patience, 1024) * 4, 16777216);
        } else if (index.numbers !== null) {
            index.patience = index.hits < index.patience * 4 ? Math.min(index.patience * 4, 4096) : 16;
        }
        index.array = array;
        index.indexed = 0;
        index.scanned = 0;
        index.hits = 0;
        index.numbers = null;
        index.strings = null;
        index.snapshot = null;
        index.texts = 0;
        index.epochs = 0;
        list._monitorUpToDate = (state === true || state === 3) && !edited ? 3 : 2;
    }
    index.length = length;
    if (index.epoch !== search.epoch) {
        index.epoch = search.epoch;
        index.epochs++;
    }
    if (hasIndex(index)) {
        if (index.indexed === length || listIndexExtend(index, array)) {
            index.hits++;
            const position = listIndexLookup(index, item);
            const scanned = position === -1 ? length : position + 1;
            index.saved += index.texts * 2 > length ? scanned * 5 : scanned;
            return position;
        }
        listIndexDrop(index);
        return listScan(array, item, 0);
    }
    const found = listScan(array, item, 0);
    index.scanned += found === -1 ? length : found + 1;
    if (index.scanned >= index.patience * length && index.scanned < index.epochs * length * 3) {
        index.scanned = 0;
        index.epochs = 0;
    } else if (index.scanned >= index.patience * length) {
        index.numbers = new Map<number, number>();
        index.strings = new Map<string, number>();
        index.snapshot = [];
        index.texts = 0;
        index.saved = length;
        index.indexed = 0;
        if (isShared(index, array, thread) || !hasIndex(index) || !listIndexExtend(index, array)) {
            listIndexDrop(index);
        }
    }
    return found;
};

export = {
    listFind,
    listsMayHaveChanged,
    listScan,
    listScanGeneric
};
