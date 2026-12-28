import type BLE = require('../../io/ble');
type Socket = Pick<BLE, 'write' | 'startNotifications'>;
type ResponseHandler = (data: DataView) => void;
interface Characteristics {
    service: string;
    commandChar: string;
    responseChar: string;
}
import Base64Util = require('../../util/base64-util');

/**
 * Adapter class
 */
class ScratchLinkDeviceAdapter {
    socket: Socket;
    _service: string;
    _commandChar: string;
    _responseChar: string;
    _deviceOnResponse: ResponseHandler | null;

    constructor (socket: Socket, {service, commandChar, responseChar}: Characteristics) {
        this.socket = socket;

        this._service = service;
        this._commandChar = commandChar;
        this._responseChar = responseChar;
        this._onResponse = this._onResponse.bind(this);
        this._deviceOnResponse = null;
    }

    get godirectAdapter () {
        return true;
    }

    writeCommand (commandBuffer: ArrayLike<number>) {
        const data = Base64Util.uint8ArrayToBase64(commandBuffer);

        return this.socket
            .write(this._service, this._commandChar, data, 'base64');
    }

    setup ({onResponse}: {onResponse: ResponseHandler}) {
        this._deviceOnResponse = onResponse;
        return this.socket
            .startNotifications(this._service, this._responseChar, this._onResponse);

        // TODO:
        // How do we find out from scratch link if communication closes?
    }

    _onResponse (base64: string) {
        const array = Base64Util.base64ToUint8Array(base64);
        const response = new DataView(array.buffer);
        if (!this._deviceOnResponse) throw new TypeError('Missing device response handler');
        return this._deviceOnResponse(response);
    }
}

export = ScratchLinkDeviceAdapter;
