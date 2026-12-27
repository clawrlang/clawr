import { describe, expect, test } from 'bun:test'
import fs from 'fs'
import child_process from 'node:child_process'
import os from 'node:os'
import path from 'path'

const CASES_DIR = path.join(__dirname, 'cases')
const OUTPUT_DIR = path.join(__dirname, '.out')
const RWRC_PATH = path.resolve(__dirname, '../dist/rwrc')

describe('End-to-end Tests', () => {
    const cases = fs
        .readdirSync(CASES_DIR, { withFileTypes: true })
        .map((f) => f.name)
        .filter((n) => n.endsWith('.clawr'))

    for (const fileName of cases) {
        test(fileName, async () => {
            const outFilePath = `${CASES_DIR}/${fileName.replace(/.clawr$/, '.out')}`
            const errFilePath = `${CASES_DIR}/${fileName.replace(/.clawr$/, '.err')}`
            const panicFilePath = `${CASES_DIR}/${fileName.replace(/.clawr$/, '.panic')}`
            const exePath = `${OUTPUT_DIR}/${fileName.replace(/.clawr$/, '')}`

            const errFileExists = fs.existsSync(errFilePath)

            const compilerResult = await runCli(fileName)
            checkCompilerOutput(compilerResult)
            if (errFileExists) return

            const exeResult = await exec(exePath, [])
            checkForPanicCondition(exeResult)
            checkStdOut(exeResult)

            function checkCompilerOutput(result: ExecResult) {
                const expectedExitCode = errFileExists ? 1 : 0
                const expectedError = errFileExists
                    ? fs.readFileSync(errFilePath, 'utf-8')
                    : ''
                expect(result).toMatchObject({
                    code: expectedExitCode,
                    stderr: expectedError,
                    stdout: '',
                })
            }

            function checkForPanicCondition(result: ExecResult) {
                const panicFileExists = fs.existsSync(panicFilePath)
                const expectedOutput = panicFileExists
                    ? fs.readFileSync(panicFilePath, 'utf-8')
                    : ''
                const expectedExitCode = panicFileExists ? 1 : 0
                expect(result).toMatchObject({
                    code: expectedExitCode,
                    stderr: expectedOutput,
                })
            }

            function checkStdOut(result: ExecResult) {
                if (!fs.existsSync(outFilePath)) return
                const expectedOutput = fs.readFileSync(outFilePath, 'utf-8')
                expect(result.stdout).toBe(expectedOutput)
            }
        })
    }
})

describe('octet stream I/O', () => {
    test('encodes exact wire bytes and reads independent chunks through shared handles', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-octet-io-'),
        )
        try {
            fs.writeFileSync(
                path.join(directory, 'data.bin'),
                Buffer.alloc(100, 0x42),
            )
            const result = await exec(
                RWRC_PATH,
                [
                    'build',
                    path.join(__dirname, 'io/octet-streams.clawr'),
                    '-o',
                    directory,
                ],
                directory,
            )
            expect(result).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'octet-streams'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(9), stderr: '' })
            expect(fs.readFileSync(path.join(directory, 'data.bin'))).toEqual(
                Buffer.from([
                    0x00, 0x80, 0xff, 0x01, 0xaa, 0x55, 0x7f, 0xfe, 0x81, 0x40,
                    0x02, 0xc3, 0x09,
                ]),
            )
            expect(fs.readFileSync(path.join(directory, 'copy.bin'))).toEqual(
                fs.readFileSync(path.join(directory, 'data.bin')),
            )
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('bitfield file streams', () => {
    test('preserves lane order across arbitrary writes, reads, and role dispatch', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-bitfield-io-'),
        )
        try {
            const source = Buffer.from([
                0x00, 0x80, 0xff, 0x01, 0xaa, 0x55, 0x7e,
            ])
            fs.writeFileSync(path.join(directory, 'source.bin'), source)
            const large = Buffer.from(
                Array.from({ length: 8193 }, (_, i) => (i * 73 + 19) % 256),
            )
            fs.writeFileSync(path.join(directory, 'large.bin'), large)
            fs.writeFileSync(path.join(directory, 'empty.bin'), Buffer.alloc(0))
            fs.writeFileSync(
                path.join(directory, 'written.bin'),
                Buffer.alloc(100, 0xff),
            )
            const fixture = path.join(
                __dirname,
                'io/bitfield-file-streams.clawr',
            )
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'bitfield-file-streams'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(7), stderr: '' })
            expect(
                fs.readFileSync(path.join(directory, 'written.bin')),
            ).toEqual(Buffer.from([0xa0, 0x00, 0xff, 0x01]))
            expect(fs.readFileSync(path.join(directory, 'copy.bin'))).toEqual(
                source,
            )
            expect(
                fs.readFileSync(path.join(directory, 'large-copy.bin')),
            ).toEqual(large)
            expect(
                fs.readFileSync(path.join(directory, 'temporary.bin')),
            ).toEqual(Buffer.from([0xf0]))
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })

    test.each([
        ['incomplete-close', 'Incomplete final octet in bitfield file output'],
        [
            'incomplete-release',
            'Incomplete final octet in bitfield file output',
        ],
        [
            'incomplete-temporary',
            'Incomplete final octet in bitfield file output',
        ],
        ['closed-input', 'Lane stream is closed'],
        ['closed-output', 'Lane stream is closed'],
        ['zero-count', 'Lane read count must be positive'],
    ])('rejects %s', async (scenario, message) => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-bitfield-io-'),
        )
        try {
            fs.writeFileSync(
                path.join(directory, 'source.bin'),
                Buffer.from([0x80]),
            )
            const name = `bitfield-file-${scenario}`
            const fixture = path.join(__dirname, `io/${name}.clawr`)
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(path.join(directory, name), [], directory),
            ).toMatchObject({
                code: 1,
                stdout: '',
                stderr: `PANIC: ${message}\n`,
            })
            if (scenario.startsWith('incomplete'))
                expect(
                    fs.readFileSync(path.join(directory, 'partial.bin')),
                ).toEqual(Buffer.alloc(0))
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('interleaved trit-pair file interoperability', () => {
    test('preserves pair order and explicit padding across split writes', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-trit-pairs-io-'),
        )
        try {
            fs.writeFileSync(
                path.join(directory, 'external.bin'),
                Buffer.from([0x1c, 0x55]),
            )
            const fixture = path.join(
                __dirname,
                'io/interleaved-trit-pairs.clawr',
            )
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'interleaved-trit-pairs'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(3), stderr: '' })
            expect(fs.readFileSync(path.join(directory, 'result.bin'))).toEqual(
                Buffer.from([0x1c]),
            )
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('balanced ternary file interoperability', () => {
    test('composes the numeric and wire codecs without implicit framing', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-balanced-ternary-io-'),
        )
        try {
            fs.writeFileSync(
                path.join(directory, 'external.bin'),
                Buffer.from([0x71, 0x30, 0xa5]),
            )
            const fixture = path.join(
                __dirname,
                'io/balanced-ternary-integer.clawr',
            )
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'balanced-ternary-integer'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(4), stderr: '' })
            expect(fs.readFileSync(path.join(directory, 'result.bin'))).toEqual(
                Buffer.from([0x71, 0x30]),
            )
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('signed binary file interoperability', () => {
    test('preserves adjacent non-octet-aligned signed values', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-twos-complement-io-'),
        )
        try {
            fs.writeFileSync(
                path.join(directory, 'external.bin'),
                Buffer.from([0xb9, 0x51, 0x80]),
            )
            const fixture = path.join(__dirname, 'io/twos-complement.clawr')
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'twos-complement'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(4), stderr: '' })
            expect(fs.readFileSync(path.join(directory, 'result.bin'))).toEqual(
                Buffer.from([0xb9, 0x51]),
            )
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('signed LEB128 file interoperability', () => {
    test('writes standard octets and reads independently supplied values', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-sleb128-io-'),
        )
        try {
            const bytes = Buffer.from([
                0x9b, 0xf1, 0x59, 0xc0, 0x00, 0xbf, 0x7f, 0x80, 0x80, 0x80,
                0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x7f, 0x00,
            ])
            fs.writeFileSync(
                path.join(directory, 'external.bin'),
                Buffer.concat([bytes, Buffer.from([0x55])]),
            )
            const fixture = path.join(__dirname, 'io/signed-leb128.clawr')
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'signed-leb128'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(6), stderr: '' })
            expect(fs.readFileSync(path.join(directory, 'result.bin'))).toEqual(
                bytes,
            )
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('unsigned LEB128 file interoperability', () => {
    test('writes standard octets and reads independently supplied values', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-uleb128-io-'),
        )
        try {
            const bytes = Buffer.from([
                0xac, 0x02, 0x00, 0x80, 0x01, 0x80, 0x80, 0x80, 0x80, 0x80,
                0x80, 0x80, 0x80, 0x80, 0x02,
            ])
            fs.writeFileSync(
                path.join(directory, 'external.bin'),
                Buffer.concat([bytes, Buffer.from([0x55])]),
            )
            const fixture = path.join(__dirname, 'io/unsigned-leb128.clawr')
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(
                    path.join(directory, 'unsigned-leb128'),
                    [],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: 'true\n'.repeat(5), stderr: '' })
            expect(fs.readFileSync(path.join(directory, 'result.bin'))).toEqual(
                bytes,
            )
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('UTF-8 codec file interoperability', () => {
    test('encodes JSON and decodes independent text across bitstream chunks', async () => {
        const directory = fs.mkdtempSync(
            path.join(os.tmpdir(), 'clawr-utf8-io-'),
        )
        try {
            const external = Buffer.from('A\u0000å€😀e\u0301', 'utf8')
            fs.writeFileSync(path.join(directory, 'external.txt'), external)
            const fixture = path.join(__dirname, 'io/utf8-json.clawr')
            expect(
                await exec(
                    RWRC_PATH,
                    ['build', fixture, '-o', directory],
                    directory,
                ),
            ).toMatchObject({ code: 0, stdout: '', stderr: '' })
            const result = await exec(
                path.join(directory, 'utf8-json'),
                [],
                directory,
            )
            expect(result).toMatchObject({ code: 0, stderr: '' })
            const [json, ...checks] = result.stdout.trimEnd().split('\n')
            expect(checks).toEqual(['true', 'true'])
            expect(JSON.parse(json)).toEqual({
                text: 'å € 😀 e\u0301 \u0000 "quoted"',
                number: -42,
            })
            expect(
                fs.readFileSync(path.join(directory, 'result.json')),
            ).toEqual(Buffer.from(json, 'utf8'))
            expect(
                fs.readFileSync(path.join(directory, 'external.txt')),
            ).toEqual(external)
        } finally {
            fs.rmSync(directory, { recursive: true, force: true })
        }
    })
})

describe('JSON octet interoperability', () => {
    test.each(['external JSON', 'Clawr serialization'])(
        'round-trips %s through UTF-8 files with 1-, 8- and 9-octet reads',
        async (source) => {
            const directory = fs.mkdtempSync(
                path.join(os.tmpdir(), 'clawr-json-io-'),
            )
            const expected = {
                text: {
                    escaped: 'quote: " slash: \\ line:\n tab:\t nul:\u0000',
                    unicode: 'å € 😀 e\u0301',
                },
                count: -42,
                ratio: 12.5,
                enabled: true,
                disabled: false,
                unknown: null,
                empty: {},
            }
            const external = {
                ...expected,
                items: [null, true, false, 'external array', -7, 0.125],
            }
            // Text encoding and JSON decoding remain host adapters, not Clawr APIs.
            let bytes = Buffer.from(
                `${JSON.stringify(external, null, 2)}\n`,
                'utf8',
            )
            const outputs = ['single.json', 'word.json', 'cross-word.json']
            try {
                fs.writeFileSync(path.join(directory, 'input.json'), bytes)
                for (const name of outputs)
                    fs.writeFileSync(
                        path.join(directory, name),
                        Buffer.alloc(4096, 0xff),
                    )
                expect(
                    await exec(
                        RWRC_PATH,
                        [
                            'build',
                            path.join(__dirname, 'io/json-octets.clawr'),
                            '-o',
                            directory,
                        ],
                        directory,
                    ),
                ).toMatchObject({ code: 0, stdout: '', stderr: '' })
                const executable = path.join(directory, 'json-octets')
                const serialized = await exec(executable, [], directory)
                expect(serialized).toMatchObject({ code: 0, stderr: '' })
                expect(JSON.parse(serialized.stdout)).toEqual(expected)

                if (source === 'Clawr serialization') {
                    bytes = Buffer.from(serialized.stdout, 'utf8')
                    fs.writeFileSync(path.join(directory, 'input.json'), bytes)
                    expect(await exec(executable, [], directory)).toEqual(
                        serialized,
                    )
                }

                expect(
                    fs.readFileSync(path.join(directory, 'input.json')),
                ).toEqual(bytes)
                for (const name of outputs) {
                    const actual = fs.readFileSync(path.join(directory, name))
                    expect(actual).toEqual(bytes)
                    expect(JSON.parse(actual.toString('utf8'))).toEqual(
                        source === 'external JSON' ? external : expected,
                    )
                }
            } finally {
                fs.rmSync(directory, { recursive: true, force: true })
            }
        },
    )
})

describe('multi-file builds', () => {
    const directory = path.join(__dirname, 'multifile')

    for (const files of [
        ['main.clawr', 'helper.clawr'],
        ['helper.clawr', 'main.clawr'],
        ['types-main.clawr', 'types-helper.clawr'],
        ['types-helper.clawr', 'types-main.clawr'],
        ['global-main.clawr', 'global-helper.clawr'],
        ['global-helper.clawr', 'global-main.clawr'],
        ['object-main.clawr', 'object-helper.clawr'],
        ['object-helper.clawr', 'object-main.clawr'],
        ['method-main.clawr', 'method-helper.clawr'],
        ['method-helper.clawr', 'method-main.clawr'],
        ['fields-main.clawr', 'fields-helper.clawr'],
        ['fields-helper.clawr', 'fields-main.clawr'],
    ]) {
        test(`compiles ${files.join(', ')}`, async () => {
            const result = await exec(
                RWRC_PATH,
                ['build', ...files, '--name', 'multi', '-o', OUTPUT_DIR],
                directory,
            )
            expect(result).toMatchObject({ code: 0, stdout: '', stderr: '' })
            expect(
                await exec(path.join(OUTPUT_DIR, 'multi'), []),
            ).toMatchObject({
                code: 0,
                stdout: '42\n',
                stderr: '',
            })
        })
    }

    test('requires a name for multiple files', async () => {
        const result = await exec(
            RWRC_PATH,
            ['build', 'main.clawr', 'helper.clawr', '-o', OUTPUT_DIR],
            directory,
        )
        expect(result.code).toBe(1)
        expect(result.stderr).toContain('output name is required')
    })

    test('requires an entry point for a single file', async () => {
        const result = await exec(
            RWRC_PATH,
            ['build', 'helper.clawr', '-o', OUTPUT_DIR],
            directory,
        )
        expect(result.code).toBe(1)
        expect(result.stderr).toContain('No @main block found')
    })

    test('reports a duplicate entry point in the second file', async () => {
        const result = await exec(
            RWRC_PATH,
            [
                'build',
                'main.clawr',
                'another-main.clawr',
                '-n',
                'multi',
                '-o',
                OUTPUT_DIR,
            ],
            directory,
        )
        expect(result.code).toBe(1)
        expect(result.stderr).toContain(
            'another-main.clawr:1:1-6:Multiple @main blocks',
        )
    })

    test('reports semantic errors in the file that contains them', async () => {
        const result = await exec(
            RWRC_PATH,
            [
                'build',
                'main.clawr',
                'helper.clawr',
                'broken.clawr',
                '-n',
                'multi',
                '-o',
                OUTPUT_DIR,
            ],
            directory,
        )
        expect(result.code).toBe(1)
        expect(result.stderr).toContain('broken.clawr:1:')
        expect(result.stderr).toContain('missing')
    })

    test('rejects duplicate declarations and duplicate source paths', async () => {
        const duplicate = await exec(
            RWRC_PATH,
            [
                'build',
                'main.clawr',
                'duplicate.clawr',
                '-n',
                'multi',
                '-o',
                OUTPUT_DIR,
            ],
            directory,
        )
        expect(duplicate.code).toBe(1)
        expect(duplicate.stderr).toContain('duplicate.clawr:1:')
        expect(duplicate.stderr).toContain('Duplicate declaration')
        const source = await exec(
            RWRC_PATH,
            [
                'build',
                'main.clawr',
                './main.clawr',
                '-n',
                'multi',
                '-o',
                OUTPUT_DIR,
            ],
            directory,
        )
        expect(source.code).toBe(1)
        expect(source.stderr).toContain('Duplicate source file')
    })
})

async function runCli(fileName: string) {
    // Relative paths keep diagnostics (and `.err` files) machine independent
    return await exec(
        RWRC_PATH,
        ['build', fileName, '-o', OUTPUT_DIR],
        CASES_DIR,
    )
}

async function exec(command: string, args: string[], cwd?: string) {
    return await new Promise<ExecResult>((resolve) => {
        const proc = child_process.spawn(command, args, { cwd })

        let stdout = ''
        let stderr = ''

        proc.stdout!!.on('data', (data) => {
            stdout += data.toString()
        })

        proc.stderr!!.on('data', (data) => {
            stderr += data.toString()
        })

        proc.on('close', (x) => {
            resolve({
                code: x ?? -1,
                stderr,
                stdout,
            })
        })
    })
}

type ExecResult = {
    code: number
    stdout: string
    stderr: string
}
