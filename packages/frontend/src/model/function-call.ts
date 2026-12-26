import { Context, Expression, Statement, isStorage } from '@/model'
import { FieldCall, isFieldCallName } from '@/model/field-call'
import { FunctionDeclaration } from '@/model/function-declaration'
import { FunctionName } from '@/model/function-name'
import { AnyIsolationLevel, ISOLATED, UNIQUE } from '@/model/isolation-level'
import { TypeName } from '@/model/type-name'
import {
    FieldSet,
    IntegerSet,
    RCTypeSet,
    RealSet,
    StringSet,
    TruthvalueSet,
    ValueSet,
    canAssignValue,
} from '@/model/value-set'
import { VariableReference } from '@/model/variable-reference'
import { SourceCodeSpan } from '@/tools/diagnostics'
import { mapFilter } from '@/tools/map-filter'
import { Result, SuccessResult } from '@/tools/result'
import { SemanticErrorResult, SemanticResult } from '@/tools/source-result'
import * as cir from '@clawr/cir'

export class FunctionCall implements Expression, Statement {
    private arguments: Expression[]

    private constructor(
        private readonly name: FunctionName,
        private readonly recipient: Expression | undefined,
        args: Expression[],
        public readonly span: SourceCodeSpan,
        private readonly nameSpan: SourceCodeSpan,
    ) {
        this.arguments = args
    }

    static create({
        baseName,
        recipient,
        arguments: args,
        span,
        nameSpan,
    }: {
        baseName: string
        recipient?: Expression
        arguments: { label?: string; value: Expression }[]
        span: SourceCodeSpan
        nameSpan?: SourceCodeSpan
    }): FunctionCall {
        return new FunctionCall(
            FunctionName.create({
                baseName,
                labels: mapFilter(args, (arg) => arg.label),
                arity: args.length,
            }),
            recipient,
            args.map((arg) => arg.value),
            span,
            nameSpan ?? span,
        )
    }

    withTarget(target: Expression) {
        return new FunctionCall(
            this.name,
            target,
            this.arguments,
            this.span,
            this.nameSpan,
        )
    }

    private fieldCall(context: Context): FieldCall | undefined {
        if (this.recipient || context.scope.functionDeclaration(this.name))
            return undefined
        const { baseName, labels } = this.name.toCIR()
        if (labels?.length || !isFieldCallName(baseName)) return undefined
        return new FieldCall(baseName, this.arguments, this.span)
    }

    isEffectivelyConst(): SuccessResult<true> {
        return Result.true
    }

    isolationLevel(context: Context): SemanticResult<AnyIsolationLevel> {
        const fieldCall = this.fieldCall(context)
        if (fieldCall) return fieldCall.isolationLevel()
        if (this.name.toString() === 'copy(of:)') return Result.value(UNIQUE)

        if (this.recipient) {
            const result = this.currentValue(context)
            if (result.isError) return result
            if (result.value instanceof StringSet) return Result.value(ISOLATED)
            const type = this.recipient.type(context)
            if (type.isError) return type
            if (!(type.value instanceof RCTypeSet)) return Result.value(UNIQUE)
            const found = context.scope
                .objectDeclaration(type.value.type)
                ?.lookupMethod(this.name, context)
            const data = context.scope.dataDeclaration(type.value.type)
            const dataMethod = data?.lookupMethod(this.name, context)
            return found
                ? found.declaration.resultIsolationLevel(
                      found.owner.injectSelf(context),
                  )
                : dataMethod
                  ? dataMethod.resultIsolationLevel(data!.injectSelf(context))
                  : Result.value(UNIQUE)
        }

        const decl = context.scope.functionDeclaration(this.name)
        if (!decl)
            return SemanticErrorResult.failure(
                `unknown function ${this.name.toString()}`,
                this.span,
            )
        return decl.resultIsolationLevel(context)
    }

    type(context: Context): SemanticResult<ValueSet> {
        const fieldCall = this.fieldCall(context)
        if (fieldCall) return fieldCall.type(context)
        if (this.recipient) {
            const recipientTypeResult = this.recipient.type(context)
            if (recipientTypeResult.isError) return recipientTypeResult
            const recipientType = recipientTypeResult.value
            if (!(recipientType instanceof RCTypeSet))
                return SemanticErrorResult.failure(
                    'Recipient must be rc-type',
                    this.recipient.span,
                )

            const interfaceDecl = context.scope.interfaceDeclaration(
                recipientType.type,
            )
            if (interfaceDecl) {
                const required = interfaceDecl.method(this.name, context)
                if (!required)
                    return SemanticErrorResult.failure(
                        `Method declaration not found: ${this.name.toString()}`,
                        this.span,
                    )
                if (required.usesSelf())
                    return SemanticErrorResult.failure(
                        'Methods involving Self cannot be called on a trait-typed value',
                        this.span,
                    )
                return required.result
                    ? Result.value(required.result)
                    : SemanticErrorResult.failure(
                          `Method has no result set: ${this.name.toString()}`,
                          this.span,
                      )
            }

            const typeDecl = context.scope.objectDeclaration(recipientType.type)
            const dataDecl = context.scope.dataDeclaration(recipientType.type)
            if (!typeDecl && !dataDecl)
                return SemanticErrorResult.failure(
                    'Unknown type',
                    this.recipient.span,
                )

            const found = typeDecl?.lookupMethod(this.name, context)
            const dataMethod = dataDecl?.lookupMethod(this.name, context)
            if (!found)
                if (!dataMethod)
                    return SemanticErrorResult.failure(
                        `Method declaration not found: ${this.name.toString()}`,
                        this.span,
                    )

            const method = found?.declaration ?? dataMethod!
            const access = this.checkHelperAccess(
                method,
                found?.owner.name ?? dataDecl!.name,
                context,
            )
            if (access.isError) return access
            const methodContext = found
                ? found.owner.injectSelf(context)
                : dataDecl!.injectSelf(context)
            const typeResult = method.type(methodContext)
            if (typeResult.isError) return typeResult
            if (!typeResult.value)
                return SemanticErrorResult.failure(
                    `Method has no result set: ${this.name.toString()}`,
                    this.span,
                )
            return Result.value(typeResult.value)
        } else {
            if (this.name.toString() === 'copy(of:)') {
                const valueResult = this.arguments[0].currentValue(context)
                if (valueResult.isError) return valueResult
                const value = valueResult.value
                if (
                    value instanceof RCTypeSet &&
                    context.scope.objectDeclaration(value.type)?.opaque
                )
                    return SemanticErrorResult.failure(
                        'Opaque services cannot be copied',
                        this.span,
                    )
                return value instanceof RCTypeSet
                    ? Result.value(value)
                    : SemanticErrorResult.failure(
                          'not a reference-counted type',
                          this.span,
                      )
            }

            const decl = context.scope.functionDeclaration(this.name)
            if (!decl)
                return SemanticErrorResult.failure(
                    `Function declaration not found: ${this.name.toString()}`,
                    this.span,
                )

            const typeResult = decl.type(context)
            if (typeResult.isError) return typeResult
            if (!typeResult.value)
                return SemanticErrorResult.failure(
                    `Function declaration has no result set: ${this.name.toString()}`,
                    this.span,
                )
            return Result.value(typeResult.value)
        }
    }

    currentValue(context: Context): SemanticResult<ValueSet> {
        const fieldCall = this.fieldCall(context)
        if (fieldCall) return fieldCall.currentValue(context)
        if (this.recipient) {
            const recipientTypeResult = this.recipient.type(context)
            if (recipientTypeResult.isError) return recipientTypeResult
            const recipientType = recipientTypeResult.value
            if (!(recipientType instanceof RCTypeSet))
                return SemanticErrorResult.failure(
                    'Recipient must be rc-type',
                    this.recipient.span,
                )

            const interfaceDecl = context.scope.interfaceDeclaration(
                recipientType.type,
            )
            if (interfaceDecl) {
                const required = interfaceDecl.method(this.name, context)
                if (!required)
                    return SemanticErrorResult.failure(
                        `Method declaration not found: ${this.name.toString()}`,
                        this.span,
                    )
                if (required.usesSelf())
                    return SemanticErrorResult.failure(
                        'Methods involving Self cannot be called on a trait-typed value',
                        this.span,
                    )
                return required.result
                    ? Result.value(required.result)
                    : SemanticErrorResult.failure(
                          `Method has no result set: ${this.name.toString()}`,
                          this.span,
                      )
            }

            const typeDecl = context.scope.objectDeclaration(recipientType.type)
            const dataDecl = context.scope.dataDeclaration(recipientType.type)
            if (!typeDecl && !dataDecl)
                return SemanticErrorResult.failure(
                    'Unknown type',
                    this.recipient.span,
                )

            const found = typeDecl?.lookupMethod(this.name, context)
            const dataMethod = dataDecl?.lookupMethod(this.name, context)
            if (!found)
                if (!dataMethod)
                    return SemanticErrorResult.failure(
                        `Method declaration not found: ${this.name.toString()}`,
                        this.span,
                    )

            const method = found?.declaration ?? dataMethod!
            const access = this.checkHelperAccess(
                method,
                found?.owner.name ?? dataDecl!.name,
                context,
            )
            if (access.isError) return access
            const methodContext = found
                ? found.owner.injectSelf(context)
                : dataDecl!.injectSelf(context)
            const typeResult = method.type(methodContext)
            if (typeResult.isError) return typeResult
            if (!typeResult.value)
                return SemanticErrorResult.failure(
                    `Method has no result set: ${this.name.toString()}`,
                    this.span,
                )
            return Result.value(typeResult.value)
        } else {
            if (this.name.toString() === 'copy(of:)') {
                const valueResult = this.arguments[0].currentValue(context)
                if (valueResult.isError) return valueResult
                const value = valueResult.value
                if (
                    value instanceof RCTypeSet &&
                    context.scope.objectDeclaration(value.type)?.opaque
                )
                    return SemanticErrorResult.failure(
                        'Opaque services cannot be copied',
                        this.span,
                    )
                return value instanceof RCTypeSet
                    ? Result.value(value)
                    : SemanticErrorResult.failure(
                          'not a reference-counted type',
                          this.span,
                      )
            }

            const decl = context.scope.functionDeclaration(this.name)
            if (!decl)
                return SemanticErrorResult.failure(
                    `Function declaration not found: ${this.name.toString()}`,
                    this.span,
                )

            const typeResult = decl.type(context)
            if (typeResult.isError) return typeResult
            if (!typeResult.value)
                return SemanticErrorResult.failure(
                    `Function declaration has no result set: ${this.name.toString()}`,
                    this.span,
                )
            return Result.value(typeResult.value)
        }
    }

    toCIRExpression(context: Context): SemanticResult<cir.Expression> {
        const fieldCall = this.fieldCall(context)
        if (fieldCall) return fieldCall.toCIRExpression(context)
        if (this.recipient) {
            const mutatingPrelude = this.mutatingReceiverPrelude(context)
            if (mutatingPrelude.isError) return mutatingPrelude
            context.scope.emitted.push(...mutatingPrelude.value)
            const declaration = this.recipientDeclaration(context)
            if (declaration.isError) return declaration
            const args = this.argumentsToCIR(context, declaration.value)
            if (args.isError) return args
            const argsResult = SemanticResult.collect([
                this.currentValue(context),
                this.recipient.toCIRExpression(context),
            ])

            if (argsResult.isError) return argsResult
            const [value, recipient] = argsResult.value

            return Result.value({
                kind: 'CALL',
                name: this.callName(context),
                arguments: args.value,
                receiver: this.receiver(context, recipient),
                type: context.scope.toCIRType(value),
            } satisfies cir.Expression)
        } else {
            this.recordDefinition(context)
            const valueResult = this.currentValue(context)
            if (valueResult.isError) return valueResult
            const argsResult = this.argumentsToCIR(
                context,
                context.scope.functionDeclaration(this.name),
            )
            if (argsResult.isError) return argsResult

            return Result.value({
                kind: 'CALL',
                name: this.callName(context),
                arguments: argsResult.value,
                type: context.scope.toCIRType(valueResult.value),
            } satisfies cir.Expression)
        }
    }

    emitStatement(context: Context): SemanticResult {
        const receiver = this.recipientDeclaration(context)
        if (receiver.isError) return receiver
        const declaration = this.recipient
            ? receiver.value
            : this.name.toString() !== 'copy(of:)'
              ? context.scope.functionDeclaration(this.name)
              : undefined
        if (!this.recipient) this.recordDefinition(context)
        if (
            !this.recipient &&
            this.name.toString() !== 'copy(of:)' &&
            !declaration
        )
            return SemanticErrorResult.failure(
                `Function declaration not found: ${this.name.toString()}`,
                this.span,
            )
        const mutatingPrelude = this.mutatingReceiverPrelude(context)
        if (mutatingPrelude.isError) return mutatingPrelude
        context.scope.emitted.push(...mutatingPrelude.value)
        const argsResult = this.argumentsToCIR(context, declaration)
        if (argsResult.isError) return argsResult
        const releases: cir.Statement[] = []
        let recipientCIR = this.maybeRecipientCIR(context)
        if (
            recipientCIR &&
            recipientCIR.type.universe === 'rc-type' &&
            context.scope.objectDeclaration(TypeName.create(recipientCIR.type))
                ?.opaque &&
            recipientCIR.kind !== 'VARIABLE_REF' &&
            recipientCIR.kind !== 'PROPERTY_REF'
        ) {
            const name = context.scope.nextTempVar()
            context.scope.emitted.push({
                kind: 'VARIABLE_DECL',
                name,
                type: recipientCIR.type,
                initialValue: recipientCIR,
            })
            releases.push({
                kind: 'RELEASE',
                object: { kind: 'VARIABLE_REF', name },
            })
            recipientCIR = {
                kind: 'VARIABLE_REF',
                name,
                type: recipientCIR.type,
            }
        }
        const args = argsResult.value.map((arg) => {
            if (arg.kind !== 'BOX') return arg
            const name = context.scope.nextTempVar()
            context.scope.emitted.push({
                kind: 'VARIABLE_DECL',
                name,
                type: arg.type,
                initialValue: arg,
            })
            releases.push({
                kind: 'RELEASE',
                object: { kind: 'VARIABLE_REF', name },
            })
            return { kind: 'VARIABLE_REF' as const, name, type: arg.type }
        })
        const _name = this.callName(context)
        context.scope.emitted.push({
            kind: 'CALL',
            name: _name,
            arguments: args,
            receiver: recipientCIR && this.receiver(context, recipientCIR),
        })
        context.scope.emitted.push(...releases)
        return Result.ok
    }

    private recordDefinition(context: Context): void {
        const definition = context.scope.functionDeclaration(
            this.name,
        )?.nameSpan
        if (definition)
            context.definitionRecorder?.functionReference(
                this.nameSpan,
                definition,
            )
    }

    private callName(context: Context) {
        if (!this.recipient) {
            const declaration = context.scope.functionDeclaration(this.name)
            let library: typeof context.scope | undefined = context.scope
            while (library && library.namespace !== 'clawr')
                library = library.parentScope
            if (
                library &&
                declaration &&
                declaration === library.functionDeclaration(this.name) &&
                (declaration.implementation.kind !== 'extern' ||
                    [
                        declaration.result?.type,
                        ...declaration.parameters.map((p) => p.type),
                    ].some(
                        (type) =>
                            type instanceof RCTypeSet &&
                            context.scope.objectDeclaration(type.type)?.opaque,
                    ))
            )
                return { ...this.name.toCIR(), namespace: library.namespace }
        }

        return this.name.toCIR()
    }

    private mutatingReceiverPrelude(
        context: Context,
    ): SemanticResult<cir.Statement[]> {
        if (!this.recipient) return Result.value([])
        const type = this.recipient.type(context)
        if (type.isError) return type
        if (!(type.value instanceof RCTypeSet)) return Result.value([])

        const object = context.scope.objectDeclaration(type.value.type)
        const data = context.scope.dataDeclaration(type.value.type)
        const mutating =
            object?.isMutatingMethod(this.name, context) ||
            data?.extensionMethodIsMutating(this.name, context)
        if (!mutating) return Result.value([])

        const isConst = this.recipient.isEffectivelyConst(context)
        if (isConst.isError) return isConst
        if (isConst.value)
            return SemanticErrorResult.failure(
                'Cannot call a mutating method on an immutable value',
                this.recipient.span,
            )
        if (!isStorage(this.recipient)) return Result.value([])

        const isolation = this.recipient.isolationLevel(context)
        if (isolation.isError) return isolation
        if (isolation.value !== ISOLATED) return Result.value([])

        const receiver = this.recipient.toCIRExpression(context)
        if (receiver.isError) return receiver
        return Result.value([{ kind: 'ENSURE_UNIQUE', object: receiver.value }])
    }

    private argumentsToCIR(
        context: Context,
        declaration?: Pick<FunctionDeclaration, 'parameters'>,
    ): SemanticResult<cir.Expression[]> {
        const result: cir.Expression[] = []
        for (const [index, argument] of this.arguments.entries()) {
            const converted = argument.toCIRExpression(context)
            if (converted.isError) return converted
            const parameter = declaration?.parameters[index]?.type
            if (parameter instanceof FieldSet) {
                const actual = argument.currentValue(context)
                if (actual.isError) return actual
                if (!canAssignValue(parameter, actual.value))
                    return SemanticErrorResult.failure(
                        `Argument must be ${parameter.toString()}`,
                        argument.span,
                    )
            }
            if (
                parameter instanceof IntegerSet ||
                parameter instanceof RealSet ||
                parameter instanceof StringSet
            ) {
                const actual = argument.currentValue(context)
                if (actual.isError) return actual
                const compatible =
                    parameter instanceof IntegerSet
                        ? actual.value instanceof IntegerSet
                        : parameter instanceof StringSet
                          ? actual.value instanceof StringSet
                          : actual.value instanceof RealSet ||
                            (!!parameter.precision &&
                                actual.value instanceof IntegerSet)
                if (!compatible)
                    return SemanticErrorResult.failure(
                        `Argument must be ${parameter instanceof IntegerSet ? 'an' : 'a'} ${parameter.toString()}`,
                        argument.span,
                    )
            }
            if (
                parameter instanceof RCTypeSet &&
                context.scope.objectDeclaration(parameter.type)?.opaque
            ) {
                const actual = argument.currentValue(context)
                if (actual.isError) return actual
                if (
                    !(actual.value instanceof RCTypeSet) ||
                    context.scope.objectDeclaration(actual.value.type) !==
                        context.scope.objectDeclaration(parameter.type)
                )
                    return SemanticErrorResult.failure(
                        `Argument must be a ${parameter.type.name}`,
                        argument.span,
                    )
                const isolation = argument.isolationLevel(context)
                if (isolation.isError) return isolation
                if (isolation.value === 'ISOLATED')
                    return SemanticErrorResult.failure(
                        `${parameter.type.name} must be shared`,
                        argument.span,
                    )
            }
            if (parameter instanceof TruthvalueSet) {
                const value = argument.currentValue(context)
                if (value.isError) return value
                if (!(value.value instanceof TruthvalueSet))
                    return SemanticErrorResult.failure(
                        'Argument must be a truthvalue',
                        argument.span,
                    )
            }
            const iface =
                parameter instanceof RCTypeSet
                    ? context.scope.interfaceDeclaration(parameter.type)
                    : undefined
            if (!iface) {
                result.push(converted.value)
                continue
            }
            const value = argument.currentValue(context)
            if (value.isError) return value
            if (value.value instanceof RCTypeSet) {
                const actual = value.value.type
                if (
                    !context.scope
                        .interfaceDeclaration(actual)
                        ?.hierarchy(context)
                        .includes(iface) &&
                    !context.scope
                        .objectDeclaration(actual)
                        ?.conformsTo(iface.name, context) &&
                    !context.scope
                        .dataDeclaration(actual)
                        ?.conformsTo(iface.name, context)
                )
                    return SemanticErrorResult.failure(
                        `Argument does not conform to ${iface.name.name}`,
                        argument.span,
                    )
                result.push(converted.value)
                continue
            }
            let library: typeof context.scope | undefined = context.scope
            while (library && library.namespace !== 'clawr')
                library = library.parentScope
            if (
                library?.interfaceDeclaration(iface.name) !== iface ||
                ![
                    'HasStringRepresentation',
                    'HashEquatable',
                    'Equatable',
                    'Serializable',
                ].includes(iface.name.name) ||
                !(
                    value.value instanceof IntegerSet ||
                    value.value instanceof RealSet ||
                    value.value instanceof TruthvalueSet ||
                    value.value instanceof StringSet
                )
            )
                return SemanticErrorResult.failure(
                    `Argument does not conform to ${iface.name.name}`,
                    argument.span,
                )
            if (value.value instanceof StringSet) {
                result.push(converted.value)
                continue
            }
            result.push({
                kind: 'BOX',
                expression: converted.value,
                type: { ...converted.value.type, boxed: true },
            })
        }
        return Result.value(result)
    }

    private recipientDeclaration(
        context: Context,
    ): SemanticResult<Pick<FunctionDeclaration, 'parameters'> | undefined> {
        if (!this.recipient) return Result.value(undefined)
        const type = this.recipient.type(context)
        if (type.isError) return type
        if (!(type.value instanceof RCTypeSet))
            return SemanticErrorResult.failure(
                'Recipient must be rc-type',
                this.recipient.span,
            )
        const iface = context.scope.interfaceDeclaration(type.value.type)
        const object = context.scope.objectDeclaration(type.value.type)
        const data = context.scope.dataDeclaration(type.value.type)
        if (object?.opaque) {
            const isolation = this.recipient.isolationLevel(context)
            if (isolation.isError) return isolation
            if (isolation.value === 'ISOLATED')
                return SemanticErrorResult.failure(
                    `${object.name.name} must be shared`,
                    this.recipient.span,
                )
        }
        const requirement = iface?.method(this.name, context)
        if (requirement?.usesSelf())
            return SemanticErrorResult.failure(
                'Methods involving Self cannot be called on a trait-typed value',
                this.span,
            )
        const found = object?.lookupMethod(this.name, context)
        const declaration =
            requirement ??
            found?.declaration ??
            data?.lookupMethod(this.name, context) ??
            object?.initializer(this.name)
        if (!declaration)
            return SemanticErrorResult.failure(
                `Method declaration not found: ${this.name.toString()}`,
                this.span,
            )
        if (declaration instanceof FunctionDeclaration) {
            const owner = found?.owner.name ?? data?.name ?? object?.name
            if (!owner) throw new Error('Method declaration has no owner')
            const access = this.checkHelperAccess(declaration, owner, context)
            if (access.isError) return access
        }
        return Result.value(declaration)
    }

    private checkHelperAccess(
        declaration: FunctionDeclaration,
        owner: TypeName,
        context: Context,
    ): SemanticResult {
        if (declaration.annotations.includes('@helper')) {
            if (!(
                this.recipient instanceof VariableReference &&
                this.recipient.name === 'self' &&
                context.scope.isSelfReference()
            ))
                return SemanticErrorResult.failure(
                    `@helper method ${this.name.toString()} can only be called through self`,
                    this.span,
                )
            const selfType = context.scope.selfVariable()?.type
            if (
                !(selfType instanceof RCTypeSet) ||
                selfType.type.canonical() !== owner.canonical()
            )
                return SemanticErrorResult.failure(
                    `@helper method ${this.name.toString()} is private to ${owner.name}`,
                    this.span,
                )
        }
        return Result.ok
    }

    /**
     * Emits this call as the supertype initializer invocation of an
     * initializer that is running on `self`.
     */
    emitSuperInitializer(
        context: Context,
        superType: TypeName | undefined,
    ): SemanticResult {
        if (!superType)
            return SemanticErrorResult.failure(
                'Only a type with a supertype can call a supertype initializer',
                this.span,
            )
        if (
            !(this.recipient instanceof VariableReference) ||
            this.recipient.name !== superType.name
        )
            return SemanticErrorResult.failure(
                `The initializer must belong to the supertype ${superType.name}`,
                this.span,
            )
        const initializer = context.scope
            .objectDeclaration(superType)
            ?.initializer(this.name)
        if (initializer?.annotations.includes('@helper'))
            return SemanticErrorResult.failure(
                `@helper initializer ${this.name.toString()} is private to ${superType.name}`,
                this.span,
            )
        const argsResult = this.argumentsToCIR(context, initializer)
        if (argsResult.isError) return argsResult

        context.scope.emitted.push({
            kind: 'CALL',
            name: this.name.toCIR(),
            arguments: argsResult.value,
            receiver: {
                dispatch: 'direct',
                object: {
                    kind: 'VARIABLE_REF',
                    name: 'self',
                    type: { universe: 'rc-type', ...superType.toCIR() },
                },
            },
        })
        return Result.ok
    }

    private receiver(context: Context, object: cir.Expression): Receiver {
        const type = this.recipient?.type(context)
        const typeName =
            type && !type.isError && type.value instanceof RCTypeSet
                ? type.value.type
                : undefined
        const declaration =
            typeName && context.scope.interfaceDeclaration(typeName)
        if (declaration)
            return {
                dispatch: 'conformance',
                object: {
                    ...object,
                    type: {
                        universe: 'interface',
                        ...declaration.name.toCIR(),
                    },
                },
            } as Receiver
        const typeDeclaration =
            typeName && context.scope.objectDeclaration(typeName)
        const method = typeDeclaration?.lookupMethod(this.name, context)
        if (method?.isExtension && isRCExpression(object))
            return {
                dispatch: 'direct',
                object: {
                    ...object,
                    type: {
                        ...method.owner.name.toCIR(),
                        universe: 'rc-type',
                    },
                } as NonNullable<Receiver>['object'],
            }
        const opaque = typeName && context.scope.objectDeclaration(typeName)
        if (opaque?.opaque && isRCExpression(object))
            return { dispatch: 'direct', object }
        return { dispatch: this.dispatchKind(context), object } as any
    }

    private dispatchKind(context: Context): 'direct' | 'inherited' {
        const type = this.recipient?.type(context)
        if (!type || type.isError || !(type.value instanceof RCTypeSet))
            return 'direct'
        const decl = context.scope.objectDeclaration(type.value.type)
        const found = decl?.lookupMethod(this.name, context)
        if (
            found?.isExtension ||
            found?.declaration.annotations.includes('@helper')
        )
            return 'direct'
        return found && decl?.isPolymorphic(context) ? 'inherited' : 'direct'
    }

    private maybeRecipientCIR(context: Context): cir.Expression | undefined {
        if (!this.recipient) return undefined

        const recipientTypeResult = this.recipient.type(context)
        if (recipientTypeResult.isError) return undefined
        const recipientResult =
            recipientTypeResult.value instanceof RCTypeSet
                ? this.recipient?.toCIRExpression(context)
                : undefined
        if (recipientResult?.isError) return undefined
        return recipientResult?.value
    }
}

type Receiver = Extract<cir.Expression, { kind: 'CALL' }>['receiver']

function isRCExpression(
    expression: cir.Expression,
): expression is cir.Expression & {
    type: Extract<cir.ValueSet, { universe: 'rc-type' }>
} {
    return expression.type.universe === 'rc-type'
}
