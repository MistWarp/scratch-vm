interface Window {
    upload (input: HTMLInputElement): void;
    download (anchor: HTMLAnchorElement): void;
}
type Timing = {projectId: number; warmUpTime: number; recordingTime: number};
type Stat = {name: string; executions: number; totalTime: number};
type Measurements = {frames: (Stat | null)[]; opcodes: Record<string, Stat>};
type BenchMessage = {type: Exclude<typeof BENCH_MESSAGE_TYPE[keyof typeof BENCH_MESSAGE_TYPE],
    'BENCH_MESSAGE_COMPLETE'>} | ({type: 'BENCH_MESSAGE_COMPLETE'} & Measurements);
type Status = typeof BENCH_STATUS[keyof typeof BENCH_STATUS];
type BenchReport = {fixture: Timing; status: Status; frames: Measurements['frames'] | null;
    opcodes: Measurements['opcodes'] | null};
type Results = (BenchResult | Results)[];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const isStat = (value: unknown): value is Stat => isObject(value) && typeof value.name === 'string' &&
    typeof value.executions === 'number' && typeof value.totalTime === 'number';
const measured = (value: Record<string, unknown>): value is Record<string, unknown> & Measurements =>
    isArray(value.frames) && value.frames.every(frame => frame === null || isStat(frame)) &&
    isObject(value.opcodes) && Object.values(value.opcodes).every(isStat);
const isMessage = (value: unknown): value is BenchMessage => isObject(value) &&
    Object.values(BENCH_MESSAGE_TYPE).some(type => type === value.type) &&
    (value.type !== BENCH_MESSAGE_TYPE.COMPLETE || measured(value));
const isReport = (value: unknown): value is BenchReport => isObject(value) && isObject(value.fixture) &&
    typeof value.fixture.projectId === 'number' && typeof value.fixture.warmUpTime === 'number' &&
    typeof value.fixture.recordingTime === 'number' && value.status === BENCH_STATUS.COMPLETE && measured(value);

const soon = (() => {
    let _soon: Promise<void> | null;
    return () => {
        if (!_soon) {
            _soon = Promise.resolve()
                .then(() => {
                    _soon = null;
                });
        }
        return _soon;
    };
})();

type Listener<T> = (event: T) => void;
class Emitter<Name extends string, T> {
    declare _listeners: Partial<Record<Name, {listener: Listener<T>; context?: object}[]>>;
    constructor () {
        Object.defineProperty(this, '_listeners', {
            value: {},
            enumerable: false
        });
    }
    on (name: Name, listener: Listener<T>, context?: object) {
        const entries = this._listeners[name] || (this._listeners[name] = []);
        entries.push({listener, context});
    }
    off (name: Name, listener: Listener<T> | null, context?: object) {
        const entries = this._listeners[name];
        if (!entries) return;
        for (let i = entries.length - 1; i >= 0; i--) {
            if ((!listener || entries[i].listener === listener) && entries[i].context === context) {
                entries.splice(i, 1);
            }
        }
    }
    emit (name: Name, event: T) {
        const entries = this._listeners[name];
        if (!entries) return;
        for (const {listener, context} of entries) listener.call(context || this, event);
    }
}

class BenchFrameStream extends Emitter<'message', BenchMessage> {
    frame: HTMLIFrameElement & {send?: (message: BenchMessage) => void};
    constructor (frame: HTMLIFrameElement) {
        super();

        this.frame = frame;
        window.addEventListener('message', (message: MessageEvent<unknown>) => {
            if (isMessage(message.data)) this.emit('message', message.data);
        });
    }

    send (message: BenchMessage) {
        if (!this.frame.send) throw new TypeError('Missing frame transport');
        this.frame.send(message);
    }
}

const benchmarkUrlArgs = (args: Timing) => (
    [
        args.projectId,
        args.warmUpTime,
        args.recordingTime
    ].join(',')
);

const BENCH_MESSAGE_TYPE = {
    INACTIVE: 'BENCH_MESSAGE_INACTIVE',
    LOAD: 'BENCH_MESSAGE_LOAD',
    LOADING: 'BENCH_MESSAGE_LOADING',
    WARMING_UP: 'BENCH_MESSAGE_WARMING_UP',
    ACTIVE: 'BENCH_MESSAGE_ACTIVE',
    COMPLETE: 'BENCH_MESSAGE_COMPLETE'
} as const;

class BenchUtil {
    frame: HTMLIFrameElement;
    benchStream: BenchFrameStream;
    benchArgs?: Timing;
    constructor (frame: HTMLIFrameElement) {
        this.frame = frame;
        this.benchStream = new BenchFrameStream(frame);
    }

    setFrameLocation (url: string) {
        if (!this.frame.contentWindow) throw new TypeError('Missing benchmark window');
        this.frame.contentWindow.location.assign(url);
    }

    startBench (args: Timing) {
        this.benchArgs = args;
        this.setFrameLocation(`index.html#${benchmarkUrlArgs(args)}`);
    }

    pauseBench () {
        new Promise(resolve => setTimeout(resolve, 1000))
            .then(() => {
                this.benchStream.emit('message', {
                    type: BENCH_MESSAGE_TYPE.INACTIVE
                });
            });
    }

    resumeBench () {
        if (!this.benchArgs) throw new TypeError('Missing benchmark arguments');
        this.startBench(this.benchArgs);
    }

    renderResults (results: BenchReport) {
        this.setFrameLocation(
            `index.html#view/${btoa(JSON.stringify(results))}`
        );
    }
}

const BENCH_STATUS = {
    INACTIVE: 'BENCH_STATUS_INACTIVE',
    RESUME: 'BENCH_STATUS_RESUME',
    STARTING: 'BENCH_STATUS_STARTING',
    LOADING: 'BENCH_STATUS_LOADING',
    WARMING_UP: 'BENCH_STATUS_WARMING_UP',
    ACTIVE: 'BENCH_STATUS_ACTIVE',
    COMPLETE: 'BENCH_STATUS_COMPLETE'
} as const;

class BenchResult {
    fixture: BenchFixture;
    status: Status;
    frames: BenchReport['frames'];
    opcodes: BenchReport['opcodes'];
    constructor ({fixture, status = BENCH_STATUS.INACTIVE, frames = null, opcodes = null}: Partial<BenchReport> & {fixture: BenchFixture}) {
        this.fixture = fixture;
        this.status = status;
        this.frames = frames;
        this.opcodes = opcodes;
    }
}

class BenchFixture extends Emitter<'result', BenchResult> {
    projectId: number;
    warmUpTime: number;
    recordingTime: number;
    constructor ({
        projectId,
        warmUpTime = 4000,
        recordingTime = 6000
    }: Partial<Timing> & {projectId: number}) {
        super();

        this.projectId = projectId;
        this.warmUpTime = warmUpTime;
        this.recordingTime = recordingTime;
    }

    get id () {
        return `${this.projectId}-${this.warmUpTime}-${this.recordingTime}`;
    }

    run (util: BenchUtil) {
        return new Promise<BenchResult>(resolve => {
            util.benchStream.on('message', message => {
                const result: BenchReport & {fixture: BenchFixture} = {
                    fixture: this,
                    status: BENCH_STATUS.STARTING,
                    frames: null,
                    opcodes: null
                };
                if (message.type === BENCH_MESSAGE_TYPE.INACTIVE) {
                    result.status = BENCH_STATUS.RESUME;
                } else if (message.type === BENCH_MESSAGE_TYPE.LOADING) {
                    result.status = BENCH_STATUS.LOADING;
                } else if (message.type === BENCH_MESSAGE_TYPE.WARMING_UP) {
                    result.status = BENCH_STATUS.WARMING_UP;
                } else if (message.type === BENCH_MESSAGE_TYPE.ACTIVE) {
                    result.status = BENCH_STATUS.ACTIVE;
                } else if (message.type === BENCH_MESSAGE_TYPE.COMPLETE) {
                    result.status = BENCH_STATUS.COMPLETE;
                    result.frames = message.frames;
                    result.opcodes = message.opcodes;
                    resolve(new BenchResult(result));
                    util.benchStream.off('message', null, this);
                }
                this.emit('result', new BenchResult(result));
            }, this);
            util.startBench(this);
        });
    }
}

class BenchSuiteResult extends Emitter<'add', BenchSuiteResult> {
    suite: BenchSuite;
    results: Results;
    constructor ({suite, results = []}: {suite: BenchSuite; results?: Results}) {
        super();

        this.suite = suite;
        this.results = results;

        if (suite) {
            suite.on('result', result => {
                if (result.status === BENCH_STATUS.COMPLETE) {
                    this.results.push(results);
                    this.emit('add', this);
                }
            });
        }
    }
}

class BenchSuite extends Emitter<'result', BenchResult> {
    fixtures: BenchFixture[];
    constructor (fixtures: BenchFixture[] = []) {
        super();

        this.fixtures = fixtures;
    }

    add (fixture: BenchFixture) {
        this.fixtures.push(fixture);
    }

    run (util: BenchUtil) {
        return new Promise<BenchSuiteResult>(resolve => {
            const fixtures = this.fixtures.slice();
            const results: Results = [];
            const push = (result: BenchResult) => {
                result.fixture.off('result', null, this);
                results.push(result);
            };
            const emitResult = this.emit.bind(this, 'result');
            const pop = () => {
                const fixture = fixtures.shift();
                if (fixture) {
                    fixture.on('result', emitResult, this);
                    fixture.run(util)
                        .then(push)
                        .then(pop);
                } else {
                    resolve(new BenchSuiteResult({suite: this, results}));
                }
            };
            pop();
        });
    }
}

class BenchRunner extends Emitter<'result', BenchResult> {
    frame: HTMLIFrameElement;
    suite: BenchSuite;
    util: BenchUtil;
    constructor ({frame, suite}: {frame: HTMLIFrameElement; suite: BenchSuite}) {
        super();

        this.frame = frame;
        this.suite = suite;
        this.util = new BenchUtil(frame);
    }

    run () {
        return this.suite.run(this.util);
    }
}

const viewNames = {
    [BENCH_STATUS.INACTIVE]: 'Inactive',
    [BENCH_STATUS.RESUME]: 'Resume',
    [BENCH_STATUS.STARTING]: 'Starting',
    [BENCH_STATUS.LOADING]: 'Loading',
    [BENCH_STATUS.WARMING_UP]: 'Warming Up',
    [BENCH_STATUS.ACTIVE]: 'Active',
    [BENCH_STATUS.COMPLETE]: 'Complete'
};

class BenchResultView {
    result: BenchReport;
    compare: BenchReport | null;
    benchUtil: BenchUtil;
    dom: HTMLDivElement;
    constructor ({result, benchUtil}: {result: BenchReport; benchUtil: BenchUtil}) {
        this.result = result;
        this.compare = null;
        this.benchUtil = benchUtil;
        this.dom = document.createElement('div');
    }

    update (result: BenchReport) {
        soon().then(() => this.render(result));
    }

    resume () {
        this.benchUtil.resumeBench();
    }

    setFrameLocation (loc: string) {
        this.benchUtil.pauseBench();
        this.benchUtil.setFrameLocation(loc);
    }

    act (ev: MouseEvent) {
        if (
            ev.type === 'click' &&
            ev.button === 0 &&
            !(ev.altKey || ev.ctrlKey || ev.shiftKey || ev.metaKey)
        ) {
            let target = ev.target instanceof Element ? ev.target : null;
            while (target && target.tagName.toLowerCase() !== 'a') {
                target = target.parentElement;
            }
            if (target instanceof HTMLAnchorElement) {
                if (target.href) {
                    this.setFrameLocation(target.href);
                    ev.preventDefault();
                }
            } else if (ev.currentTarget instanceof Element && ev.currentTarget.classList.contains('resume')) {
                this.resume();
            }
        }
    }

    render (newResult = this.result, compareResult = this.compare) {
        const newResultFrames = (newResult.frames ? newResult.frames : []).filter(i => i !== null);
        const blockFunctionFrame = newResultFrames
            .find(frame => frame.name === 'blockFunction');
        const stepThreadsInnerFrame = newResultFrames
            .find(frame => frame.name === 'Sequencer.stepThreads#inner');

        const blocksPerSecond = blockFunctionFrame && stepThreadsInnerFrame ?
            (blockFunctionFrame.executions /
                (stepThreadsInnerFrame.totalTime / 1000)) | 0 :
            0;
        const stepsPerSecond = stepThreadsInnerFrame ?
            (stepThreadsInnerFrame.executions /
                (stepThreadsInnerFrame.totalTime / 1000)) | 0 :
            0;

        const compareResultFrames = (
            compareResult && compareResult.frames ?
                compareResult.frames.filter(i => i !== null) :
                []
        );
        const blockFunctionCompareFrame = compareResultFrames
            .find(frame => frame.name === 'blockFunction');
        const stepThreadsInnerCompareFrame = compareResultFrames
            .find(frame => frame.name === 'Sequencer.stepThreads#inner');

        const compareBlocksPerSecond = blockFunctionCompareFrame && stepThreadsInnerCompareFrame ?
            (blockFunctionCompareFrame.executions /
                (stepThreadsInnerCompareFrame.totalTime / 1000)) | 0 :
            0;
        const compareStepsPerSecond = stepThreadsInnerCompareFrame ?
            (stepThreadsInnerCompareFrame.executions /
                (stepThreadsInnerCompareFrame.totalTime / 1000)) | 0 :
            0;

        const statusName = viewNames[newResult.status];

        this.dom.className = `result-view ${
            viewNames[newResult.status].toLowerCase()
        }`;
        this.dom.onclick = this.act.bind(this);
        let url = `index.html#${benchmarkUrlArgs(newResult.fixture)}`;
        if (newResult.status === BENCH_STATUS.COMPLETE) {
            url = `index.html#view/${btoa(JSON.stringify(newResult))}`;
        }
        let compareUrl = url;
        if (compareResult && compareResult) {
            compareUrl =
                `index.html#view/${btoa(JSON.stringify(compareResult))}`;
        }
        let compareHTML = '';
        if (stepThreadsInnerFrame && stepThreadsInnerCompareFrame) {
            compareHTML = `<a href="${compareUrl}" target="_blank">
                <div class="result-status">
                <div>${compareStepsPerSecond}</div>
                <div>${compareBlocksPerSecond}</div>
                </div>
            </a>`;
        }
        this.dom.innerHTML = `
            <div class="fixture-project">
                <a href="${url}" target="bench_frame"
                    >${newResult.fixture.projectId}</a>
            </div>
            <div class="result-status">
                <div>${stepThreadsInnerFrame ? `steps/s` : ''}</div>
                <div>${blockFunctionFrame ? `blocks/s` : statusName}</div>
            </div>
            <a href="${stepThreadsInnerFrame ? url : ''}" target="_blank">
                <div class="result-status">
                <div>${stepThreadsInnerFrame ? `${stepsPerSecond}` : ''}</div>
                <div>${blockFunctionFrame ? `${blocksPerSecond}` : ''}</div>
                </div>
            </a>
            ${compareHTML}
            <div class="">
            Run for ${newResult.fixture.recordingTime / 1000} seconds after
            ${newResult.fixture.warmUpTime / 1000} seconds
            </div>
        `;

        this.result = newResult;
        return this;
    }
}

class BenchSuiteResultView {
    runner: BenchRunner;
    suite: BenchSuite;
    views: Record<string, BenchResultView>;
    dom: HTMLDivElement;
    constructor ({runner}: {runner: BenchRunner}) {
        const {suite, util} = runner;

        this.runner = runner;
        this.suite = suite;
        this.views = {};
        this.dom = document.createElement('div');

        for (const fixture of suite.fixtures) {
            this.views[fixture.id] = new BenchResultView({
                result: new BenchResult({fixture}),
                benchUtil: util
            });
        }

        suite.on('result', result => {
            this.views[result.fixture.id].update(result);
        });
    }

    render () {
        this.dom.innerHTML = `<div class="legend">
            <span>Project ID</span>
            <div class="result-status">
                <div>steps per second</div>
                <div>blocks per second</div>
            </div>
            <div>Description</div>
        </div>

        <div class="legend">
            <span>&nbsp;</span>
            <div class="result-status">
                <div><a href="#" onclick="window.download(this)">
                    Save Reports
                </a></div>
            </div>
            <div class="result-status">
                <a href="#"><label for="compare-file">Compare Reports<input
                    id="compare-file" type="file"
                    class="compare-file"
                    accept="application/json"
                    onchange="window.upload(this)" />
                </label></a>
            </div>
        </div>`;

        for (const fixture of this.suite.fixtures) {
            this.dom.appendChild(this.views[fixture.id].render().dom);
        }

        return this;
    }
}

let suite: BenchSuite;
let suiteView: BenchSuiteResultView;

window.upload = function (_this) {
    if (!_this.files?.length) {
        return;
    }
    const reader = new FileReader();
    reader.onload = function () {
        if (typeof reader.result !== 'string') return;
        const report: unknown = JSON.parse(reader.result);
        if (!isObject(report) || !isArray(report.results)) return;
        const reports = report.results.filter(isReport);
        Object.values(suiteView.views)
            .forEach(view => {
                const sameFixture = reports.find(result => (
                    result.fixture.projectId ===
                        view.result.fixture.projectId &&
                    result.fixture.warmUpTime ===
                        view.result.fixture.warmUpTime &&
                    result.fixture.recordingTime ===
                        view.result.fixture.recordingTime
                ));

                if (sameFixture) {
                    if (
                        view.result && view.result.frames &&
                        view.result.frames.length > 0
                    ) {
                        view.render(view.result, sameFixture);
                    } else {
                        view.compare = sameFixture;
                    }
                }
            });
    };
    reader.readAsText(_this.files[0]);
};

window.download = function (_this) {
    const blob = new Blob([JSON.stringify({
        meta: {
            source: 'Scratch VM Benchmark Suite',
            version: 1
        },
        results: Object.values(suiteView.views)
            .map(view => view.result)
            .filter(view => view.status === BENCH_STATUS.COMPLETE)
    })], {type: 'application/json'});

    _this.download = 'scratch-vm-benchmark.json';
    _this.href = URL.createObjectURL(blob);
};

window.onload = function () {
    suite = new BenchSuite();

    const add = (projectId: number, warmUp = 0, recording = 5000) => {
        suite.add(new BenchFixture({
            projectId,
            warmUpTime: warmUp,
            recordingTime: recording
        }));
    };

    const standard = (projectId: number) => {
        add(projectId, 0, 5000);
        add(projectId, 5000, 5000);
    };

    add(130041250, 0, 2000); // floating blocks
    add(130041250, 4000, 6000);

    add(14844969, 0, 2000); // scratch cats
    add(14844969, 1000, 6000);

    standard(173918262); // bouncy heros
    standard(155128646); // stacky build
    standard(89811578); // solar system
    standard(139193539); // pixel art maker
    standard(187694931); // spiralgraph
    standard(219313833); // sensing_touching benchmark
    standard(236115215); // touching color benchmark
    standard(238750909); // bob ross painting (heavy pen stamp)

    const frame = document.getElementsByTagName('iframe')[0];
    const runner = new BenchRunner({frame, suite});
    const resultsView = suiteView = new BenchSuiteResultView({runner}).render();

    document.getElementsByClassName('suite-results')[0]
        .appendChild(resultsView.dom);

    runner.run();
};
