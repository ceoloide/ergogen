// Docs impact: ensures engine pull requests declare a docs decision and links
// companion docs pull requests for review. Uses only Node built-ins so the
// workflow runs without `npm ci`.
//
// A pull request passes when
// - no file under `src/` changed and `package.json` `version` is unchanged, or
// - it links a valid companion PR via `Docs: https://github.com/<owner>/ergogen-docs/pull/<N>`, or
// - for `src/` changes or a patch bump, it declares `Docs: not needed`.
// A major or minor version bump always requires a linked companion docs PR.

import {execFileSync} from 'node:child_process'
import {appendFileSync, readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

const api = 'https://api.github.com'
const q = JSON.stringify // quotes untrusted text and escapes newlines
const sha_pattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const version_pattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const url_end = '(?![\\w/-]|\\.\\w)'

const is_object = val => val !== null && typeof val == 'object' && !Array.isArray(val)
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const docs_repo_for = repo => `${repo.split('/')[0].toLowerCase()}/ergogen-docs`
export const engine_url = engine => `https://github.com/${engine.repo}/pull/${engine.number}`

//
// Version & git diff classification
//

const parse_version = text => {
    const match = version_pattern.exec(typeof text == 'string' ? text : '')
    const parts = match && match.slice(1).map(Number)
    if (!parts || !parts.every(Number.isSafeInteger)) {
        throw new Error(`Field "version" in package.json should be a plain "major.minor.patch" version, not ${q(text)}!`)
    }
    return parts
}

const compare = (a, b) => {
    for (const [i, part] of a.entries()) {
        if (part != b[i]) return part < b[i] ? -1 : 1
    }
    return 0
}

export const version_bump = (base, head) => {
    const from = parse_version(base), to = parse_version(head)
    const [major, minor, patch] = from
    const next = {none: from, major: [major + 1, 0, 0], minor: [major, minor + 1, 0], patch: [major, minor, patch + 1]}
    for (const [bump, version] of Object.entries(next)) {
        if (compare(version, to) === 0) return bump
    }
    if (compare(to, from) < 0) throw new Error(`Version "${base}" -> "${head}" is a downgrade!`)
    throw new Error(`Version "${base}" -> "${head}" skips a release, bump exactly one of major, minor or patch!`)
}

export const run_git = args => execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
})

const ensure_commit = (git, sha) => {
    try {
        git(['cat-file', '-e', `${sha}^{commit}`])
    } catch {
        git(['fetch', '--no-tags', '--quiet', 'origin', sha])
    }
}

const read_pkg = (git, sha) => {
    let data
    try {
        data = JSON.parse(git(['show', `${sha}:package.json`]))
    } catch {
        throw new Error(`File "package.json" at ${sha} is not valid JSON!`)
    }
    if (!is_object(data)) throw new Error(`File "package.json" at ${sha} should hold a JSON object!`)
    return data
}

export const classify_commits = (git, base_sha, head_sha) => {
    for (const sha of [base_sha, head_sha]) {
        if (!sha_pattern.test(sha)) throw new Error(`Commit ${q(sha)} is not a full SHA!`)
        ensure_commit(git, sha)
    }
    const merge_base = git(['merge-base', base_sha, head_sha]).trim()
    // --no-renames reports both old and new paths so renames into or out of src/ are caught
    const files = git(['diff', '--name-only', '-z', '--no-renames', merge_base, head_sha]).split('\0').filter(Boolean)
    const src_changed = files.some(path => path.startsWith('src/'))
    let bump = 'none', versions
    if (files.includes('package.json')) {
        const base_pkg = read_pkg(git, merge_base), head_pkg = read_pkg(git, head_sha)
        bump = version_bump(base_pkg.version, head_pkg.version)
        if (bump != 'none') versions = {from: base_pkg.version, to: head_pkg.version}
    }
    return {bump, src_changed, versions}
}

//
// PR body parsing & companion PR lookup
//

export const find_companions = (body, docs_repo) => {
    const text = typeof body == 'string' ? body : ''
    const target = docs_repo.toLowerCase()
    const links = new Map(), ignored = new Set()
    const pattern = new RegExp(`(?<![\\w-])docs:[ \\t]+(https://github\\.com/([\\w.-]+)/([\\w.-]+)/pull/([1-9]\\d*))${url_end}`, 'gi')
    for (const [, url, owner, name, number] of text.matchAll(pattern)) {
        const repo = `${owner}/${name}`.toLowerCase()
        if (repo != target) {
            ignored.add(url)
            continue
        }
        const clean = `https://github.com/${repo}/pull/${number}`
        links.set(clean, {repo, number: Number(number), url: clean})
    }
    return {links: [...links.values()], ignored: [...ignored]}
}

export const has_not_needed = body => typeof body == 'string' && /(?<![\w-])docs:[ \t]+not needed(?![\w-])/i.test(body)

export const has_backlink = (body, engine) => {
    const text = typeof body == 'string' ? body : ''
    return new RegExp(`(?<![\\w-])ergogen:[ \\t]+${escape(engine_url(engine))}${url_end}`, 'i').test(text)
}

export const fetch_pr = async (repo, number, fetch_fn=globalThis.fetch, timeout=20000) => {
    const url = `${api}/repos/${repo}/pulls/${number}`
    let response
    try {
        response = await fetch_fn(url, {
            headers: {
                'accept': 'application/vnd.github+json',
                'user-agent': 'ergogen-docs-impact',
                'x-github-api-version': '2022-11-28'
            },
            signal: AbortSignal.timeout(timeout)
        })
    } catch (err) {
        throw new Error(`GitHub API request ${url} failed: ${err.message}!`)
    }
    if (response.status == 404) return null
    if (!response.ok) {
        const limited = [403, 429].includes(response.status) && response.headers.get('x-ratelimit-remaining') === '0'
        throw new Error(limited
            ? `GitHub API request ${url} hit the rate limit, re-run the job later!`
            : `GitHub API request ${url} returned HTTP ${response.status}!`)
    }
    let data
    try {
        data = JSON.parse(await response.text())
    } catch {
        throw new Error(`GitHub API request ${url} returned invalid JSON!`)
    }
    if (!is_object(data)) throw new Error(`GitHub API request ${url} did not return a pull request!`)
    return data
}

const check_companion = async (link, engine, fetch_fn) => {
    const pr = await fetch_pr(link.repo, link.number, fetch_fn)
    if (!pr) return [`${link.url} does not exist or is not a pull request.`]
    const problems = []
    if (pr.state != 'open' && pr.merged !== true) {
        problems.push(`${link.url} was closed without merging; reopen it or link an open pull request.`)
    }
    if (!has_backlink(pr.body, engine)) {
        problems.push(`${link.url} is missing the backlink line "Ergogen: ${engine_url(engine)}" in its description.`)
    }
    return problems
}

const fix_guide = (docs_repo, engine, {allow_not_needed, has_link}) => {
    const docs_url = `https://github.com/${docs_repo}`
    const lines = ['', '### How to fix']
    if (has_link) {
        lines.push(
            `- Update the companion pull request so it is open (or merged) and includes \`Ergogen: ${engine_url(engine)}\` in its description.`,
            '- Re-run this check after updating the companion PR (editing the docs repo alone does not re-trigger it).'
        )
    } else {
        lines.push(
            `1. **If documentation should change:** open a companion PR in ${docs_url} (drafts count) with \`Ergogen: ${engine_url(engine)}\` in its description, then add \`Docs: ${docs_url}/pull/<number>\` to this PR's description. Merge this PR before the companion docs PR.`
        )
        if (allow_not_needed) {
            lines.push('2. **If no documentation needs to change:** add `Docs: not needed` (optionally with a short reason) to this PR\'s description.')
        }
    }
    lines.push('', `Workflow guide: ${docs_url}#readme`)
    return lines
}

//
// Decision & entry point
//

export const evaluate = async ({classification, body, engine, fetch_fn=globalThis.fetch}) => {
    const {bump, src_changed, versions} = classification
    if (bump == 'none' && !src_changed) {
        return {ok: true, lines: ['No docs decision is needed: no files under "src/" changed and the version is unchanged.']}
    }
    const reasons = []
    if (src_changed) reasons.push('changes files under "src/"')
    if (bump != 'none') reasons.push(`bumps the version from ${q(versions.from)} to ${q(versions.to)} (${bump})`)
    const why = `This pull request needs a docs decision because it ${reasons.join(' and ')}.`
    const docs_repo = docs_repo_for(engine.repo)
    const {links, ignored} = find_companions(body, docs_repo)
    const not_needed = has_not_needed(body)
    const release = bump == 'major' || bump == 'minor'

    const problems = []
    for (const link of links) problems.push(...await check_companion(link, engine, fetch_fn))
    if (links.length && !problems.length) {
        return {ok: true, lines: [why, '', `Companion docs PR: ${links.map(link => link.url).join(', ')}`]}
    }
    if (!links.length && !ignored.length && not_needed && !release) {
        return {ok: true, lines: [why, '', 'The PR description declares "Docs: not needed".']}
    }
    if (!links.length) {
        for (const url of ignored) problems.push(`${url} is not in ${docs_repo}.`)
    }
    if (release && not_needed) {
        problems.push(`"Docs: not needed" does not apply to a ${bump} version bump.`)
    }
    const lines = [why]
    if (problems.length) lines.push('', 'Problems:', ...problems.map(problem => `- ${problem}`))
    lines.push(...fix_guide(docs_repo, engine, {allow_not_needed: !release, has_link: links.length > 0}))
    return {ok: false, lines}
}

export const main = async ({env=process.env, git=run_git, fetch_fn=globalThis.fetch, log=console.log}={}) => {
    let result, docs_repo
    try {
        const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
        const pr = event.pull_request
        if (!is_object(pr)) throw new Error('Docs impact should run on a "pull_request" event!')
        const repo = pr.base?.repo?.full_name
        if (typeof repo != 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Repository ${q(repo)} is not valid!`)
        docs_repo = docs_repo_for(repo)
        if (!Number.isSafeInteger(pr.number) || pr.number < 1) throw new Error(`Pull request number ${q(pr.number)} is not valid!`)
        const engine = {repo, number: pr.number}
        const classification = classify_commits(git, pr.base.sha, pr.head?.sha)
        result = await evaluate({classification, body: pr.body, engine, fetch_fn})
    } catch (err) {
        const lines = [`Docs impact could not decide: ${err.message}`]
        if (docs_repo) lines.push('', `Workflow guide: https://github.com/${docs_repo}#readme`)
        result = {ok: false, lines}
    }
    const report = [`## Docs impact: ${result.ok ? 'passed' : 'failed'}`, '', ...result.lines].join('\n')
    log(report)
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${report}\n`)
    return result.ok
}

if (process.argv[1] && import.meta.url == pathToFileURL(process.argv[1]).href) {
    process.exitCode = await main() ? 0 : 1
}
