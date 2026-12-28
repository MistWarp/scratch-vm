import type IR = require('./intermediate');
import type Target = require('../sprites/rendered-target');
type Script = InstanceType<typeof IR.IntermediateScript>;
type Representation = InstanceType<typeof IR.IntermediateRepresentation>;
type Factory = NonNullable<Script['cachedCompileResult']>;
import generator = require('./irgen');
type Thread = ConstructorParameters<typeof generator.IRGenerator>[0];
const {IRGenerator} = generator;
import optimizer = require('./iroptimizer');
const {IROptimizer} = optimizer;
declare function require (path: './jsgen'): new (script: Script, ir: Representation, target: Target) => {compile (): Factory};
const JSGenerator = require('./jsgen');
import reuseValues = require('./irreuse');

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
