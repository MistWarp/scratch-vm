declare function require (name: './tw-load-script-as-plain-text!./tw-iframe-extension-worker-entry'): string;
import type SharedDispatch = require('../dispatch/shared-dispatch');
interface FrameMessage {
    vmIframeId: string;
    ready?: boolean;
    message?: unknown;
}

import uid = require('../util/uid');
const frameSource = require('./tw-load-script-as-plain-text!./tw-iframe-extension-worker-entry');

const none = "'none'";
const featurePolicy = {
    'accelerometer': none,
    'ambient-light-sensor': none,
    'battery': none,
    'camera': none,
    'display-capture': none,
    'document-domain': none,
    'encrypted-media': none,
    'fullscreen': none,
    'geolocation': none,
    'gyroscope': none,
    'magnetometer': none,
    'microphone': none,
    'midi': none,
    'payment': none,
    'picture-in-picture': none,
    'publickey-credentials-get': none,
    'speaker-selection': none,
    'usb': none,
    'vibrate': none,
    'vr': none,
    'screen-wake-lock': none,
    'web-share': none,
    'interest-cohort': none
};

const generateAllow = () => Object.entries(featurePolicy)
    .map(([name, permission]) => `${name} ${permission}`)
    .join('; ');

class IframeExtensionWorker {
    id: string;
    isRemote: boolean;
    ready: boolean;
    queuedMessages: {data: unknown; transfer?: SharedDispatch.TransferList}[];
    iframe: HTMLIFrameElement;
    terminated?: boolean;


    constructor () {
        this.id = uid();
        this.isRemote = true;
        this.ready = false;
        this.queuedMessages = [];

        this.iframe = document.createElement('iframe');
        this.iframe.className = 'tw-custom-extension-frame';
        this.iframe.dataset.id = this.id;
        this.iframe.style.display = 'none';
        this.iframe.setAttribute('aria-hidden', 'true');
        this.iframe.setAttribute('sandbox', 'allow-scripts allow-modals');
        this.iframe.allow = generateAllow();
        document.body.appendChild(this.iframe);

        this._onWindowMessage = this._onWindowMessage.bind(this);
        window.addEventListener('message', this._onWindowMessage);
        const blob = new Blob([
            // eslint-disable-next-line max-len
            `<!DOCTYPE html><body><script>window.__WRAPPED_IFRAME_ID__=${JSON.stringify(this.id)};${frameSource}</script></body>`
        ], {
            type: 'text/html; charset=utf-8'
        });
        this.iframe.src = URL.createObjectURL(blob);
    }

    terminate () {
        this.terminated = true;
        this.ready = false;
        window.removeEventListener('message', this._onWindowMessage);
        URL.revokeObjectURL(this.iframe.src);
        this.iframe.remove();
        this.queuedMessages.length = 0;
    }

    _onWindowMessage (e: MessageEvent<FrameMessage>) {
        if (e.source !== this.iframe.contentWindow || !e.data || e.data.vmIframeId !== this.id) {
            return;
        }
        if (e.data.ready) {
            this.ready = true;
            for (const {data, transfer} of this.queuedMessages) {
                this.postMessage(data, transfer);
            }
            this.queuedMessages.length = 0;
        }
        if (e.data.message) {
            this.onmessage({
                data: e.data.message
            });
        }
    }

    onmessage (..._args: [event: {data: unknown}]) {
        // Should be overridden
    }

    postMessage (data: unknown, transfer?: SharedDispatch.TransferList) {
        if (this.terminated) return;
        if (this.ready) {
            if (transfer) {
                this.iframe.contentWindow!.postMessage(data, '*', transfer);
            } else {
                this.iframe.contentWindow!.postMessage(data, '*');
            }
        } else {
            this.queuedMessages.push({data, transfer});
        }
    }
}

export = IframeExtensionWorker;
