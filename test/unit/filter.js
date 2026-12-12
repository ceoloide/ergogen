const filter = require('../../src/filter').parse
const anchor = require('../../src/anchor').parse
const Point = require('../../src/point')

describe('Filter', function() {

    it('without points', function() {
        filter(undefined, '').should.deep.equal([new Point()])
        filter(true, '').should.deep.equal([])
        filter(false, '').should.deep.equal([])
        filter({}, '').should.deep.equal([anchor({}, '', points)()])
    })

    const points = {
        one: new Point(0, 1, 0, {name: 'one', tags: ['odd']}),
        two: new Point(0, 2, 0, {name: 'two', tags: ['even', 'prime']}),
        three: new Point(0, 3, 0, {name: 'three', tags: {odd: 'yes', prime: 'yupp'}}),
        mirror_one: new Point(0, 1, 0, {name: 'mirror_one', tags: ['odd'], mirrored: true}),
        mirror_four: new Point(0, 4, 0, {name: 'mirror_four', tags: ['even'], mirrored: true})
    }

    it('empty filter', function() {
        // an undefined config leads to a default point
        filter(undefined, '', points).should.deep.equal([new Point()])
        // true shouldn't filter anything, while false should filter everything
        filter(true, '', points).should.deep.equal(Object.values(points))
        filter(false, '', points).should.deep.equal([])
        // points should only be returned on their respective halves
        // - `source` keeps non-mirrored matches only
        filter(true, '', points, undefined, 'source').should.deep.equal([points.one, points.two, points.three])
        filter('/^o/', '', points, undefined, 'source').should.deep.equal([points.one, points.three])
        filter('mirror_one', '', points, undefined, 'source').should.deep.equal([])
        // - `clone` is the mirror image of every match, which maps one to mirror_one, and two/three/mirror_four to nothing (as they don't have mirror parts)
        // mirror_one is not cloned back to one, as its source half also matched
        filter(true, '', points, undefined, 'clone').should.deep.equal([points.mirror_one])
        filter('/^o/', '', points, undefined, 'clone').should.deep.equal([points.mirror_one])
        // but a match on the mirrored half only still clones back to the source half
        filter('mirror_one', '', points, undefined, 'clone').should.deep.equal([points.one])
        // - `both` (the default) is every match (including mirrored-only points) plus its mirror image if it exists
        filter(true, '', points, undefined, 'both').should.deep.equal(Object.values(points))
        filter('one', '', points, undefined, 'both').should.deep.equal([points.one, points.mirror_one])
        filter('mirror_one', '', points, undefined, 'both').should.deep.equal([points.mirror_one, points.one])
        filter('mirror_four', '', points, undefined, 'both').should.deep.equal([points.mirror_four])
        // objects just propagate to anchor (and then wrap in array for consistency)
        filter({}, '', points).should.deep.equal([anchor({}, '', points)()])
        filter({}, '', points, undefined, 'source').should.deep.equal([anchor({}, '', points)()])
        filter({}, '', points, undefined, 'clone').should.deep.equal([anchor({}, '', points)()])
        filter({}, '', points, undefined, 'both').should.deep.equal([anchor({}, '', points)()])
        // anchor filters resolve both halves by default, permissively when a mirror pair doesn't exist
        filter({ref: 'one'}, '', points).should.deep.equal([points.one, points.mirror_one])
        filter({ref: 'one'}, '', points, undefined, 'source').should.deep.equal([points.one])
        filter({ref: 'one'}, '', points, undefined, 'clone').should.deep.equal([points.mirror_one])
        filter({ref: 'mirror_one'}, '', points, undefined, 'source').should.deep.equal([points.mirror_one])
        filter({ref: 'two'}, '', points).should.deep.equal([points.two])
        filter({ref: 'two'}, '', points, undefined, 'both').should.deep.equal([points.two])
        filter([{ref: 'two'}, {shift: [1, 0]}], '', points).should.deep.equal([new Point(1, 2, 0, points.two.meta)])
        // explicit `clone` stays strict when an anchor has no mirror pair
        filter.bind(this, {ref: 'two'}, '', points, undefined, 'clone').should.throw('Unknown point reference "mirror_two"')
        // real anchor errors are not swallowed under `both`
        filter.bind(this, {ref: 'nope'}, '', points).should.throw('Unknown point reference "nope"')
        filter.bind(this, {ref: 'one', shift: 'bad'}, '', points).should.throw('should contain numbers')
        const parallel_mirror = {
            a: new Point(0, 0, 0, {name: 'a'}),
            b: new Point(10, 0, 45, {name: 'b'}),
            mirror_a: new Point(20, 0, 0, {name: 'mirror_a', mirrored: true}),
            mirror_b: new Point(30, 0, 0, {name: 'mirror_b', mirrored: true})
        }
        filter.bind(this, {aggregate: {method: 'intersect', parts: ['a', 'b']}}, '', parallel_mirror).should.throw('do not intersect')
    })

    const names = points => points.map(p => p.meta.name)
    
    it('similar', function() {
        // simple name string (default asym is both, so mirror_one is included too)
        names(filter('one', '', points)).should.deep.equal(['one', 'mirror_one'])
        names(filter('one', '', points, undefined, 'source')).should.deep.equal(['one'])
        // simple name regex
        names(filter('/^t/', '', points)).should.deep.equal(['two', 'three'])
        // tags should count, too (one and mirror_one for the name, three for the odd tag)
        names(filter('/^o/', '', points)).should.deep.equal(['one', 'three', 'mirror_one'])
        // middle spec, should be the same as above, only explicit
        names(filter('~ /^o/', '', points)).should.deep.equal(['one', 'three', 'mirror_one'])
        // full spec (/n/ would normally match both "one" and "even", but on the tags level, it's just even)
        names(filter('meta.tags ~ /n/', '', points)).should.deep.equal(['two', 'mirror_four'])
        names(filter('meta.name,meta.tags ~ /n/', '', points)).should.deep.equal(['one', 'two', 'mirror_one', 'mirror_four'])
        // negation
        names(filter('meta.tags ~ -/n/', '', points)).should.deep.equal(['one', 'three', 'mirror_one'])
        names(filter('meta.name,meta.tags ~ -/n/', '', points)).should.deep.equal(['three'])
        // arrays OR by default at odd levels (including top level)...
        names(filter(['one', 'two'], '', points)).should.deep.equal(['one', 'two', 'mirror_one'])
        // ...and AND at even levels
        names(filter([['even', 'prime']], '', points)).should.deep.equal(['two'])
        // arbitrary nesting should be possible
        names(filter([[['even', 'odd'], 'prime']], '', points)).should.deep.equal(['two', 'three'])
        // empty arrays should work, too (or by default is false, and by default is true)
        names(filter([], '', points)).should.deep.equal([])
        names(filter([[]], '', points)).should.deep.equal(Object.values(points).map(p => p.meta.name))
        // names that would evaluate as math are still names
        const u_point = new Point(0, 0, 0, {name: 'u'})
        names(filter('u', '', {u: u_point}, {u: 19})).should.deep.equal(['u'])
        // invalid regexes should throw meaningful errors
        filter.bind(this, '/\\/', '', points).should.throw('Invalid regex')
        // anything other than string/array/object/undefined is also an error
        filter.bind(this, 28, '', points).should.throw('Unexpected type')
    })

})
