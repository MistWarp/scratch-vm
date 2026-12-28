import type Thread = require('../engine/thread');
declare const process: {argv: string[]};
declare function require (name: 'fs'): {readFileSync (file: string): Uint8Array};
declare function require (name: '../index'): new () => {
    runtime: {on (event: 'SAY', handler: (target: Thread['target'], type: string, text: string) => void): void;
        threads: Thread[]};
    setCompatibilityMode (enabled: boolean): void;
    clear (): void;
    loadProject (buffer: Uint8Array): Promise<void>;
    start (): void;
    greenFlag (): void;
    stopAll (): void;
    quit (): void;
};

const fs = require('fs');
const VirtualMachine = require('../index');

/* eslint-env node */
/* eslint-disable no-console */

const file = process.argv[2];
if (!file) {
    throw new Error('Invalid file');
}

const runProject = async (buffer: Uint8Array) => {
    const vm = new VirtualMachine();
    vm.runtime.on('SAY', (target, type, text) => {
        console.log(text);
    });
    vm.setCompatibilityMode(true);
    vm.clear();
    await vm.loadProject(buffer);
    vm.start();
    vm.greenFlag();
    await new Promise<void>(resolve => {
        const interval = setInterval(() => {
            let active = 0;
            const threads = vm.runtime.threads;
            for (let i = 0; i < threads.length; i++) {
                if (!threads[i].updateMonitor) {
                    active += 1;
                }
            }
            if (active === 0) {
                clearInterval(interval);
                resolve();
            }
        }, 50);
    });
    vm.stopAll();
    vm.quit();
};

runProject(fs.readFileSync(file));
