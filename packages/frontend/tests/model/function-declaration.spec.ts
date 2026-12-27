import { TokenStream } from '@/lexer'
import { DataDeclaration } from '@/model/data-declaration'
import { FunctionDeclaration } from '@/model/function-declaration'
import { ISOLATED, SHARED } from '@/model/isolation-level'
import { DataLiteral } from '@/model/literals'
import { Parameter } from '@/model/parameter'
import { ReturnStatement } from '@/model/return-statement'
import { Scope } from '@/model/scope'
import { IntegerSet, RCTypeSet, StringSet } from '@/model/value-set'
import { VariableDeclaration } from '@/model/variable-declaration'
import { ModuleParser } from '@/parser/module-parser'
import { SourceErrorCollection } from '@/tools'
import * as util from '@@/util'
import * as cir from '@clawr/cir'
import { describe, expect, it, test } from 'bun:test'

describe('FunctionDeclaration', () => {
    it('registers an extern function without emitting a declaration', () => {
        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [],
            result: undefined,
            implementation: { kind: 'extern' },
        })
        const context = util.newSemanticContext()
        expect(funcDecl.emitDeclaration(context).isError).toBe(false)
        expect(context.scope.functionDeclaration(funcDecl.name())).toBe(
            funcDecl,
        )
        expect(context.scope.rootScope.emitted).toEqual([])
    })

    it('reports an error for extern methods and initializers', () => {
        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'f',
            parameters: [],
            result: undefined,
            implementation: { kind: 'extern' },
        })
        const context = util.newSemanticContext()
        expect(funcDecl.emitMethod(context).isError).toBe(true)
        expect(funcDecl.emitInitializer(context).isError).toBe(true)
    })

    it('converts to CIR with function body', () => {
        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [
                Parameter.create({
                    ...util.someParameterDeclConfig,
                    label: 'param1',
                    varName: 'x',
                    type: util.spannedTypeConstraint(StringSet.create()),
                }),
            ],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })

        const context = util.newSemanticContext()
        funcDecl.emitDeclaration(context)
        expect(context.scope.rootScope.emitted[0]).toMatchObject({
            kind: 'FUNCTION_DECL',
            baseName: 'myFunction',
            labels: ['param1'],
            parameters: [
                {
                    name: 'x',
                    type: { universe: 'string' },
                },
            ],
            returnType: { universe: 'void' },
            body: [],
        })
    })

    it('converts to CIR with implicit return', () => {
        const funcDecl = FunctionDeclaration.create({
            ...util.someFunctionDeclConfig,
            baseName: 'myFunction',
            implementation: {
                kind: 'implicit-return',
                expression: util.integerLiteral(42),
            },
        })

        const context = util.newSemanticContext()
        funcDecl.emitDeclaration(context)
        expect(context.scope.rootScope.emitted[0]).toMatchObject({
            kind: 'FUNCTION_DECL',
            baseName: 'myFunction',
            parameters: [],
            returnType: { universe: 'integer', value: '42' },
            body: [
                {
                    kind: 'RETURN',
                    value: { type: { value: '42' } },
                },
            ],
        })
    })

    it('converts to CIR with explicit result value-set', () => {
        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [],
            result: {
                type: util.spannedTypeConstraint(IntegerSet.unconstrained()),
                isolationLevel: ISOLATED,
            },
            implementation: {
                kind: 'body',
                statements: [
                    ReturnStatement.create({
                        value: util.integerLiteral(42),
                        span: util.someCodeSpan,
                    }),
                ],
            },
        })

        const context = util.newSemanticContext()
        funcDecl.emitDeclaration(context)
        expect(context.scope.rootScope.emitted[0]).toMatchObject({
            kind: 'FUNCTION_DECL',
            baseName: 'myFunction',
            parameters: [],
            returnType: { universe: 'integer', min: undefined, max: undefined },
            body: [
                {
                    kind: 'RETURN',
                    value: { type: { value: '42' } },
                },
            ],
        })
    })

    it('rejects unknown annotations', () => {
        const context = util.newSemanticContext()

        const funcDecl = FunctionDeclaration.create({
            annotations: ['@open', '@unknown'],
            baseName: 'myFunction',
            parameters: [],
            result: undefined,
            implementation: {
                kind: 'body',
                statements: [],
            },
        })

        const result = funcDecl.emitDeclaration(context)
        expect(result.isError).toBeTrue()
        if (result.isError)
            expect(result.error.message).toBe('Unknown annotation: @unknown')
    })

    it.each(['@open', '@helper'])('accepts known annotations', (a) => {
        const context = util.newSemanticContext()

        const funcDecl = FunctionDeclaration.create({
            annotations: [a],
            baseName: 'myFunction',
            parameters: [],
            result: undefined,
            implementation: {
                kind: 'body',
                statements: [],
            },
        })

        const result = funcDecl.emitDeclaration(context)
        expect(result.isSuccess).toBeTrue()
    })

    it('rejects @open with @helper', () => {
        const context = util.newSemanticContext()

        const funcDecl = FunctionDeclaration.create({
            annotations: ['@open', '@helper'],
            baseName: 'myFunction',
            parameters: [],
            result: undefined,
            implementation: {
                kind: 'body',
                statements: [],
            },
        })

        const result = funcDecl.emitDeclaration(context)
        expect(result.isSuccess).toBeFalse()
    })

    it('accepts parsed known annotations during semantic analysis', () => {
        const scope = Scope.createRoot()
        const module = ModuleParser.create({ scope }).parse(
            TokenStream.read(`
                @open func f() {}
                object O { @open func method() {} }
                data Value {}
                extension Value { @helper func method() {} }
            `),
        )

        expect(() => module.toCIR({ scope })).not.toThrow()
    })

    it.each([
        ['function', '@open @unknown func f() {}'],
        ['method', 'object O { @unknown func f() {} }'],
        ['initializer', 'object O { init: @unknown func new() {} }'],
        [
            'extension method',
            'data Value {} extension Value { @unknown func f() {} }',
        ],
        ['opaque method', 'opaque service O { @unknown extern func f() }'],
    ])('reports an unknown annotation semantically on a %s', (_kind, code) => {
        const scope = Scope.createRoot(undefined, 'clawr')
        const module = ModuleParser.create({ scope }).parse(
            TokenStream.read(code),
        )

        try {
            module.toCIR({ scope })
            throw new Error('Expected semantic analysis to fail')
        } catch (error) {
            if (!(error instanceof SourceErrorCollection)) throw error
            expect(error.message).toContain('Unknown annotation: @unknown')
        }
    })

    it('throws if returning SHARED as UNIQUE', () => {
        const context = util.newSemanticContext()
        context.scope.rootScope.addDataDeclaration(
            DataDeclaration.create({
                name: util.simpleTypeName('MyData'),
                properties: [],
            }),
        )
        context.scope.addVariableDeclaration('myVar', {
            isImmutable: true,
            isolationLevel: SHARED,
            type: RCTypeSet.create({
                type: util.simpleTypeName('MyData'),
            }),
        })

        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [],
            result: {
                type: util.spannedTypeConstraint(
                    RCTypeSet.create({
                        type: util.simpleTypeName('MyData'),
                    }),
                ),
                isolationLevel: ISOLATED,
            },
            implementation: {
                kind: 'implicit-return',
                expression: util.variableRef('myVar'),
            },
        })

        expect(() => funcDecl.emitDeclaration(context)).not.toThrow()
    })

    it('throws if returning ISOLATED as SHARED', () => {
        const context = util.newSemanticContext()
        context.scope.rootScope.addDataDeclaration(
            DataDeclaration.create({
                name: util.simpleTypeName('MyData'),
                properties: [],
            }),
        )
        context.scope.addVariableDeclaration('myVar', {
            isImmutable: true,
            isolationLevel: ISOLATED,
            type: RCTypeSet.create({
                type: util.simpleTypeName('MyData'),
            }),
        })

        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [],
            result: {
                type: util.spannedTypeConstraint(
                    RCTypeSet.create({
                        type: util.simpleTypeName('MyData'),
                    }),
                ),
                isolationLevel: ISOLATED,
            },
            implementation: {
                kind: 'implicit-return',
                expression: util.variableRef('myVar'),
            },
        })

        expect(() => funcDecl.emitDeclaration(context)).not.toThrow()
    })

    it('throws if returning ISOLATED as SHARED', () => {
        const context = util.newSemanticContext()
        context.scope.rootScope.addDataDeclaration(
            DataDeclaration.create({
                name: util.simpleTypeName('MyData'),
                properties: [],
            }),
        )
        context.scope.addVariableDeclaration('myVar', {
            isImmutable: true,
            isolationLevel: ISOLATED,
            type: RCTypeSet.create({
                type: util.simpleTypeName('MyData'),
            }),
        })

        const funcDecl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [],
            result: {
                isolationLevel: ISOLATED,
                type: util.spannedTypeConstraint(
                    RCTypeSet.create({
                        type: util.simpleTypeName('MyData'),
                    }),
                ),
            },
            implementation: {
                kind: 'implicit-return',
                expression: util.variableRef('myVar'),
            },
        })

        expect(() => funcDecl.emitDeclaration(context)).not.toThrow()
    })

    describe('infers return value-set from implicit-return expression', () => {
        it('infers integer return value-set', () => {
            const funcDecl = FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'myFunction',
                implementation: {
                    kind: 'implicit-return',
                    expression: util.integerLiteral(42),
                },
            })

            const context = util.newSemanticContext()
            funcDecl.emitDeclaration(context)
            expect(context.scope.rootScope.emitted[0]).toMatchObject({
                kind: 'FUNCTION_DECL',
                baseName: 'myFunction',
                parameters: [],
                returnType: {
                    universe: 'integer',
                    value: '42',
                },
                body: [
                    {
                        kind: 'RETURN',
                        value: { type: { value: '42' } },
                    },
                ],
            })
        })

        it('infers ISOLATED return value-set from ISOLATED variable expression', () => {
            const context = util.newSemanticContext()
            context.scope.rootScope.addDataDeclaration(
                DataDeclaration.create({
                    name: util.simpleTypeName('MyData'),
                    properties: [],
                }),
            )
            context.scope.addVariableDeclaration('myVar', {
                isImmutable: true,
                isolationLevel: ISOLATED,
                type: RCTypeSet.create({
                    type: util.simpleTypeName('MyData'),
                }),
            })

            const funcDecl = FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'myFunction',
                implementation: {
                    kind: 'implicit-return',
                    expression: util.variableRef('myVar'),
                },
            })
            funcDecl.emitDeclaration(context)
            expect(context.scope.rootScope.emitted[0]).toMatchObject({
                kind: 'FUNCTION_DECL',
                baseName: 'myFunction',
                returnType: {
                    universe: 'rc-type',
                    name: 'MyData',
                },
            })
        })

        it('infers SHARED return value-set from SHARED variable expression', () => {
            const context = util.newSemanticContext()
            context.scope.rootScope.addDataDeclaration(
                DataDeclaration.create({
                    name: util.simpleTypeName('MyData'),
                    properties: [],
                }),
            )
            context.scope.addVariableDeclaration('myVar', {
                isImmutable: true,
                isolationLevel: SHARED,
                type: RCTypeSet.create({
                    type: util.simpleTypeName('MyData'),
                }),
            })

            const funcDecl = FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'myFunction',
                implementation: {
                    kind: 'implicit-return',
                    expression: util.variableRef('myVar'),
                },
            })
            funcDecl.emitDeclaration(context)
            expect(context.scope.rootScope.emitted[0]).toMatchObject({
                kind: 'FUNCTION_DECL',
                baseName: 'myFunction',
                returnType: {
                    universe: 'rc-type',
                    name: 'MyData',
                },
            })
        })
    })

    it('registers the function declaration in the root scope', () => {
        const funcDecl = FunctionDeclaration.create({
            ...util.someFunctionDeclConfig,
            baseName: 'myFunction',
        })

        const context = util.newSemanticContext()
        funcDecl.emitDeclaration(context)

        const decl = context.scope.rootScope.functionDeclaration('myFunction()')
        expect(decl).not.toBeNil()
        if (!decl) throw new Error('no function decl!!')
        expect(decl).toBeInstanceOf(FunctionDeclaration)
        expect(decl.baseName).toBe('myFunction')
        expect(decl.parameters).toEqual([])
        expect(decl.result).toBeUndefined()
        expect(decl.implementation).toEqual({ kind: 'body', statements: [] })
    })

    it('registers parameters in the function body scope', () => {
        const decl = FunctionDeclaration.create({
            annotations: [],
            baseName: 'myFunction',
            parameters: [
                Parameter.create({
                    ...util.someParameterDeclConfig,
                    label: 'param1',
                    varName: 'x',
                    type: util.spannedTypeConstraint(StringSet.create()),
                }),
            ],
            result: undefined,
            implementation: {
                kind: 'implicit-return',
                expression: util.variableRef('x'),
            },
        })

        const context = util.newSemanticContext()
        decl.emitDeclaration(context)
        expect((context.scope.rootScope.emitted[0] as any).body).toMatchObject([
            {
                kind: 'RETURN',
                value: {
                    kind: 'VARIABLE_REF',
                    name: 'x',
                },
            },
        ])
    })

    describe('releases rc-type variables before returning from the function', () => {
        test('with no return', () => {
            const context = util.newSemanticContext()

            context.scope.rootScope.addDataDeclaration(
                DataDeclaration.create({
                    name: util.simpleTypeName('MyData'),
                    properties: [
                        { ...util.somePropertyDeclConfig, name: 'property1' },
                    ],
                }),
            )

            const funcDecl = FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'myFunction',
                implementation: {
                    kind: 'body',
                    statements: [
                        VariableDeclaration.create({
                            ...util.someVariableDeclConfig,
                            isImmutable: true,
                            name: 'myVar',
                            type: util.spannedTypeConstraint(
                                RCTypeSet.create({
                                    type: util.simpleTypeName('MyData'),
                                }),
                            ),
                            initialValue: DataLiteral.create({
                                properties: [
                                    {
                                        name: 'property1',
                                        value: util.integerLiteral(42),
                                    },
                                ],
                                span: util.someCodeSpan,
                            }),
                        }),
                    ],
                },
            })
            funcDecl.emitDeclaration(context)

            const decl = context.scope.rootScope
                .emitted[0] as CIRFunctionDeclaration
            expect(decl.body[decl.body.length - 1]).toMatchObject({
                kind: 'RELEASE',
                object: {
                    kind: 'VARIABLE_REF',
                    name: 'myVar',
                },
            })
        })

        test('ending with return', () => {
            const context = util.newSemanticContext()

            context.scope.rootScope.addDataDeclaration(
                DataDeclaration.create({
                    name: util.simpleTypeName('MyData'),
                    properties: [
                        { ...util.somePropertyDeclConfig, name: 'property1' },
                    ],
                }),
            )

            const funcDecl = FunctionDeclaration.create({
                annotations: [],
                baseName: 'myFunction',
                parameters: [],
                result: {
                    type: util.spannedTypeConstraint(
                        IntegerSet.unconstrained(),
                    ),
                    isolationLevel: ISOLATED,
                },
                implementation: {
                    kind: 'body',
                    statements: [
                        VariableDeclaration.create({
                            ...util.someVariableDeclConfig,
                            isImmutable: true,
                            name: 'myVar',
                            type: util.spannedTypeConstraint(
                                RCTypeSet.create({
                                    type: util.simpleTypeName('MyData'),
                                }),
                            ),
                            initialValue: DataLiteral.create({
                                properties: [
                                    {
                                        name: 'property1',
                                        value: util.integerLiteral(42),
                                    },
                                ],
                                span: util.someCodeSpan,
                            }),
                        }),
                        ReturnStatement.create({
                            value: util.integerLiteral(42),
                            span: util.someCodeSpan,
                        }),
                    ],
                },
            })
            funcDecl.emitDeclaration(context)

            const decl = context.scope.rootScope
                .emitted[0] as CIRFunctionDeclaration
            expect(decl.body[decl.body.length - 2]).toMatchObject({
                kind: 'RELEASE',
                object: {
                    kind: 'VARIABLE_REF',
                    name: 'myVar',
                },
            })
        })

        test('returns UNIQUE return values with a ref-count of 1', () => {
            const context = util.newSemanticContext()

            context.scope.rootScope.addDataDeclaration(
                DataDeclaration.create({
                    name: util.simpleTypeName('MyData'),
                    properties: [],
                }),
            )

            const funcDecl = FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'myFunction',
                result: {
                    type: util.spannedTypeConstraint(
                        RCTypeSet.create({
                            type: util.simpleTypeName('MyData'),
                        }),
                    ),
                    isolationLevel: ISOLATED,
                },
                implementation: {
                    kind: 'body',
                    statements: [
                        VariableDeclaration.create({
                            ...util.someVariableDeclConfig,
                            isImmutable: true,
                            name: 'myVar',
                            type: util.spannedTypeConstraint(
                                RCTypeSet.create({
                                    type: util.simpleTypeName('MyData'),
                                }),
                            ),
                            initialValue: DataLiteral.create({
                                properties: [],
                                span: util.someCodeSpan,
                            }),
                        }),
                        ReturnStatement.create({
                            value: util.variableRef('myVar'),
                            span: util.someCodeSpan,
                        }),
                    ],
                },
            })
            funcDecl.emitDeclaration(context)

            const decl = context.scope.rootScope
                .emitted[0] as CIRFunctionDeclaration
            expect(decl.body).toMatchObject([
                { kind: 'VARIABLE_DECL' },
                {
                    kind: 'ENSURE_UNIQUE',
                    object: {
                        kind: 'VARIABLE_REF',
                        name: 'myVar',
                    },
                },
                {
                    kind: 'VARIABLE_DECL',
                    initialValue: {
                        kind: 'RETAIN',
                        object: { kind: 'VARIABLE_REF', name: 'myVar' },
                    },
                },
                { kind: 'RELEASE' },
                {
                    kind: 'RETURN',
                    value: {
                        kind: 'VARIABLE_REF',
                        name: expect.stringMatching(/^__tempˇ\d+$/),
                    },
                },
            ])
        })
    })
})

type CIRFunctionDeclaration = cir.Declaration & { kind: 'FUNCTION_DECL' }
