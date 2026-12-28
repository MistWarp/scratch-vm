type RequestId = string | number;
interface Request {
    jsonrpc: '2.0';
    id?: RequestId | null;
    method: string;
    params?: unknown;
}
interface Response {
    jsonrpc: '2.0';
    id: RequestId;
    error?: unknown;
    result?: unknown;
}
const isId = (id: unknown): id is RequestId => typeof id === 'string' || typeof id === 'number';
const isRequest = (message: {jsonrpc: unknown}): message is Request =>
    message.jsonrpc === '2.0' && 'method' in message && typeof message.method === 'string' &&
    (!('id' in message) || message.id == null || isId(message.id));
const isResponse = (message: {jsonrpc: unknown}): message is Response =>
    message.jsonrpc === '2.0' && 'id' in message && isId(message.id);
interface Pending {
    resolve (value: unknown): void;
    reject (reason: unknown): void;
}

class JSONRPC {
    _requestID: number;
    _openRequests: Record<RequestId, Pending>;

    constructor () {
        this._requestID = 0;
        this._openRequests = {};
    }

    /**
     * Make an RPC request and retrieve the result.
     * @param {string} method - the remote method to call.
     * @param {object} params - the parameters to pass to the remote method.
     * @returns {Promise} - a promise for the result of the call.
     */
    sendRemoteRequest (method: string, params?: unknown) {
        const requestID = this._requestID++;

        const promise = new Promise<unknown>((resolve, reject) => {
            this._openRequests[requestID] = {resolve, reject};
        });

        this._sendRequest(method, params, requestID);

        return promise;
    }

    /**
     * Make an RPC notification with no expectation of a result or callback.
     * @param {string} method - the remote method to call.
     * @param {object} params - the parameters to pass to the remote method.
     */
    sendRemoteNotification (method: string, params?: unknown) {
        this._sendRequest(method, params);
    }

    /**
     * Handle an RPC request from remote, should return a result or Promise for result, if appropriate.
     * @param {string} method - the method requested by the remote caller.
     * @param {object} params - the parameters sent with the remote caller's request.
     */
    didReceiveCall (..._args: [method: string, params?: unknown]): unknown {
        throw new Error('Must override didReceiveCall');
    }

    _sendMessage (..._args: [message: Request | Response]): void {
        throw new Error('Must override _sendMessage');
    }

    _sendRequest (method: string, params: unknown, id?: RequestId | null) {
        const request: Request = {
            jsonrpc: '2.0',
            method,
            params
        };

        if (id !== null) {
            request.id = id;
        }

        this._sendMessage(request);
    }

    _handleMessage (json: unknown) {
        if (!json || typeof json !== 'object' || !('jsonrpc' in json) || json.jsonrpc !== '2.0') {
            throw new Error(`Bad or missing JSON-RPC version in message: ${json}`);
        }
        if (Object.prototype.hasOwnProperty.call(json, 'method')) {
            if (!isRequest(json)) throw new Error('Invalid RPC request');
            this._handleRequest(json);
        } else if (isResponse(json)) {
            this._handleResponse(json);
        }
    }

    _sendResponse (id: RequestId, result: unknown, error?: unknown) {
        const response: Response = {
            jsonrpc: '2.0',
            id
        };
        if (error) {
            response.error = error;
        } else {
            response.result = result || null;
        }
        this._sendMessage(response);
    }

    _handleResponse (json: Response) {
        const {result, error, id} = json;
        const openRequest = this._openRequests[id];
        delete this._openRequests[id];
        if (openRequest) {
            if (error) {
                openRequest.reject(error);
            } else {
                openRequest.resolve(result);
            }
        }
    }

    _handleRequest (json: Request) {
        const {method, params, id} = json;
        const rawResult = this.didReceiveCall(method, params);
        if (id !== null && typeof id !== 'undefined') {
            Promise.resolve(rawResult).then(
                result => {
                    this._sendResponse(id, result);
                },
                (error: unknown) => {
                    this._sendResponse(id, null, error);
                }
            );
        }
    }
}

export = JSONRPC;
