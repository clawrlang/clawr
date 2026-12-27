import { Context, Declaration, Expression, Statement } from '@/model'
import { FunctionName } from '@/model/function-name'
import {
    AnyIsolationLevel,
    ISOLATED,
    IsolationLevel,
    SHARED,
    UNIQUE,
    UNKNOWN,
} from '@/model/isolation-level'
import { DataLiteral } from '@/model/literals'
import {
    Parameter,
    recordParameterDeclarationHighlight,
} from '@/model/parameter'
import { ReturnStatement } from '@/model/return-statement'
import { Scope } from '@/model/scope'
import { SelfAssignment } from '@/model/self-assignment'
import { TypeConstraintDeclaration } from '@/model/type-constraint-declaration'
import { FieldSet, RCTypeSet, StringSet, ValueSet } from '@/model/value-set'
import { SourceCodeSpan } from '@/tools/diagnostics'
import { mapFilter } from '@/tools/map-filter'
import { Result } from '@/tools/result'
import { SemanticErrorResult, SemanticResult } from '@/tools/source-result'
import * as cir from '@clawr/cir'

export class FunctionDeclaration implements Declaration {
    private standardLibraryScope?: Scope

    private constructor(
        public readonly annotations: string[],
        public readonly baseName: string,
        public readonly parameters: Parameter[],
        public readonly result:
            | {
                  type: TypeConstraintDeclaration
                  isolationLevel: IsolationLevel | UNIQUE
              }
            | undefined,
        public readonly implementation: FunctionImplementation,
        public readonly span?: SourceCodeSpan,
        public readonly nameSpan?: SourceCodeSpan,
    ) {}

    static create({
        annotations,
        baseName,
        parameters,
        result,
        implementation,
        span,
        nameSpan,
    }: {
        annotations: string[]
        baseName: string
        parameters: Parameter[]
        result:
            | {
                  type: TypeConstraintDeclaration
                  isolationLevel: IsolationLevel | UNIQUE
              }
            | undefined
        implementation: FunctionImplementation
        span?: SourceCodeSpan
        nameSpan?: SourceCodeSpan
    }): FunctionDeclaration {
        return new FunctionDeclaration(
            annotations,
            baseName,
            parameters,
            result,
            implementation,
            span,
            nameSpan,
        )
    }

    name() {
        return FunctionName.create({
            baseName: this.baseName,
            arity: this.parameters.length,
            labels: mapFilter(this.parameters, (p) => p.label),
        })
    }

    resultIsolationLevel(context: Context): SemanticResult<AnyIsolationLevel> {
        if (this.result) return this.declaredResultIsolationLevel(context)
        if (this.implementation.kind !== 'implicit-return')
            throw new Error(
                `unable to infer isolation level for ${this.baseName}`,
            )
        context = this.inferenceContext(context)
        const scope = this.scopeAddingParameters(context)
        if (scope.isError) return scope
        return this.implementation.expression.isolationLevel({
            ...context,
            scope: scope.value,
        })
    }

    private declaredResultIsolationLevel(
        context: Context,
    ): SemanticResult<IsolationLevel | UNIQUE> {
        if (!this.result) throw new Error('Function has no declared result')
        if (
            this.result.type instanceof StringSet ||
            this.result.type instanceof FieldSet
        ) {
            if (this.result.isolationLevel === SHARED)
                return this.externNotAllowed(
                    `A ${this.result.type instanceof StringSet ? 'string' : 'field'} value cannot be shared with ref`,
                )
            return Result.value(ISOLATED)
        }
        if (
            this.result.type instanceof RCTypeSet &&
            context.scope.objectDeclaration(this.result.type.type)?.opaque
        ) {
            if (this.result.isolationLevel === ISOLATED)
                return this.externNotAllowed(
                    `${this.result.type.type.name} results must be shared`,
                )
            return Result.value(SHARED)
        }
        return Result.value(this.result.isolationLevel)
    }

    type(context: Context): SemanticResult<ValueSet | undefined> {
        if (this.result)
            return Result.value(context.scope.canonicalType(this.result.type))
        if (this.implementation.kind === 'implicit-return') {
            context = this.inferenceContext(context)
            const scope = this.scopeAddingParameters(context)
            if (scope.isError) return scope
            return this.implementation.expression.currentValue(
                this.bodyContext({ ...context, scope: scope.value }),
            )
        }
        return Result.ok
    }

    registerDeclaration(context: Context): void {
        if (context.scope.isStandardLibraryScope())
            this.standardLibraryScope = context.scope
        context.scope.rootScope.addFunctionDeclaration(this)
    }

    private inferenceContext(context: Context): Context {
        return this.standardLibraryScope
            ? { ...context, scope: this.standardLibraryScope }
            : context
    }

    emitDeclaration(context: Context): SemanticResult {
        const annotations = this.validateAnnotations()
        if (annotations.isError) return annotations

        this.registerDeclaration(context)
        if (this.result) {
            const isolation = this.resultIsolationLevel(context)
            if (isolation.isError) return isolation
        }
        if (this.implementation.kind === 'extern') {
            for (const param of this.parameters)
                recordParameterDeclarationHighlight(
                    context.highlightRecorder,
                    param,
                )
            return Result.ok
        }

        const bodyContextResult = this.makeBodyContext(context)
        if (bodyContextResult.isError) return bodyContextResult
        const bodyContext = bodyContextResult.value

        const body =
            this.implementation.kind === 'body'
                ? this.implementation.statements
                : [
                      ReturnStatement.create({
                          value: this.implementation.expression,
                          span: undefined as any,
                      }),
                  ]

        const bodyResult = SemanticResult.collect(
            body.map((stmt) => stmt.emitStatement(bodyContext)),
        )
        if (bodyResult.isError) return bodyResult

        if (
            this.implementation.kind === 'body' &&
            !body.some((stmt) => stmt instanceof ReturnStatement)
        )
            bodyContext.scope.releaseVariables()

        const returnTypeResult = this.returnType(bodyContext)
        if (returnTypeResult.isError) return returnTypeResult
        const returnType = returnTypeResult.value

        const cirFuncDecl: cir.Declaration = {
            kind: 'FUNCTION_DECL',
            ...(context.scope.namespace && {
                namespace: context.scope.namespace,
            }),
            baseName: this.baseName,
            labels: mapFilter(this.parameters, (p) => p.label),
            parameters: this.parameters.map((param) => ({
                name: param.varName,
                type: context.scope.toCIRType(param.type!),
            })),
            returnType,
            body: bodyContext.scope.emitted,
        }
        context.scope.rootScope.emitted.push(cirFuncDecl)
        return Result.ok
    }

    emitMethod(
        context: Context,
    ): SemanticResult<cir.Declaration & { kind: 'FUNCTION_DECL' }> {
        if (context.scope.isStandardLibraryScope())
            this.standardLibraryScope = context.scope
        const annotations = this.validateAnnotations()
        if (annotations.isError) return annotations

        if (this.implementation.kind === 'extern')
            return this.externNotAllowed('Methods cannot be extern')

        const bodyContextResult = this.makeBodyContext(context)
        if (bodyContextResult.isError) return bodyContextResult
        const bodyContext = bodyContextResult.value

        const body =
            this.implementation.kind === 'body'
                ? this.implementation.statements
                : [
                      ReturnStatement.create({
                          value: this.implementation.expression,
                          span: this.implementation.expression.span,
                      }),
                  ]

        const bodyResult = SemanticResult.collect(
            body.map((stmt) => stmt.emitStatement(bodyContext)),
        )
        if (bodyResult.isError) return bodyResult

        if (
            this.implementation.kind === 'body' &&
            !body.some((stmt) => stmt instanceof ReturnStatement)
        )
            bodyContext.scope.releaseVariables()

        const returnTypeResult = this.returnType(bodyContext)
        if (returnTypeResult.isError) return returnTypeResult
        const returnType = returnTypeResult.value

        const cirFuncDecl: cir.Declaration = {
            kind: 'FUNCTION_DECL',
            baseName: this.baseName,
            labels: mapFilter(this.parameters, (p) => p.label),
            parameters: this.parameters.map((param) => ({
                name: param.varName,
                type: context.scope.toCIRType(param.type!),
            })),
            returnType,
            body: bodyContext.scope.emitted,
        }

        return Result.value(cirFuncDecl)
    }

    emitInitializer(context: Context): SemanticResult<
        cir.Declaration & {
            kind: 'FUNCTION_DECL'
            returnType: { universe: 'void' }
        }
    > {
        const annotations = this.validateAnnotations()
        if (annotations.isError) return annotations

        if (this.implementation.kind === 'extern')
            return this.externNotAllowed('Initializers cannot be extern')
        const bodyContextResult = this.makeBodyContext(context)
        if (bodyContextResult.isError) return bodyContextResult
        const bodyContext = bodyContextResult.value

        if (
            this.implementation.kind === 'implicit-return' &&
            !(this.implementation.expression instanceof DataLiteral)
        )
            return SemanticErrorResult.failure(
                'Cannot assign to `self`',
                this.implementation.expression.span,
            )

        const bodyResult = this.makeInitializerBody()
        if (bodyResult.isError) return bodyResult
        const body = bodyResult.value

        const bodyMapResult = SemanticResult.collect(
            body.map((stmt) => stmt.emitStatement(bodyContext)),
        )
        if (bodyMapResult.isError) return bodyMapResult

        if (
            this.implementation.kind === 'body' &&
            !body.some((stmt) => stmt instanceof ReturnStatement)
        )
            bodyContext.scope.releaseVariables()

        const cirFuncDecl = {
            kind: 'FUNCTION_DECL',
            baseName: this.baseName,
            labels: mapFilter(this.parameters, (p) => p.label),
            parameters: this.parameters.map((param) => ({
                name: param.varName,
                type: context.scope.toCIRType(param.type!),
            })),
            returnType: { universe: 'void' } as const,
            body: bodyContext.scope.emitted,
        } satisfies cir.Declaration

        return Result.value(cirFuncDecl)
    }

    private externNotAllowed(message: string) {
        return SemanticErrorResult.failure(
            message,
            this.span ?? {
                start: { line: 1, column: 1 },
                end: { line: 1, column: 1 },
            },
        )
    }

    private makeInitializerBody(): SemanticResult<Statement[]> {
        if (this.implementation.kind === 'extern')
            return this.externNotAllowed('Initializers cannot be extern')

        if (this.implementation.kind === 'body')
            return Result.value(this.implementation.statements)

        if (!(this.implementation.expression instanceof DataLiteral))
            return SemanticErrorResult.failure(
                'Cannot assign to `self`',
                this.implementation.expression.span,
            )
        return Result.value([
            SelfAssignment.create({
                value: this.implementation.expression,
                span: this.implementation.expression.span,
            }),
        ])
    }

    private makeBodyContext(context: Context): SemanticResult<Context> {
        if (this.implementation.kind === 'extern')
            throw new Error('Function is extern')

        const parameterScopeResult = this.scopeAddingParameters(context)
        if (parameterScopeResult.isError) return parameterScopeResult
        const contextWithParameters = {
            ...context,
            scope: parameterScopeResult.value,
        }

        const self = context.scope.selfVariable()
        const explicitType =
            this.implementation.kind === 'implicit-return' && self
                ? RCTypeSet.create({
                      type: (self.type as RCTypeSet).type,
                  })
                : undefined

        if (this.result || this.implementation.kind === 'body') {
            const isolation = this.result
                ? this.declaredResultIsolationLevel(context)
                : undefined
            if (isolation?.isError) return isolation
            const bodyContext = this.bodyContext({
                ...context,
                scope: parameterScopeResult.value,
                calleeResult: this.result && {
                    type: context.scope.canonicalType(this.result.type),
                    isolationLevel: isolation!.value,
                },
            })
            return Result.value(bodyContext)
        } else {
            const collected = SemanticResult.collect([
                this.implementation.expression.isolationLevel(
                    contextWithParameters,
                ),
                // TODO: ??
                this.implementation.expression.currentValue({
                    ...contextWithParameters,
                    explicitType: explicitType,
                }),
            ])
            if (collected.isError) return collected
            const [isolationLevel, type] = collected.value
            if (isolationLevel === UNKNOWN)
                return SemanticErrorResult.failure(
                    'Returning UNKNOWN value',
                    this.implementation.expression.span,
                )
            const bodyContext = this.bodyContext({
                ...context,
                scope: parameterScopeResult.value,
                calleeResult: { isolationLevel, type },
            })
            return Result.value(bodyContext)
        }
    }

    private scopeAddingParameters(context: Context): SemanticResult<Scope> {
        const parameterScope = context.scope.createChildScope()
        for (const param of this.parameters) {
            const typeResult = param.defaultValue
                ? param.defaultValue.currentValue(context)
                : param.type
                  ? Result.value(param.type)
                  : SemanticErrorResult.failure(
                        `Parameter ${param.varName} must have either an explicit value set or a default value.`,
                        param.span,
                    )
            if (typeResult.isError) return typeResult
            const opaque =
                typeResult.value instanceof RCTypeSet &&
                context.scope.objectDeclaration(typeResult.value.type)?.opaque
            if (opaque && param.isolationLevel === 'ISOLATED')
                return SemanticErrorResult.failure(
                    `${typeResult.value instanceof RCTypeSet ? typeResult.value.type.name : 'Opaque service'} parameters must be shared`,
                    param.span,
                )
            parameterScope.addVariableDeclaration(param.varName, {
                isImmutable: param.isImmutable,
                isolationLevel: opaque ? SHARED : param.isolationLevel,
                type: context.scope.canonicalType(typeResult.value),
            })
            recordParameterDeclarationHighlight(
                context.highlightRecorder,
                param,
            )
        }
        return Result.value(parameterScope)
    }

    private returnType(
        context: Context,
    ): SemanticResult<cir.ValueSet | { universe: 'void' }> {
        if (this.result)
            return Result.value(context.scope.toCIRType(this.result.type))
        if (this.implementation.kind === 'body')
            return Result.value({ universe: 'void' })
        if (this.implementation.kind === 'extern')
            throw new Error('Function is extern')
        const typeResult = this.implementation.expression.currentValue(context)
        if (typeResult.isError) return typeResult
        return Result.value(context.scope.toCIRType(typeResult.value))
    }

    private bodyContext(context: Context): Context {
        const scope = context.scope.createChildScope()
        return {
            ...context,
            scope,
            returnScope: scope,
        }
    }

    validateAnnotations(): SemanticResult {
        const unknown = this.annotations.find(
            (annotation) => annotation !== '@open' && annotation !== '@helper',
        )
        if (unknown)
            return SemanticErrorResult.failure(
                `Unknown annotation: ${unknown}`,
                this.span ?? {
                    start: { line: 1, column: 1 },
                    end: { line: 1, column: 1 },
                },
            )
        if (
            this.annotations.includes('@open') &&
            this.annotations.includes('@helper')
        )
            return SemanticErrorResult.failure(
                'The same function cannot be both @open and @helper',
                this.span ?? {
                    start: { line: 1, column: 1 },
                    end: { line: 1, column: 1 },
                },
            )
        return Result.ok
    }
}

type FunctionImplementation =
    /** Extern = Implemented by the runtime; has no body and emits no declaration. */
    | { kind: 'extern' }
    | {
          kind: 'implicit-return'
          expression: Expression
      }
    | {
          kind: 'body'
          statements: Statement[]
      }
