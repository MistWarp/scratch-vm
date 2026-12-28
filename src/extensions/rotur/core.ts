import ArgumentType = require('../../extension-support/argument-type');
import BlockType = require('../../extension-support/block-type');

import type {Rotur as Client} from 'rotur-sdk';
declare function require (name: 'rotur-sdk'): typeof import('rotur-sdk');

type Args = Record<string, string | number>;
type Argument = {type: typeof ArgumentType[keyof typeof ArgumentType]; defaultValue: string | number; menu?: string};
type BlockKind = typeof BlockType[keyof typeof BlockType];
type Spec = {
    opcode: string;
    text: string;
    blockType?: BlockKind;
    args?: Record<string, Argument | string | number>;
    hidden?: boolean;
    isEdgeActivated?: boolean;
    scope?: string;
    sensitive?: boolean;
    confirm?: string | ((args: Args) => string);
    map?: (args: Args) => unknown[];
    result?: (value: unknown, args: Args) => unknown;
} & (
    {local: 'loggedIn' | 'username' | 'id' | 'permissions' | 'allows' | 'request'} |
    {storage: 'get' | 'set' | 'delete' | 'keys' | 'has'} |
    {activity: 'set' | 'clear'} |
    {removed: string | number | boolean} |
    {method: string}
);
type Entry = Spec | '---' | {label: string};
type Config = {name: string; color1: string; color2: string; color3: string; menus?: Record<string, string[]>};
type Block = {opcode: string; blockType: BlockKind; text: string; arguments: Record<string, Argument>;
    isEdgeActivated?: boolean; hideFromPalette?: boolean};
interface Project {
    targets?: {blocks?: {_blocks?: Record<string, {opcode: string}>}}[];
    _roturScopesCache?: string[] | null;
    _roturScopesInvalidator?: boolean;
    on? (event: 'PROJECT_CHANGED', handler: () => void): void;
}
interface User {loggedIn: boolean; username?: string; id?: string | number}
interface Consent {name: string; authenticatedOnly?: boolean}
interface CallOptions {sensitive?: boolean; label?: string; confirmation?: string | null}
interface Host {
    whenReady? (): Promise<void>;
    getUser (): User;
    projectId? (): string;
    projectName? (): string;
    projectImage? (): string;
    ensureConsent (scopes: string[], meta: Consent): Promise<boolean> | boolean;
    call (method: string, args: unknown[], opts?: CallOptions): Promise<unknown>;
}
interface Runtime extends Project {
    projectName?: string;
    roturHost?: Host;
    _roturHostResolved?: Host;
}
type BridgeRequest = {kind: 'consent'; scopes: string[]; meta: Consent} |
    {kind: 'call'; method: string; args: unknown[]; opts?: CallOptions};
type Pending = {resolve (result: unknown): void; reject (error: Error): void};
type Rules = {secrets: string[]; account: boolean; fields: Set<string> | null};
type Tokens = (string | null)[];
type StoredToken = {token: string | null; system: string; scopes: string[]};
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isUser = (value: unknown): value is User => isRecord(value) && typeof value.loggedIn === 'boolean' &&
    (typeof value.username === 'undefined' || typeof value.username === 'string') &&
    (typeof value.id === 'undefined' || typeof value.id === 'string' || typeof value.id === 'number');
const isMethod = (value: unknown): value is (...args: unknown[]) => unknown => typeof value === 'function';

const scopeByOpcode = new Map<string, string>();

// The SDK methods the built-in Rotur blocks call, filled in from their specs
// by defineExtension. The fallback host only dispatches these, so code that
// reaches the host through the runtime cannot walk to private SDK internals
// such as the token. Confirmed methods ask before every call.
const projectMethods = new Set([
    'me.abilities',
    'storage.get', 'storage.set', 'storage.delete',
    'socket.addActivity', 'socket.removeActivity', 'socket.setStatus'
]);
const confirmedMethods = new Map<string, Spec>();
const projectScopes = new Set<string>();

const registerSpec = (spec: Spec) => {
    if (spec.scope) {
        projectScopes.add(spec.scope);
    }
    if ('method' in spec && spec.method) {
        projectMethods.add(spec.method);
        if (spec.sensitive) {
            confirmedMethods.set(spec.method, spec);
        }
    }
};

const confirmLabel = (method: string) => {
    const spec = confirmedMethods.get(method);
    return typeof spec?.confirm === 'string' ? spec.confirm : method;
};

const registerScope = (fullOpcode: string, scope?: string) => {
    if (scope) {
        scopeByOpcode.set(fullOpcode, scope);
    }
};

const argFor = (value: string | number | Argument | undefined): Argument => {
    if (value && typeof value === 'object') {
        return value;
    }
    return {type: ArgumentType.STRING, defaultValue: typeof value === 'undefined' ? '' : value};
};

const buildBlocks = (extensionId: string, specs: Entry[]) => specs.map((spec): Block | '---' |
    {blockType: typeof BlockType.LABEL; text: string} => {
    if (spec === '---') {
        return '---';
    }
    if ('label' in spec) {
        return {blockType: BlockType.LABEL, text: spec.label};
    }
    registerScope(`${extensionId}_${spec.opcode}`, spec.scope);
    registerSpec(spec);
    const block: Block = {
        opcode: spec.opcode,
        blockType: spec.blockType || BlockType.REPORTER,
        text: spec.text,
        arguments: Object.fromEntries(
            Object.entries<string | number | Argument>(spec.args || {}).map(([name, value]) => [name, argFor(value)])
        )
    };
    if (spec.isEdgeActivated) {
        block.isEdgeActivated = true;
    }
    if (spec.hidden || Object.prototype.hasOwnProperty.call(spec, 'removed')) {
        block.hideFromPalette = true;
    }
    return block;
});

const scopesUsedByProject = (runtime?: Project | null): string[] => {
    if (!runtime || !runtime.targets) {
        return [];
    }
    if (runtime._roturScopesCache) {
        return runtime._roturScopesCache;
    }
    if (!runtime._roturScopesInvalidator && typeof runtime.on === 'function') {
        runtime._roturScopesInvalidator = true;
        runtime.on('PROJECT_CHANGED', () => {
            runtime._roturScopesCache = null;
        });
    }
    const scopes = new Set<string>();
    for (const target of runtime.targets) {
        const container = target.blocks && target.blocks._blocks;
        if (!container) {
            continue;
        }
        for (const id of Object.keys(container)) {
            const scope = scopeByOpcode.get(container[id].opcode);
            if (scope) {
                scopes.add(scope);
            }
        }
    }
    const result = [...scopes];
    if (runtime._roturScopesInvalidator) {
        runtime._roturScopesCache = result;
    }
    return result;
};

const SDK_TOKEN_KEY = 'mw:rotur-sdk-token';

const sameScopes = (a: unknown, b: string[]) => isList(a) && a.length === b.length &&
    [...a].sort().join(',') === [...b].sort().join(',');

const readStoredToken = () => {
    try {
        const stored: unknown = JSON.parse(localStorage.getItem(SDK_TOKEN_KEY) || 'null');
        return isRecord(stored) && typeof stored.token === 'string' ? stored : null;
    } catch (_) {
        return null;
    }
};

const writeStoredToken = (value: StoredToken | null) => {
    try {
        if (value) {
            localStorage.setItem(SDK_TOKEN_KEY, JSON.stringify(value));
        } else {
            localStorage.removeItem(SDK_TOKEN_KEY);
        }
    } catch (_) {
        // eslint-disable-next-line no-empty
    }
};

const SECRET_FIELDS = new Set(['key', 'token', 'access_token', 'refresh_token', 'accesstoken', 'refreshtoken',
    'password', 'validator', 'code', 'webhook']);
const SENSITIVE_FIELD = new RegExp([
    'token', 'secret', 'passw', 'email', 'reset', 'verif', 'login', 'hmac', 'stripe', 'billing', 'session',
    'webhook', 'recovery', 'totp', 'phone', 'birth', '^dob$', '(^|[._])(ip|ips|last_ip)$'
].join('|'), 'i');
const PROJECT_SYSTEM_FIELDS = new Set([
    'sys.id', 'sys.index', 'sys.badges', 'sys.banner', 'sys.banner_unlocked', 'sys.banner_updated_at',
    'sys.overlay', 'sys.social_links', 'sys.group', 'sys.status', 'sys.subscription', 'sys.moderator',
    'sys.admin', 'sys.banned', 'sys.account_type', 'sys.tos_accepted', 'sys.email_verified',
    'sys.terms_updated', 'sys.policy_updated', 'sys.friends', 'sys.requests', 'sys.blocked', 'sys.currency',
    'sys.sable_credits', 'sys.items'
]);
const ALLOWED_FIELDS = new Set(['next_billing', 'token_type', 'sys.email_verified', 'discord_verified']);
const HIDDEN_PROFILE_FIELDS = new Set(['email', 'sexuality', 'identity', 'nationality', 'birthday', 'age',
    'relationship_status', 'timezone', 'language', 'favorite_website']);
const METHOD_SECRET_FIELDS: Record<string, Set<string>> = {
    'gifts.mine': new Set(['code']),
    'gifts.get': new Set(['code']),
    'keys.get': new Set(['webhook']),
    'keys.mine': new Set(['webhook']),
    'items.get': new Set(['private_data']),
    'items.list': new Set(['private_data']),
    'items.selling': new Set(['private_data'])
};

const subscriptionSummary = (value: unknown) => (isRecord(value) && !isList(value) ? {
    active: value.active,
    tier: value.tier,
    next_billing: value.next_billing
} : value);

const tokenVariants = (tokens: Tokens) => {
    const variants = new Set<string>();
    for (const token of tokens) {
        if (typeof token !== 'string' || token.length < 8) continue;
        variants.add(token);
        variants.add(encodeURIComponent(token));
    }
    return [...variants];
};

const scrubString = (value: string, secrets: string[]) => (secrets.some(secret => value.includes(secret)) ? null : value);

const withoutSecrets = (value: unknown, rules: Rules, ancestors = new Set<object>(), depth = 0): unknown => {
    if (typeof value === 'string') return scrubString(value, rules.secrets);
    if (!isRecord(value)) return value;
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Date) return value;
    if (ancestors.has(value)) return null;
    ancestors.add(value);
    let clean: unknown[] | Record<string, unknown>;
    if (isList(value)) {
        clean = value.map(item => withoutSecrets(item, rules, ancestors, depth + 1));
    } else {
        clean = {};
        for (const [field, item] of Object.entries(value)) {
            const lower = field.toLowerCase();
            if (scrubString(field, rules.secrets) === null) continue;
            if (rules.fields && rules.fields.has(lower)) continue;
            if (rules.account && !ALLOWED_FIELDS.has(lower) &&
                (SECRET_FIELDS.has(lower) || SENSITIVE_FIELD.test(lower))) continue;
            if (rules.account && depth === 0 && (HIDDEN_PROFILE_FIELDS.has(lower) ||
                (lower.startsWith('sys.') && !PROJECT_SYSTEM_FIELDS.has(lower)))) continue;
            const summarise = rules.account && depth === 0 && lower === 'sys.subscription';
            const kept = summarise ? subscriptionSummary(item) : item;
            Object.defineProperty(clean, field, {
                value: withoutSecrets(kept, rules, ancestors, depth + 1),
                enumerable: true,
                writable: true,
                configurable: true
            });
        }
    }
    ancestors.delete(value);
    return clean;
};

const projectSafeResult = (method: string, result: unknown, tokens: Tokens) => withoutSecrets(result, {
    secrets: tokenVariants(tokens),
    account: method.startsWith('me.') || method.startsWith('profiles.'),
    fields: METHOD_SECRET_FIELDS[method] || null
});

const projectSafeError = (error: unknown, tokens: Tokens) => {
    const message = String((isRecord(error) && error.message) || error || 'The Rotur request failed');
    const safe: Error & {status?: number} = new Error(scrubString(message, tokenVariants(tokens)) === null ?
        'The Rotur request failed' : message.slice(0, 300));
    if (isRecord(error) && typeof error.status === 'number') safe.status = error.status;
    return safe;
};

const createSdkHost = (runtime: Runtime): Required<Host> => {
    let clientPromise: Promise<Client> | null = null;
    let extraScopes: string[] = [];
    let cachedUser: User = {loggedIn: false};
    const wantedScopes = () => [...new Set(extraScopes)];
    const projectLabel = () => String(
        (runtime && runtime.projectName) ||
        (typeof document !== 'undefined' && document.title) || ''
    ).trim();
    const systemName = () => (projectLabel() ? `MistWarp: ${projectLabel().slice(0, 64)}` : 'MistWarp');
    const getClient = () => {
        if (!clientPromise) {
            clientPromise = (async () => {
                // eslint-disable-next-line global-require
                const {Rotur} = require('rotur-sdk');
                const scopes = wantedScopes();
                const system = systemName();
                const stored = readStoredToken();
                let rotur: Client | null = null;
                if (stored && typeof stored.token === 'string' && stored.system === system && sameScopes(stored.scopes, scopes)) {
                    const candidate = new Rotur({token: stored.token});
                    const abilities = await candidate.me.abilities().catch(() => null);
                    if (abilities && !('error' in abilities && abilities.error)) {
                        rotur = candidate;
                    } else {
                        writeStoredToken(null);
                        await Promise.resolve()
                            .then(() => candidate.signOut())
                            .catch(() => null);
                    }
                }
                if (!rotur) {
                    rotur = new Rotur();
                    await rotur.login({
                        system,
                        mode: 'popup',
                        timeout: 120000,
                        requires: scopes
                    });
                    writeStoredToken({token: rotur.token, scopes, system});
                }
                const me = await rotur.me.get().catch(() => null);
                cachedUser = {
                    loggedIn: true,
                    username: (me && me.username) || rotur.socket.username || '',
                    id: (me && me.id) || rotur.socket.userId || ''
                };
                return rotur;
            })();
        }
        return clientPromise;
    };
    const checkMethod = (method: string) => {
        if (typeof method !== 'string' || !projectMethods.has(method)) {
            throw new Error(`Projects cannot call Rotur method: ${String(method).slice(0, 80)}`);
        }
    };
    const resolveMethod = (rotur: Client, method: string) => {
        checkMethod(method);
        const [namespace, name] = method.split('.');
        const ctx: unknown = isRecord(rotur) ? rotur[namespace] : undefined;
        return {fn: isRecord(ctx) ? ctx[name] : undefined, ctx};
    };
    const resolveProjectId = () => {
        try {
            const params = new URLSearchParams(location.search);
            const queryId = params.get('platform_project') || params.get('project');
            if (queryId) return queryId;
            if (typeof window === 'undefined' || !('__MW_PROJECT_ID__' in window)) return '';
            const id = window.__MW_PROJECT_ID__;
            return id && (typeof id === 'string' || typeof id === 'number') ? String(id) : '';
        } catch (_) {
            return '';
        }
    };
    return {
        whenReady () {
            return Promise.resolve();
        },
        getUser () {
            return cachedUser;
        },
        projectId () {
            return resolveProjectId();
        },
        projectName () {
            return projectLabel();
        },
        projectImage () {
            return '';
        },
        async ensureConsent (scopes) {
            if (!isList(scopes) || !scopes.every(scope => projectScopes.has(scope))) {
                throw new Error('Projects cannot ask for that Rotur permission');
            }
            const known = wantedScopes();
            const missing = (scopes || []).filter(scope => !known.includes(scope));
            if (missing.length) {
                extraScopes = [...extraScopes, ...missing];
                clientPromise = null;
            }
            await getClient();
            return true;
        },
        async call (method, args) {
            checkMethod(method);
            const list = isList(args) ? args : [];
            const rotur = await getClient();
            const {fn, ctx} = resolveMethod(rotur, method);
            if (!isMethod(fn)) {
                throw new Error(`Unknown Rotur method: ${method}`);
            }
            if (confirmedMethods.has(method) &&
                !(typeof window !== 'undefined' && typeof window.confirm === 'function' &&
                    // eslint-disable-next-line no-alert
                    window.confirm(`Allow ${projectLabel() || 'this project'} to ${confirmLabel(method)}?`))) {
                throw new Error('You cancelled this Rotur action');
            }
            const tokenBefore = rotur.token;
            let result: unknown;
            try {
                result = await fn.apply(ctx, list);
            } catch (error) {
                throw projectSafeError(error, [tokenBefore, rotur.token]);
            }
            return projectSafeResult(method, result, [tokenBefore, rotur.token]);
        }
    };
};

const createParentBridgeHost = (runtime: Runtime): Required<Host> => {
    let nextId = 1;
    let fallback: Required<Host> | null = null;
    const useFallback = () => {
        if (!fallback) {
            fallback = createSdkHost(runtime);
        }
        return fallback;
    };
    const pending = new Map<number, Pending>();
    let cachedUser: User = {loggedIn: false};
    let cachedProjectId = '';
    let cachedProjectName = '';
    let cachedProjectImage = '';
    let markReady: (() => void) | null = null;
    let parentAlive = false;
    const ready = new Promise<void>(resolve => {
        markReady = resolve;
    });
    const settleReady = () => {
        if (markReady) {
            markReady();
            markReady = null;
        }
    };
    const post = (payload: {kind: 'hello'} | (BridgeRequest & {id: number})) => window.parent.postMessage({type: 'mw:rotur', ...payload}, '*');
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
        if (event.source !== window.parent) {
            return;
        }
        const data: unknown = event.data;
        if (!isRecord(data)) {
            return;
        }
        if (data.type === 'mw:rotur-user') {
            parentAlive = true;
            settleReady();
            cachedUser = isUser(data.user) ? data.user : {loggedIn: false};
            if (typeof data.projectId === 'string') {
                cachedProjectId = data.projectId;
            }
            if (typeof data.projectName === 'string') {
                cachedProjectName = data.projectName;
            }
            if (typeof data.projectImage === 'string') {
                cachedProjectImage = data.projectImage;
            }
            return;
        }
        if (data.type !== 'mw:rotur-result' || typeof data.id !== 'number') {
            return;
        }
        const entry = pending.get(data.id);
        if (!entry) {
            return;
        }
        pending.delete(data.id);
        if (data.ok) {
            entry.resolve(data.result);
        } else {
            entry.reject(new Error(String(data.error || 'Rotur request failed')));
        }
    });
    post({kind: 'hello'});
    setTimeout(settleReady, 2000);
    const request = (payload: BridgeRequest) => new Promise<unknown>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, {resolve, reject});
        post({id, ...payload});
    });
    return {
        async whenReady () {
            await ready;
            if (!parentAlive) {
                await useFallback().whenReady();
            }
        },
        getUser () {
            return parentAlive ? cachedUser : useFallback().getUser();
        },
        projectId () {
            return parentAlive ? cachedProjectId : useFallback().projectId();
        },
        projectName () {
            return parentAlive ? cachedProjectName : useFallback().projectName();
        },
        projectImage () {
            return parentAlive ? cachedProjectImage : useFallback().projectImage();
        },
        async ensureConsent (scopes, meta) {
            await ready;
            if (!parentAlive) {
                return useFallback().ensureConsent(scopes, meta);
            }
            return Boolean(await request({kind: 'consent', scopes, meta}));
        },
        async call (method, args, opts) {
            await ready;
            if (!parentAlive) {
                return useFallback().call(method, args, opts);
            }
            return request({kind: 'call', method, args, opts});
        }
    };
};

const consentInflight = new WeakMap<Host, Map<string, Promise<boolean>>>();
const requestConsent = (host: Host, scopes: string[], meta: Consent) => {
    const key = JSON.stringify([...scopes].sort());
    let byScopes = consentInflight.get(host);
    if (!byScopes) {
        byScopes = new Map<string, Promise<boolean>>();
        consentInflight.set(host, byScopes);
    }
    const existing = byScopes.get(key);
    if (existing) {
        return existing;
    }
    const promise = Promise.resolve().then(() => host.ensureConsent(scopes, meta));
    byScopes.set(key, promise);
    const clear = () => byScopes.delete(key);
    promise.then(clear, clear);
    return promise;
};

const getHost = (runtime: Runtime) => {
    if (runtime._roturHostResolved) {
        return runtime._roturHostResolved;
    }
    let host: Host;
    if (runtime.roturHost) {
        host = runtime.roturHost;
    } else if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        host = createParentBridgeHost(runtime);
    } else {
        host = createSdkHost(runtime);
    }
    runtime._roturHostResolved = host;
    return host;
};

const SECRET_KEY = /^(password|token|auth|validator)$/i;
const scrub = (value: unknown): unknown => {
    if (typeof value === 'string') {
        return /^rotur_/.test(value) ? '[redacted]' : value;
    }
    if (isList(value)) {
        return value.map(scrub);
    }
    if (isRecord(value)) {
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(value)) {
            if (SECRET_KEY.test(key)) {
                continue;
            }
            out[key] = scrub(value[key]);
        }
        return out;
    }
    return value;
};

const run = async (extension: {runtime: Runtime}, spec: Spec, args: Args): Promise<unknown> => {
    // A removed block answers its fixed value without reaching Rotur.
    if ('removed' in spec) {
        return spec.removed;
    }
    const runtime = extension.runtime;
    const host = getHost(runtime);

    const local = 'local' in spec ? spec.local : undefined;
    if ((local === 'loggedIn' || local === 'username' || local === 'id') &&
        typeof host.whenReady === 'function') {
        await host.whenReady();
    }

    if (local === 'loggedIn') {
        return Boolean(host.getUser().loggedIn);
    }
    if (local === 'username') {
        return host.getUser().username || '';
    }
    if (local === 'id') {
        return host.getUser().id || '';
    }
    if (local === 'permissions' || local === 'allows') {
        const abilities = await host.call('me.abilities', []);
        const granted = isRecord(abilities) && abilities.token_type === 'main' ?
            ['full'] :
            (isRecord(abilities) && isList(abilities.permissions) ? abilities.permissions : []);
        if (local === 'permissions') {
            return JSON.stringify(granted);
        }
        return granted.includes('full') || granted.includes(args.SCOPE);
    }
    if (local === 'request') {
        const requested = String(args.SCOPES || '').split(/[\s,]+/)
            .filter(Boolean);
        return Boolean(await requestConsent(host, requested, {name: runtime.projectName || ''}));
    }

    const scopes = spec.scope ? [spec.scope] : [];
    const authenticatedOnly = scopes.length > 0 && !spec.sensitive && scopes.every(scope => scope.endsWith(':view'));
    const allowed = await requestConsent(host, scopes, {
        name: runtime.projectName || '',
        authenticatedOnly: authenticatedOnly || Boolean(spec.sensitive)
    });
    if (!allowed) {
        throw new Error('Rotur access was not granted for this project');
    }

    if ('storage' in spec) {
        const pid = (host.projectId && host.projectId()) || 'mistwarp';
        if (spec.storage === 'set') {
            await host.call('storage.set', [pid, args.KEY, args.VALUE], {});
            return '';
        }
        if (spec.storage === 'delete') {
            await host.call('storage.delete', [pid, args.KEY], {});
            return '';
        }
        const bag = await host.call('storage.get', [pid], {});
        const data = isRecord(bag) && isRecord(bag.data) ? bag.data : {};
        if (spec.storage === 'has') {
            return Object.prototype.hasOwnProperty.call(data, args.KEY);
        }
        if (spec.storage === 'keys') {
            return JSON.stringify(Object.keys(data));
        }
        const value = data[args.KEY];
        return scrub(typeof value === 'undefined' ? '' :
            (typeof value === 'object' ? JSON.stringify(value) : value));
    }

    if ('activity' in spec) {
        const pid = (host.projectId && host.projectId()) || '';
        const activityId = pid || 'mistwarp-project';
        if (spec.activity === 'clear') {
            await host.call('socket.removeActivity', [activityId], {});
            return '';
        }
        const projectUrl = pid ?
            `https://mistwarp.org/project/${encodeURIComponent(pid)}` :
            'https://mistwarp.org';
        const name = (host.projectName && host.projectName()) ||
            runtime.projectName || 'a MistWarp project';
        const verb = String(args.VERB || 'Playing').trim() || 'Playing';
        const image = args.IMAGE || (host.projectImage && host.projectImage()) || '';
        const activity: {id: string; title: string; status: string; url: string; application: {name: string; url: string};
            start_time: number; image?: string | number} = {
            id: activityId,
            title: `${verb} on MistWarp`,
            status: args.DETAILS ? `${name} · ${args.DETAILS}` : name,
            url: projectUrl,
            application: {name: 'MistWarp', url: projectUrl},
            start_time: Date.now()
        };
        if (image) {
            activity.image = image;
        }
        await host.call('socket.addActivity', [activity], {});
        return '';
    }

    if (!('method' in spec)) throw new Error('Missing Rotur method');
    const mapped = spec.map ? spec.map(args) : Object.values(args);
    const result = await host.call(spec.method, mapped, {
        sensitive: Boolean(spec.sensitive),
        label: typeof spec.confirm === 'string' ? spec.confirm : spec.method,
        confirmation: typeof spec.confirm === 'function' ? spec.confirm(args) : null
    });
    if (isRecord(result) && result.error) {
        throw new Error(String(result.error));
    }
    const safe = scrub(spec.result ? spec.result(result, args) : result);
    if (typeof safe === 'undefined' || safe === null) {
        return '';
    }
    if (typeof safe === 'object') {
        return JSON.stringify(safe);
    }
    return safe;
};

type Base = {
    runtime: Runtime;
    getInfo (): Config & {id: string; blocks: ReturnType<typeof buildBlocks>};
};
type Extension<Entries extends Entry[]> = Base & {
    [S in Extract<Entries[number], Spec> as S['opcode']]:
        (args: S extends {args: infer A} ? Record<keyof A, string | number> : Args) => Promise<unknown>;
};
function defineExtension<const Entries extends Entry[]> (extensionId: string, config: Config, specs: Entries):
    new (runtime: Runtime) => Extension<Entries>;
function defineExtension (extensionId: string, config: Config, specs: Entry[]): new (runtime: Runtime) => Base {
    class RoturExtension {
        runtime: Runtime;
        [opcode: string]: Runtime | Base['getInfo'] | ((args: Args) => Promise<unknown>);
        constructor (runtime: Runtime) {
            this.runtime = runtime;
            for (const spec of specs) {
                if (spec === '---' || !('opcode' in spec) || !spec.opcode) {
                    continue;
                }
                this[spec.opcode] = (args: Args) => run(this, spec, args);
            }
        }
        getInfo () {
            return {
                id: extensionId,
                name: config.name,
                color1: config.color1,
                color2: config.color2,
                color3: config.color3,
                blocks: buildBlocks(extensionId, specs),
                menus: config.menus || {}
            };
        }
    }
    return RoturExtension;
}

export = {
    defineExtension,
    scopesUsedByProject,
    scopeByOpcode,
    BlockType,
    ArgumentType
};
