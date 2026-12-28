class MouseWheel {
    constructor (runtime) {
        this.runtime = runtime;
    }
    postData (data) {
        const matchFields = {};
        if (data.deltaY < 0) {
            matchFields.KEY_OPTION = 'up arrow';
        } else if (data.deltaY > 0) {
            matchFields.KEY_OPTION = 'down arrow';
        } else {
            return;
        }
        this.runtime.startHats('event_whenkeypressed', matchFields);
    }
}
module.exports = MouseWheel;
