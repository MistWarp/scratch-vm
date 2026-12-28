import ScratchCommon = require('./tw-extension-api-common');
import AsyncLimiter = require('../util/async-limiter');
import createTranslate = require('./tw-l10n');
import staticFetch = require('../util/tw-static-fetch');
import VirtualMachineEvents = require('../virtual-machine-events');

/* eslint-disable require-await */

/**
 * Parse a URL object or return null.
 * @param {string} url
 * @returns {URL|null}
 */
import type SecurityManager = require('./tw-security-manager');
import type {ExtensionMetadata} from './extension-metadata';
interface Extension {
    getInfo (): ExtensionMetadata;
}
type Extensions = Extension[] & {script?: {names: string[]; lineOffset: number}};
type VM = NonNullable<Parameters<typeof createTranslate>[0]> & {
    runtime: {renderer?: unknown};
    securityManager: SecurityManager;
    emit? (event: typeof VirtualMachineEvents.CREATE_UNSANDBOXED_EXTENSION_API, api: API): void;
};
type API = typeof ScratchCommon & {
    vm: VM;
    renderer: unknown;
    extensions: {isMistWarp: true; unsandboxed: true; register (extension: Extension): void};
    translate: ReturnType<typeof createTranslate>;
    canFetch (url: string | URL): Promise<boolean>;
    canOpenWindow (url: string): Promise<boolean>;
    canRedirect (url: string): Promise<boolean>;
    canRecordAudio (): Promise<boolean>;
    canRecordVideo (): Promise<boolean>;
    canReadClipboard (): Promise<boolean>;
    canNotify (): Promise<boolean>;
    canGeolocate (): Promise<boolean>;
    canEmbed (url: string): Promise<boolean>;
    canDownload (url: string, name: string): Promise<boolean>;
    fetch (url: RequestInfo | URL, options?: RequestInit): Promise<Response>;
    download (url: string, file: string): Promise<void>;
    openWindow (url: string, features?: string): Promise<Window | null>;
    redirect (url: string): Promise<void>;
};
declare const global: {
    Scratch?: API;
    ScratchExtensions?: {register (name: string, descriptor: object, extension: Extension): void};
};
interface ScriptError extends Error {
    url?: string;
    type?: 'script-load-error' | 'syntax-error' | 'script-error' | 'registration-error' |
        'registration-timeout' | 'overall-timeout';
    line?: number | null;
    column?: number | null;
    event?: Event | string;
}
const parseURL = (url: string | URL) => {
    try {
        return new URL(url, location.href);
    } catch (e) {
        return null;
    }
};

/**
 * Sets up the global.Scratch API for an unsandboxed extension.
 * @param {VirtualMachine} vm
 * @param {Function} [onRegister] Called synchronously each time the extension registers.
 * @returns {Promise<object[]>} Resolves with a list of extension objects when Scratch.extensions.register is called.
 */
const setupUnsandboxedExtensionAPI = (vm: VM, onRegister?: () => void) => new Promise<Extensions>(resolve => {
    const extensionObjects: Extensions = [];
    const register = (extensionObject: Extension) => {
        if (onRegister) onRegister();
        extensionObjects.push(extensionObject);
        resolve(extensionObjects);
    };

    // Create a new copy of global.Scratch for each extension
    const Scratch: API = Object.assign({}, global.Scratch || {}, ScratchCommon, {
        extensions: {
            isMistWarp: true,
            unsandboxed: true,
            register
        },
        vm: vm,
        renderer: vm.runtime.renderer,

        canFetch: async url => {
            const parsed = parseURL(url);
            if (!parsed) {
                return false;
            }
            // Always allow protocols that don't involve a remote request.
            if (parsed.protocol === 'blob:' || parsed.protocol === 'data:') {
                return true;
            }
            return vm.securityManager.canFetch(parsed.href);
        },

        canOpenWindow: async url => {
            const parsed = parseURL(url);
            if (!parsed) {
                return false;
            }
            // Always reject protocols that would allow code execution.
            // eslint-disable-next-line no-script-url
            if (parsed.protocol === 'javascript:') {
                return false;
            }
            return vm.securityManager.canOpenWindow(parsed.href);
        },

        canRedirect: async url => {
            const parsed = parseURL(url);
            if (!parsed) {
                return false;
            }
            // Always reject protocols that would allow code execution.
            // eslint-disable-next-line no-script-url
            if (parsed.protocol === 'javascript:') {
                return false;
            }
            return vm.securityManager.canRedirect(parsed.href);
        },

        canRecordAudio: async () => vm.securityManager.canRecordAudio(),

        canRecordVideo: async () => vm.securityManager.canRecordVideo(),

        canReadClipboard: async () => vm.securityManager.canReadClipboard(),

        canNotify: async () => vm.securityManager.canNotify(),

        canGeolocate: async () => vm.securityManager.canGeolocate(),

        canEmbed: async url => {
            const parsed = parseURL(url);
            if (!parsed) {
                return false;
            }
            // eslint-disable-next-line no-script-url
            if (parsed.protocol === 'javascript:') {
                return false;
            }
            return vm.securityManager.canEmbed(parsed.href);
        },

        canDownload: async (url, name) => {
            const parsed = parseURL(url);
            if (!parsed) {
                return false;
            }
            // Always reject protocols that would allow code execution.
            // eslint-disable-next-line no-script-url
            if (parsed.protocol === 'javascript:') {
                return false;
            }
            return vm.securityManager.canDownload(url, name);
        },

        fetch: async (url, fetchOptions) => {
            const actualURL = url instanceof Request ? url.url : url;

            const staticFetchResult = typeof url === 'string' ? staticFetch(url) : null;
            if (staticFetchResult) {
                return staticFetchResult;
            }

            if (!await Scratch.canFetch(actualURL)) {
                throw new Error(`Permission to fetch ${actualURL} rejected.`);
            }
            return fetch(url, fetchOptions);
        },

        download: async (url, file) => {
            if (!await Scratch.canDownload(url, file)) {
                throw new Error(`Permission to download ${file} rejected.`);
            }

            // Initiate a download in a browser-compatible way.
            const link = document.createElement('a');
            link.href = url;
            link.download = file;
            document.body.appendChild(link);
            link.click();
            if (typeof link.remove === 'function') {
                link.remove();
            } else if (link.parentNode && typeof link.parentNode.removeChild === 'function') {
                link.parentNode.removeChild(link);
            }
        },

        openWindow: async (url, features) => {
            if (!await Scratch.canOpenWindow(url)) {
                throw new Error(`Permission to open tab ${url} rejected.`);
            }
            // Use noreferrer to prevent new tab from accessing `window.opener`
            const baseFeatures = 'noreferrer';
            features = features ? `${baseFeatures},${features}` : baseFeatures;
            return window.open(url, '_blank', features);
        },

        redirect: async url => {
            if (!await Scratch.canRedirect(url)) {
                throw new Error(`Permission to redirect to ${url} rejected.`);
            }
            location.href = url;
        },

        translate: createTranslate(vm)
    } satisfies Omit<API, keyof typeof ScratchCommon>);

    // Allow VM users to extend the API surface for unsandboxed extensions.
    // This is used by tests and by embedding environments.
    if (vm && typeof vm.emit === 'function') {
        vm.emit(VirtualMachineEvents.CREATE_UNSANDBOXED_EXTENSION_API, Scratch);
    }

    // ScratchX compatibility layer: many old unsandboxed extensions expect a
    // global `ScratchExtensions.register(...)` function.
    // Keep this alias in sync with the simplified ScratchX layer used elsewhere.
    global.ScratchExtensions = {
        register: (name, descriptor, extensionObject) => {
            void name;
            void descriptor;
            Scratch.extensions.register(extensionObject);
        }
    };

    // Assign the Scratch object to global so extensions can access it
    global.Scratch = Scratch;
});

/**
 * Disable the existing global.Scratch unsandboxed extension APIs.
 * This helps debug poorly designed extensions.
 */
const teardownUnsandboxedExtensionAPI = () => {
    // Check if global.Scratch exists before trying to access it
    if (global.Scratch && global.Scratch.extensions) {
        global.Scratch.extensions.register = () => {
            throw new Error('Too late to register new extensions.');
        };
    }

    // Remove ScratchX alias between loads to keep global state clean.
    delete global.ScratchExtensions;
};

const REDECLARATION = /already been declared|redeclaration of|declare .* twice|cannot redeclare|duplicate declaration/i;

let scriptCounter = 0;

const percentDecodeToBytes = (text: string) => {
    const encoder = new TextEncoder();
    const bytes: number[] = [];
    let i = 0;
    while (i < text.length) {
        if (text[i] === '%' && /^[0-9a-f]{2}$/i.test(text.slice(i + 1, i + 3))) {
            bytes.push(parseInt(text.slice(i + 1, i + 3), 16));
            i += 3;
        } else {
            const next = text.indexOf('%', i + 1);
            const end = next === -1 ? text.length : next;
            for (const byte of encoder.encode(text.slice(i, end))) bytes.push(byte);
            i = end;
        }
    }
    return Uint8Array.from(bytes);
};

const decodeDataURL = (url: string) => {
    const comma = url.indexOf(',');
    const header = url.slice(5, comma);
    const body = url.slice(comma + 1);
    if (/;base64$/i.test(header)) {
        let encoded = body;
        if (body.includes('%')) {
            encoded = '';
            for (const byte of percentDecodeToBytes(body)) encoded += String.fromCharCode(byte);
        }
        const binary = atob(encoded.replace(/[\t\n\f\r ]/g, ''));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new TextDecoder().decode(bytes);
    }
    try {
        return decodeURIComponent(body);
    } catch (e) {
        return new TextDecoder().decode(percentDecodeToBytes(body));
    }
};

const canUseBlobs = () => (
    typeof Blob === 'function' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
);

const getErrorWindow = () => (
    typeof window !== 'undefined' && window && typeof window.addEventListener === 'function' ? window : null
);

const runExtensionScript = (src: string, names: string[], lineOffset: number,
    extensionURL: string, vm: VM) => new Promise<Extensions>((resolve, reject) => {
    let isResolved = false;
    let registrationTimeout: ReturnType<typeof setTimeout> | undefined;
    let overallTimeout: ReturnType<typeof setTimeout> | undefined;
    const errorWindow = getErrorWindow();

    let registered = false;
    const settle = <T>(fn: (value: T) => void, arg: T) => {
        if (isResolved) return;
        isResolved = true;
        clearTimeout(registrationTimeout);
        clearTimeout(overallTimeout);
        if (errorWindow) errorWindow.removeEventListener('error', onWindowError);
        fn(arg);
    };

    const onWindowError = (event: ErrorEvent) => {
        if (!event || !names.includes(event.filename)) return;
        const cause: unknown = event.error;
        if (registered) {
            console.error(`Extension ${extensionURL} threw after registering:`, cause || event.message);
            return;
        }
        const error: ScriptError = cause instanceof Error ? cause : new Error(event.message);
        const isSyntax = error.name === 'SyntaxError' || /SyntaxError/.test(event.message || '');
        error.url = extensionURL;
        error.type = isSyntax ? 'syntax-error' : 'script-error';
        error.line = event.lineno ? Math.max(1, event.lineno - lineOffset) : null;
        error.column = event.colno || null;
        settle(reject, error);
    };

    if (errorWindow) errorWindow.addEventListener('error', onWindowError);

    setupUnsandboxedExtensionAPI(vm, () => {
        registered = true;
    })
        .then(extensionObjects => settle(resolve, extensionObjects))
        .catch((cause: unknown) => {
            const error: ScriptError = cause instanceof Error ? cause : new Error(String(cause));
            error.url = extensionURL;
            error.type = 'registration-error';
            settle(reject, error);
        });

    const script = document.createElement('script');
    // This extension host serves Access-Control-Allow-Origin: *. Request CORS
    // so exceptions retain their message and stack instead of "Script error.".
    // Other extension hosts may only support classic, non-CORS script loading.
    const parsed = parseURL(src);
    if (parsed && parsed.origin === 'https://extensions.mistium.com') {
        script.crossOrigin = 'anonymous';
    }

    script.onerror = event => {
        const error: ScriptError = new Error(`Failed to load extension script from ${extensionURL}`);
        error.url = extensionURL;
        error.event = event;
        error.type = 'script-load-error';
        console.error(`Error loading unsandboxed script ${extensionURL}:`, error);
        settle(reject, error);
    };

    // Only start the registration deadline once the script has actually executed. A well-behaved
    // extension calls register() synchronously as it runs, so it has already resolved by now; this
    // grace period only catches scripts that ran but never registered. Arming it before the script
    // executes (e.g. during a slow download) would release the load queue while this script is
    // still pending, letting the next extension's global.Scratch capture this one's late
    // register() call. See tw-unsandboxed-extension-runner registration serialization.
    script.onload = () => {
        if (isResolved) return;
        registrationTimeout = setTimeout(() => {
            const error: ScriptError = new Error(`Extension did not register within timeout period`);
            error.url = extensionURL;
            error.type = 'registration-timeout';
            console.error(`Extension registration timeout for ${extensionURL}:`, error);
            settle(reject, error);
        }, 10000); // 10 second registration deadline, measured from script execution
    };

    // Catch scripts that never load or execute at all.
    overallTimeout = setTimeout(() => {
        const error: ScriptError = new Error(`Overall timeout loading extension script from ${extensionURL}`);
        error.url = extensionURL;
        error.type = 'overall-timeout';
        console.error(`Overall timeout loading unsandboxed script ${extensionURL}`);
        settle(reject, error);
    }, 30000); // 30 second overall timeout

    script.src = src;
    document.body.appendChild(script);
})
    .then(objects => {
        teardownUnsandboxedExtensionAPI();
        return objects;
    })
    .catch((error: unknown) => {
        teardownUnsandboxedExtensionAPI();
        throw error;
    });

const runExtensionSource = (source: string, wrap: boolean, extensionURL: string, vm: VM) => {
    const name = `mistwarp-extension:///${++scriptCounter}.js`;
    let body = source;
    if (wrap) {
        if (body.startsWith('#!')) body = `//${body.slice(2)}`;
        body = `(function () {\n${body}\n}).call(globalThis);`;
    }
    const lineOffset = wrap ? 1 : 0;
    const blobURL = URL.createObjectURL(new Blob([`${body}\n//# sourceURL=${name}`], {type: 'text/javascript'}));
    const names = [blobURL, name];
    return runExtensionScript(blobURL, names, lineOffset, extensionURL, vm)
        .then(objects => {
            objects.script = {names, lineOffset};
            return objects;
        })
        .finally(() => URL.revokeObjectURL(blobURL));
};

/**
 * Load an unsandboxed extension from an arbitrary URL. This is dangerous.
 * @param {string} extensionURL
 * @param {Virtualmachine} vm
 * @param {string} [source] The extension's source text, if already known.
 * @returns {Promise<object[]>} Resolves with a list of extension objects if the extension was loaded successfully.
 */
const loadUnsandboxedExtension = async (extensionURL: string, vm: VM, source?: string) => {
    if (typeof source !== 'string' && extensionURL.startsWith('data:')) {
        source = decodeDataURL(extensionURL);
    }
    if (typeof source !== 'string' || !canUseBlobs()) {
        const objects = await runExtensionScript(extensionURL, [extensionURL], 0, extensionURL, vm);
        objects.script = {names: [extensionURL], lineOffset: 0};
        return objects;
    }
    try {
        return await runExtensionSource(source, false, extensionURL, vm);
    } catch (error) {
        if (error instanceof Error && 'type' in error && error.type === 'syntax-error' && REDECLARATION.test(error.message)) {
            return runExtensionSource(source, true, extensionURL, vm);
        }
        throw error;
    }
};

const prefetchExtensionScript = (extensionURL: string) => {
    if (typeof document === 'undefined') {
        return;
    }
    const parsed = parseURL(extensionURL);
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
        return;
    }
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'script';
    if (parsed.origin === 'https://extensions.mistium.com') link.crossOrigin = 'anonymous';
    link.href = extensionURL;
    link.onload = () => link.remove();
    link.onerror = () => link.remove();
    document.head.appendChild(link);
};

// Because loading unsandboxed extensions requires messing with global state (global.Scratch),
// only let one extension register at a time. The script download is started up front (in
// parallel across extensions) so only the registration step is serialized.
const limiter = new AsyncLimiter(loadUnsandboxedExtension, 1);
const load = (extensionURL: string, vm: VM, source?: string) => {
    if (typeof source !== 'string') prefetchExtensionScript(extensionURL);
    return limiter.do(extensionURL, vm, source);
};

export = {
    setupUnsandboxedExtensionAPI,
    decodeDataURL,
    load
};
