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
    filters: {
        namePrefix?: string;
        services?: Id[];
        manufacturerData?: Record<number, {dataPrefix: number[]; mask: number[]}>;
    }[];
    optionalServices?: Id[];
}
type Characteristic = {serviceId: Id; characteristicId: Id};
type Change = (message: string) => void;

import JSONRPC = require('../util/jsonrpc');

class BLE extends JSONRPC {
    _socket: Socket;
    _availablePeripherals: PeripheralMap;
    _connectCallback: () => void;
    _connected: boolean;
    _resetCallback: (() => void) | null;
    _discoverTimeoutID: number | null;
    _extensionId: string;
    _peripheralOptions: Options;
    _runtime: Runtime;
    _characteristicDidChangeCallback: Change | null;

    /**
     * A BLE peripheral socket object.  It handles connecting, over web sockets, to
     * BLE peripherals, and reading and writing data to them.
     * @param {Runtime} runtime - the Runtime for sending/receiving GUI update events.
     * @param {string} extensionId - the id of the extension using this socket.
     * @param {object} peripheralOptions - the list of options for peripheral discovery.
     * @param {object} connectCallback - a callback for connection.
     * @param {object} resetCallback - a callback for resetting extension state.
     */
    constructor (runtime: Runtime, extensionId: string, peripheralOptions: Options,
        connectCallback: () => void, resetCallback: (() => void) | null = null) {
        super();

        this._socket = runtime.getScratchLinkSocket('BLE');
        this._socket.setOnOpen(this.requestPeripheral.bind(this));
        this._socket.setOnClose(this.handleDisconnectError.bind(this));
        this._socket.setOnError(this._handleRequestError.bind(this));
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
            .catch((e: unknown) => {
                this._handleRequestError(e);
            });
    }

    /**
     * Try connecting to the input peripheral id, and then call the connect
     * callback if connection is successful.
     * @param {number} id - the id of the peripheral to connect to
     */
    connectPeripheral (id: Id) {
        this.sendRemoteRequest('connect', {peripheralId: id})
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

    /**
     * Start receiving notifications from the specified ble service.
     * @param {number} serviceId - the ble service to read.
     * @param {number} characteristicId - the ble characteristic to get notifications from.
     * @param {object} onCharacteristicChanged - callback for characteristic change notifications.
     * @return {Promise} - a promise from the remote startNotifications request.
     */
    startNotifications (serviceId: Id, characteristicId: Id, onCharacteristicChanged: Change | null = null) {
        const params: Characteristic & {startNotifications?: boolean} = {
            serviceId,
            characteristicId
        };
        this._characteristicDidChangeCallback = onCharacteristicChanged;
        return this.sendRemoteRequest('startNotifications', params)
            .catch((e: unknown) => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Read from the specified ble service.
     * @param {number} serviceId - the ble service to read.
     * @param {number} characteristicId - the ble characteristic to read.
     * @param {boolean} optStartNotifications - whether to start receiving characteristic change notifications.
     * @param {object} onCharacteristicChanged - callback for characteristic change notifications.
     * @return {Promise} - a promise from the remote read request.
     */
    read (serviceId: Id, characteristicId: Id, optStartNotifications = false, onCharacteristicChanged: Change | null = null) {
        const params: Characteristic & {startNotifications?: boolean} = {
            serviceId,
            characteristicId
        };
        if (optStartNotifications) {
            params.startNotifications = true;
        }
        if (onCharacteristicChanged) {
            this._characteristicDidChangeCallback = onCharacteristicChanged;
        }
        return this.sendRemoteRequest('read', params)
            .catch((e: unknown) => {
                this.handleDisconnectError(e);
            });
    }

    /**
     * Write data to the specified ble service.
     * @param {number} serviceId - the ble service to write.
     * @param {number} characteristicId - the ble characteristic to write.
     * @param {string} message - the message to send.
     * @param {string} encoding - the message encoding type.
     * @param {boolean} withResponse - if true, resolve after peripheral's response.
     * @return {Promise} - a promise from the remote send request.
     */
    write (serviceId: Id, characteristicId: Id, message: string, encoding: string | null = null,
        withResponse: boolean | null = null) {
        const params: Characteristic & Message & {encoding?: string; withResponse?: boolean} =
            {serviceId, characteristicId, message};
        if (encoding) {
            params.encoding = encoding;
        }
        if (withResponse !== null) {
            params.withResponse = withResponse;
        }
        return this.sendRemoteRequest('write', params)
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
        case 'characteristicDidChange':
            if (this._characteristicDidChangeCallback && isMessage(params)) {
                this._characteristicDidChangeCallback(params.message);
            }
            break;
        case 'ping':
            return 42;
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
        // log.error(`BLE error: ${JSON.stringify(e)}`);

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
        // log.error(`BLE error: ${JSON.stringify(e)}`);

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

export = BLE;
