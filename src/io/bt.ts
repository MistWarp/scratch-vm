import type ScratchLinkWebSocket = require('../util/scratch-link-websocket');
import RuntimeEvents = require('../engine/runtime-events');

type Id = string | number;
type Socket = Pick<ScratchLinkWebSocket, 'open' | 'close' | 'isOpen' | 'sendMessage' | 'setHandleMessage' |
    'setOnOpen' | 'setOnError' | 'setOnClose'>;
interface Runtime {
    getScratchLinkSocket (type: 'BT' | 'BLE'): Socket;
    emit (event: string, data?: PeripheralMap | {message: string; extensionId: string}): void;
}
type Peripheral = {peripheralId: Id};
type PeripheralMap = Record<Id, Peripheral>;
const isPeripheral = (value: unknown): value is Peripheral =>
    !!value && typeof value === 'object' && 'peripheralId' in value &&
    (typeof value.peripheralId === 'string' || typeof value.peripheralId === 'number');
type Message = {message: string};
const isMessage = (value: unknown): value is Message =>
    !!value && typeof value === 'object' && 'message' in value && typeof value.message === 'string';
interface Options {
    majorDeviceClass: number;
    minorDeviceClass: number;
}

import JSONRPC = require('../util/jsonrpc');

class BT extends JSONRPC {
    _socket: Socket;
    _availablePeripherals: PeripheralMap;
    _connectCallback: () => void;
    _connected: boolean;
    _resetCallback: (() => void) | null;
    _discoverTimeoutID: number | null;
    _extensionId: string;
    _peripheralOptions: Options;
    _runtime: Runtime;
    _characteristicDidChangeCallback: null;
    _messageCallback: (message: Message) => void;

    /**
     * A BT peripheral socket object.  It handles connecting, over web sockets, to
     * BT peripherals, and reading and writing data to them.
     * @param {Runtime} runtime - the Runtime for sending/receiving GUI update events.
     * @param {string} extensionId - the id of the extension using this socket.
     * @param {object} peripheralOptions - the list of options for peripheral discovery.
     * @param {object} connectCallback - a callback for connection.
     * @param {object} resetCallback - a callback for resetting extension state.
     * @param {object} messageCallback - a callback for message sending.
     */
    constructor (runtime: Runtime, extensionId: string, peripheralOptions: Options,
        connectCallback: () => void, resetCallback: (() => void) | null = null,
        messageCallback: (message: Message) => void) {
        super();

        this._socket = runtime.getScratchLinkSocket('BT');
        this._socket.setOnOpen(this.requestPeripheral.bind(this));
        this._socket.setOnError(this._handleRequestError.bind(this));
        this._socket.setOnClose(this.handleDisconnectError.bind(this));
        this._socket.setHandleMessage(this._handleMessage.bind(this));

        this._sendMessage = this._socket.sendMessage.bind(this._socket);

        this._availablePeripherals = {};
        this._connectCallback = connectCallback;
        this._connected = false;
        this._characteristicDidChangeCallback = null;
        this._resetCallback = resetCallback;
        this._discoverTimeoutID = null;
        this._extensionId = extensionId;
        this._peripheralOptions = peripheralOptions;
        this._messageCallback = messageCallback;
        this._runtime = runtime;

        this._socket.open();
    }

    /**
     * Request connection to the peripheral.
     * If the web socket is not yet open, request when the socket promise resolves.
     */
    requestPeripheral () {
        this._availablePeripherals = {};
        if (this._discoverTimeoutID) {
            window.clearTimeout(this._discoverTimeoutID);
        }
        this._discoverTimeoutID = window.setTimeout(this._handleDiscoverTimeout.bind(this), 15000);
        this.sendRemoteRequest('discover', this._peripheralOptions)
            .catch(
                (e: unknown) => this._handleRequestError(e)
            );
    }

    /**
     * Try connecting to the input peripheral id, and then call the connect
     * callback if connection is successful.
     * @param {number} id - the id of the peripheral to connect to
     * @param {string} pin - an optional pin for pairing
     */
    connectPeripheral (id: Id, pin: string | null = null) {
        const params: Peripheral & {pin?: string} = {peripheralId: id};
        if (pin) {
            params.pin = pin;
        }
        this.sendRemoteRequest('connect', params)
            .then(() => {
                this._connected = true;
                this._runtime.emit(RuntimeEvents.PERIPHERAL_CONNECTED);
                this._connectCallback();
            })
            .catch((e: unknown) => {
                this._handleRequestError(e);
            });
    }

    /**
     * Close the websocket.
     */
    disconnect () {
        if (this._connected) {
            this._connected = false;
        }

        if (this._socket.isOpen()) {
            this._socket.close();
        }

        if (this._discoverTimeoutID) {
            window.clearTimeout(this._discoverTimeoutID);
        }

        // Sets connection status icon to orange
        this._runtime.emit(RuntimeEvents.PERIPHERAL_DISCONNECTED);
    }

    /**
     * @return {bool} whether the peripheral is connected.
     */
    isConnected () {
        return this._connected;
    }

    sendMessage (options: Message & {encoding?: string}) {
        return this.sendRemoteRequest('send', options)
            .catch((e: unknown) => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Handle a received call from the socket.
     * @param {string} method - a received method label.
     * @param {object} params - a received list of parameters.
     * @return {object} - optional return value.
     */
    didReceiveCall (method: string, params?: unknown) {
        // TODO: Add peripheral 'undiscover' handling
        switch (method) {
        case 'didDiscoverPeripheral':
            if (!isPeripheral(params)) return;
            this._availablePeripherals[params.peripheralId] = params;
            this._runtime.emit(
                RuntimeEvents.PERIPHERAL_LIST_UPDATE,
                this._availablePeripherals
            );
            if (this._discoverTimeoutID) {
                window.clearTimeout(this._discoverTimeoutID);
            }
            break;
        case 'userDidPickPeripheral':
            if (!isPeripheral(params)) return;
            this._availablePeripherals[params.peripheralId] = params;
            this._runtime.emit(
                RuntimeEvents.USER_PICKED_PERIPHERAL,
                this._availablePeripherals
            );
            if (this._discoverTimeoutID) {
                window.clearTimeout(this._discoverTimeoutID);
            }
            break;
        case 'userDidNotPickPeripheral':
            this._runtime.emit(
                RuntimeEvents.PERIPHERAL_SCAN_TIMEOUT
            );
            if (this._discoverTimeoutID) {
                window.clearTimeout(this._discoverTimeoutID);
            }
            break;
        case 'didReceiveMessage':
            if (isMessage(params)) this._messageCallback(params); // TODO: refine?
            break;
        default:
            return 'nah';
        }
    }

    /**
     * Handle an error resulting from losing connection to a peripheral.
     *
     * This could be due to:
     * - battery depletion
     * - going out of bluetooth range
     * - being powered down
     *
     * Disconnect the socket, and if the extension using this socket has a
     * reset callback, call it. Finally, emit an error to the runtime.
     */
    handleDisconnectError (..._args: [error?: unknown]) {
        // log.error(`BT error: ${JSON.stringify(e)}`);

        if (!this._connected) return;

        this.disconnect();

        if (this._resetCallback) {
            this._resetCallback();
        }

        this._runtime.emit(RuntimeEvents.PERIPHERAL_CONNECTION_LOST_ERROR, {
            message: `Scratch lost connection to`,
            extensionId: this._extensionId
        });
    }

    _handleRequestError (..._args: [error?: unknown]) {
        // log.error(`BT error: ${JSON.stringify(e)}`);

        this._runtime.emit(RuntimeEvents.PERIPHERAL_REQUEST_ERROR, {
            message: `Scratch lost connection to`,
            extensionId: this._extensionId
        });
    }

    _handleDiscoverTimeout () {
        if (this._discoverTimeoutID) {
            window.clearTimeout(this._discoverTimeoutID);
        }
        this._runtime.emit(RuntimeEvents.PERIPHERAL_SCAN_TIMEOUT);
    }
}

export = BT;
