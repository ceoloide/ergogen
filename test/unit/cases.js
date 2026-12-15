const ergogen = require('../../src/ergogen')

describe('Cases', function() {

    const config = cases => ({
        points: {zones: {matrix: null}},
        outlines: {
            small: [{what: 'circle', radius: 1}],
            big: [{what: 'circle', radius: 2}]
        },
        cases
    })

    // a stand-in for a JSCAD solid that records how it was built
    const solid = name => ({
        name,
        getBounds: () => [{x: 0, y: 0}, {x: 0, y: 0}],
        union: other => solid(`(${name} + ${other.name})`),
        subtract: other => solid(`(${name} - ${other.name})`),
        intersect: other => solid(`(${name} ~ ${other.name})`)
    })
    const CAG = {circle: ({radius}) => ({extrude: () => solid(`r${radius}`)})}
    const keep = (_, part) => part

    // runs every generated script
    const run = async cases => {
        const results = await ergogen.process(config(cases))
        return Object.fromEntries(Object.entries(results.cases).map(([name, {jscad}]) => {
            const main = new Function('CAG', 'translate', 'rotate', `${jscad}\nreturn main`)(CAG, keep, keep)
            return [name, main().name]
        }))
    }

    const empties = {
        empty_list: [],
        empty_map: {},
        skipped_list: [{name: 'small', $skip: true}, {name: 'big', $skip: true}],
        skipped_map: {base: {name: 'small', $skip: true}}
    }

    it('operations', async function() {
        (await run({
            add: ['small', 'big'],
            subtract: ['big', '-small'],
            intersect: ['big', '~small'],
            nested: ['subtract', '+add']
        })).should.deep.equal({
            add: '(r1 + r2)',
            subtract: '(r2 - r1)',
            intersect: '(r2 ~ r1)',
            nested: '((r2 - r1) + (r1 + r2))'
        })
    })

    it('empty cases', async function() {
        // no script without a solid
        (await run(empties)).should.deep.equal({})
        // the remaining parts are kept
        ;(await run({partial: [{name: 'small', $skip: true}, 'big']})).should.deep.equal({partial: 'r2'})
    })

    it('references to empty cases', async function() {
        for (const name of Object.keys(empties)) {
            const part = {what: 'case', name, shift: [1, 2, 3], rotate: [10, 20, 30]}
            ;(await run({
                ...empties,
                // adding or subtracting nothing
                add: ['big', part],
                subtract: ['big', {...part, operation: 'subtract'}],
                add_first: [part, 'big', '-small'],
                // nothing is left
                only: [part],
                intersect: ['big', {...part, operation: 'intersect'}],
                subtract_from: [part, '-big'],
                intersect_with: [part, '~big'],
                nested: ['intersect', '-small'],
                // adding to a result that became empty
                refill: ['big', {...part, operation: 'intersect'}, '-big', 'small']
            })).should.deep.equal({
                add: 'r2',
                subtract: 'r2',
                add_first: '(r2 - r1)',
                refill: 'r1'
            })
        }
    })

    it('dropped parts', async function() {
        const results = await ergogen.process(config({
            empty: [],
            other: ['small'],
            // intersecting with nothing drops what came before
            intersect: ['other', 'small', '~empty', 'big'],
            // subtracting from nothing has no effect
            subtract: ['empty', '-other', '-small', 'big'],
            nested: ['intersect', 'subtract']
        }))
        // no leftover functions from the dropped parts
        for (const name of ['intersect', 'subtract', 'nested']) {
            results.cases[name].jscad.should.include('function big_extrude_1_outline_fn')
            results.cases[name].jscad.should.not.include('small_extrude_1_outline_fn')
            results.cases[name].jscad.should.not.include('other_case_fn')
        }
    })

    it('validation of references to empty cases', async function() {
        const bad = extra => run({...empties, bad: [{what: 'case', name: 'empty_list', ...extra}]})
        await bad({extrude: 1}).should.be.rejectedWith('cases.bad.0.extrude')
        await bad({shift: 'nope'}).should.be.rejectedWith('cases.bad.0.shift')
    })
})