import { TokenStream } from '@/lexer'
import { FunctionCall } from '@/model/function-call'
import { FunctionDeclaration } from '@/model/function-declaration'
import { ISOLATED, SHARED, UNIQUE } from '@/model/isolation-level'
import { DataLiteral } from '@/model/literals'
import { ObjectDeclaration } from '@/model/object-declaration'
import { Parameter } from '@/model/parameter'
import { Scope } from '@/model/scope'
import { RCTypeSet, StringSet } from '@/model/value-set'
import { ModuleParser } from '@/parser/module-parser'
import { createStandardLibraryScope } from '@/stdlib'
import * as util from '@@/util'
import { describe, expect, it, test } from 'bun:test'

function compile(code: string) {
    return ModuleParser.create({})
        .parse(TokenStream.read(code))
        .toCIR(util.newSemanticContext())
}

describe('@helper method access', () => {
    it('allows self calls in objects and extensions and leaves free functions unchanged', () => {
        expect(() =>
            compile(`
                @helper func free() {}
                object O {
                    @helper func secret() -> integer => 1
                    func use() -> integer => self.secret()
                    func run() { self.secret() free() }
                }
                data D {}
                extension D {
                    @helper func secret() -> integer => 1
                    func use() -> integer => self.secret()
                }
            `),
        ).not.toThrow()
    })

    it.each([
        ['a statement', 'func use(_ value: O) { value.secret() }'],
        ['an expression', 'func use(_ value: O) -> integer => value.secret()'],
        ['a self parameter', 'func use(_ self: O) { self.secret() }'],
        [
            'a shadowing parameter',
            'extension O { func use(_ self: O) { self.secret() } }',
        ],
    ])('rejects access via %s', (_description, caller) => {
        expect(() =>
            compile(`
                object O { @helper func secret() -> integer => 1 }
                ${caller}
            `),
        ).toThrow('@helper method secret() can only be called through self')
    })

    it('rejects external calls to helper extension methods', () => {
        expect(() =>
            compile(`
                data D {}
                extension D { @helper func secret() {} }
                func use(_ value: D) { value.secret() }
            `),
        ).toThrow('@helper method secret() can only be called through self')
    })

    it.each([
        '@main { const value: O = {O.new()} }',
        '@main { mut value: O = {} value = {O.new()} }',
    ])('rejects helper initializer calls in %s', (caller) => {
        expect(() =>
            compile(`
                object O { init: @helper func new() => {} }
                ${caller}
            `),
        ).toThrow('@helper method new() can only be called through self')
    })

    it('rejects calling a supertype helper initializer', () => {
        expect(() =>
            compile(`
                object Parent { init: @helper func new() => {} }
                object Child: Parent { init: func new() => {Parent.new()} }
            `),
        ).toThrow('@helper initializer new() is private to Parent')
    })

    it.each([
        'object Child: Parent { func use() { self.secret() } }',
        'object Child: Parent { func use() -> integer => self.secret() }',
        'object Child: Parent {} extension Child { func use() { self.secret() } }',
        'object Middle: Parent {} object Child: Middle { func use() { self.secret() } }',
    ])('rejects inherited helper calls through self: %s', (child) => {
        expect(() =>
            compile(`
                object Parent { @helper func secret() -> integer => 1 }
                ${child}
            `),
        ).toThrow('@helper method secret() is private to Parent')
    })

    it('rejects inherited helper extension calls through self', () => {
        expect(() =>
            compile(`
                object Parent {}
                extension Parent { @helper func secret() {} }
                object Child: Parent { func use() { self.secret() } }
            `),
        ).toThrow('@helper method secret() is private to Parent')
    })

    it.each([
        [
            'object Parent { @helper func secret() => 1 }',
            'object Child: Parent { @helper func secret() => 2 func use() => self.secret() }',
        ],
        [
            'object Parent { @helper func secret() => 1 }',
            'object Child: Parent { func secret() => 2 func use() => self.secret() }',
        ],
        [
            'object Parent { @helper func secret() => 1 }',
            'object Child: Parent {} extension Child { @helper func secret() => 2 func use() => self.secret() }',
        ],
        [
            'object Parent {} extension Parent { @helper func secret() => 1 }',
            'object Child: Parent { @helper func secret() => 2 func use() => self.secret() }',
        ],
        [
            'object Parent {} extension Parent { @helper func secret() => 1 }',
            'object Child: Parent {} extension Child { @helper func secret() => 2 func use() => self.secret() }',
        ],
    ])(
        'treats a subclass method as separate from its ancestor helper',
        (parent, child) => {
            expect(() => compile(`${parent} ${child}`)).not.toThrow()
        },
    )

    it('does not inherit mutability from a separate ancestor helper', () => {
        expect(() =>
            compile(`
                trait T { func secret() }
                object Parent {}
                extension Parent { mutating: @helper func secret() {} }
                object Child: Parent, T { func secret() {} }
                func use(_ value: Child) { value.secret() }
            `),
        ).not.toThrow()
    })

    it('statically dispatches helpers without adding them to inheritance slots', () => {
        const module = compile(`
            object Parent {
                @helper func secret() => 1
                func use() => self.secret()
            }
            object Child: Parent {
                @helper func secret() => 2
                func useChild() => self.secret()
            }
        `)
        if (!module.declarations) throw new Error('Missing declarations')
        const parent = module.declarations.find(
            (declaration) =>
                declaration.kind === 'RC_TYPE_DECL' &&
                declaration.name === 'Parent',
        )
        const child = module.declarations.find(
            (declaration) =>
                declaration.kind === 'RC_TYPE_DECL' &&
                declaration.name === 'Child',
        )
        expect(parent).toMatchObject({
            dispatchTable: [{ slot: { baseName: 'use' } }],
            methods: [
                { baseName: 'secret' },
                {
                    baseName: 'use',
                    body: [
                        {
                            kind: 'RETURN',
                            value: {
                                kind: 'CALL',
                                receiver: { dispatch: 'direct' },
                            },
                        },
                    ],
                },
            ],
        })
        expect(child).toMatchObject({
            dispatchTable: [
                {
                    slot: { baseName: 'use' },
                    implementation: { name: 'Parent' },
                },
                { slot: { baseName: 'useChild' } },
            ],
        })
    })

    it.each([
        'trait T { func secret() } object O: T { @helper func secret() {} }',
        'trait T { func secret() } data D {} extension D: T { @helper func secret() {} }',
        'trait T { func secret() } object O {} extension O: T { @helper func secret() {} }',
    ])('rejects a helper as an interface implementation: %s', (code) => {
        expect(() => compile(code)).toThrow(
            '@helper method secret cannot implement a trait or role requirement',
        )
    })

    it('rejects a helper overriding a public method', () => {
        expect(() =>
            compile(`
                object Parent { func secret() {} }
                object Child: Parent { @helper func secret() {} }
            `),
        ).toThrow(
            '@helper method Child.secret cannot override a non-helper method',
        )
    })
})

describe('FunctionCall', () => {
    it('reports isolated string results for declared, inferred, and trait calls', () => {
        const context = {
            scope: Scope.createRoot(createStandardLibraryScope()),
        }
        const stringType = util.spannedTypeConstraint(StringSet.create())
        context.scope.rootScope.addFunctionDeclaration(
            FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'declared',
                result: { type: stringType, isolationLevel: UNIQUE },
                implementation: { kind: 'extern' },
            }),
        )
        context.scope.rootScope.addFunctionDeclaration(
            FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'inferred',
                parameters: [
                    Parameter.create({
                        ...util.someParameterDeclConfig,
                        label: undefined,
                        varName: 'input',
                        type: stringType,
                        isolationLevel: ISOLATED,
                    }),
                ],
                result: undefined,
                implementation: {
                    kind: 'implicit-return',
                    expression: util.variableRef('input'),
                },
            }),
        )
        context.scope.addVariableDeclaration('text', {
            isImmutable: true,
            isolationLevel: ISOLATED,
            type: stringType,
        })
        context.scope.addVariableDeclaration('printable', {
            isImmutable: true,
            isolationLevel: ISOLATED,
            type: RCTypeSet.create({
                type: util.simpleTypeName('HasStringRepresentation'),
            }),
        })
        for (const call of [
            FunctionCall.create({
                baseName: 'declared',
                arguments: [],
                span: util.someCodeSpan,
            }),
            FunctionCall.create({
                baseName: 'inferred',
                arguments: [{ value: util.variableRef('text') }],
                span: util.someCodeSpan,
            }),
            FunctionCall.create({
                baseName: 'stringRepresentation',
                recipient: util.variableRef('printable'),
                arguments: [],
                span: util.someCodeSpan,
            }),
        ]) {
            const result = call.isolationLevel(context)
            expect(result.isSuccess && result.value).toBe(ISOLATED)
        }
    })

    it('converts to CIR', () => {
        const context = util.newSemanticContext()
        context.scope.rootScope.addFunctionDeclaration(
            FunctionDeclaration.create({
                ...util.someFunctionDeclConfig,
                baseName: 'foo',
                implementation: {
                    kind: 'implicit-return',
                    expression: util.integerLiteral(42),
                },
            }),
        )

        const query = FunctionCall.create({
            baseName: 'foo',
            arguments: [],
            span: util.someCodeSpan,
        })
        const result = query.toCIRExpression(context)
        expect(result.isSuccess && result.value).toMatchObject({
            kind: 'CALL',
            name: {
                baseName: 'foo',
                labels: [],
            },
            arguments: [],
        })
    })

    it('includes argument labels in signature', () => {
        const context = util.newSemanticContext()
        context.scope.rootScope.addFunctionDeclaration(
            FunctionDeclaration.create({
                annotations: [],
                baseName: 'foo',
                parameters: [
                    Parameter.create({
                        ...util.someParameterDeclConfig,
                        label: 'x',
                        varName: 'x',
                    }),
                ],
                result: undefined,
                implementation: {
                    kind: 'implicit-return',
                    expression: util.integerLiteral(42),
                },
            }),
        )

        const query = FunctionCall.create({
            baseName: 'foo',
            arguments: [{ label: 'x', value: util.integerLiteral(42) }],
            span: util.someCodeSpan,
        })
        const result = query.toCIRExpression(context)
        expect(result.isSuccess && result.value).toMatchObject({
            kind: 'CALL',
            name: {
                baseName: 'foo',
                labels: ['x'],
            },
            arguments: [
                {
                    kind: 'INTEGER_LITERAL',
                    type: { value: '42' },
                },
            ],
        })
    })

    describe('converts UNIQUE isolation-level to ISOLATED in CIR', () => {
        test('for custom function', () => {
            const context = util.newSemanticContext()
            context.scope.rootScope.addFunctionDeclaration(
                FunctionDeclaration.create({
                    ...util.someFunctionDeclConfig,
                    baseName: 'foo',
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
                        expression: DataLiteral.create({
                            properties: [],
                            span: util.someCodeSpan,
                        }),
                    },
                }),
            )

            const query = FunctionCall.create({
                baseName: 'foo',
                arguments: [],
                span: util.someCodeSpan,
            })
            const result = query.toCIRExpression(context)
            expect(result.isSuccess && result.value).toMatchObject({
                kind: 'CALL',
                name: {
                    baseName: 'foo',
                    labels: [],
                },
                arguments: [],
            })
        })

        test('for copy(of:) function', () => {
            const context = util.newSemanticContext()
            context.scope.addVariableDeclaration('value', {
                isImmutable: true,
                isolationLevel: SHARED,
                type: RCTypeSet.create({
                    type: util.simpleTypeName('MyData'),
                }),
            })

            const query = FunctionCall.create({
                baseName: 'copy',
                arguments: [{ label: 'of', value: util.variableRef('value') }],
                span: util.someCodeSpan,
            })
            const result = query.toCIRExpression(context)
            expect(result.isSuccess && result.value).toMatchObject({
                kind: 'CALL',
                name: {
                    baseName: 'copy',
                    labels: ['of'],
                },
                arguments: [
                    {
                        kind: 'VARIABLE_REF',
                        name: 'value',
                    },
                ],
            })
        })
    })

    it('boxes integer literal for printing', () => {
        const statement = FunctionCall.create({
            baseName: 'print',
            arguments: [{ value: util.integerLiteral(1) }],
            span: util.someCodeSpan,
        })
        const context = {
            scope: Scope.createRoot(createStandardLibraryScope()),
        }
        statement.emitStatement(context)
        expect(context.scope.emitted).toMatchObject([
            {
                kind: 'VARIABLE_DECL',
                name: expect.stringMatching(/^__tempˇ\d+$/),
                initialValue: {
                    kind: 'BOX',
                    expression: {
                        kind: 'INTEGER_LITERAL',
                        type: { value: '1' },
                    },
                },
            },
            {
                kind: 'CALL',
                name: {
                    baseName: 'print',
                    labels: [],
                },
                arguments: [
                    {
                        kind: 'VARIABLE_REF',
                        name: expect.stringMatching(/^__tempˇ\d+$/),
                    },
                ],
            },
            {
                kind: 'RELEASE',
                object: {
                    kind: 'VARIABLE_REF',
                    name: expect.stringMatching(/^__tempˇ\d+$/),
                },
            },
        ])
    })

    it('boxes truthvalue for printing', () => {
        const statement = FunctionCall.create({
            baseName: 'print',
            arguments: [{ value: util.truthvalueLiteral('true') }],
            span: util.someCodeSpan,
        })
        const context = {
            scope: Scope.createRoot(createStandardLibraryScope()),
        }
        statement.emitStatement(context)
        expect(context.scope.emitted).toMatchObject([
            {
                kind: 'VARIABLE_DECL',
                name: expect.stringMatching(/^__tempˇ\d+$/),
                type: { universe: 'truthvalue', value: 'true' },
                initialValue: {
                    kind: 'BOX',
                    expression: {
                        kind: 'TRUTHVALUE_LITERAL',
                        type: { universe: 'truthvalue', value: 'true' },
                    },
                    type: { universe: 'truthvalue', value: 'true' },
                },
            },
            {
                kind: 'CALL',
                name: {
                    baseName: 'print',
                    labels: [],
                },
                arguments: [
                    {
                        kind: 'VARIABLE_REF',
                        name: expect.stringMatching(/^__tempˇ\d+$/),
                    },
                ],
            },
            {
                kind: 'RELEASE',
                object: {
                    kind: 'VARIABLE_REF',
                    name: expect.stringMatching(/^__tempˇ\d+$/),
                },
            },
        ])
    })

    it('boxes integer variable for printing', () => {
        const context = {
            scope: Scope.createRoot(createStandardLibraryScope()),
        }
        context.scope.addVariableDeclaration('x', {
            ...util.someIntegerVariable,
            isImmutable: true,
        })

        const statement = FunctionCall.create({
            baseName: 'print',
            arguments: [{ value: util.variableRef('x') }],
            span: util.someCodeSpan,
        })
        const result = statement.emitStatement(context)
        expect(result.isSuccess || result.error.errors).toBeTrue()
        expect(context.scope.emitted).toMatchObject([
            {
                kind: 'VARIABLE_DECL',
                name: expect.stringMatching(/^__tempˇ\d+$/),
                initialValue: {
                    kind: 'BOX',
                    expression: { kind: 'VARIABLE_REF', name: 'x' },
                },
            },
            {
                kind: 'CALL',
                name: {
                    baseName: 'print',
                    labels: [],
                },
                arguments: [
                    {
                        kind: 'VARIABLE_REF',
                        name: expect.stringMatching(/^__tempˇ\d+$/),
                    },
                ],
            },
            {
                kind: 'RELEASE',
                object: {
                    kind: 'VARIABLE_REF',
                    name: expect.stringMatching(/^__tempˇ\d+$/),
                },
            },
        ])
    })

    it('can make direct method call', () => {
        const context = util.newSemanticContext()
        context.scope.rootScope.addObjectDeclaration(
            ObjectDeclaration.create({
                ...util.someObjectDeclConfig,
                name: util.simpleTypeName('Object'),
                readonly: [
                    FunctionDeclaration.create({
                        ...util.someFunctionDeclConfig,
                        baseName: 'read',
                        implementation: {
                            kind: 'implicit-return',
                            expression: util.sharedPropertyRef(
                                util.variableRef('self'),
                                'property',
                            ),
                        },
                    }),
                ],
                properties: [
                    {
                        ...util.somePropertyDeclConfig,
                        isImmutable: true,
                        name: 'property',
                    },
                ],
            }),
        )
        context.scope.addVariableDeclaration('x', {
            ...util.someIntegerVariable,
            type: RCTypeSet.create({
                type: util.simpleTypeName('Object'),
            }),
        })

        const call = FunctionCall.create({
            baseName: 'read',
            arguments: [],
            recipient: util.variableRef('x'),
            span: util.someCodeSpan,
        })
        const result = call.toCIRExpression(context)
        expect(result.isSuccess || result.error.errors).toBeTrue()

        expect(result.isSuccess && result.value).toMatchObject({
            kind: 'CALL',
            name: {
                baseName: 'read',
                labels: [],
            },
            receiver: {
                dispatch: 'direct',
                object: {
                    kind: 'VARIABLE_REF',
                    name: 'x',
                },
            },
            arguments: [],
        })
    })
})
