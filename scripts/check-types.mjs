import path from 'node:path';
import ts from 'typescript';

const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: diagnostic => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    }
});
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const errors = new Set();
const report = (file, node, message) => {
    const {line, character} = file.getLineAndCharacterOfPosition(node.getStart(file));
    errors.add(`${path.relative(process.cwd(), file.fileName)}:${line + 1}:${character + 1} ${message}`);
};
const containsAny = (type, seen = new Set()) => {
    if (type.flags & ts.TypeFlags.Any) return true;
    if (seen.has(type)) return false;
    seen.add(type);
    if (type.isUnionOrIntersection()) return type.types.some(t => containsAny(t, seen));
    if (type.objectFlags & ts.ObjectFlags.Reference) {
        return checker.getTypeArguments(type).some(t => containsAny(t, seen));
    }
    return false;
};
const assignedToUnknown = node => {
    const awaited = ts.isAwaitExpression(node.parent);
    const binding = awaited ? node.parent.parent : node.parent;
    if (!ts.isVariableDeclaration(binding) || !binding.type) return false;
    if (binding.type.kind === ts.SyntaxKind.UnknownKeyword) return true;
    return !awaited && ts.isTypeReferenceNode(binding.type) && binding.type.typeName.getText() === 'Promise' &&
        binding.type.typeArguments?.[0]?.kind === ts.SyntaxKind.UnknownKeyword;
};
const inspect = (file, declaration = false) => {
    const visit = node => {
        if (node.kind === ts.SyntaxKind.AnyKeyword) report(file, node, 'Explicit any');
        if (!declaration) {
            const binding = ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node) ||
                ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node) || ts.isImportEqualsDeclaration(node) ||
                ts.isImportSpecifier(node) || ts.isImportClause(node) || ts.isNamespaceImport(node);
            if (binding && node.name && ts.isIdentifier(node.name)) {
                const type = checker.getTypeAtLocation(node.name);
                if (containsAny(type)) report(file, node.name, `${node.name.text} inferred as ${checker.typeToString(type)}`);
            }
            if (ts.isIdentifier(node) && ts.isExpressionNode(node) && !ts.isTypeNode(node.parent) &&
                !ts.isPropertyAccessExpression(node.parent) && !assignedToUnknown(node)) {
                const type = checker.getTypeAtLocation(node);
                if (containsAny(type)) report(file, node, `${node.text} used as ${checker.typeToString(type)}`);
            }
            if (ts.isVariableDeclaration(node) && node.initializer && node.type) {
                const signatures = checker.getTypeAtLocation(node.initializer).getCallSignatures();
                if (signatures.some(signature => containsAny(checker.getReturnTypeOfSignature(signature))) &&
                    checker.getTypeAtLocation(node.name).getCallSignatures().length) {
                    report(file, node, 'Typed alias for a function returning any');
                }
            }
            if (ts.isFunctionLike(node)) {
                const signature = checker.getSignatureFromDeclaration(node);
                if (signature && containsAny(checker.getReturnTypeOfSignature(signature))) {
                    report(file, node, 'Return type contains any');
                }
            }
            if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isAwaitExpression(node) ||
                ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) {
                const type = checker.getTypeAtLocation(node);
                if (containsAny(type) && !assignedToUnknown(node)) {
                    report(file, node, `${node.getText(file)} has type ${checker.typeToString(type)}`);
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
};
for (const name of program.getRootFileNames()) inspect(program.getSourceFile(name));
const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)];
if (!diagnostics.length) {
    const result = program.emit(undefined, (name, text) => {
        if (name.endsWith('.d.ts')) inspect(ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true), true);
    }, undefined, true);
    diagnostics.push(...result.diagnostics);
}
if (diagnostics.length) console.error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: file => file,
    getCurrentDirectory: process.cwd,
    getNewLine: () => '\n'
}));
for (const error of errors) console.error(error);
if (diagnostics.length || errors.size) process.exitCode = 1;
else console.log(`Checked ${program.getRootFileNames().length} TypeScript sources and their declarations`);
