import { TokenStream } from '@/lexer'
import { FunctionCall } from '@/model/function-call'
import { FunctionDeclaration } from '@/model/function-declaration'
import { ISOLATED } from '@/model/isolation-level'
import { ObjectDeclaration } from '@/model/object-declaration'
import { IntegerSet, RCTypeSet } from '@/model/value-set'
import { ModuleParser } from '@/parser/module-parser'
import { SourceErrorCollection } from '@/tools'
import * as util from '@@/util'
import { describe, expect, it } from 'bun:test'

function method(
    name: string,
    value: number,
    resultType: IntegerSet<any, any> = IntegerSet.unconstrained(),
    annotations: string[] = [],
) {
    return FunctionDeclaration.create({
        annotations,
        baseName: name,
        parameters: [],
        implementation: {
            kind: 'implicit-return',
            expression: util.integerLiteral(value),
        },
        result: {
            isolationLevel: ISOLATED,
            type: util.spannedTypeConstraint(resultType),
        },
    })
}

function object(
    name: string,
    config: Partial<Parameters<typeof ObjectDeclaration.create>[0]> = {},
) {
    return ObjectDeclaration.create({
        ...util.someObjectDeclConfig,
        name: util.simpleTypeName(name),
        ...config,
    })
}

function emitted(context: ReturnType<typeof util.newSemanticContext>) {
    return context.scope.rootScope.emitted as any[]
}

function compile(code: string) {
    return ModuleParser.create({})
        .parse(TokenStream.read(code))
        .toCIR(util.newSemanticContext())
}

describe('Inheritance', () => {
    it('rejects overriding a method that is not open', () => {
        expect(() =>
            compile(`
                object Super { func f() {} }
                object Sub: Super { func f() {} }
            `),
        ).toThrow('Cannot override non-open method Super.f()')
    })

    it('applies the same rule to services and mutating methods', () => {
        for (const [base, subtype] of [
            [
                'service Super { func f() {} }',
                'service Sub: Super { func f() {} }',
            ],
            [
                'object Super { mutating: func f() {} }',
                'object Sub: Super { mutating: func f() {} }',
            ],
        ]) {
            expect(() => compile(`${base} ${subtype}`)).toThrow(
                'Cannot override non-open method Super.f()',
            )
            expect(() =>
                compile(
                    `${base.replace('func f()', '@open func f()')} ${subtype}`,
                ),
            ).not.toThrow()
        }
    })

    it('allows a new method with different labels', () => {
        expect(() =>
            compile(`
                object Super { func f(a: integer) {} }
                object Sub: Super { func f(b: integer) {} }
            `),
        ).not.toThrow()
    })

    it('requires an inherited method with matching labels to be open', () => {
        expect(() =>
            compile(`
                object Super { func f(value: integer) {} }
                object Sub: Super { func f(value: integer) {} }
            `),
        ).toThrow('Cannot override non-open method Super.f(value:)')
        expect(() =>
            compile(`
                object Super { @open func f(value: integer) {} }
                object Sub: Super { func f(value: integer) {} }
            `),
        ).not.toThrow()
    })

    it('allows an open method to be overridden through an intermediate type', () => {
        expect(() =>
            compile(`
                object Super { @open func f() {} }
                object Middle: Super {}
                object Sub: Middle { func f() {} }
            `),
        ).not.toThrow()
    })

    it('closes an override unless the overriding method is also open', () => {
        const base = `
            object Super { @open func f() {} }
            object Middle: Super { func f() {} }
            object Sub: Middle { func f() {} }
        `
        expect(() => compile(base)).toThrow(
            'Cannot override non-open method Middle.f()',
        )
        expect(() =>
            compile(
                base.replace(
                    'Middle: Super { func',
                    'Middle: Super { @open func',
                ),
            ),
        ).not.toThrow()
    })

    it.each([
        'data Value {} extension Value { @open func f() {} }',
        'object Value {} extension Value { @open func f() {} }',
        'data Value {} extension Value { mutating: @open func f() {} }',
        'object Value {} extension Value { mutating: @open func f() {} }',
    ])('rejects open extension methods: %s', (code) => {
        const module = ModuleParser.create({}).parse(TokenStream.read(code))
        try {
            module.toCIR(util.newSemanticContext())
            throw new Error('Expected semantic analysis to fail')
        } catch (error) {
            if (!(error instanceof SourceErrorCollection)) throw error
            expect(error.message).toContain(
                '@open is not supported on extension methods',
            )
        }
    })

    it('does not allow extension methods to override open methods', () => {
        expect(() =>
            compile(`
                object Super { @open func f() {} }
                object Sub: Super {}
                extension Sub { func f() {} }
            `),
        ).toThrow('Duplicate extension method')
    })

    it('emits base and dispatch tables for sub- and supertypes', () => {
        const context = util.newSemanticContext()
        const declarations = [
            object('Super', {
                readonly: [method('f', 1, undefined, ['@open'])],
            }),
            object('Sub', {
                superType: 'Super',
                readonly: [method('f', 2), method('g', 3)],
            }),
        ]
        declarations.forEach((d) => d.registerDeclaration(context))
        for (const d of declarations) {
            const result = d.emitDeclaration(context)
            expect(result.isSuccess || result.error.errors).toBeTrue()
        }

        const [superDecl, subDecl] = emitted(context)
        expect(superDecl.base).toBeUndefined()
        expect(superDecl.dispatchTable).toMatchObject([
            {
                slot: { baseName: 'f' },
                declaredIn: { name: 'Super' },
                implementation: { name: 'Super' },
            },
        ])
        expect(subDecl.base).toMatchObject({ name: 'Super' })
        expect(subDecl.dispatchTable).toMatchObject([
            {
                slot: { baseName: 'f' },
                declaredIn: { name: 'Super' },
                implementation: { name: 'Sub' },
            },
            {
                slot: { baseName: 'g' },
                declaredIn: { name: 'Sub' },
                implementation: { name: 'Sub' },
            },
        ])
    })

    it('keeps the supertype implementation when not overridden', () => {
        const context = util.newSemanticContext()
        const declarations = [
            object('Super', { readonly: [method('f', 1)] }),
            object('Sub', { superType: 'Super' }),
        ]
        declarations.forEach((d) => d.registerDeclaration(context))
        declarations.forEach((d) => d.emitDeclaration(context))

        expect(emitted(context)[1].dispatchTable).toMatchObject([
            { implementation: { name: 'Super' } },
        ])
    })

    it('allows private properties with the same name in sub- and supertype', () => {
        const property = {
            ...util.somePropertyDeclConfig,
            isImmutable: true,
            name: 'property',
        }
        const context = util.newSemanticContext()
        const declarations = [
            object('Super', { properties: [property] }),
            object('Sub', { superType: 'Super', properties: [property] }),
        ]
        declarations.forEach((d) => d.registerDeclaration(context))
        for (const d of declarations) {
            const result = d.emitDeclaration(context)
            expect(result.isSuccess || result.error.errors).toBeTrue()
        }
        const [superDecl, subDecl] = emitted(context)
        expect(superDecl.properties).toHaveLength(1)
        expect(subDecl.properties).toHaveLength(1)
    })

    it('rejects an override with another signature', () => {
        const context = util.newSemanticContext()
        const declarations = [
            object('Super', {
                readonly: [method('f', 1, undefined, ['@open'])],
            }),
            object('Sub', {
                superType: 'Super',
                readonly: [method('f', 2, IntegerSet.singleton(2n))],
            }),
        ]
        declarations.forEach((d) => d.registerDeclaration(context))
        expect(declarations[0].emitDeclaration(context).isSuccess).toBeTrue()
        const result = declarations[1].emitDeclaration(context)
        expect(result.isError).toBeTrue()
        if (result.isError)
            expect(result.error.message).toContain('same signature')
    })

    it('rejects an unknown supertype', () => {
        const context = util.newSemanticContext()
        const sub = object('Sub', { superType: 'Missing' })
        sub.registerDeclaration(context)
        expect(sub.emitDeclaration(context).isError).toBeTrue()
    })

    it('dispatches inherited methods through the supertype', () => {
        const context = util.newSemanticContext()
        const declarations = [
            object('Super', { readonly: [method('f', 1)] }),
            object('Sub', { superType: 'Super' }),
        ]
        declarations.forEach((d) => d.registerDeclaration(context))
        declarations.forEach((d) => d.emitDeclaration(context))
        context.scope.addVariableDeclaration('x', {
            ...util.someIntegerVariable,
            type: RCTypeSet.create({ type: util.simpleTypeName('Sub') }),
        })

        const call = FunctionCall.create({
            baseName: 'f',
            arguments: [],
            recipient: util.variableRef('x'),
            span: util.someCodeSpan,
        })
        const result = call.toCIRExpression(context)
        expect(result.isSuccess || result.error.errors).toBeTrue()
        expect(result.isSuccess && result.value).toMatchObject({
            kind: 'CALL',
            receiver: { dispatch: 'inherited' },
        })
    })

    it('uses dynamic dispatch for a supertype that has subtypes', () => {
        const context = util.newSemanticContext()
        const declarations = [
            object('Super', { readonly: [method('f', 1)] }),
            object('Sub', { superType: 'Super' }),
        ]
        declarations.forEach((d) => d.registerDeclaration(context))
        declarations.forEach((d) => d.emitDeclaration(context))
        expect(context.scope.isBase(util.simpleTypeName('Super'))).toBeTrue()
        expect(context.scope.isBase(util.simpleTypeName('Sub'))).toBeFalse()
    })

    it('rejects a supertype initializer call without a matching supertype', () => {
        const context = util.newSemanticContext()
        const call = FunctionCall.create({
            baseName: 'new',
            recipient: util.variableRef('Other'),
            arguments: [],
            span: util.someCodeSpan,
        })
        expect(call.emitSuperInitializer(context, undefined).isError).toBeTrue()
        expect(
            call.emitSuperInitializer(context, util.simpleTypeName('Super'))
                .isError,
        ).toBeTrue()
    })
})
