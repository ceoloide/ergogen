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

    it('retraced booleans', function() {
        // a square with a tab out of its right side, drawn there and back, and a bar across its lower left corner
        const tab = () => u.poly([[0, 0], [10, 0], [10, 5], [14, 5], [10, 5], [10, 10], [0, 10]])
        const bar = () => u.rect(14, 3, [-7, -1.5])
        u.retraced(tab()).should.be.true
        u.retraced(bar()).should.be.false
        // the tab bounds nothing, so the sides of the bar are judged by the square alone,
        // while the result is still that of makerjs, where the tab stays as drawn
        const [a, b] = [tab(), bar()]
        u.add(a, b).should.deep.equal({models: {a, b}})
        const stretch = [a.paths.p4, a.paths.p5].map(path => [path.origin, path.end])
        stretch.should.deep.equal([[[10, 5], [14, 5]], [[14, 5], [10, 5]]])
        // the extents of the contours of each layer
        const outline = model => u.contours(model).map(extents)
        outline(u.add(tab(), bar())).should.deep.equal([[-7, -1.5, 10, 10]])
        outline(u.subtract(tab(), bar())).should.deep.equal([[0, 0, 10, 10]])
        outline(u.intersect(tab(), bar())).should.deep.equal([[0, 0, 7, 1.5]])
        outline(u.subtract(bar(), tab())).should.deep.equal([[-7, -1.5, 7, 1.5]])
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

    it('retraced contours', function() {
        // the extents of each layer's contours, and whether they contain each point
        const check = (model, points) => {
            const contours = u.contours(model)
            return [contours.map(extents), points.map(p => u.inside(p, contours))]
        }
        // a spike out of a corner, drawn there and back, leaves the triangle
        const spike = [[0, -4], [-5, 4], [-5, 3], [-5, 4], [-12, -1]]
        check(u.poly(spike), [[-6, 0], [-5.1, 3.5], [1, 0]]).should.deep.equal([[[-12, -4, 0, 4]], [true, true, false]])
        // a closing line that runs back over part of the first one leaves the triangle past where the first one ends
        const sliver = [[-3, 4], [2, 9], [5, 13], [11, 18]]
        check(u.poly(sliver), [[6, 13.4], [-1, 6.5], [6, 12]]).should.deep.equal([[[2, 9, 11, 18]], [true, false, false]])
        // also where it ends within 0.005 of the first one, which is steep or nearly level
        const steep = [[0, 0], [0.02, 20], [5, 15], [0.0101, 10]]
        check(u.poly(steep), [[2, 15], [-1, 15], [0.005, 5]]).should.deep.equal([[[0.0101, 10, 5, 20]], [true, false, false]])
        const level = [[0, 0], [10, 0.00002], [7, 5], [5, 0.0001]]
        check(u.poly(level), [[7.5, 2], [3, 1], [7, -0.5]]).should.deep.equal([[[5, 0.00002, 10, 5]], [true, false, false]])
        // a bridge to a hole and back leaves both contours of the ring, in one layer
        const keyhole = [[0, 0], [6, 6], [6, 14], [14, 14], [14, 6], [6, 6], [0, 0], [20, 0], [20, 20], [0, 20]]
        u.contours(u.poly(keyhole)).map(layer => Object.keys(layer.models).length).should.deep.equal([2])
        check(u.poly(keyhole), [[3, 10], [2, 1], [10, 10]]).should.deep.equal([[[0, 0, 20, 20]], [true, true, false]])
        // a spike into a square from the middle of an edge leaves the square
        const notch = [[0, 0], [10, 0], [10, 10], [5, 10], [5, 4], [5, 10], [0, 10]]
        check(u.poly(notch), [[5, 2], [4.9, 6], [12, 5]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, false]])
        // as do two of them, into the same edge
        const comb = [[0, 0], [10, 0], [10, 10], [7, 10], [7, 4], [7, 10], [3, 10], [3, 4], [3, 10], [0, 10]]
        check(u.poly(comb), [[5, 7], [2.9, 6], [7.1, 6]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, true]])
        // and so does one into a rounded square, or a circle
        const rounded = {models: {square: new m.models.RoundRectangle(10, 10, 2)}, paths: {
            in: u.line([5, 0], [5, 4]),
            out: u.line([5, 4], [5, 0])
        }}
        check(rounded, [[5, 2], [0.2, 0.2]]).should.deep.equal([[[0, 0, 10, 10]], [true, false]])
        const circle = {paths: {circle: new m.paths.Circle([0, 0], 3), in: u.line([3, 0], [1, 0]), out: u.line([1, 0], [3, 0])}}
        check(circle, [[2, 0.5], [4, 0]]).should.deep.equal([[[-3, -3, 3, 3]], [true, false]])
        // a wall drawn there and back divides nothing, from corner to corner of a square or from a corner to a side,
        // while a line drawn once across it, which ends on its sides, is not part of a contour
        const across = {paths: {...u.rect(10, 10).paths, across: u.line([0, 5], [10, 5])}}
        check(across, [[5, 3], [5, 7]]).should.deep.equal([[[0, 0, 10, 10]], [true, true]])
        const diagonal = [[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [0, 10]]
        check(u.poly(diagonal), [[7, 3], [3, 7], [11, 5]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, false]])
        const slanted = [[0, 0], [10, 0], [10, 10], [0, 5], [10, 10], [0, 10]]
        check(u.poly(slanted), [[5, 3], [3, 8], [11, 5]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, false]])
        // as does a wall that two rooms share in part
        const rooms = [[0, 0], [10, 0], [10, 2], [20, 2], [20, 12], [10, 12], [10, 10], [10, 2], [10, 10], [0, 10]]
        check(u.poly(rooms), [[5, 5], [15, 7], [15, 1], [5, 11]]).should.deep.equal([[[0, 0, 20, 12]], [true, true, false, false]])
        // two walls that cut a ring into two cells leave both contours of the ring, in one layer
        const cells = [[0, 0], [20, 0], [20, 20], [14, 14], [6, 14], [6, 6], [14, 6], [14, 14], [20, 20], [0, 20], [0, 0], [6, 6]]
        u.contours(u.poly(cells)).map(layer => Object.keys(layer.models).length).should.deep.equal([2])
        check(u.poly(cells), [[3, 10], [17, 10], [10, 10]]).should.deep.equal([[[0, 0, 20, 20]], [true, true, false]])
        // walls that cross, or that end on the sides
        const cross = [[0, 0], [10, 10], [0, 0], [10, 0], [0, 10], [10, 0], [10, 10], [0, 10]]
        check(u.poly(cross), [[5, 1], [1, 5], [5, 9], [9, 5]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, true, true]])
        const plus = [[0, 0], [5, 0], [5, 10], [5, 0], [10, 0], [10, 5], [0, 5], [10, 5], [10, 10], [0, 10]]
        check(u.poly(plus), [[2, 2], [7, 2], [2, 7], [7, 7]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, true, true]])
        // and a wall in one of two squares that meet at its end, where the other square runs from that corner back to it
        const eight = [[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [20, 10], [20, 20], [10, 20], [10, 10], [0, 10]]
        check(u.poly(eight), [[7, 3], [3, 7], [15, 15], [15, 5]]).should.deep.equal([[[0, 0, 20, 20]], [true, true, true, false]])
        // a detour drawn there and back outside the rest encloses nothing either
        const detour = [[0, 0], [10, 0], [10, 4], [15, 4], [15, 8], [10, 8], [15, 8], [15, 4], [10, 4], [10, 10], [0, 10]]
        check(u.poly(detour), [[5, 5], [12, 6]]).should.deep.equal([[[0, 0, 10, 10]], [true, false]])
        // nor does a line drawn there and back below a loop that crosses itself, drawn either way round
        const bowtie = [[0, 0], [10, 0], [0, 0], [20, 10], [10, 0], [0, 10]]
        for (const corners of [bowtie, [...bowtie].reverse()]) {
            check(u.poly(corners), [[2, 5], [12, 4], [5, 1]]).should.deep.equal([[[0, 0, 20, 10]], [true, true, false]])
        }
        // a walled square in a frame, or in a circle drawn with it, is a whole hole, as is one that a bridge leads to,
        // and so are the cells in a frame
        const framed = {models: {frame: u.rect(30, 30, [-10, -10]), square: u.poly(diagonal)}}
        check(framed, [[7, 3], [3, 7], [-5, -5]]).should.deep.equal([[[-10, -10, 20, 20]], [false, false, true]])
        const ringed = {paths: {circle: new m.paths.Circle([5, 5], 20)}, models: {square: u.poly(diagonal)}}
        check(ringed, [[7, 3], [3, 7], [-5, -5]]).should.deep.equal([[[-15, -15, 25, 25]], [false, false, true]])
        const walled_hole = [[0, 0], [6, 6], [14, 6], [14, 14], [6, 6], [14, 14], [6, 14], [6, 6], [0, 0], [20, 0], [20, 20], [0, 20]]
        check(u.poly(walled_hole), [[12, 8], [8, 12], [3, 10]]).should.deep.equal([[[0, 0, 20, 20]], [false, false, true]])
        const framed_cells = {models: {frame: u.rect(40, 40, [-10, -10]), cells: u.poly(cells)}}
        check(framed_cells, [[3, 10], [17, 10], [10, 10], [-5, -5]]).should.deep.equal([[[-10, -10, 30, 30]], [false, false, true, true]])
        // six squares with a diagonal side by side, or three with two, stay whole
        const apart = (corners, count) => ({models: {...[...Array(count).keys()].map(i => u.poly(corners.map(([x, y]) => [x + 20 * i, y])))}})
        check(apart(diagonal, 6), [[7, 3], [3, 7], [107, 3], [15, 5]]).should.deep.equal([[[0, 0, 110, 10]], [true, true, true, false]])
        check(apart(cross, 3), [[5, 1], [1, 5], [49, 5], [15, 5]]).should.deep.equal([[[0, 0, 50, 10]], [true, true, true, false]])
        // as does one next to a ring of eight diamonds that share their corners, where four lines meet
        // (their tips lie 2 out of the ring and 1 into it, so that no two sides that meet at a corner continue each other)
        const around = [[0, 0], [10, 0], [20, 0], [20, 10], [20, 20], [10, 20], [0, 20], [0, 10]].map(([x, y]) => [x + 30, y])
        const tip = (i, side) => {
            const [[x, y], [nx, ny]] = [around[i], around[(i + 1) % 8]]
            return [(x + nx) / 2 + side * (ny - y) / 10, (y + ny) / 2 - side * (nx - x) / 10]
        }
        const diamonds = around.map((corner, i) => u.poly([corner, tip(i, 2), around[(i + 1) % 8], tip(i, -1)]))
        const necklace = {models: {square: u.poly(diagonal), ...diamonds}}
        check(necklace, [[7, 3], [3, 7], [35, -0.5], [40, 10]]).should.deep.equal([[[0, -2, 52, 22]], [true, true, true, false]])
        // rooms in a row, whose walls run from the floor, which bends where each wall meets it, up to the ceiling and back,
        // enclose what they do together however many there are, flat and turned, next to a walled square
        const rooms_row = count => [
            ...[...Array(count - 1).keys()].flatMap(i => [[10 * i + 5, -1], [10 * i + 10, 0], [10 * i + 10, 10], [10 * i + 10, 0]]),
            [10 * count - 5, -1], [10 * count, 0], [10 * count, 10], [0, 10], [0, 0]
        ]
        const beside = count => ({models: {rooms: u.poly(rooms_row(count)), square: u.poly(diagonal.map(([x, y]) => [x, y + 20]))}})
        for (const count of [6, 7, 20]) {
            const points = [[5, 5], [10 * count - 5, 5], [7, 23], [3, 27], [5, -1.1], [5, 10.5], [10 * count + 1, 5]]
            const expected = [true, true, true, true, false, false, false]
            check(beside(count), points).should.deep.equal([[[0, -1, 10 * count, 30]], expected])
            const turned = m.model.rotate(beside(count), 37)
            const turned_points = points.map(p => m.point.rotate(p, 37))
            check(turned, turned_points).should.deep.equal([[extents(m.model.rotate(beside(count), 37))], expected])
        }
        // a spike next to a diamond whose corners lie on the sides of a square goes, and the diamond stays a hole
        const inscribed = [[0, 0], [5, 0], [10, 5], [5, 10], [0, 5], [5, 0], [10, 0], [10, 5], [10, 10], [12, 12], [10, 10], [5, 10], [0, 10], [0, 5]]
        check(u.poly(inscribed), [[1, 1], [9, 9], [5, 5], [11, 11.5]]).should.deep.equal([[[0, 0, 10, 10]], [true, true, false, false]])

        // the corners that shifts add up to, one after the other, as a polygon adds them
        const walk = shifts => shifts.map((shift, i) => shifts.slice(0, i + 1).reduce((a, b) => m.point.add(a, b)))
        // a spike that comes back slightly apart from where it left (as 0.1 + 0.2 - 0.3 is not 0), where more than two ends meet
        const drifted = walk([[0, 0], [10, 0], [0, 10], [0.1, 0.3], [0.2, 0.6], [-0.3, -0.9], [-10, 0]])
        check(u.poly(drifted), [[5, 5], [10.1, 10.5], [11, 5]]).should.deep.equal([[[0, 0, 10, 10]], [true, false, false]])
        const drifted_sliver = walk([[-3, 4], [5, 5], [0.1, 0.3], [0.2, 0.6], [-0.3, -0.9], [3, 4], [6, 5]])
        check(u.poly(drifted_sliver), [[6, 13.4], [-1, 6.5], [2.1, 9.5]]).should.deep.equal([[[2, 9, 11, 18]], [true, false, false]])
        // as does a turned arc, whose end comes out slightly apart from the lines that meet it
        const turned = spike => m.model.rotate({paths: {
            bottom: u.line([0, 0], [10, 0]),
            arc: new m.paths.Arc([10, 0], [15, 5], [10, 10]),
            top: u.line([10, 10], [0, 10]),
            left: u.line([0, 10], [0, 0]),
            ...(spike ? {in: u.line([10, 0], [10, 2]), out: u.line([10, 2], [10, 0])} : {})
        }}, 37)
        const turned_points = [[5, 5], [12, 5], [10.5, 1], [16, 5], [5, -1]].map(p => m.point.rotate(p, 37))
        check(turned(true), turned_points).should.deep.equal([[extents(turned(false))], [true, true, true, false, false]])
        // a spike whose tip comes back 0.002 apart from where it left goes too
        const junction = [[0, 0], [10, 0], [10, 10], [12, 12], [10.0014, 10.0014], [0, 10]]
        check(u.poly(junction), [[5, 5], [11, 11.5]]).should.deep.equal([[[0, 0, 10.0014, 10.0014]], [true, false]])
        // as does one shorter than 0.005, next to a longer one, while a line drawn once out of a full turn stays loose
        const short = [[0, 0], [-0.002, -0.002], [0, 0], [10, 0], [10, 10], [12, 12], [10, 10], [0, 10]]
        check(u.poly(short), [[5, 5], [11, 11.5]]).should.deep.equal([[[0, 0, 10, 10]], [true, false]])
        const ring = {paths: {arc: new m.paths.Arc([0, 0], 3, 0, 360), tail: u.line([3, 0], [6, 0])}}
        check(ring, [[0, 0.5], [4.5, 0.5]]).should.deep.equal([[[-3, -3, 3, 3]], [true, false]])
        // lines and arcs shorter than 0.005 in a row keep their own corners, as in a fine curve or a jog at a corner,
        // next to an open line or a spike
        const curve = rest => ({models: {curve: new m.models.BezierCurve([[0, 0], [3, 5], [10, 13], [0, 23]], 0.01)}, paths: {
            closing: u.line([0, 23], [0, 0]),
            ...rest
        }})
        const fine = [[extents(curve({}))], [true, false, false]]
        check(curve({open: u.line([30, 0], [35, 0])}), [[2, 10], [-1, 10], [-1.5, -1]]).should.deep.equal(fine)
        check(curve({in: u.line([0, 0], [-2, -2]), out: u.line([-2, -2], [0, 0])}), [[2, 10], [-1, 10], [-1.5, -1]]).should.deep.equal(fine)
        const jog = [[0, 0.004], [0.004, 0.004], [0.004, 0], [10, 0], [10, 10], [12, 12], [10, 10], [0, 10]]
        check(u.poly(jog), [[5, 5], [11, 11.5]]).should.deep.equal([[[0, 0, 10, 10]], [true, false]])
        // lines of different shapes never cancel each other, so two squares whose edges lie 0.002 apart keep each their
        // own inside next to an open line, and so does a hole along the edge of a square
        const open = from => ({paths: {open: u.line(from, m.point.add(from, [5, 0]))}})
        const near = {models: {a: u.rect(10, 10), b: u.rect(10, 10, [10.002, 5]), open: open([40, 0])}}
        check(near, [[5, 5], [15, 10], [15, 2], [5, 12], [42, 0.5]]).should.deep.equal([[[0, 0, 20.002, 15]], [true, true, false, false, false]])
        const notched = {models: {square: u.rect(20, 20), hole: u.rect(8, 10, [0.002, 5]), open: open([30, 0])}}
        check(notched, [[4, 10], [15, 10], [4, 2], [-1, 10]]).should.deep.equal([[[0, 0, 20, 20]], [false, true, true, false]])
        // a closing line that runs back nearly along the first one goes, as does a spike that ends 0.0003 off another one
        const collinear = [[0, 0], [3.333, 1.667], [5, 6], [5, 8], [5, 6], [6.667, 3.333]]
        check(u.poly(collinear), [[5, 4], [1, 1.5], [5, 7]]).should.deep.equal([[[3.333, 1.667, 6.667, 6]], [true, false, false]])
        const spikes = [[0, 0], [10, 0], [10, 10], [12, 12], [10, 10], [11.0003, 11], [10, 10], [0, 10]]
        check(u.poly(spikes), [[5, 5], [11, 11.5], [11.5, 11]]).should.deep.equal([[[0, 0, 10, 10]], [true, false, false]])
    })

    it('walled contours', function() {
        this.timeout(120000)
        // holes in a row, each hung from the ceiling by a wall and from one point of the floor by two,
        // or narrow ones hung by two from the ceiling and two from one point of the floor
        const hung = count => [
            [0, 10], ...[...Array(count).keys()].flatMap(i => [
                [10 * i + 5, 10], [10 * i + 5, 7], [10 * i + 3, 7], [10 * i + 3, 3], [10 * i + 7, 3], [10 * i + 7, 7],
                [10 * i + 5, 7], [10 * i + 5, 10]
            ]), [10 * count, 10], [10 * count, 0],
            ...[...Array(count).keys()].reverse().flatMap(i => [[10 * i + 5, 0], [10 * i + 3, 3], [10 * i + 5, 0], [10 * i + 7, 3], [10 * i + 5, 0]]),
            [0, 0]
        ]
        const narrow = count => [
            [0, 10], ...[...Array(count).keys()].flatMap(i => [
                [10 * i + 4, 10], [10 * i + 4, 7], [10 * i + 6, 7], [10 * i + 6, 10], [10 * i + 6, 7], [10 * i + 6, 3],
                [10 * i + 4, 3], [10 * i + 4, 7], [10 * i + 4, 10]
            ]), [10 * count, 10], [10 * count, 0],
            ...[...Array(count).keys()].reverse().flatMap(i => [[10 * i + 5, 0], [10 * i + 4, 3], [10 * i + 5, 0], [10 * i + 6, 3], [10 * i + 5, 0]]),
            [0, 0]
        ]
        // the middle of each hole, and points beside it: between its walls, left of it, above and below it
        const row = count => [...Array(count).keys()].flatMap(i => [[5, 5], [5.5, 8.5], [5, 1.5], [1, 5], [8.5, 9]].map(([x, y]) => [10 * i + x, y]))
        // a grid of rooms, whose corners lie off the lines through the others, so that no two walls continue each other,
        // drawn along the floor, up each wall to the ceiling and back, back along the ceiling, and down the left side,
        // across each wall to the right side and back
        const corner = (i, j) => [10 * i + ((i * 7 + j * 3) % 5 - 2) * 0.4, 10 * j + ((i * 3 + j * 5) % 5 - 2) * 0.4]
        const steps = count => [...Array(count + 1).keys()]
        const there_and_back = list => [...list, ...list.slice(0, -1).reverse()]
        const grid = count => [
            ...steps(count).slice(0, count).flatMap(i => i ? there_and_back(steps(count).map(j => [i, j])) : [[0, 0]]),
            ...steps(count).map(j => [count, j]), ...steps(count).slice(0, count).reverse().map(i => [i, count]),
            ...steps(count).slice(1, count).reverse().flatMap(j => there_and_back(steps(count).map(i => [i, j])))
        ].map(([i, j]) => corner(i, j))
        // the middle of each room
        const rooms = count => steps(count - 1).flatMap(i => steps(count - 1).map(j => {
            return [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]].map(([x, y]) => corner(x, y)).reduce((a, b) => m.point.add(a, b)).map(v => v / 4)
        }))
        // with points outside each
        const shapes = {
            hung_7: [hung(7), [...row(7), [-1, 5], [71, 5], [5, 11], [5, -1]]],
            hung_12: [hung(12), [...row(12), [-1, 5], [121, 5], [5, 11], [5, -1]]],
            narrow_7: [narrow(7), [...row(7), [-1, 5], [71, 5], [5, 11], [5, -1]]],
            grid_6: [grid(6), [...rooms(6), [-2, 5], [62, 5], [5, 62], [5, -2]]],
            grid_8: [grid(8), [...rooms(8), [-2, 5], [82, 5], [5, 82], [5, -2]]]
        }
        // whether a ray from a point towards +x crosses an odd number of lines, which for the lines of every contour
        // is whether an odd number of layers contain it, as u.inside tells, and for the lines between the corners
        // as drawn, whether the polygon encloses it
        const crossed = (p, lines) => lines.reduce((res, [a, b]) => {
            return (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) ? !res : res
        }, false)
        const traced = contours => {
            const res = []
            for (const contour of contours) {
                m.model.walk(contour, {onPath: ({pathContext: {origin, end}, offset}) => res.push([m.point.add(origin, offset), m.point.add(end, offset)])})
            }
            return res
        }
        const mismatches = []
        for (const [name, [corners, points]] of Object.entries(shapes)) {
            // from every corner, either way round, flat and turned, with its lines in a different order each time
            // (as 7919 is a prime, every line gets a place of its own)
            const orders = [corners, [...corners].reverse()].flatMap(list => list.map((p, i) => [...list.slice(i), ...list.slice(0, i)]))
            for (const [index, order] of orders.entries()) {
                for (const angle of [0, 37]) {
                    const placed = order.map(p => m.point.rotate(p, angle))
                    const {paths} = u.poly(placed)
                    const keys = Object.keys(paths)
                    const scrambled = keys.map((key, i) => keys[(i * 7919 + index) % keys.length])
                    const contours = u.contours({paths: Object.fromEntries(scrambled.map(key => [key, paths[key]]))})
                    const [lines, drawn] = [traced(contours), placed.map((p, i) => [placed[(i || placed.length) - 1], p])]
                    const wrong = points.map(p => m.point.rotate(p, angle)).filter(p => crossed(p, lines) != crossed(p, drawn))
                    if (contours.length != 1 || wrong.length) mismatches.push(`${name} from ${index} turned by ${angle}`)
                }
            }
        }
        mismatches.should.deep.equal([])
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