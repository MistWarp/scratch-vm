const isArray: (value: unknown) => value is unknown[] = Array.isArray;
const isAllocation = (value: unknown): value is [number, string] =>
    isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'string';

interface StartupError extends Error {
    line?: number | null;
    column?: number | null;
}
interface ScratchApi {
    extensions?: {
        isMistWarp: boolean;
        register (extension: object): Promise<unknown>;
    };
}
declare const global: {Scratch: ScratchApi; ScratchExtensions: unknown};
declare function require (name: './tw-scratchx-compatibility-layer'): (api: ScratchApi) => object;
declare function importScripts (url: string): void;

/* eslint-env worker */

import ScratchCommon = require('./tw-extension-api-common');
const createScratchX = require('./tw-scratchx-compatibility-layer');
import dispatch = require('../dispatch/worker-dispatch');
import log = require('../util/log');
import workerContext = require('./tw-extension-worker-context');
const {isWorker} = workerContext;
import createTranslate = require('./tw-l10n');
import capture = require('./tw-console-capture');
const {CONSOLE_LEVELS, formatConsoleArgs, locateInStack} = capture;
import loadScriptElement = require('./tw-load-script-element');

const translate = createTranslate(null);

let scriptCounter = 0;
let scriptNames: string[] = [];

const alertsWhileLoading: string[] = [];

const REGISTER_AFTER_ALERT_MS = 1000;

// An alert while loading usually says why the extension won't register, and the editor reports it as the
// load error. It is held back so that people don't see it twice, and shown if the extension does load.
let holdingAlerts = true;

const holdAlertsWhileLoading = () => {
    if (isWorker || typeof self.alert !== 'function') return;
    const showAlert = self.alert;
    self.alert = function (...args: [message?: unknown]) {
        if (!holdingAlerts) return showAlert.apply(self, args);
        alertsWhileLoading.push(args.length ? String(args[0]) : '');
    };
};

const stopHoldingAlerts = (loaded: boolean) => {
    holdingAlerts = false;
    const held = alertsWhileLoading.splice(0);
    if (loaded) held.forEach(message => self.alert(message));
};

// The time someone takes to answer a dialog doesn't count towards the load timeout.
let restartLoadTimer: (() => void) | null = null;

const pauseLoadTimerForDialogs = () => {
    if (isWorker) return;
    const dialogs: Record<'confirm' | 'prompt', (...args: string[]) => string | boolean | null> = self;
    (['confirm', 'prompt'] as const).forEach(name => {
        const showDialog = dialogs[name];
        if (typeof showDialog !== 'function') return;
        dialogs[name] = function (...args: string[]) {
            const answer = showDialog.apply(self, args);
            if (restartLoadTimer) restartLoadTimer();
            return answer;
        };
    });
};

const withHeldAlert = (message: string) => {
    const alerted = alertsWhileLoading[0];
    return !alerted || message.includes(alerted) ? message : `${alerted} (${message.replace(/^(Error: )+/, '')})`;
};

holdAlertsWhileLoading();
pauseLoadTimerForDialogs();

const readEmbeddedSource = (url: string) => {
    if (!url.startsWith('data:') || typeof fetch !== 'function' || typeof Blob !== 'function') {
        return Promise.resolve(null);
    }
    return fetch(url)
        .then(response => response.text())
        .catch(() => null);
};

const loadScripts = (url: string) => {
    if (isWorker) {
        scriptNames = [url];
        importScripts(url);
        return;
    }
    scriptNames = [url];
    return readEmbeddedSource(url).then(source => {
        if (source === null) return loadScriptElement(url);
        const name = `mistwarp-extension:///sandboxed-${++scriptCounter}.js`;
        const blobURL = URL.createObjectURL(new Blob([`${source}\n//# sourceURL=${name}`], {
            type: 'text/javascript'
        }));
        scriptNames = [blobURL, name];
        return loadScriptElement(blobURL).finally(() => URL.revokeObjectURL(blobURL));
    });
};

class ExtensionWorker {
    nextExtensionId: number;
    initialRegistrations: Promise<unknown>[] | null;
    firstRegistrationPromise: Promise<void>;
    firstRegistrationCallback!: () => void;
    workerId?: number;
    failed?: boolean;
    extensions: object[];

    constructor () {
        this.nextExtensionId = 0;

        this.initialRegistrations = [];

        this.firstRegistrationPromise = new Promise(resolve => {
            this.firstRegistrationCallback = resolve;
        });

        dispatch.waitForConnection.then(() => {
            dispatch.call('extensions', 'allocateWorker').then(async x => {
                if (!isAllocation(x)) {
                    throw new Error('Invalid extension worker allocation');
                }
                const [id, extension] = x;
                this.workerId = id;

                let timer: number | undefined;
                let alertTimer: number | undefined;
                let onError!: (event: ErrorEvent) => void;
                let scriptLoaded = false;
                let loaded = false;
                const failed = new Promise((resolve, reject) => {
                    restartLoadTimer = () => {
                        clearTimeout(timer);
                        timer = setTimeout(() => reject(new Error(scriptLoaded ?
                            `Extension did not finish registering within 30 seconds: ${extension}` :
                            `Extension did not finish loading within 30 seconds: ${extension}`
                        )), 30000);
                    };
                    restartLoadTimer();
                    onError = (event: ErrorEvent) => {
                        const error: StartupError = new Error(event.message || `Extension failed to start: ${extension}`);
                        if (scriptNames.includes(event.filename)) {
                            error.line = event.lineno || null;
                            error.column = event.colno || null;
                        }
                        reject(error);
                    };
                    if (typeof self.addEventListener === 'function') self.addEventListener('error', onError);
                });
                try {
                    await Promise.race([loadScripts(extension), failed]);
                    scriptLoaded = true;
                    if (this.initialRegistrations!.length === 0 && alertsWhileLoading.length > 0) {
                        const stoppedAfterAlert = new Promise((resolve, reject) => {
                            alertTimer = setTimeout(() => reject(new Error(alertsWhileLoading[0])),
                                REGISTER_AFTER_ALERT_MS);
                        });
                        await Promise.race([this.firstRegistrationPromise, failed, stoppedAfterAlert]);
                    }
                    await Promise.race([this.firstRegistrationPromise, failed]);

                    const initialRegistrations = this.initialRegistrations!;
                    this.initialRegistrations = null;

                    await Promise.race([Promise.all(initialRegistrations), failed]);
                    await dispatch.call('extensions', 'onWorkerInit', id);
                    loaded = true;
                } catch (e) {
                    log.error(e);
                    this.failed = true;
                    const location = e && typeof e === 'object' && 'line' in e && typeof e.line === 'number' && e.line ?
                        {line: e.line, column: 'column' in e && typeof e.column === 'number' ? e.column : undefined} : null;
                    await dispatch.call('extensions', 'onWorkerInit', id, withHeldAlert(`${e}`), location);
                } finally {
                    restartLoadTimer = null;
                    clearTimeout(timer);
                    clearTimeout(alertTimer);
                    if (typeof self.removeEventListener === 'function') self.removeEventListener('error', onError);
                }
                stopHoldingAlerts(loaded);
            });
        });

        this.extensions = [];
    }

    register (extensionObject: object) {
        if (this.failed) return Promise.reject(new Error('Extension initialization has already failed.'));
        const extensionId = this.nextExtensionId++;
        this.extensions.push(extensionObject);
        const serviceName = `extension.${this.workerId}.${extensionId}`;
        const promise = dispatch.setService(serviceName, extensionObject)
            .then(() => dispatch.call('extensions', 'registerExtensionService', serviceName));
        if (this.initialRegistrations) {
            this.firstRegistrationCallback();
            this.initialRegistrations.push(promise);
        }
        return promise;
    }
}

let forwardingConsole = false;

const forwardConsoleLevel = (level: string, original: (...args: unknown[]) => void) => function (...args: unknown[]) {
    original.apply(console, args);
    if (forwardingConsole) return;
    forwardingConsole = true;
    try {
        const location = locateInStack(new Error().stack, scriptNames);
        if (location) {
            dispatch.call('extensions', 'reportConsole', level, formatConsoleArgs(args),
                location.line, location.column).catch(() => {});
        }
    } finally {
        forwardingConsole = false;
    }
};

const forwardConsole = () => {
    if (typeof console === 'undefined') return;
    for (const level of CONSOLE_LEVELS) {
        if (typeof console[level] === 'function') console[level] = forwardConsoleLevel(level, console[level]);
    }
};

forwardConsole();

global.Scratch = global.Scratch || {};
Object.assign(global.Scratch, ScratchCommon, {
    canFetch: () => Promise.resolve(true),
    fetch: (url: RequestInfo | URL, options?: RequestInit) => fetch(url, options),
    download: () => Promise.reject(new Error('Scratch.download not supported in sandboxed extensions')),
    canOpenWindow: () => Promise.resolve(false),
    openWindow: () => Promise.reject(new Error('Scratch.openWindow not supported in sandboxed extensions')),
    canRedirect: () => Promise.resolve(false),
    redirect: () => Promise.reject(new Error('Scratch.redirect not supported in sandboxed extensions')),
    canRecordAudio: () => Promise.resolve(false),
    canRecordVideo: () => Promise.resolve(false),
    canReadClipboard: () => Promise.resolve(false),
    canNotify: () => Promise.resolve(false),
    canGeolocate: () => Promise.resolve(false),
    canEmbed: () => Promise.resolve(false),
    canDownload: () => Promise.resolve(false),
    translate
});

/**
 * Expose only specific parts of the worker to extensions.
 */
const extensionWorker = new ExtensionWorker();
global.Scratch.extensions = {
    isMistWarp: true,
    register: extensionWorker.register.bind(extensionWorker)
};

global.ScratchExtensions = createScratchX(global.Scratch);
