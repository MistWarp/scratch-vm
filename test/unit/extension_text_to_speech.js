const {test} = require('node:test');
const assert = require('node:assert');
const TextToSpeech = require('../../src/extensions/scratch3_text2speech/index.js');

const fakeStage = {
    textToSpeechLanguage: null
};

const fakeRuntime = {
    getTargetForStage: () => fakeStage,
    on: () => {} // Stub out listener methods used in constructor.
};

const ext = new TextToSpeech(fakeRuntime);

test('if no language is saved in the project, use default', () => {
    assert.strictEqual(ext.getCurrentLanguage(), 'en');
});

test('if an unsupported language is dropped onto the set language block, use default', () => {
    ext.setLanguage({LANGUAGE: 'nope'});
    assert.strictEqual(ext.getCurrentLanguage(), 'en');
});

test('if a supported language name is dropped onto the set language block, use it', () => {
    ext.setLanguage({LANGUAGE: 'español'});
    assert.strictEqual(ext.getCurrentLanguage(), 'es');
});

test('get the extension locale for a supported locale that differs', () => {
    ext.setLanguage({LANGUAGE: 'ja-hira'});
    assert.strictEqual(ext.getCurrentLanguage(), 'ja');
});

test('use localized spoken language name in place of localized written language name', () => {
    ext.getEditorLanguage = () => 'es';
    const languageMenu = ext.getLanguageMenu();
    const localizedNameForChineseInSpanish = languageMenu.find(el => el.value === 'zh-cn').text;
    // i.e. should not be 'Chino (simplificado)'
    assert.strictEqual(localizedNameForChineseInSpanish, 'Chino (mandarín)');
});

test('speech encodes the request, waits for stop and releases the player', async t => {
    const {setFetch} = require('../../src/util/fetch-with-timeout');
    const previousWindow = global.window;
    global.window = {AbortController};
    t.after(() => {
        setFetch(global.fetch);
        if (previousWindow === undefined) delete global.window;
        else global.window = previousWindow;
    });
    let request;
    setFetch(url => {
        request = new URL(url);
        return Promise.resolve(new Response(new Uint8Array([2])));
    });
    let stop;
    const player = {
        id: 'speech',
        setPlaybackRate () {},
        connect () {},
        play () {},
        on (event, callback) {
            if (event === 'stop') stop = callback;
        },
        stop () {
            stop();
        }
    };
    const speech = new TextToSpeech({
        ...fakeRuntime,
        getTargetForStage: () => ({textToSpeechLanguage: 'en'}),
        audioEngine: {
            decodeSoundPlayer: () => Promise.resolve(player),
            createEffectChain: () => ({set () {}})
        }
    });
    const state = {};
    const target = {
        getCustomState: key => state[key],
        setCustomState: (key, value) => { state[key] = value; }
    };
    const words = 'a & b?' + 'z'.repeat(130);
    const pending = speech.speakAndWait({WORDS: words}, {target});
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(request.searchParams.get('text'), words.slice(0, 128));
    assert.strictEqual(speech._soundPlayers.get(player.id), player);
    speech._stopAllSpeech();
    await pending;
    assert.strictEqual(speech._soundPlayers.size, 0);
});
