interface WheelRuntime {
    startHats (opcode: 'event_whenkeypressed', fields: {KEY_OPTION?: 'up arrow' | 'down arrow'}): void;
}

class MouseWheel {
    runtime: WheelRuntime;

    constructor (runtime: WheelRuntime) {
        /**
         * Reference to the owning Runtime.
         * @type{!Runtime}
         */
        this.runtime = runtime;
    }

    /**
     * Mouse wheel DOM event handler.
     * @param  {object} data Data from DOM event.
     */
    postData (data: {deltaY: number}) {
        const matchFields: {KEY_OPTION?: 'up arrow' | 'down arrow'} = {};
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

export = MouseWheel;
