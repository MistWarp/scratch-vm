const {test} = require('node:test');
const assert = require('node:assert/strict');
const Speech = require('../../src/extensions/scratch3_speech2text');
const RuntimeEvents = require('../../src/engine/runtime-events');
const EventEmitter = require('events');

test('speech recognition ignores incomplete responses and accepts a final transcript', async () => {
    const runtime = new EventEmitter();
    runtime.targets = [];
    const states = [];
    runtime.emitMicListening = active => states.push(active);
    const speech = new Speech(runtime);
    speech._startListening = () => runtime.emitMicListening(true);
    const first = speech.listenAndWait();
    const second = speech.listenAndWait();
    const reply = data => speech._onTranscriptionFromServer({data: JSON.stringify(data)});
    reply(null);
    reply({alternatives: []});
    reply({alternatives: [{transcript: 42}], isFinal: true});
    reply({alternatives: [{transcript: 'partial'}], stability: 0.1});
    assert.equal(speech.getSpeech(), '');
    assert.deepEqual(states, [true]);
    reply({alternatives: [{transcript: ' Hello! '}], isFinal: true});
    await Promise.all([first, second]);
    assert.deepEqual(states, [true, false]);
    assert.equal(speech.getSpeech(), 'hello');
    assert.equal(speech.whenIHearHat({PHRASE: 'HELLO?'}), true);
    runtime.emit(RuntimeEvents.PROJECT_START);
    assert.equal(speech.whenIHearHat({PHRASE: 'hello'}), false);
    assert.equal(speech.getSpeech(), 'hello');
});

const mockCapture = t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const runtime = new EventEmitter();
    runtime.targets = [];
    const states = [];
    runtime.emitMicListening = active => states.push(active);
    const sockets = [];
    const contexts = [];
    const permissions = [];
    class Socket extends EventTarget {
        static OPEN = 1;
        constructor () {
            super();
            this.readyState = 0;
            this.sent = [];
            sockets.push(this);
        }
        open () {
            this.readyState = Socket.OPEN;
            this.dispatchEvent(new Event('open'));
        }
        receive (data) {
            this.dispatchEvent(new MessageEvent('message', {data}));
        }
        send (packet) {
            this.sent.push(packet);
        }
        close () {
            this.readyState = 3;
            this.dispatchEvent(new Event('close'));
        }
    }
    class Node extends EventTarget {
        connect () {}
        disconnect () {
            this.disconnected = true;
        }
    }
    class Context {
        constructor () {
            contexts.push(this);
            this.sampleRate = 44100;
        }
        async close () {
            this.closed = true;
        }
        createScriptProcessor () {
            this.processor = new Node();
            return this.processor;
        }
        createMediaStreamSource () {
            this.source = new Node();
            return this.source;
        }
    }
    const getUserMedia = () => new Promise((resolve, reject) => {
        const tracks = [t.mock.fn(), t.mock.fn()];
        permissions.push({
            grant: () => resolve({getTracks: () => tracks.map(stop => ({stop}))}),
            deny: reject,
            stops: () => tracks.map(track => track.mock.callCount())
        });
    });
    const globals = {
        window: {AudioContext: Context},
        navigator: {mediaDevices: {getUserMedia}, language: 'en'},
        WebSocket: Socket
    };
    for (const [key, value] of Object.entries(globals)) {
        const previous = Object.getOwnPropertyDescriptor(global, key);
        Object.defineProperty(global, key, {configurable: true, value});
        t.after(() => {
            if (previous) Object.defineProperty(global, key, previous);
            else delete global[key];
        });
    }
    return {speech: new Speech(runtime), runtime, states, sockets, contexts, permissions};
};

test('Stop invalidates a pending grant without interfering with a new capture', async t => {
    const {speech, runtime, states, sockets, contexts, permissions} = mockCapture(t);
    const first = speech.listenAndWait();
    runtime.emit(RuntimeEvents.PROJECT_STOP_ALL);
    await first;
    assert.equal(contexts[0].closed, true);
    const second = speech.listenAndWait();
    permissions[0].grant();
    await Promise.resolve();
    assert.deepEqual(permissions[0].stops(), [1, 1]);
    assert.equal(sockets.length, 0);
    permissions[1].grant();
    await Promise.resolve();
    assert.equal(sockets.length, 1);
    runtime.emit(RuntimeEvents.PROJECT_STOP_ALL);
    await second;
    assert.equal(sockets[0].readyState, 3);
    sockets[0].open();
    sockets[0].receive('ready');
    assert.deepEqual(sockets[0].sent, []);
    assert.deepEqual(permissions[1].stops(), [1, 1]);
    assert.deepEqual(states, [true, false, true, false]);
});

test('timed out microphone grants and socket failures release every track', async t => {
    const {speech, sockets, contexts, permissions} = mockCapture(t);
    const first = speech.listenAndWait();
    t.mock.timers.tick(14000);
    await first;
    permissions[0].grant();
    await Promise.resolve();
    assert.deepEqual(permissions[0].stops(), [1, 1]);
    assert.equal(sockets.length, 0);
    const second = speech.listenAndWait();
    permissions[1].grant();
    await Promise.resolve();
    sockets[0].dispatchEvent(new Event('error'));
    assert.equal(contexts[1].closed, true);
    assert.deepEqual(permissions[1].stops(), [1, 1]);
    const retry = speech.listenAndWait();
    assert.equal(permissions.length, 2);
    t.mock.timers.tick(10000);
    await Promise.all([second, retry]);
    assert.deepEqual(permissions[1].stops(), [1, 1]);
    assert.equal(contexts[1].closed, true);
    const third = speech.listenAndWait();
    permissions[2].deny(new Error('denied'));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(contexts[2].closed, true);
    const afterDenial = speech.listenAndWait();
    assert.equal(permissions.length, 3);
    t.mock.timers.tick(10000);
    await afterDenial;
    await third;
    assert.equal(contexts[2].closed, true);
    assert.equal(sockets.length, 1);
});

test('capture stops before the final response and late transcripts are ignored', async t => {
    const {speech, sockets, contexts, permissions} = mockCapture(t);
    const log = require('../../src/util/log');
    const messages = [];
    for (const method of ['info', 'warn', 'error']) {
        t.mock.method(log, method, (...args) => messages.push(args.join(' ')));
    }
    const listening = speech.listenAndWait();
    permissions[0].grant();
    await Promise.resolve();
    const socket = sockets[0];
    socket.open();
    socket.receive('ready');
    const audio = new Event('audioprocess');
    audio.inputBuffer = {getChannelData: () => new Float32Array([0, 0.5])};
    contexts[0].processor.dispatchEvent(audio);
    assert.equal(socket.sent.length, 2);
    assert.ok(socket.sent[1] instanceof Int16Array);
    t.mock.timers.tick(10000);
    assert.deepEqual(permissions[0].stops(), [1, 1]);
    assert.equal(contexts[0].source.disconnected, true);
    assert.equal(contexts[0].processor.disconnected, true);
    contexts[0].processor.dispatchEvent(audio);
    assert.equal(socket.sent.length, 3);
    assert.equal(socket.sent[2], 'stopTranscription');
    socket.receive('private malformed text');
    const transcript = text => JSON.stringify({isFinal: true, alternatives: [{transcript: text}]});
    socket.receive(transcript('private message'));
    await listening;
    socket.receive(transcript('late message'));
    assert.equal(speech.getSpeech(), 'private message');
    assert.deepEqual(messages, []);
    assert.deepEqual(permissions[0].stops(), [1, 1]);
});

test('runtime disposal closes active capture and prevents later messages', async t => {
    const {speech, runtime, sockets, contexts, permissions} = mockCapture(t);
    const pending = speech.listenAndWait();
    permissions[0].grant();
    await Promise.resolve();
    sockets[0].open();
    sockets[0].receive('ready');
    runtime.emit(RuntimeEvents.RUNTIME_DISPOSED);
    await pending;
    assert.equal(sockets[0].readyState, 3);
    assert.equal(contexts[0].closed, true);
    assert.deepEqual(permissions[0].stops(), [1, 1]);
    t.mock.timers.tick(14000);
    assert.equal(sockets[0].sent.length, 1);
});

test('runtime shutdown cancels pending permission and disposal clears prior speech', async t => {
    const {speech, runtime, sockets, permissions} = mockCapture(t);
    const pending = speech.listenAndWait();
    runtime.emit(RuntimeEvents.RUNTIME_STOPPED);
    await pending;
    permissions[0].grant();
    await Promise.resolve();
    assert.deepEqual(permissions[0].stops(), [1, 1]);
    assert.equal(sockets.length, 0);
    speech._currentUtterance = 'previous';
    speech._phraseList = ['previous'];
    speech._utteranceForEdgeTrigger = 'previous';
    runtime.emit(RuntimeEvents.RUNTIME_DISPOSED);
    assert.equal(speech.getSpeech(), '');
    assert.deepEqual(speech._phraseList, []);
    assert.equal(speech._utteranceForEdgeTrigger, '');
});
