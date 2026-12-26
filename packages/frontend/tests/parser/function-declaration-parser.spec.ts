import { TokenStream } from '@/lexer'
import { ISOLATED, SHARED, UNIQUE, UNKNOWN } from '@/model/isolation-level'
import { FunctionDeclarationParser } from '@/parser/function-declaration-parser'
import { describe, expect, it } from 'bun:test'

describe('Function Declaration Parser', () => {
    it('parses a function with no parameters and no return type', () => {
        const code = 'func myFunction() {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })
    })

    it('parses an extern function without a body', () => {
        const result = parseFunction(
            'extern func twice(_ x: integer) -> integer',
        )
        expect(result).toMatchObject({
            baseName: 'twice',
            implementation: { kind: 'extern' },
            result: { type: { min: undefined, max: undefined } },
        })
    })

    it('parses a function with default-labeled parameters', () => {
        const code = 'func myFunction(x: integer, y: truthvalue) {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [
                {
                    varName: 'x',
                    type: { max: undefined, min: undefined },
                    label: 'x',
                    span: {
                        start: { line: 1, column: 17 },
                        end: { line: 1, column: 27 },
                    },
                },
                {
                    varName: 'y',
                    type: { values: ['false', 'ambiguous', 'true'] },
                    label: 'y',
                    span: {
                        start: { line: 1, column: 29 },
                        end: { line: 1, column: 42 },
                    },
                },
            ],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })
    })

    it('parses a function with labeled parameters', () => {
        const code = 'func myFunction(_ x: integer, label y: truthvalue) {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [
                {
                    varName: 'x',
                    type: { max: undefined, min: undefined },
                    label: undefined,
                    span: {
                        start: { line: 1, column: 17 },
                        end: { line: 1, column: 29 },
                    },
                    nameSpan: {
                        start: { line: 1, column: 19 },
                        end: { line: 1, column: 20 },
                    },
                },
                {
                    varName: 'y',
                    type: { values: ['false', 'ambiguous', 'true'] },
                    label: 'label',
                    span: {
                        start: { line: 1, column: 31 },
                        end: { line: 1, column: 50 },
                    },
                },
            ],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })
    })

    it('parses parameters with semantics', () => {
        const code =
            'func myFunction(const _ x: ref MyData, const label y: truthvalue) {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [
                {
                    varName: 'x',
                    isImmutable: true,
                    isolationLevel: SHARED,
                    span: {
                        start: { line: 1, column: 17 },
                        end: { line: 1, column: 38 },
                    },
                },
                {
                    varName: 'y',
                    isolationLevel: ISOLATED,
                    type: { values: ['false', 'ambiguous', 'true'] },
                    isImmutable: true,
                    span: {
                        start: { line: 1, column: 40 },
                        end: { line: 1, column: 65 },
                    },
                },
            ],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })
    })

    it('parses parameters with UNKNOWN semantics', () => {
        const code = 'func myFunction(x: SomeRCType) {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [
                {
                    label: 'x',
                    varName: 'x',
                    isolationLevel: UNKNOWN,
                    isImmutable: true,
                },
            ],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })
    })

    it('parses a function with inferred-type default-valued parameters', () => {
        const code = 'func myFunction(const _ x = 42) {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [
                {
                    varName: 'x',
                    isolationLevel: ISOLATED,
                    label: undefined,
                    defaultValue: { value: { min: 42n, max: 42n } },
                    span: {
                        start: { line: 1, column: 17 },
                        end: { line: 1, column: 31 },
                    },
                },
            ],
            result: undefined,
            implementation: { kind: 'body', statements: [] },
        })
    })

    it('parses a function with an integer return type', () => {
        const code = 'func myFunction() -> integer { return 42 }'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [],
            result: { type: { max: undefined, min: undefined } },
            implementation: {
                kind: 'body',
                statements: [{ value: { value: { min: 42n, max: 42n } } }],
            },
        })
    })

    it('parses a function with implicit return', () => {
        const code = 'func myFunction() => 42'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            baseName: 'myFunction',
            parameters: [],
            result: undefined,
            implementation: {
                kind: 'implicit-return',
                expression: { value: { min: 42n, max: 42n } },
            },
        })
    })

    it('parses a function with a UNIQUE return type', () => {
        const code = 'func myFunction() -> MyData { return {} }'

        const result = parseFunction(code)
        expect(result.result).toMatchObject({ isolationLevel: UNIQUE })
    })

    it('parses a function with an ISOLATED return type', () => {
        const code = 'func myFunction() -> isolated MyData { return {} }'

        const result = parseFunction(code)
        expect(result.result).toMatchObject({ isolationLevel: ISOLATED })
    })

    it('parses a function with a SHARED return type', () => {
        const code = 'func myFunction() -> ref MyData { return {} }'

        const result = parseFunction(code)
        expect(result.result).toMatchObject({ isolationLevel: SHARED })
    })

    it('rejects the old const return modifier', () => {
        expect(() =>
            parseFunction('func myFunction() -> const MyData { return {} }'),
        ).toThrow("Expected IDENTIFIER, but got KEYWORD 'const'")
    })

    it('parses a function with annotations', () => {
        const code = '@annotation1 @annotation2 func f() {}'

        const result = parseFunction(code)
        expect(result).toMatchObject({
            annotations: ['@annotation1', '@annotation2'],
        })
    })

    it('recognizes annotated functions without consuming their annotations', () => {
        const stream = TokenStream.read('@arbitrary func f() {}')
        const parser = FunctionDeclarationParser.create({})

        expect(parser.isNext(stream)).toBe(true)
        expect(parser.parse(stream).annotations).toEqual(['@arbitrary'])
    })

    it('does not recognize annotations on other declarations as functions', () => {
        const stream = TokenStream.read('@arbitrary data D {}')
        const parser = FunctionDeclarationParser.create({})

        expect(parser.isNext(stream)).toBe(false)
        expect(stream.isNext('ANNOTATION', '@arbitrary')).toBe(true)
    })
})

function parseFunction(code: string) {
    const stream = TokenStream.read(code)
    const parser = FunctionDeclarationParser.create({})
    return parser.parse(stream)
}
