import { TokenStream } from '@/lexer'
import { Expression } from '@/model'
import { FunctionDeclaration } from '@/model/function-declaration'
import { MethodSignature } from '@/model/interface-declaration'
import { ISOLATED, SHARED, UNIQUE, UNKNOWN } from '@/model/isolation-level'
import { ISOLATION_KEYWORDS, IsolationKeyword } from '@/model/keywords'
import { Parameter } from '@/model/parameter'
import { TypeConstraintDeclaration } from '@/model/type-constraint-declaration'
import { FieldSet, RCTypeSet, StringSet } from '@/model/value-set'
import { Context, DeclarationParser } from '@/parser'
import { BindingParser } from '@/parser/binding-parser'
import { BlockParser } from '@/parser/block-parser'
import { ExpressionParser } from '@/parser/expression-parser'
import { TypeConstraintParser } from '@/parser/type-constraint-parser'
import { SourceError } from '@/tools'

export class FunctionDeclarationParser implements DeclarationParser<FunctionDeclaration> {
    private readonly bindingParser: BindingParser
    private readonly typeConstraintParser: TypeConstraintParser

    private constructor(private context: Context) {
        this.typeConstraintParser = TypeConstraintParser.create(context)
        this.bindingParser = BindingParser.create(context)
    }

    static create(context: Context): FunctionDeclarationParser {
        return new FunctionDeclarationParser(context)
    }

    isNext(stream: TokenStream): boolean {
        const clone = stream.clone()
        this.parseAnnotations(clone)
        return clone.isNext('KEYWORD', 'func', 'extern')
    }

    parse(
        stream: TokenStream,
        { allowExtern = true }: { allowExtern?: boolean } = {},
    ): FunctionDeclaration {
        const annotations = this.parseAnnotations(stream)

        const hasExternToken = stream.isNext('KEYWORD', 'extern')
        const externToken = hasExternToken
            ? stream.expect('KEYWORD', 'extern')
            : undefined
        if (hasExternToken && !allowExtern)
            throw SourceError.create({
                message: '`extern` is only allowed on top-level functions',
                span: { ...externToken! },
            })
        const funcToken = stream.expect('KEYWORD', 'func')
        const start = (externToken ?? funcToken).start
        const nameToken = stream.expect('IDENTIFIER')
        const baseName = nameToken.identifier

        const parameters = this.parseParameters(stream)
        const result = this.parseReturnType(stream)

        if (hasExternToken)
            return FunctionDeclaration.create({
                annotations,
                baseName,
                parameters,
                result,
                implementation: { kind: 'extern' },
                span: {
                    start,
                    end:
                        result?.type.span?.end ??
                        parameters.at(-1)?.span.end ??
                        nameToken.end,
                },
                nameSpan: { start: nameToken.start, end: nameToken.end },
            })

        if (stream.isNext('PUNCTUATION', '=>')) {
            stream.expect('PUNCTUATION', '=>')
            const returnExpression = ExpressionParser.create(
                this.context,
            ).parse(stream)

            return FunctionDeclaration.create({
                annotations,
                baseName,
                parameters,
                result,
                implementation: {
                    kind: 'implicit-return',
                    expression: returnExpression,
                },
                span: { start, end: returnExpression.span.end },
                nameSpan: { start: nameToken.start, end: nameToken.end },
            })
        }

        const statements = BlockParser.create(this.context).parse(stream)

        return FunctionDeclaration.create({
            annotations,
            baseName,
            parameters,
            result,
            implementation: { kind: 'body', statements },
            span: { start, end: nameToken.end },
            nameSpan: { start: nameToken.start, end: nameToken.end },
        })
    }

    parseAnnotations(stream: TokenStream): string[] {
        const annotations: string[] = []
        while (stream.isNext('ANNOTATION'))
            annotations.push(stream.expect('ANNOTATION').annotation)
        return annotations
    }

    parseSignature(stream: TokenStream): MethodSignature {
        const funcToken = stream.expect('KEYWORD', 'func')
        const nameToken = stream.expect('IDENTIFIER')
        const parameters = this.parseParameters(stream)
        const result = this.parseReturnType(stream)
        const last = parameters.at(-1)
        return MethodSignature.create({
            baseName: nameToken.identifier,
            parameters,
            result: result?.type,
            span: {
                start: funcToken.start,
                end: result?.type.span?.end ?? last?.span.end ?? nameToken.end,
            },
        })
    }

    private parseReturnType(stream: TokenStream) {
        if (stream.isNext('OPERATOR', '->')) {
            stream.expect('OPERATOR', '->')
            const isolationLevel = this.parseIsolationlevel(stream)
            const type = this.typeConstraintParser.parse(stream)
            if (
                (type instanceof StringSet || type instanceof FieldSet) &&
                isolationLevel === SHARED
            )
                throw SourceError.create({
                    message: `A ${type instanceof StringSet ? 'string' : 'field'} value cannot be shared with ref`,
                    span: type.span,
                })
            return {
                type,
                isolationLevel:
                    type instanceof StringSet || type instanceof FieldSet
                        ? ISOLATED
                        : isolationLevel,
            }
        }
    }

    private parseIsolationlevel(stream: TokenStream) {
        const semanticsToken = stream.isNext('KEYWORD', 'ref', 'isolated')
            ? stream.expect('KEYWORD', 'ref', 'isolated')
            : undefined

        switch (semanticsToken?.keyword) {
            case 'isolated':
                return ISOLATED
            case 'ref':
                return SHARED
            default:
                return UNIQUE
        }
    }

    private parseParameters(stream: TokenStream) {
        stream.expect('PUNCTUATION', '(')
        const parameters: Parameter[] = []
        while (!stream.isNext('PUNCTUATION', ')')) {
            const binding = this.bindingParser.parse(stream, {
                parameter: true,
            })

            let defaultValue: Expression | undefined
            if (stream.isNext('PUNCTUATION', '=')) {
                stream.expect('PUNCTUATION', '=')
                defaultValue = ExpressionParser.create(this.context).parse(
                    stream,
                )
            }

            parameters.push(
                Parameter.create({
                    isImmutable: binding.isImmutable !== false,
                    label:
                        binding.label === '_'
                            ? undefined
                            : (binding.label ?? binding.name),
                    varName: binding.name,
                    isolationLevel:
                        binding.isolationLevel ??
                        (binding.type instanceof RCTypeSet
                            ? UNKNOWN
                            : ISOLATED),
                    type: binding.type,
                    defaultValue,
                    span: {
                        start: binding.span.start,
                        end: defaultValue?.span.end ?? binding.span.end,
                    },
                    nameSpan: binding.nameSpan,
                }),
            )

            if (!stream.isNext('PUNCTUATION', ')'))
                stream.expect('PUNCTUATION', ',')
        }
        stream.expect('PUNCTUATION', ')')
        return parameters
    }

    private parseTypeConstraint(
        stream: TokenStream,
    ): [TypeConstraintDeclaration, IsolationKeyword | undefined] | undefined {
        if (!stream.isNext('PUNCTUATION', ':')) return undefined
        stream.expect('PUNCTUATION', ':')
        const isolationToken = stream.isNext('KEYWORD', ...ISOLATION_KEYWORDS)
            ? stream.expect('KEYWORD', ...ISOLATION_KEYWORDS)
            : undefined
        return [
            this.typeConstraintParser.parse(stream),
            isolationToken?.keyword,
        ]
    }
}
