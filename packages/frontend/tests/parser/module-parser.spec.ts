import { TokenStream } from '@/lexer'
import { ModuleParser } from '@/parser/module-parser'
import { describe, expect, it } from 'bun:test'

describe('Module Parser', () => {
    it('parses a simple main body module', () => {
        const code = `
            @main {
                print(42)
            }
        `
        const result = parseModule(code)
        expect(result).toMatchObject({
            main: [
                {
                    name: { baseName: 'print', arity: 1, labels: [] },
                    arguments: [{ value: { min: 42n, max: 42n } }],
                },
            ],
        })
    })

    it('parses variable declarations in main body', () => {
        const code = `
            @main {
                const x: integer = 10
                mut y: integer = 20
                print(x)
                print(y)
            }
        `
        const result = parseModule(code)
        expect(result).toMatchObject({
            main: [
                {
                    isImmutable: true,
                    name: 'x',
                    type: { min: undefined, max: undefined },
                    initialValue: { value: { min: 10n, max: 10n } },
                },
                {
                    isImmutable: false,
                    name: 'y',
                    type: { min: undefined, max: undefined },
                    initialValue: { value: { min: 20n, max: 20n } },
                },
                {
                    name: { baseName: 'print', arity: 1, labels: [] },
                    arguments: [{ name: 'x' }],
                },
                {
                    name: { baseName: 'print', arity: 1, labels: [] },
                    arguments: [{ name: 'y' }],
                },
            ],
        })
    })

    it('parses assignments in main body', () => {
        const code = `
            @main {
                mut y: integer = 20
                y = 30
                print(y)
            }
            `
        const result = parseModule(code)
        expect(result).toMatchObject({
            main: [
                {
                    isImmutable: false,
                    name: 'y',
                    type: {
                        min: undefined,
                        max: undefined,
                    },
                    initialValue: { value: { min: 20n, max: 20n } },
                },
                {
                    target: { name: 'y' },
                    value: { value: { min: 30n, max: 30n } },
                },
                {
                    name: { baseName: 'print', arity: 1, labels: [] },
                    arguments: [{ name: 'y' }],
                },
            ],
        })
    })

    it('parses data declarations in global scope', () => {
        const code = 'data MyData { }'
        const result = parseModule(code)
        expect(result).toMatchObject({
            declarations: [{ name: { name: 'MyData' } }],
        })
    })

    it('parses object declarations in global scope', () => {
        const code = 'object MyObject { }'
        const result = parseModule(code)
        expect(result).toMatchObject({
            declarations: [{ name: { name: 'MyObject' } }],
        })
    })

    it('parses service declarations in global scope', () => {
        const code = 'service MyService { }'
        const result = parseModule(code)
        expect(result).toMatchObject({
            declarations: [{ name: { name: 'MyService' } }],
        })
    })

    it('parses variable declarations in global scope', () => {
        const code = 'const x: integer = 10'
        const result = parseModule(code)
        expect(result).toMatchObject({
            declarations: [{ name: 'x' }],
        })
    })

    it('parses function declarations in global scope', () => {
        const code = `
            func add(a: integer) -> integer {
                return a
            }
            `
        const result = parseModule(code)
        expect(result).toMatchObject({
            declarations: [
                {
                    baseName: 'add',
                },
            ],
        })
    })

    it('parses annotated functions and extension methods alongside main', () => {
        const result = parseModule(`
            @unknown func f() {}
            data Value {}
            extension Value { @helper func method() {} }
            @main {}
        `)
        expect(result).toMatchObject({
            declarations: [
                { baseName: 'f', annotations: ['@unknown'] },
                { name: { name: 'Value' } },
                { methods: [{ baseName: 'method', annotations: ['@helper'] }] },
            ],
            main: [],
        })
    })

    it('parses data declarations and main in the same module', () => {
        const code = `
            data MyData { }
            @main {
                print(42)
            }
            `
        const result = parseModule(code)
        expect(result).toMatchObject({
            declarations: [{ name: { name: 'MyData' } }],
            main: [
                {
                    name: { baseName: 'print', arity: 1, labels: [] },
                    arguments: [{ value: { min: 42n, max: 42n } }],
                },
            ],
        })
    })
})

function parseModule(code: string) {
    const tokenStream = TokenStream.read(code)
    const parser = ModuleParser.create({})
    return parser.parse(tokenStream)
}
