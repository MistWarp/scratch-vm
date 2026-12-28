declare const global: {$: typeof jQuery; jQuery: typeof jQuery};
declare const window: Omit<Window, 'onmessage'> & {__WRAPPED_IFRAME_ID__: string; onmessage: (event: MessageEvent<unknown>) => void};
declare function require (name: './extension-worker'): void;

import context = require('./tw-extension-worker-context');

import jQuery = require('./tw-jquery-shim');
global.$ = jQuery;
global.jQuery = jQuery;

const id = window.__WRAPPED_IFRAME_ID__;

context.isWorker = false;
context.centralDispatchService = {
    postMessage (message, transfer) {
        const data = {
            vmIframeId: id,
            message
        };
        if (transfer) {
            window.parent.postMessage(data, '*', transfer);
        } else {
            window.parent.postMessage(data, '*');
        }
    }
};

require('./extension-worker');

const receive = window.onmessage;
window.onmessage = event => {
    if (event.source === window.parent) receive(event);
};

window.parent.postMessage({
    vmIframeId: id,
    ready: true
}, '*');
