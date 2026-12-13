import {describe, it} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as d from './docs-impact.mjs'

const engine = {repo: 'ceoloide/ergogen', number: 12}
const engine_link = 'https://github.com/ceoloide/ergogen/pull/12'
const docs_link = 'https://github.com/ceoloide/ergogen-docs/pull/7'
const api = 'https://api.github.com'
const base_sha = 'a'.repeat(40)
const head_sha = 'b'.repeat(40)
const merge_sha = 'c'.repeat(40)

const fake_fetch = routes => async url => {
    if (!Object.hasOwn(routes, url)) return new Response('{"message": "Not Found"}', {status: 404})
    const [status, data, headers={}] = routes[url]
    if (data instanceof Error) throw data
    return new Response(typeof data == 'string' ? data : JSON.stringify(data), {status, headers})
}

const docs_pr = (extra={}) => ({state: 'open', merged: false, draft: false, body: `Ergogen: ${engine_link}`, ...extra})
const docs_routes = (pr=docs_pr(), docs_repo='ceoloide/ergogen-docs') => ({[`${api}/repos/${docs_repo}/pulls/7`]: [200, pr]})

const run = async ({classification, body='', routes={}, target=engine}) => {
    const result = await d.evaluate({classification, body, engine: target, fetch_fn: fake_fetch(routes)})
    return {...result, text: result.lines.join('\n')}
}

const src_change = {bump: 'none', src_changed: true}
const patch = {bump: 'patch', src_changed: false, versions: {from: '4.3.1', to: '4.3.2'}}
const minor = {bump: 'minor', src_changed: false, versions: {from: '4.3.1', to: '4.4.0'}}
const major = {bump: 'major', src_changed: false, versions: {from: '4.3.1', to: '5.0.0'}}

describe('version_bump', () => {
    it('classifies the next major, minor and patch', () => {
        assert.equal(d.version_bump('4.3.1', '4.3.1'), 'none')
        assert.equal(d.version_bump('4.3.1', '4.3.2'), 'patch')
        assert.equal(d.version_bump('4.3.1', '4.4.0'), 'minor')
        assert.equal(d.version_bump('4.3.1', '5.0.0'), 'major')
    })
    it('rejects downgrades, skips and non-semver strings', () => {
        assert.throws(() => d.version_bump('4.3.1', '4.3.0'), /is a downgrade/)
        assert.throws(() => d.version_bump('4.3.1', '4.3.3'), /skips a release/)
        assert.throws(() => d.version_bump('4.3.1', '4.4.1'), /skips a release/)
        assert.throws(() => d.version_bump('4.3.1', '4.4.0-beta.1'), /plain "major.minor.patch"/)
        assert.throws(() => d.version_bump('4.3.1', undefined), /plain "major.minor.patch"/)
    })
})

describe('classify_commits', () => {
    const fake_git = (diff, packages={}, missing=[]) => {
        const calls = []
        const git = args => {
            calls.push(args)
            if (args[0] == 'cat-file' && missing.includes(args[2])) throw new Error('missing')
            if (args[0] == 'merge-base') return `${merge_sha}\n`
            if (args[0] == 'diff') return diff
            if (args[0] == 'show') return packages[args[1]]
            return ''
        }
        return {git, calls}
    }
    it('auto-passes non-src changes without a version bump', () => {
        const {git} = fake_git('test/a.js\0.github/workflows/pr.yml\0package.json\0', {
            [`${merge_sha}:package.json`]: '{"version":"4.3.1"}',
            [`${head_sha}:package.json`]: '{"version":"4.3.1","devDependencies":{"mocha":"^12.0.0"}}'
        })
        assert.deepEqual(d.classify_commits(git, base_sha, head_sha), {bump: 'none', src_changed: false, versions: undefined})
    })
    it('flags src/ changes and version bumps, and fetches missing commits', () => {
        const {git, calls} = fake_git('src/cli.js\0package.json\0', {
            [`${merge_sha}:package.json`]: '{"version":"4.3.1"}',
            [`${head_sha}:package.json`]: '{"version":"4.4.0"}'
        }, [`${head_sha}^{commit}`])
        assert.deepEqual(d.classify_commits(git, base_sha, head_sha), {bump: 'minor', src_changed: true, versions: {from: '4.3.1', to: '4.4.0'}})
        assert.ok(calls.some(args => args[0] == 'fetch' && args.at(-1) == head_sha))
    })
    it('rejects bad SHAs and invalid package.json', () => {
        const {git} = fake_git('package.json\0', {[`${merge_sha}:package.json`]: '{', [`${head_sha}:package.json`]: '{}'})
        assert.throws(() => d.classify_commits(git, 'main', head_sha), /not a full SHA/)
        assert.throws(() => d.classify_commits(git, base_sha, head_sha), /not valid JSON/)
    })
    it('catches renames out of src/ against a real repository', t => {
        const dir = mkdtempSync(join(tmpdir(), 'docs-impact-'))
        t.after(() => rmSync(dir, {recursive: true, force: true}))
        const env = {...process.env, GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@a', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@a', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'}
        const git = args => execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe']})
        const write = (path, text) => {
            mkdirSync(join(dir, path, '..'), {recursive: true})
            writeFileSync(join(dir, path), text)
        }
        git(['init', '-q', '-b', 'main'])
        write('package.json', '{"version":"4.3.1"}\n')
        write('src/helper.js', 'module.exports = 1\n'.repeat(20))
        git(['add', '.'])
        git(['commit', '-q', '-m', 'base'])
        git(['checkout', '-q', '-b', 'pr'])
        mkdirSync(join(dir, 'test'))
        git(['mv', 'src/helper.js', 'test/helper.js'])
        git(['commit', '-q', '-am', 'pr'])
        const head = git(['rev-parse', 'HEAD']).trim()
        git(['checkout', '-q', 'main'])
        write('src/later.js', 'later\n')
        git(['add', '.'])
        git(['commit', '-q', '-m', 'later'])
        const later = git(['rev-parse', 'HEAD']).trim()
        assert.deepEqual(d.classify_commits(git, later, head), {bump: 'none', src_changed: true, versions: undefined})
    })
})

describe('PR body markers', () => {
    it('derives the docs repository from the base repository owner', () => {
        assert.equal(d.docs_repo_for('ceoloide/ergogen'), 'ceoloide/ergogen-docs')
        assert.equal(d.docs_repo_for('ergogen/ergogen'), 'ergogen/ergogen-docs')
        assert.equal(d.docs_repo_for('Octocat/ergogen'), 'octocat/ergogen-docs')
    })
    it('matches same-line `Docs:` links for the owner docs repository only', () => {
        const body = [
            `Docs: ${docs_link}.`,
            'Docs: https://github.com/someone/ergogen-docs/pull/4',
            `Background: ${docs_link}`
        ].join('\n')
        assert.deepEqual(d.find_companions(body, 'ceoloide/ergogen-docs'), {
            links: [{repo: 'ceoloide/ergogen-docs', number: 7, url: docs_link}],
            ignored: ['https://github.com/someone/ergogen-docs/pull/4']
        })
        for (const bad of [docs_link, `no-docs: ${docs_link}`, `Docs:\n${docs_link}`, `Docs: ${docs_link}/files`, `Docs: ${docs_link}x`, null]) {
            assert.deepEqual(d.find_companions(bad, 'ceoloide/ergogen-docs').links, [], String(bad))
        }
    })
    it('matches `Docs: not needed` and `Ergogen:` backlinks strictly', () => {
        assert.ok(d.has_not_needed('Docs: not needed'))
        assert.ok(d.has_not_needed('- docs: not needed — internal refactor'))
        assert.ok(!d.has_not_needed('no-docs: not needed'))
        assert.ok(!d.has_not_needed('Docs:\nnot needed'))
        assert.ok(d.has_backlink(`Ergogen: ${engine_link}`, engine))
        assert.ok(d.has_backlink(`- ergogen:  ${engine_link}.`, engine))
        assert.ok(!d.has_backlink(`Ergogen: ${engine_link}3`, engine))
        assert.ok(!d.has_backlink(`Ergogen: ${engine_link}/files`, engine))
        assert.ok(!d.has_backlink('Ergogen: https://github.com/ergogen/ergogen/pull/12', engine))
        assert.ok(!d.has_backlink(`Companion to ${engine_link}`, engine))
    })
})

describe('evaluate', () => {
    it('auto-passes when src/ and version are unchanged', async () => {
        const result = await run({classification: {bump: 'none', src_changed: false}})
        assert.ok(result.ok)
        assert.match(result.text, /No docs decision is needed/)
    })
    it('passes with a valid companion PR for any repository owner', async () => {
        const ok = await run({classification: src_change, body: `Docs: ${docs_link}`, routes: docs_routes()})
        assert.ok(ok.ok, ok.text)
        assert.match(ok.text, /Companion docs PR: https:\/\/github\.com\/ceoloide\/ergogen-docs\/pull\/7/)
        const fork = {repo: 'octocat/ergogen', number: 9}
        const fork_routes = docs_routes(docs_pr({draft: true, body: 'Ergogen: https://github.com/octocat/ergogen/pull/9'}), 'octocat/ergogen-docs')
        const fork_ok = await run({classification: minor, body: 'Docs: https://github.com/octocat/ergogen-docs/pull/7', routes: fork_routes, target: fork})
        assert.ok(fork_ok.ok, fork_ok.text)
        const merged = await run({classification: major, body: `Docs: ${docs_link}`, routes: docs_routes(docs_pr({state: 'closed', merged: true}))})
        assert.ok(merged.ok, merged.text)
    })
    it('accepts `Docs: not needed` for src/ changes and patch bumps, but not minor/major bumps', async () => {
        assert.ok((await run({classification: src_change, body: 'Docs: not needed — internal cleanup'})).ok)
        assert.ok((await run({classification: patch, body: 'Docs: not needed'})).ok)
        const minor_res = await run({classification: minor, body: 'Docs: not needed'})
        assert.ok(!minor_res.ok)
        assert.match(minor_res.text, /does not apply to a minor version bump/)
        assert.match(minor_res.text, /Workflow guide: https:\/\/github\.com\/ceoloide\/ergogen-docs#readme/)
        const major_res = await run({classification: major, body: ''})
        assert.ok(!major_res.ok)
        assert.doesNotMatch(major_res.text, /add `Docs: not needed`/)
        assert.match(major_res.text, /`Ergogen: https:\/\/github\.com\/ceoloide\/ergogen\/pull\/12`/)
        assert.match(major_res.text, /`Docs: https:\/\/github\.com\/ceoloide\/ergogen-docs\/pull\/<number>`/)
    })
    it('guides contributors with `Docs:`, `Ergogen:`, workflow reminder and docs link on failure', async () => {
        const res = await run({classification: src_change, body: ''})
        assert.ok(!res.ok)
        assert.match(res.text, /### How to fix/)
        assert.match(res.text, /`Ergogen: https:\/\/github\.com\/ceoloide\/ergogen\/pull\/12`/)
        assert.match(res.text, /`Docs: https:\/\/github\.com\/ceoloide\/ergogen-docs\/pull\/<number>`/)
        assert.match(res.text, /Merge this PR before the companion docs PR/)
        assert.match(res.text, /`Docs: not needed`/)
        assert.match(res.text, /Workflow guide: https:\/\/github\.com\/ceoloide\/ergogen-docs#readme/)
    })
    it('rejects missing, closed, wrong-repo or unlinked companions', async () => {
        const missing = await run({classification: src_change, body: `Docs: ${docs_link}`})
        assert.ok(!missing.ok)
        assert.match(missing.text, /does not exist or is not a pull request/)
        const closed = await run({classification: src_change, body: `Docs: ${docs_link}`, routes: docs_routes(docs_pr({state: 'closed', body: ''}))})
        assert.ok(!closed.ok)
        assert.match(closed.text, /was closed without merging/)
        assert.match(closed.text, /missing the backlink line "Ergogen: https:\/\/github\.com\/ceoloide\/ergogen\/pull\/12"/)
        assert.match(closed.text, /Re-run this check after updating the companion PR/)
        assert.match(closed.text, /Workflow guide: https:\/\/github\.com\/ceoloide\/ergogen-docs#readme/)
        const wrong = await run({classification: src_change, body: 'Docs: https://github.com/someone/ergogen-docs/pull/7\nDocs: not needed'})
        assert.ok(!wrong.ok)
        assert.match(wrong.text, /someone\/ergogen-docs\/pull\/7 is not in ceoloide\/ergogen-docs/)
    })
    it('fails closed on GitHub API errors and rate limits', async () => {
        await assert.rejects(run({classification: src_change, body: `Docs: ${docs_link}`, routes: {[`${api}/repos/ceoloide/ergogen-docs/pulls/7`]: [502, {}]}}), /returned HTTP 502/)
        await assert.rejects(run({classification: src_change, body: `Docs: ${docs_link}`, routes: {[`${api}/repos/ceoloide/ergogen-docs/pulls/7`]: [403, {}, {'x-ratelimit-remaining': '0'}]}}), /hit the rate limit/)
        await assert.rejects(run({classification: src_change, body: `Docs: ${docs_link}`, routes: {[`${api}/repos/ceoloide/ergogen-docs/pulls/7`]: [0, new Error('timed out')]}}), /failed: timed out/)
    })
})

describe('main', () => {
    const setup = (t, event) => {
        const dir = mkdtempSync(join(tmpdir(), 'docs-impact-'))
        t.after(() => rmSync(dir, {recursive: true, force: true}))
        writeFileSync(join(dir, 'event.json'), JSON.stringify(event))
        return {GITHUB_EVENT_PATH: join(dir, 'event.json'), GITHUB_STEP_SUMMARY: join(dir, 'summary.md')}
    }
    const event = (pr={}) => ({pull_request: {
        number: 12, body: `Docs: ${docs_link}`,
        base: {sha: base_sha, repo: {full_name: 'ceoloide/ergogen'}}, head: {sha: head_sha}, ...pr
    }})
    const git = diff => args => args[0] == 'merge-base' ? merge_sha : args[0] == 'diff' ? diff : ''

    it('writes the report to stdout and step summary', async t => {
        const env = setup(t, event())
        const logs = []
        assert.equal(await d.main({env, git: git('src/cli.js\0'), fetch_fn: fake_fetch(docs_routes()), log: text => logs.push(text)}), true)
        assert.match(logs[0], /^## Docs impact: passed/)
        assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), `${logs[0]}\n`)
    })
    it('reports invalid events and errors as failure', async t => {
        const logs = []
        assert.equal(await d.main({env: setup(t, {}), git: git(''), log: text => logs.push(text)}), false)
        assert.match(logs[0], /^## Docs impact: failed/)
    })
})
