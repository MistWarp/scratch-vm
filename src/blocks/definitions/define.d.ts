import {IntermediateInput} from '../../compiler/intermediate';

export type Value = string | number | boolean;

export interface Input<Run = any, Node = any> {
    readonly kind: 'number' | 'index' | 'text' | 'boolean' | 'any' | 'field';
    readonly name: string;
    readonly type: number | null;
    readonly cast: string;
    readonly valueType: 'number' | 'string' | 'boolean' | null;
    readonly runs?: Run;
    readonly compiles?: Node;
}

export type Inputs = Record<string, Input>;
export type RunValues<I extends Inputs> = {[K in keyof I]: I[K] extends Input<infer Run, any> ? Run : never};
export type InputNodes<I extends Inputs> = {[K in keyof I]: I[K] extends Input<any, infer Node> ? Node : never};

export interface Template {
    readonly strings: TemplateStringsArray;
    readonly holes: readonly Source[];
}

export interface Local {
    readonly js: string;
    readonly precedence: number;
}

export type Source = Template | IntermediateInput | Local | string | number;

export interface CompileContext {
    temp(): Local;
}

export interface BlockDefinition<I extends Inputs, Nodes = InputNodes<I>> {
    ir?: string;
    inputs: I;
    variadic?: string;
    savedAsPairs?: boolean;
    returns: number;
    shortCircuits?: boolean;
    wrapsAround?: boolean;
    foldable?: false | ((values: RunValues<I>) => boolean);
    run(values: RunValues<I>): Value;
    lower?(inputs: InputNodes<I>): {returns: number; inputs: Nodes} | IntermediateInput;
    narrow?(inputs: Nodes): number;
    simplify?(inputs: Nodes): IntermediateInput | void;
    compile(inputs: Nodes, context: CompileContext): Source;
}

export interface Block extends BlockDefinition<any, any> {
    kind: 'block';
}

export interface Constant {
    kind: 'constant';
    value: Value;
    savedAs?: string;
}

export interface Choice {
    kind: 'choice';
    field: string;
    choices: Map<string, Block>;
}

export type Definition = Block | Constant | Choice;

export function number(name: string): Input<number, IntermediateInput>;
export function index(name: string): Input<number, IntermediateInput>;
export function text(name: string): Input<string, IntermediateInput>;
export function boolean(name: string): Input<boolean, IntermediateInput>;
export function any(name: string): Input<Value, IntermediateInput>;
export function field(name: string): Input<string, string>;

export function block<I extends Inputs, Nodes = InputNodes<I>>(definition: BlockDefinition<I, Nodes>): Block;
export function constant(value: Value, options?: {savedAs?: string}): Constant;
export function chooseByField(name: string, choices: Record<string, Block>): Choice;
export function operandCount(mutation: {itemcount?: string} | null | undefined): number;
export function createPrimitive(definition: Definition): (args: Record<string, any>) => Value;

export function js(strings: TemplateStringsArray, ...holes: Source[]): Template;
