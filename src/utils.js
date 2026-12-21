const m = require('makerjs')


// own properties only, so that names every object inherits (like "toString") are not found
const has = exports.has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

const deepcopy = exports.deepcopy = value => {
    if (value === undefined) return undefined
    return JSON.parse(JSON.stringify(value))
}

const deep = exports.deep = (obj, key, val) => {
    const levels = key.split('.')
    // reading creates nothing, and still reaches inherited fields like the "p" getter of a point
    if (val === undefined) return levels.reduce((step, level) => step ? step[level] : undefined, obj)
    const last = levels.pop()
    let step = obj
    for (const level of levels) {
        if (!has(step, level) || !step[level]) step[level] = {}
        step = step[level]
    }
    step[last] = val
    return obj
}

exports.template = (str, vals={}) => {
    const regex = /\{\{([^}]*)\}\}/g
    return str.replace(regex, (_, key) => (deep(vals, key) ?? '') + '')
}

const eq = exports.eq = (a=[], b=[]) => {
    return a[0] === b[0] && a[1] === b[1]
}

const line = exports.line = (a, b) => {
    return new m.paths.Line(a, b)
}

exports.circle = (p, r) => {
    return {paths: {circle: new m.paths.Circle(p, r)}}
}

exports.rect = (w, h, o=[0, 0]) => {
    const res = {
        top:    line([0, h], [w, h]),
        right:  line([w, h], [w, 0]),
        bottom: line([w, 0], [0, 0]),
        left:   line([0, 0], [0, h])
    }
    return m.model.move({paths: res}, o)
}

exports.poly = (arr) => {
    let counter = 0
    let prev = arr[arr.length - 1]
    const res = {
        paths: {}
    }
    for (const p of arr) {
        if (eq(prev, p)) continue
        res.paths['p' + (++counter)] = line(prev, p)
        prev = p
    }
    return res
}

exports.bbox = (arr) => {
    let minx = Infinity
    let miny = Infinity
    let maxx = -Infinity
    let maxy = -Infinity
    for (const p of arr) {
        minx = Math.min(minx, p[0])
        miny = Math.min(miny, p[1])
        maxx = Math.max(maxx, p[0])
        maxy = Math.max(maxy, p[1])
    }
    return {low: [minx, miny], high: [maxx, maxy]}
}

const farPoint = exports.farPoint = [1234.1234, 2143.56789]

// a stack of two or more layers is marked, and its child models are those layers in order
// (a layer is a set of paths resolved together, and any other model is a single layer)
const layers = exports.layers = model => model.stacked ? Object.values(model.models) : [model]

// a reference places a stack through the origin of its root,
// which moves into each layer once, before anything handles the layers one by one
const settle = model => {
    if (!model.stacked || !model.origin) return
    for (const layer of layers(model)) m.model.moveRelative(layer, model.origin)
    delete model.origin
}

// layers without paths are left out, and a single layer needs no mark
const stack_of = list => {
    const kept = list.filter(layer => m.measure.modelExtents(layer))
    const res = {models: {...kept}}
    if (kept.length > 1) res.stacked = true
    return res
}

// as svg outlines are checked: no loose paths, and every chain ends where it starts
// (once each shape has left out what it draws there and back, as a chain can run into such a stretch and stop
// where more than two lines meet)
const closed = model => {
    let res = false
    m.model.findChains(retraced(model) ? strip(m.model.originate(deepcopy(model))) : model, (chains, loose) => {
        res = !loose.length && chains.every(chain => chain.endless)
    })
    return res
}

// makerjs keeps or drops each segment by casting a single ray into the other side, which counts an edge
// that stacked layers share, or a stretch that a shape draws there and back, only once,
// so while it runs such sides are judged by their contours instead
const judged = (enclosed, run) => {
    const original = m.measure.isPointInsideModel
    m.measure.isPointInsideModel = (point, model, options) => {
        return enclosed.has(model) ? inside(point, enclosed.get(model)) : original(point, model, options)
    }
    try {
        return run()
    } finally {
        m.measure.isPointInsideModel = original
    }
}

// whether two lines run along each other (as makerjs tells it), where two of their ends lie on both, away from each other
const flush = (a, b) => {
    const shared = [[a, b], [b, a]].flatMap(([path, other]) => [path.origin, path.end].filter(end => distance(end, other) <= 0.005))
    if (!shared.some(end => !m.measure.isPointEqual(end, shared[0], 0.005))) return false
    return m.measure.isSlopeEqual(m.measure.lineSlope(a), m.measure.lineSlope(b))
}

// the paths of each shape in a model, with the model that holds each, and a copy of it where the whole model puts it
const placed = model => {
    const offsets = new Map()
    m.model.walk(model, {onPath: ({pathContext, offset}) => offsets.set(pathContext, offset)})
    return shapes(model).flatMap(shape => {
        const res = []
        m.model.walk(shape, {onPath: ({pathContext: path, modelContext}) => {
            const offset = offsets.get(path)
            res.push({shape, model: modelContext, path, offset, copy: m.path.clone(path, offset)})
        }})
        return res
    })
}

// where lines of both sides run along each other, makerjs only matches the pieces that are equal on both,
// and it always keeps those of the first side. so these lines are cut at the ends of both sides first, and then
// a piece that one side draws there and back, which bounds nothing, is left to the line of the other side,
// while a piece that bounds both sides goes unless it bounds the result too, which it does where both lie
// on the same side of it, or when subtracting, where they lie on opposite ones
const align = (sides, enclosed, subtract) => {
    const paths = sides.map(placed)
    const lines = paths.map(list => list.filter(({path}) => path.type == 'line'))
    const shared = lines.map((list, side) => list.filter(({copy}) => lines[1 - side].some(other => flush(copy, other.copy))))

    // a line can also cross others of its own side, where makerjs cuts the line along it
    const copies = paths.flat().map(({copy}) => copy)
    const crossings = shared.flat().flatMap(({copy}) => copies.map(path => m.path.intersection(copy, path))).filter(crossing => crossing)
    const points = [
        ...copies.flatMap(path => m.point.fromPathEnds(path) || []),
        ...crossings.flatMap(crossing => crossing.intersectionPoints)
    ]
    const pieces = shared.map(list => split(list.map(({copy}) => copy), points))

    // lines of different shapes never cancel each other
    const gone = new Set()
    for (const [side, list] of shared.entries()) {
        for (const shape of new Set(list.map(({shape}) => shape))) {
            for (const piece of paired(pieces[side].filter((_, index) => list[index].shape == shape).flat())) gone.add(piece)
        }
    }
    const edges = pieces.map(list => list.flat().filter(piece => !gone.has(piece)))
    const has_piece = (list, piece) => list.some(other => meet(piece, other))
    const lost = edges[0].filter(piece => has_piece(edges[1], piece)).filter(piece => {
        const [x, y] = m.point.subtract(piece.end, piece.origin)
        const step = 0.001 / Math.hypot(x, y)
        // whether each side encloses a point to the left of the piece, and one to the right of it
        const beside = [step, -step].map(step => m.point.add(m.point.middle(piece), [-y * step, x * step]))
        const [a, b] = sides.map(side => beside.map(point => inside(point, enclosed.get(side))))
        return a[0] != a[1] && b[0] != b[1] && (a[0] == b[0]) == subtract
    })

    for (const [side, list] of shared.entries()) {
        const kept = new Map(list.map(({path, offset}, index) => {
            const rest = pieces[side][index].filter(piece => !has_piece(gone.has(piece) ? edges[1 - side] : lost, piece))
            return [path, rest.map(({origin, end}) => line(m.point.subtract(origin, offset), m.point.subtract(end, offset)))]
        }))
        // in the place of each line, so that the paths keep their order
        for (const model of new Set(list.map(({model}) => model))) {
            model.paths = {...Object.values(model.paths).flatMap(path => kept.get(path) || [path])}
        }
    }
}

// booleans change each layer in place, so a stack keeps the layers they leave whole,
// while the fragments of the layers they cut only close together, and become one layer where the first of them was
const combine = (a, b, ...flags) => {
    const runs_back = [a, b].filter(retraced)
    const sides = [a, b].filter(side => side.stacked || runs_back.includes(side))
    if (!sides.length) return m.model.combine(a, b, ...flags, {farPoint})
    settle(a)
    settle(b)
    // without a stack there are no layers to keep apart, so the result stays that of makerjs
    const list = a.stacked || b.stacked ? [...layers(a), ...layers(b)] : []
    const was_closed = list.map(closed)
    // what each side encloses, before any of its lines change
    const enclosed = new Map(sides.map(side => [side, contours(side)]))
    const order = [a, b]
    if (runs_back.length) {
        const subtract = flags[0] != flags[2]
        // (a side that is neither is still judged by a ray, but into the lines it had)
        for (const side of [a, b].filter(side => !enclosed.has(side))) enclosed.set(side, [deepcopy(side)])
        align([a, b], enclosed, subtract)
        // makerjs keeps the lines of the first side where both share them, and more than one layer of a stack can draw those
        if (b.stacked && !a.stacked && !subtract) order.reverse()
    }
    const combined = judged(enclosed, () => m.model.combine(...order, ...flags, {farPoint}))
    if (!list.length) return combined
    const cut = {models: {}}
    const res = []
    for (const [index, layer] of list.entries()) {
        // a layer without paths left holds nothing, so it does not decide where the cut layers go either
        if (!m.measure.modelExtents(layer)) continue
        if (was_closed[index] && !closed(layer)) {
            const count = Object.keys(cut.models).length
            if (!count) res.push(cut)
            cut.models[count] = layer
        } else res.push(layer)
    }
    return stack_of(res)
}

exports.union = exports.add = (a, b) => combine(a, b, false, true, false, true)

exports.subtract = (a, b) => combine(a, b, false, true, true, false)

exports.intersect = (a, b) => combine(a, b, true, false, true, false)

exports.stack = (a, b) => {
    settle(a)
    settle(b)
    return stack_of([...layers(a), ...layers(b)])
}

// arcs and circles match within the tolerances of simplify, and lines in either direction
const same_path = (a, b) => {
    const round = ['arc', 'circle']
    if (!round.includes(a.type) || !round.includes(b.type)) return m.measure.isPathEqual(a, b, 0.005)
    if (m.measure.pointDistance(a.origin, b.origin) > 0.005 || Math.abs(a.radius - b.radius) > 0.001) return false
    // angles drop whole turns, so a full turn only matches another one (as findChains tells them)
    const full = arc => arc.type == 'circle' || m.round(m.angle.ofArcSpan(arc) - 360) === 0
    if (full(a) || full(b)) return full(a) && full(b)
    return m.measure.isAngleEqual(a.startAngle, b.startAngle) && m.measure.isAngleEqual(a.endAngle, b.endAngle)
}

// each path of one contour matches a different path of the other
const same_contour = (a, b) => {
    if (a.length != b.length) return false
    const rest = [...b]
    for (const path of a) {
        const index = rest.findIndex(other => same_path(path, other))
        if (index < 0) return false
        rest.splice(index, 1)
    }
    return true
}

// the shapes drawn in a model, each the topmost model with paths of its own, with everything below it
// (like a polygon, or a path with its segments), as models that only hold others have none
const shapes = model => model.paths ? [model] : Object.values({...model.models}).filter(child => child).flatMap(shapes)

// how far a point lies from a line, square to it between its ends, or from the nearer end beyond them
const distance = (point, {origin, end}) => {
    const [dx, dy] = m.point.subtract(end, origin)
    const [px, py] = m.point.subtract(point, origin)
    const along = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)))
    return Math.hypot(px - along * dx, py - along * dy)
}

// the pieces of each line, cut where a point lies on it, away from its own ends
const split = (lines, points) => {
    // the points sorted along x, so that each line only looks at those within its extents
    const sorted = [...points].sort((a, b) => a[0] - b[0])
    return lines.map(path => {
        const {low, high} = m.measure.pathExtents(path)
        let [from, to] = [0, sorted.length]
        while (from < to) {
            const middle = Math.floor((from + to) / 2)
            if (sorted[middle][0] < low[0] - 0.005) from = middle + 1
            else to = middle
        }
        const cuts = []
        for (let index = from; index < sorted.length && sorted[index][0] <= high[0] + 0.005; index++) {
            const point = sorted[index]
            // (a line without length has no distance to anything, so nothing cuts it)
            if (point[1] < low[1] - 0.005 || point[1] > high[1] + 0.005 || !(distance(point, path) <= 0.005)) continue
            if ([path.origin, path.end].some(end => m.measure.isPointEqual(point, end, 0.005))) continue
            cuts.push(point)
        }
        cuts.sort((a, b) => m.measure.pointDistance(path.origin, a) - m.measure.pointDistance(path.origin, b))
        // where several points lie on it together, it is cut once
        const once = cuts.filter((cut, index) => !index || !m.measure.isPointEqual(cut, cuts[index - 1], 0.005))
        const stops = [path.origin, ...once, path.end]
        return stops.slice(1).map((stop, index) => line([...stops[index]], [...stop]))
    })
}

// whether the ends of two pieces meet (within 0.005, or half the shorter one, so that short pieces stay apart)
const meet = (a, b) => {
    const within = Math.min(0.005, m.measure.pathLength(a) / 2, m.measure.pathLength(b) / 2)
    const near = (p, q) => m.measure.isPointEqual(p, q, within)
    return near(a.origin, b.origin) && near(a.end, b.end) || near(a.origin, b.end) && near(a.end, b.origin)
}

// the pieces that go in pairs, as those drawn an even number of times bound nothing
const paired = pieces => {
    // pieces that meet have their left ends within 0.005, so each only looks at those that follow it that closely
    const left = piece => Math.min(piece.origin[0], piece.end[0])
    const order = [...pieces].sort((a, b) => left(a) - left(b))
    const gone = new Set()
    for (const [at, piece] of order.entries()) {
        if (gone.has(piece)) continue
        for (let next = at + 1; next < order.length && left(order[next]) - left(piece) <= 0.005; next++) {
            if (gone.has(order[next]) || !meet(piece, order[next])) continue
            gone.add(piece)
            gone.add(order[next])
            break
        }
    }
    return gone
}

// the paths of a shape without the straight stretches it draws an even number of times, or nothing where it draws none:
// its lines are cut where an end of another one lies on them, and the pieces that meet go in pairs
const untraced = shape => {
    const paths = []
    m.model.walk(shape, {onPath: ({pathContext, offset}) => paths.push(m.path.clone(pathContext, offset))})
    const lines = paths.filter(path => path.type == 'line')
    const pieces = split(lines, lines.flatMap(path => [path.origin, path.end])).flat()
    const gone = paired(pieces)
    if (!gone.size) return
    return [...paths.filter(path => path.type != 'line'), ...pieces.filter(piece => !gone.has(piece))]
}

// whether a shape of a layer draws a stretch there and back, which simplify would merge into a single line
const retraced = exports.retraced = layer => shapes(layer).some(shape => untraced(shape))

// a layer simplified once each shape has left out what it draws there and back, which simplify would merge
// into a single line, while lines of different shapes never cancel each other
const strip = layer => {
    for (const shape of shapes(layer)) {
        const kept = untraced(shape)
        if (!kept) continue
        shape.paths = {...kept}
        delete shape.models
    }
    return m.model.simplify(layer)
}

// the closed contours of each layer, as one model per layer, leaving out the contours an earlier layer already drew
const contours = exports.contours = model => {
    const res = []
    const drawn = []
    for (const layer of layers(m.model.originate(deepcopy(model)))) {
        const chains = (m.model.findChains(strip(layer)) || []).filter(chain => chain.endless)
        const contours = chains.map(chain => chain.links.map(link => link.walkedPath.pathContext))
        const fresh = chains.filter((chain, index) => !drawn.some(other => same_contour(contours[index], other)))
        drawn.push(...contours)
        if (fresh.length) res.push({models: {...fresh.map(chain => m.chain.toNewModel(chain))}})
    }
    return res
}

// a point is inside where an odd number of layers contain it
const inside = exports.inside = (point, contours) => {
    return contours.filter(contour => m.measure.isPointInsideModel(point, contour, {farPoint})).length % 2 == 1
}

const semver = exports.semver = (str, name='') => {
    if (typeof str != 'string') throw new Error(`Field "${name}" should be of type string!`)
    let main = str.split('-')[0]
    if (main.startsWith('v')) {
        main = main.substring(1)
    }
    while (main.split('.').length < 3) {
        main += '.0'
    }
    if (/^\d+\.\d+\.\d+$/.test(main)) {
        const parts = main.split('.').map(part => parseInt(part, 10))
        return {major: parts[0], minor: parts[1], patch: parts[2]}
    } else throw new Error(`Invalid semver "${str}" at ${name}!`)
}

const satisfies = exports.satisfies = (current, expected) => {
    if (current.major === undefined) current = semver(current)
    if (expected.major === undefined) expected = semver(expected)
    return current.major === expected.major && (
        current.minor > expected.minor || (
            current.minor === expected.minor && 
            current.patch >= expected.patch
        )
    )
}