const m = require('makerjs')
const u = require('../../src/utils')

describe('Utils', function() {

    it('deepcopy', function() {
        // basic deep copying
        u.deepcopy({arst: 'neio'}).should.deep.equal({arst: 'neio'})
        // undefined should be handled properly (would otherwise error out with "undefined")
        should.equal(u.deepcopy(), undefined)
    })

    it('deep', function() {
        const obj = {a: {b: {}}}
        // deep setting
        const res = u.deep(obj, 'a.b.c', 42)
        res.should.equal(obj)
        obj.a.b.c.should.equal(42)
        // deep access
        u.deep(obj, 'a.b.c').should.equal(42)
        // deep access on nonexistent keys should be undefined without error
        should.equal(u.deep(obj, 'non.existent.key'), undefined)
        // and reading creates nothing, not even through an inherited name
        should.equal(u.deep(obj, '__proto__.d'), undefined)
        obj.should.deep.equal({a: {b: {c: 42}}})
        Object.getPrototypeOf(obj).should.equal(Object.prototype)
        // inherited names are not followed, so setting through them creates own objects
        u.deep(obj, 'toString.d', 1).toString.should.deep.equal({d: 1})
        should.equal(Object.prototype.toString.d, undefined)
    })

    it('has', function() {
        u.has({a: 0}, 'a').should.be.true
        u.has({a: 0}, 'b').should.be.false
        u.has({a: 0}, 'toString').should.be.false
    })

    it('template', function() {
        u.template('arst').should.equal('arst')
        u.template('{arst}}').should.equal('{arst}}')
        u.template('{{arst}}').should.equal('')
        u.template('{{arst}}', {arst: 'neio'}).should.equal('neio')
        u.template('{{a}}_{{b}}', {a: 'c', b: 'd'}).should.equal('c_d')
        u.template(
            '{{longlonglong}}_{{short}}',
            {longlonglong: 'long', short: 'shortshortshort'}
        ).should.equal('long_shortshortshort')
        u.template('{{a.b.c}}', {a: {b: {c: 'deep'}}}).should.equal('deep')
        u.template('{x: {{number}}, y: {{number}}}', {number: 5}).should.equal('{x: 5, y: 5}')
        // zero and false render, missing and null stay empty
        u.template(
            '{{literal}}{{zero}}{{false}}{{missing}}{{null}}/{{key}}',
            {literal: '{{key}} $& $1 $$', zero: 0, false: false, null: null, key: 'resolved'}
        ).should.equal('{{key}} $& $1 $$0false/resolved')
    })

    it('eq', function() {
        // basic point usage
        u.eq([1, 2], [1, 2]).should.equal(true)
        u.eq([1, 2], [3, 4]).should.equal(false)
        // default params are empty arrays
        u.eq().should.equal(true)
    })

    it('line', function() {
        u.line([0, 0], [0, 1]).should.deep.equal({
            type: 'line',
            origin: [0, 0],
            end: [0, 1]
        })
    })

    it('circle', function() {
        u.circle([0, 0], 1).should.deep.equal({
            paths: {
                circle: {
                    type: 'circle',
                    origin: [0, 0],
                    radius: 1
                }
            }
        })
    })

    it('rect', function() {
        const expected = {
            bottom: {
                end: [0, 0],
                origin: [1, 0],
                type: 'line'
            },
            left: {
                end: [0, 1],
                origin: [0, 0],
                type: 'line'
            },
            right: {
                end: [1, 0],
                origin: [1, 1],
                type: 'line'
            },
            top: {
                end: [1, 1],
                origin: [0, 1],
                type: 'line'
            }
        }
        u.rect(1, 1).should.deep.equal({paths: expected, origin: [0, 0]})
        u.rect(1, 1, [2, 2]).should.deep.equal({paths: expected, origin: [2, 2]})
    })

    it('poly', function() {
        const expected = {
            paths: {
                p1: {
                    end: [0, 0],
                    origin: [1, 1],
                    type: 'line'
                },
                p2: {
                    end: [1, 0],
                    origin: [0, 0],
                    type: 'line'
                },
                p3: {
                    end: [1, 1],
                    origin: [1, 0],
                    type: 'line'
                }
            }
        }
        u.poly([[0, 0], [1, 0], [1, 1]]).should.deep.equal(expected)
        // consecutive duplications shouldn't matter
        u.poly([[0, 0], [1, 0], [1, 0], [1, 1]]).should.deep.equal(expected)
        // empty in, empty out
        u.poly([]).should.deep.equal({paths: {}})
    })

    it('poly', function() {
        u.bbox([[0, 0], [1, 0], [1, 1]]).should.deep.equal({
            high: [1, 1],
            low: [0, 0]
        })
    })

    it('combine helpers', function() {
        const a = u.rect(2, 2, [0, 0])
        const b = u.rect(2, 2, [1, 0])
        const farPoint = [1234.1234, 2143.56789]
        u.union(a, b).should.deep.equal(m.model.combine(a, b, false, true, false, true, {farPoint}))
        u.subtract(a, b).should.deep.equal(m.model.combine(a, b, false, true, true, false, {farPoint}))
        u.intersect(a, b).should.deep.equal(m.model.combine(a, b, true, false, true, false, {farPoint}))
        u.union.should.equal(u.add)
        // the booleans above emptied both rectangles, so nothing is left to stack
        u.stack(a, b).should.deep.equal({models: {}})
        // while fresh ones are kept as layers
        const c = u.rect(2, 2, [0, 0])
        const d = u.rect(2, 2, [1, 0])
        u.stack(c, d).should.deep.equal({models: {0: c, 1: d}, stacked: true})
    })

    // the extents of a model as [left, bottom, right, top]
    const extents = model => {
        const {low, high} = m.measure.modelExtents(model)
        return [...low, ...high].map(val => m.round(val) + 0)
    }

    // no loose paths, and every chain ends where it starts
    const closed = model => {
        let res = false
        m.model.findChains(model, (chains, loose) => {
            res = !loose.length && chains.every(chain => chain.endless)
        })
        return res
    }

    it('stack', function() {
        const a = u.rect(2, 2)
        const b = u.rect(2, 2, [5, 0])
        const c = u.rect(2, 2, [10, 0])
        // the layers of both sides are kept in order
        const stacked = u.stack(u.stack(a, b), c)
        stacked.should.deep.equal({models: {0: a, 1: b, 2: c}, stacked: true})
        // and reading them changes nothing
        const copy = u.deepcopy(stacked)
        u.layers(stacked).should.deep.equal([a, b, c])
        stacked.should.deep.equal(copy)
        // any other model is a single layer, which needs no mark
        u.layers(a).should.deep.equal([a])
        u.stack({models: {}}, a).should.deep.equal({models: {0: a}})
    })

    it('placed stack', function() {
        // once placed, A covers 14,-2 to 24,8 and B covers 14,8 to 24,18
        const placed = () => m.model.moveRelative(u.stack(u.rect(10, 10, [-5, -5]), u.rect(10, 10, [-5, 5])), [19, 3])
        // and C crosses the right edge of B only
        const c = () => u.rect(4, 4, [22, 11])
        const a_extents = [14, -2, 24, 8]
        const b_extents = [14, 8, 24, 18]
        // the position moves into each layer
        const stacked = u.stack({models: {}}, placed())
        u.layers(stacked).map(extents).should.deep.equal([a_extents, b_extents])
        // so the layers scale along
        extents(m.model.scale(stacked, 2)).should.deep.equal([28, -4, 48, 36])
        // cutting one layer leaves the other, and makes one closed layer of what was cut
        const subtracted = u.subtract(placed(), c())
        u.layers(subtracted).map(extents).should.deep.equal([a_extents, b_extents])
        u.layers(subtracted).every(closed).should.be.true
        const added = u.add(c(), placed())
        u.layers(added).map(extents).should.deep.equal([[14, 8, 26, 18], a_extents])
        u.layers(added).every(closed).should.be.true
    })

    it('stacked booleans', function() {
        const pair = () => u.stack(u.rect(10, 10), u.rect(10, 10, [20, 0]))
        // a far shape keeps every layer
        const far = u.add(pair(), u.rect(4, 4, [50, 0]))
        u.layers(far).map(extents).should.deep.equal([[0, 0, 10, 10], [20, 0, 30, 10], [50, 0, 54, 4]])
        // a shape cutting one layer leaves the other, and one model for what it cut
        const notched = u.subtract(pair(), u.rect(4, 4, [28, 3]))
        const [first, cut] = u.layers(notched)
        extents(first).should.deep.equal([0, 0, 10, 10])
        Object.values(cut.models).map(extents).should.deep.equal([[20, 0, 30, 10], [28, 3, 30, 7]])
        closed(cut).should.be.true
        // cutting every layer leaves a single one, without a mark
        const crossed = u.intersect(pair(), u.rect(40, 4, [-5, 3]))
        should.equal(crossed.stacked, undefined)
        u.layers(crossed).map(extents).should.deep.equal([[0, 3, 30, 7]])
        closed(crossed).should.be.true
        // a deleted layer does not move the others
        const squares = u.stack(u.stack(u.rect(4, 4), u.rect(4, 4, [10, 0])), u.rect(4, 4, [0, 10]))
        const deleted = u.subtract(squares, u.rect(7, 13, [-2, -1]))
        u.layers(deleted).map(extents).should.deep.equal([[10, 0, 14, 4], [0, 12, 4, 14]])
        u.layers(deleted).every(closed).should.be.true
    })

    it('contours', function() {
        // the number of contours in each layer
        const counts = model => u.contours(model).map(layer => Object.keys(layer.models).length)
        // a contour drawn again counts once, next to others in its layer
        counts(u.stack(u.add(u.rect(10, 10), u.rect(10, 10, [19, 0])), u.rect(10, 10))).should.deep.equal([2])
        // and as a hole
        counts(u.stack(u.subtract(u.rect(20, 20), u.rect(6, 6, [7, 7])), u.rect(6, 6, [7, 7]))).should.deep.equal([2])
        // whatever the direction of its lines and where it starts
        const square = u.poly([[0, 0], [10, 0], [10, 10], [0, 10]])
        counts(u.stack(square, u.poly([[10, 10], [10, 0], [0, 0], [0, 10]]))).should.deep.equal([1])
        // radii that differ by a rounding error are the same
        counts(u.stack(u.circle([0, 0], 3), u.circle([0, 0], (0.1 + 0.2) * 10))).should.deep.equal([1])
        // and so are a full arc and a circle
        counts(u.stack(u.circle([0, 0], 3), {paths: {arc: new m.paths.Arc([0, 0], 3, 90, 450)}})).should.deep.equal([1])
        // shapes sharing an edge stay two
        counts(u.stack(u.rect(10, 10), u.rect(10, 10, [0, 10]))).should.deep.equal([1, 1])
        // a line drawn there and back has no inside
        u.contours(u.poly([[0, 0], [10, 0]])).should.deep.equal([])
        // a placed stack has the same contours before and after its position moves into its layers
        const placed = m.model.moveRelative(u.stack(u.rect(10, 10, [-5, -5]), u.rect(10, 10, [-5, 5])), [19, 3])
        const before = u.contours(placed)
        before.map(extents).should.deep.equal([[14, -2, 24, 8], [14, 8, 24, 18]])
        u.stack({models: {}}, placed)
        u.contours(placed).should.deep.equal(before)
    })

    it('inside', function() {
        // an odd number of layers contain the point
        const contours = u.contours(u.stack(u.rect(10, 10), u.rect(4, 4, [3, 3])))
        u.inside([1, 1], contours).should.be.true
        u.inside([5, 5], contours).should.be.false
        u.inside([20, 5], contours).should.be.false
    })

    it('stacked inside', function() {
        // squares of size 10 centered on the given points, the pair sharing part of an edge, and the grid whole edges
        const square = (x, y, r) => m.model.move(new m.models.RoundRectangle(10, 10, r), [x - 5, y - 5])
        const pair = () => u.stack(square(0, 0, 2), square(1, 10, 2))
        const grid = () => [[0, 0], [10, 10], [10, 0], [0, 10]].map(([x, y]) => square(x, y, 0)).reduce(u.stack)
        const original = m.measure.isPointInsideModel
        // a box at 24 positions on a ring of radius 25 around either, where some rays from it run along a shared edge,
        // is judged outside every layer, and every layer outside it, whichever side of the boolean each is on
        for (const [stacked, center] of [[pair, [0.5, 5]], [grid, [5, 5]]]) {
            const squares = u.layers(stacked()).map(extents)
            for (let angle = 0; angle < 360; angle += 15) {
                const radians = angle * Math.PI / 180
                const corner = [center[0] + 25 * Math.cos(radians) - 2, center[1] + 25 * Math.sin(radians) - 2]
                const box = () => u.rect(4, 4, corner)
                // so adding keeps every contour whole
                const added_after = u.layers(u.add(stacked(), box()))
                added_after.map(extents).should.deep.equal([...squares, extents(box())])
                added_after.every(closed).should.be.true
                const added_before = u.layers(u.add(box(), stacked()))
                added_before.map(extents).should.deep.equal([extents(box()), ...squares])
                added_before.every(closed).should.be.true
                // subtracting keeps the side subtracted from
                const subtracted_box = u.layers(u.subtract(stacked(), box()))
                subtracted_box.map(extents).should.deep.equal(squares)
                subtracted_box.every(closed).should.be.true
                const subtracted_stack = u.layers(u.subtract(box(), stacked()))
                subtracted_stack.map(extents).should.deep.equal([extents(box())])
                subtracted_stack.every(closed).should.be.true
                // and intersecting keeps nothing
                u.intersect(stacked(), box()).should.deep.equal({models: {}})
                u.intersect(box(), stacked()).should.deep.equal({models: {}})
            }
        }
        // the stack is judged layer by layer only while the boolean runs, even when it ends in an error
        m.measure.isPointInsideModel.should.equal(original)
        let judged
        sinon.stub(m.model, 'combine').callsFake(() => {
            judged = m.measure.isPointInsideModel != original
            throw new Error('combine')
        })
        u.add.bind(this, pair(), u.rect(4, 4)).should.throw('combine')
        judged.should.be.true
        m.measure.isPointInsideModel.should.equal(original)
        // while shapes without a stack are left to makerjs alone
        u.add.bind(this, u.rect(4, 4), u.rect(4, 4, [10, 0])).should.throw('combine')
        judged.should.be.false
    })

    it('semver', function() {
        const expected = {major: 1, minor: 0, patch: 0}
        u.semver('1.0.0').should.deep.equal(expected)
        u.semver('1.0.0-develop').should.deep.equal(expected)
        u.semver('v1.0.0').should.deep.equal(expected)
        u.semver('1').should.deep.equal(expected)
        u.semver('1.0').should.deep.equal(expected)
        u.semver.bind(this, '1.', 'name').should.throw()
        u.semver.bind(this, 'invalid', 'name').should.throw()
        u.semver.bind(this, 1.2, 'name').should.throw('Field "name" should be of type string!')
    })

    it('satisfies', function() {
        u.satisfies('1.2.3', '1.2.3').should.be.true
        u.satisfies('1.2.3', '1.2.1').should.be.true
        u.satisfies('1.2.3', '1.1.0').should.be.true
        u.satisfies('1.2.3', '1.2.4').should.be.false
        u.satisfies('1.2.3', '1.3.0').should.be.false
        u.satisfies('1.2.3', '2.0.0').should.be.false
        u.satisfies({major: 1, minor: 2, patch: 3}, {major: 1, minor: 2, patch: 3}).should.be.true
    })

})