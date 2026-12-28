const {test} = require('node:test');
const assert = require('node:assert/strict');
const {RoturAccount} = require('../../src/extensions/rotur');

test('the parent bridge uses only its own parent for identity, consent and replies', async t => {
    const previous = global.window;
    t.after(() => {
        if (typeof previous === 'undefined') delete global.window;
        else global.window = previous;
    });
    let deliver;
    const requests = [];
    const parent = {
        postMessage (request) {
            requests.push(request.kind);
            if (request.kind === 'hello') {
                deliver({source: parent, data: {
                    type: 'mw:rotur-user',
                    user: {loggedIn: true, username: 'tester', id: 42}
                }});
                deliver({source: {}, data: {type: 'mw:rotur-user', user: {loggedIn: false}}});
                return;
            }
            const reply = {type: 'mw:rotur-result', id: request.id, ok: true};
            deliver({source: {}, data: {...reply, result: false}});
            deliver({source: parent, data: {...reply, result: request.kind === 'consent' ? true : {username: 'tester'}}});
        }
    };
    global.window = {parent, addEventListener (event, fn) {
        assert.equal(event, 'message');
        deliver = fn;
    }};
    const account = new RoturAccount({});
    account.getInfo();
    assert.equal(await account.myId({}), 42);
    assert.equal(await account.accountField({FIELD: 'username'}), 'tester');
    assert.deepEqual(requests, ['hello', 'consent', 'call']);
});
