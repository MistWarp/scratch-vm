type Fields = Record<string, unknown>;
interface Player {
    id: string;
    username?: string;
    userId?: string;
    state?: Fields;
}
interface User {
    loggedIn: boolean;
    username: string;
    id: string | number;
}
interface Item {
    id?: string;
    itemId?: string;
    quantity?: number | string;
    visual?: {url?: string} | null;
}
type GameEvent =
    | {type: 'welcome'; self?: string; players?: Player[]}
    | {type: 'player_joined' | 'player_state' | 'player_left'; player: Player}
    | {type: 'game_event'; name?: string; value?: unknown; sender?: Player}
    | {type: 'product_purchased'; productId?: string}
    | {type: 'disconnected'};
type Listener = (event: GameEvent) => void;
type Method = 'data.load' | 'data.save' | 'multiplayer.connect' | 'multiplayer.disconnect' |
    'multiplayer.setState' | 'multiplayer.sendEvent' | 'marketplace.open' | 'marketplace.purchase' |
    'marketplace.configure' | 'marketplace.owns' | 'inventory.load' | 'inventory.grant' |
    'inventory.configureItem' | 'inventory.setPolicy' | 'inventory.allowItem' | 'inventory.allowProject';
interface Host {
    whenReady (): Promise<void>;
    getUser (): User | Promise<User>;
    subscribe? (listener: Listener): () => void;
    call (method: Method, args: (string | Fields)[]): Promise<unknown>;
}
interface State {
    save: Fields;
    saveRevision: number;
    saveStatus: string;
    saveLoadPromise: Promise<void> | null;
    connected: boolean;
    self: string;
    players: Record<string, Player>;
    knownPlayers: Record<string, Player>;
    myState: Fields;
    changedPlayer: string;
    joinedPlayer: string;
    leftPlayer: string;
    statePlayer: string;
    eventName: string;
    eventValue: string | number | boolean;
    eventSender: string;
    purchaseStatus: string;
    lastPurchasedProduct: string;
    inventory: unknown[];
    inventoryStatus: string;
}
interface Runtime {
    _mistwarpGamesState?: State;
    _mistwarpGamesHost?: Host;
    mistwarpGameHost?: Host;
    _mistwarpGamesEventsBound?: boolean;
    startHats (opcode: string, fields?: Record<string, string>): void;
}
const record = (value: unknown): value is Fields => typeof value === 'object' && value !== null;
const optionalString = (value: unknown) => value === undefined || typeof value === 'string';
const isPlayer = (value: unknown): value is Player => record(value) && typeof value.id === 'string' &&
    optionalString(value.username) && optionalString(value.userId) && (value.state === undefined || record(value.state));
const array = (value: unknown): value is unknown[] => Array.isArray(value);
const players = (value: unknown): value is Player[] => array(value) && value.every(isPlayer);
const isEvent = (event: unknown): event is GameEvent => {
    if (!record(event)) return false;
    switch (event.type) {
    case 'welcome': return optionalString(event.self) && (event.players === undefined || players(event.players));
    case 'player_joined':
    case 'player_state':
    case 'player_left': return isPlayer(event.player);
    case 'game_event': return optionalString(event.name) && (event.sender === undefined || isPlayer(event.sender));
    case 'product_purchased': return optionalString(event.productId);
    case 'disconnected': return true;
    default: return false;
    }
};
const isUser = (value: unknown): value is User => record(value) && typeof value.loggedIn === 'boolean' &&
    typeof value.username === 'string' && (typeof value.id === 'string' || typeof value.id === 'number');
const isItem = (item: unknown): item is Item =>
    record(item) && optionalString(item.id) && optionalString(item.itemId) &&
    (item.quantity === undefined || typeof item.quantity === 'number' || typeof item.quantity === 'string') &&
    (item.visual == null || (record(item.visual) && optionalString(item.visual.url)));

const unavailableHost: Host = {
    whenReady: () => Promise.resolve(),
    getUser: () => ({loggedIn: false, username: '', id: ''}),
    call: method => Promise.reject(new Error(`MistWarp Games is unavailable here (${method})`))
};

const createParentHost = (): Host => {
    let nextId = 1;
    let readyResolver: (() => void) | null = null;
    let parentAlive = false;
    let user: User = {loggedIn: false, username: '', id: ''};
    const pending = new Map<number, {resolve (value: unknown): void; reject (error: Error): void}>();
    const listeners = new Set<Listener>();
    const ready = new Promise<void>(resolve => {
        readyResolver = resolve;
    });
    const settleReady = () => {
        if (readyResolver) {
            readyResolver();
            readyResolver = null;
        }
    };
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
        if (event.source !== window.parent || !record(event.data)) return;
        const data = event.data;
        if (data.type === 'mw:games-user') {
            parentAlive = true;
            if (isUser(data.user)) user = data.user;
            settleReady();
            return;
        }
        if (data.type !== 'mw:games-result' || typeof data.id !== 'number') return;
        const request = pending.get(data.id);
        if (!request) return;
        pending.delete(data.id);
        if (data.ok) {
            request.resolve(data.result);
        } else {
            request.reject(new Error(String(data.error || 'MistWarp Games request failed')));
        }
    });
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
        if (event.source !== window.parent || !record(event.data) || event.data.type !== 'mw:games-event') return;
        if (!isEvent(event.data.event)) return;
        for (const listener of listeners) listener(event.data.event);
    });
    window.parent.postMessage({type: 'mw:games', kind: 'hello'}, '*');
    setTimeout(settleReady, 2000);
    return {
        async whenReady () {
            await ready;
        },
        getUser () {
            return user;
        },
        subscribe (listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        call (method, args) {
            if (!parentAlive && !readyResolver) return unavailableHost.call(method, args);
            const id = nextId++;
            return new Promise<unknown>((resolve, reject) => {
                pending.set(id, {resolve, reject});
                window.parent.postMessage({type: 'mw:games', kind: 'call', id, method, args}, '*');
            });
        }
    };
};

const getState = (runtime: Runtime): State => {
    if (!runtime._mistwarpGamesState) {
        runtime._mistwarpGamesState = {
            save: {},
            saveRevision: 0,
            saveStatus: 'not loaded',
            saveLoadPromise: null,
            connected: false,
            self: '',
            players: {},
            knownPlayers: {},
            myState: {},
            changedPlayer: '',
            joinedPlayer: '',
            leftPlayer: '',
            statePlayer: '',
            eventName: '',
            eventValue: '',
            eventSender: '',
            purchaseStatus: '',
            lastPurchasedProduct: '',
            inventory: [],
            inventoryStatus: 'not loaded'
        };
    }
    return runtime._mistwarpGamesState;
};

const stringify = (value: unknown) => {
    if (typeof value === 'undefined' || value === null) return '';
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return value;
    return JSON.stringify(value);
};

const bindHostEvents = (runtime: Runtime, host: Host) => {
    if (runtime._mistwarpGamesEventsBound || typeof host.subscribe !== 'function') return;
    runtime._mistwarpGamesEventsBound = true;
    host.subscribe(event => {
        if (!event || !event.type) return;
        const state = getState(runtime);
        if (event.type === 'welcome') {
            state.connected = true;
            state.self = event.self || '';
            state.players = Object.fromEntries((event.players || []).map(player => [player.id, player] as const));
            state.knownPlayers = {...state.knownPlayers, ...state.players};
        } else if (event.type === 'player_joined') {
            state.players[event.player.id] = event.player;
            state.knownPlayers[event.player.id] = event.player;
            state.changedPlayer = event.player.id;
            state.joinedPlayer = event.player.id;
            runtime.startHats('mistwarpMultiplayer_whenJoined');
        } else if (event.type === 'player_state') {
            const player = {
                ...(state.knownPlayers[event.player.id] || {}),
                ...(state.players[event.player.id] || {}),
                ...event.player
            };
            state.players[event.player.id] = player;
            state.knownPlayers[event.player.id] = player;
            state.changedPlayer = event.player.id;
            state.statePlayer = event.player.id;
            runtime.startHats('mistwarpMultiplayer_whenState');
        } else if (event.type === 'player_left') {
            state.knownPlayers[event.player.id] = {
                ...(state.knownPlayers[event.player.id] || {}),
                ...event.player
            };
            delete state.players[event.player.id];
            state.changedPlayer = event.player.id;
            state.leftPlayer = event.player.id;
            runtime.startHats('mistwarpMultiplayer_whenLeft');
        } else if (event.type === 'game_event') {
            state.eventName = event.name || '';
            state.eventValue = stringify(event.value);
            state.eventSender = event.sender && event.sender.id ? event.sender.id : '';
            runtime.startHats('mistwarpMultiplayer_whenEvent', {NAME: state.eventName});
        } else if (event.type === 'product_purchased') {
            state.purchaseStatus = 'purchased';
            state.lastPurchasedProduct = event.productId || '';
            runtime.startHats('mistwarpMarketplace_whenPurchased', {PRODUCT: event.productId || ''});
            runtime.startHats('mistwarpMarketplace_whenPurchased', {PRODUCT: 'any'});
            runtime.startHats('mistwarpMarketplace_whenPurchased', {PRODUCT: ''});
        } else if (event.type === 'disconnected') {
            state.connected = false;
            state.players = {};
        }
    });
};

const getHost = (runtime: Runtime): Host => {
    if (runtime._mistwarpGamesHost) return runtime._mistwarpGamesHost;
    if (runtime.mistwarpGameHost) {
        runtime._mistwarpGamesHost = runtime.mistwarpGameHost;
    } else if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        runtime._mistwarpGamesHost = createParentHost();
    } else {
        runtime._mistwarpGamesHost = unavailableHost;
    }
    bindHostEvents(runtime, runtime._mistwarpGamesHost);
    return runtime._mistwarpGamesHost;
};

const parseJSON = (value: unknown): unknown => {
    if (typeof value !== 'string') return value;
    try {
        const parsed: unknown = JSON.parse(value);
        return parsed;
    } catch (e) {
        throw new Error('Value must be valid JSON');
    }
};

const requestId = () => `mw_${Date.now().toString(36)}_${Math.random().toString(36)
    .slice(2)}`;

export = {getHost, getState, parseJSON, stringify, requestId, record, players, array, isItem};
