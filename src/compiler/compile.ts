import type IR = require('./intermediate');
import type Target = require('../sprites/rendered-target');
type Script = InstanceType<typeof IR.IntermediateScript>;
type Representation = InstanceType<typeof IR.IntermediateRepresentation>;
type Factory = NonNullable<Script['cachedCompileResult']>;
interface Thread {
    target: Target;
    blockContainer: Target['blocks'];
    topBlock: string;
    stackClick: boolean;
}
declare function require (path: './irgen'): {IRGenerator: new (thread: Thread) => {generate (): Representation}};
declare function require (path: './iroptimizer'): {IROptimizer: new (ir: Representation) => {optimize (): void}};
declare function require (path: './jsgen'): new (script: Script, ir: Representation, target: Target) => {compile (): Factory};
declare function require (path: './irreuse'): (script: Script) => void;

const {IRGenerator} = require('./irgen');
const {IROptimizer} = require('./iroptimizer');
const JSGenerator = require('./jsgen');
const reuseValues = require('./irreuse');

const compile = (thread: Thread) => {
    const irGenerator = new IRGenerator(thread);
    const ir = irGenerator.generate();

    const irOptimizer = new IROptimizer(ir);
    irOptimizer.optimize();

    const procedures: Record<string, Factory> = {};
    const target = thread.target;

    const compileScript = (script: Script) => {
        if (script.cachedCompileResult) {
            return script.cachedCompileResult;
        }

        reuseValues(script);
        const compiler = new JSGenerator(script, ir, target);
        const result = compiler.compile();
        script.cachedCompileResult = result;
        return result;
    };

    const entry = compileScript(ir.entry);

    for (const procedureVariant of Object.keys(ir.procedures)) {
        const procedureData = ir.procedures[procedureVariant];
        const procedureTree = compileScript(procedureData);
        procedures[procedureVariant] = procedureTree;
    }

    return {
        startingFunction: entry,
        yields: ir.entry.yields,
        procedures,
        procedureCodes: Object.keys(procedures),
        executableHat: ir.entry.executableHat
    };
};

export = compile;
