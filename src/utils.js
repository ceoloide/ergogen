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
const closed = model => {
    let res = false
    m.model.findChains(model, (chains, loose) => {
        res = !loose.length && chains.every(chain => chain.endless)
    })
    return res
}

// booleans change each layer in place, so a stack keeps the layers they leave whole,
// while the fragments of the layers they cut only close together, and become one layer where the first of them was
const combine = (a, b, ...flags) => {
    if (!a.stacked && !b.stacked) return m.model.combine(a, b, ...flags, {farPoint})
    settle(a)
    settle(b)
    const list = [...layers(a), ...layers(b)]
    const was_closed = list.map(closed)
    // makerjs keeps or drops each segment by casting a single ray into the other side, which counts an edge
    // that stacked layers share only once, so while it runs a stacked side is judged layer by layer instead
    const sides = new Map([a, b].filter(side => side.stacked).map(side => [side, contours(side)]))
    const original = m.measure.isPointInsideModel
    m.measure.isPointInsideModel = (point, model, options) => {
        return sides.has(model) ? inside(point, sides.get(model)) : original(point, model, options)
    }
    try {
        m.model.combine(a, b, ...flags, {farPoint})
    } finally {
        m.measure.isPointInsideModel = original
    }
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

// the closed contours of each layer, as one model per layer, leaving out the contours an earlier layer already drew
// (simplified as a later reference would see them, so a line drawn there and back has no inside)
const contours = exports.contours = model => {
    const res = []
    const drawn = []
    for (const layer of layers(m.model.originate(deepcopy(model)))) {
        const chains = (m.model.findChains(m.model.simplify(layer)) || []).filter(chain => chain.endless)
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