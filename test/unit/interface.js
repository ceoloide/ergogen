const m = require('makerjs')
const yaml = require('js-yaml')
const ergogen = require('../../src/ergogen')
const {fixture} = require('../helpers/fixture')

// fixtures
const minimal = fixture('minimal.yaml')
const medium = fixture('medium.yaml')
const big = fixture('big.yaml')
const minimal_kle = fixture('minimal_kle.json')
const atreus_kle = fixture('atreus_kle.json')

describe('Interface', function() {

    this.timeout(120000)
    this.slow(120000)

    it('debug', async function() {
        // to check whether the output has "private" exports
        const underscore = obj => {
            for (const val of Object.values(obj)) {
                for (const key of Object.keys(val)) {
                    if (key.startsWith('_')) return true
                }
            }
            return false
        }
        underscore(await ergogen.process(minimal)).should.be.false
        underscore(await ergogen.process(big, {debug: false})).should.be.false
        underscore(await ergogen.process(big, {debug: true})).should.be.true
    })

    it('formats', async function() {
        const logger = msg => {
            if (msg.startsWith('Interpreting format:')) {
                throw msg.split(':')[1].trim()
            }
        }
        return Promise.all([
            ergogen.process(minimal, {debug: true}, logger).should.be.rejectedWith('OBJ'),
            ergogen.process(yaml.dump(minimal), {debug: true}, logger).should.be.rejectedWith('YAML'),
            ergogen.process(`
                //:
                return {points: {}}
            `, {debug: true}, logger).should.be.rejectedWith('JS'),
            ergogen.process(`
                //:
                return 'not an object';
            `, {debug: true}, logger).should.be.rejectedWith('not valid'),
            ergogen.process(minimal_kle, {debug: true}, logger).should.be.rejectedWith('KLE'),
            ergogen.process(atreus_kle, {debug: true}, logger).should.be.rejectedWith('KLE'),
            ergogen.process('not an object', {debug: true}, logger).should.be.rejectedWith('object'),
            ergogen.process({}, {debug: true}, logger).should.be.rejectedWith('empty'),
            ergogen.process({not_points: {}}, {debug: true}, () => {}).should.be.rejectedWith('points clause'),
            ergogen.process({points: {zones: {}}}, {debug: true}, () => {}).should.be.rejectedWith('any points')
        ])
    })

    it('preprocessor', async function() {
        return Promise.all([
            // unnesting
            ergogen.process({'points.zones.matrix': {}}).should.eventually.have.deep.property('canonical', {
                points: {zones: {matrix: {}}}
            }),
            // inheritance
            ergogen.process({
                'points.zones.parent.key.a': 1,
                'points.zones.child': {
                    '$extends': 'points.zones.parent',
                    'key.b': 2
                }
            }).should.eventually.have.deep.nested.property('canonical.points.zones.child.key', {
                a: 1,
                b: 2
            }),
            // parameterization
            ergogen.process({
                'points.zones.matrix.key': {
                    a: 'PAR',
                    $params: ['PAR'],
                    $args: [1]
                }
            }).should.eventually.have.deep.nested.property('canonical.points.zones.matrix.key', {
                a: '1'
            }),
            // skipped and unused list items are omitted rather than duplicated or left undefined
            (async () => {
                const mx = {what: 'mx', params: {from: 'A', to: 'B'}}
                const skipped = {what: 'diode', params: {from: 'B', to: 'C'}, $skip: true}
                const unused = {what: 'diode', params: {from: 'P', to: 'C'}, $params: ['P']}
                for (const footprints of [
                    [mx, skipped],
                    [skipped, mx],
                    [unused, mx, skipped]
                ]) {
                    const res = await ergogen.process({
                        'points.zones.matrix': {},
                        pcbs: {main: {footprints}}
                    }, {debug: true})
                    res.canonical.pcbs.main.footprints.should.deep.equal([mx])
                    res.pcbs.main.should.include('(fp_text reference "S1"')
                    res.pcbs.main.should.not.include('(fp_text reference "S2"')
                    res.pcbs.main.should.not.include('(fp_text reference "D1"')
                }
            })(),
            // undefined shift slots in js configs keep their positions through unnest
            (async () => {
                const res = await ergogen.process({
                    points: {
                        zones: {
                            a: {anchor: {shift: [undefined, 20]}},
                            b: {anchor: {shift: [10, undefined]}}
                        }
                    }
                })
                res.points.a.x.should.equal(0)
                res.points.a.y.should.equal(20)
                res.points.b.x.should.equal(10)
                res.points.b.y.should.equal(0)
            })()
        ])
    })
    
    it('nested inheritance', async function() {
        // the zone's key extends its own template, unsetting the padding,
        // instead of keeping the key fields the zone template already set
        const result = await ergogen.process({
            'shared.wide': {spread: 30, padding: 25, tag: 'wide'},
            'shared.zone': {
                key: {spread: 19, tag: 'zone'},
                columns: {a: {}, b: {}},
                rows: {bottom: {}, top: {}}
            },
            'points.zones.matrix': {
                $extends: 'shared.zone',
                key: {$extends: 'shared.wide', padding: '$unset'}
            }
        }, {debug: true})
        result.canonical.points.zones.matrix.key.should.deep.equal({spread: 30, tag: 'wide'})
        const layout = Object.entries(result.points).map(([name, point]) => [name, point.x, point.y])
        layout.should.deep.equal([
            ['matrix_a_bottom', 0, 0],
            ['matrix_a_top', 0, 19],
            ['matrix_b_bottom', 30, 0],
            ['matrix_b_top', 30, 19]
        ])
        for (const point of Object.values(result.points)) {
            point.meta.spread.should.equal(30)
            point.meta.padding.should.equal(19)
            point.meta.tag.should.equal('wide')
        }

        // the same holds for the parts of array-form outlines
        const outlines = await ergogen.process({
            wide_part: {what: 'rectangle', where: true, size: 20, corner: 4},
            base_outlines: {panel: [{what: 'rectangle', where: true, size: 10}]},
            points: {zones: {matrix: {}}},
            outlines: {$extends: 'base_outlines', panel: [{$extends: 'wide_part', corner: '$unset'}]}
        }, {debug: true})
        outlines.canonical.outlines.panel.should.deep.equal([{what: 'rectangle', where: true, size: 20}])
        const panel = outlines.outlines.panel.yaml
        m.measure.modelExtents(panel).should.deep.include({low: [-10, -10], high: [10, 10]})
        let arcs = 0
        m.model.walk(panel, {onPath: walked => { if (walked.pathContext.type == 'arc') arcs++ }})
        arcs.should.equal(0)

        // $unset array slots survive nested inheritance into anchor shift defaults
        const anchor_unset = await ergogen.process({
            templates: {
                base: {shift: [10, 20]},
                unset_y: {$extends: 'templates.base', shift: [null, '$unset']}
            },
            points: {
                zones: {
                    matrix: {
                        anchor: {$extends: 'templates.unset_y', rotate: 15}
                    }
                }
            }
        }, {debug: true})
        anchor_unset.points.matrix.x.should.equal(10)
        anchor_unset.points.matrix.y.should.equal(0)
        anchor_unset.points.matrix.r.should.equal(15)
    })

    it('reserved keys', async function() {
        const reserved = (config, field, key) => ergogen.process(config).should.be.rejectedWith(
            `Reserved key "${key}" within field "${field}"`
        )
        const structure = 'this block is already a key-level config; move its fields up one level!'
        const metadata = 'it is reserved for engine-managed point metadata!'
        const zone = {'points.zones.matrix': {}}
        return Promise.all([
            // every reserved name, with a reason fitting the name
            ergogen.process({...zone, 'points.key.key': {}}).should.be.rejectedWith(
                `Reserved key "key" within field "points.key": ${structure}`
            ),
            reserved({...zone, 'points.key.zones': {}}, 'points.key', 'zones'),
            reserved({...zone, 'points.key.columns': {}}, 'points.key', 'columns'),
            reserved({...zone, 'points.key.rows': {}}, 'points.key', 'rows'),
            ergogen.process({...zone, 'points.key.zone': 'z'}).should.be.rejectedWith(
                `Reserved key "zone" within field "points.key": ${metadata}`
            ),
            reserved({...zone, 'points.key.col': 'c'}, 'points.key', 'col'),
            reserved({...zone, 'points.key.row': 'r'}, 'points.key', 'row'),
            // every key-level site, with dotted unnesting
            reserved({'points.zones.matrix.key.rows': {}}, 'points.zones.matrix.key', 'rows'),
            reserved({'points.zones.matrix.columns.c.key.columns': {}}, 'points.zones.matrix.columns.c.key', 'columns'),
            reserved({'points.zones.matrix.rows.r.key.width': 30}, 'points.zones.matrix.rows.r', 'key'),
            reserved({'points.zones.matrix.columns.c.rows.r.col': 'c'}, 'points.zones.matrix.columns.c.rows.r', 'col'),
            // immediate mirror overrides can't restructure, even without an active mirror
            reserved({...zone, 'points.key.mirror.key': {}}, 'points.key.mirror', 'key'),
            reserved({'points.zones.matrix.key.mirror.zones': {}}, 'points.zones.matrix.key.mirror', 'zones'),
            reserved({'points.zones.matrix.columns.c.key.mirror.columns': {}}, 'points.zones.matrix.columns.c.key.mirror', 'columns'),
            reserved({'points.zones.matrix.rows.r.mirror.rows': {}}, 'points.zones.matrix.rows.r.mirror', 'rows'),
            reserved({'points.zones.matrix.columns.c.rows.r.mirror.key': {}}, 'points.zones.matrix.columns.c.rows.r.mirror', 'key'),
            // inherited declarations are reported where they are used
            reserved({
                'shared.row.key.width': 30,
                'points.zones.matrix.rows.r.$extends': 'shared.row'
            }, 'points.zones.matrix.rows.r', 'key'),
            // an unset only resolves away through inheritance, otherwise the field survives
            reserved({'points.zones.matrix.rows.r.key': '$unset'}, 'points.zones.matrix.rows.r', 'key'),
            // later merge levels (or skipping the keys) can't rescue a surviving declaration
            reserved({
                'points.zones.matrix.key.skip': true,
                'points.zones.matrix.rows.r.key.width': 30,
                'points.zones.matrix.columns.c.rows.r': '$unset'
            }, 'points.zones.matrix.rows.r', 'key'),
            // inheriting and unsetting in the same object is fine
            ergogen.process({
                'shared.row': {key: {width: 30}, height: 20},
                'points.zones.matrix.rows.r': {$extends: 'shared.row', key: '$unset'}
            }).should.eventually.have.nested.property('points.matrix_default_r.meta.height', 20)
        ])
    })

    it('unreserved metadata', async function() {
        const names = result => Object.keys(result.points)

        // column-level row unsets still work, without new row type checks
        names(await ergogen.process({'points.zones.matrix': {
            rows: {a: {}, b: {}},
            columns: {c: {rows: {a: '$unset'}}, d: {}}
        }})).should.deep.equal(['matrix_c_b', 'matrix_d_a', 'matrix_d_b'])
        names(await ergogen.process({'points.zones.matrix': {
            rows: {gone: 123, keep: {}},
            columns: {single: {rows: {gone: '$unset'}}}
        }})).should.deep.equal(['matrix_single_keep'])

        // nested custom metadata isn't inspected, and prototype names aren't reserved
        const custom = (await ergogen.process({
            'points.zones.matrix': {},
            'points.key': {custom: {key: 1, rows: 2, col: 3}, toString: 'ts', constructor: 'ctor'}
        })).points.matrix.meta
        custom.custom.should.deep.equal({key: 1, rows: 2, col: 3})
        custom.toString.should.equal('ts')
        custom.constructor.should.equal('ctor')

        // allowed metadata can be consumed by templates and filters
        const consumed = await ergogen.process({
            'points.zones.matrix.columns': {
                one: {key: {'anchor.pin': 'P1'}},
                two: {key: {'anchor.pin': 'P2'}}
            },
            'points.key': {'extra.net': 'GND', label: '{{anchor.pin}}_{{extra.net}}'},
            'outlines.pins.main': {what: 'rectangle', where: 'meta.anchor.pin ~ P1', size: 4}
        }, {debug: true})
        consumed.points.matrix_one.meta.label.should.equal('P1_GND')
        consumed.points.matrix_two.meta.label.should.equal('P2_GND')
        const lines = consumed.outlines.pins.dxf.split('\n').filter(line => line.trim() == 'LINE')
        lines.length.should.equal(4) // a single rectangle, around the P1 key only

        // mirror overrides keep their null/false/$unset semantics, and can relabel rows
        const mirrored = (await ergogen.process({
            'points.mirror': 100,
            'points.key.mirror.width': 30,
            'points.zones.matrix.columns.c': {},
            'points.zones.matrix.rows': {
                inherit: {mirror: null},
                cleared: {mirror: false},
                unset: {mirror: '$unset'},
                relabel: {mirror: {row: 'P1', mirror: {key: 'inner'}}}
            }
        })).points
        mirrored.mirror_matrix_c_inherit.meta.width.should.equal(30)
        mirrored.mirror_matrix_c_cleared.meta.width.should.equal(18)
        mirrored.mirror_matrix_c_unset.meta.width.should.equal(18)
        mirrored.mirror_matrix_c_relabel.meta.row.should.equal('P1')
        mirrored.matrix_c_relabel.meta.mirror.mirror.should.deep.equal({key: 'inner'})
    })

    it('mirror axes', async function() {
        // every way to give a mirror axis, where a point at x=10 is mirrored to 2 * axis - 10
        const axes = {
            // zone axis omitted, so the global axis (a math expression) applies
            global: [undefined, 66],
            zero: [0, -10],
            literal: [30, 50],
            quoted: ['37', 64],
            unit: ['u', 28],
            expression: ['u * 2 + 1', 68],
            // an anchor object: 2 * (19 + 4 / 2) - 10
            anchored: [{shift: ['u', 0], distance: 'u - 15'}, 32],
            // anchor forms without distance: object, point name, and list of steps
            plain: [{ref: 'mirror_literal'}, 90],
            named: ['mirror_literal', 90],
            listed: [[{ref: 'literal'}, {shift: [35, 0]}], 80]
        }
        const zones = Object.fromEntries(Object.entries(axes).map(([name, [mirror]], index) => [name, {anchor: {shift: [10, 20 * index]}, mirror}]))
        const coords = result => Object.fromEntries(Object.entries(result.points).map(([name, point]) => [name, [point.x, point.y]]))
        const actual = coords(await ergogen.process({units: {u: 19}, points: {mirror: 'u * 2', zones}}))
        // each zone has a single point and its mirror image, at the same height
        const expected = {}
        for (const [index, [name, [, x]]] of Object.entries(axes).entries()) {
            expected[name] = [10, 20 * index]
            expected[`mirror_${name}`] = [x, 20 * index]
        }
        actual.should.deep.equal(expected)

        // point-name and list anchors work on both points.mirror and a zone's own mirror
        const two_cols = {pinky: {}, ring: {}}
        const at_ring = {
            matrix_pinky: [0, 0],
            matrix_ring: [19, 0],
            mirror_matrix_pinky: [38, 0],
            mirror_matrix_ring: [19, 0]
        }
        const shifted_ring = {
            matrix_pinky: [0, 0],
            matrix_ring: [19, 0],
            mirror_matrix_pinky: [78, 0],
            mirror_matrix_ring: [59, 0]
        }
        coords(await ergogen.process({
            points: {zones: {matrix: {columns: two_cols}}, mirror: 'matrix_ring'}
        })).should.deep.equal(at_ring)
        coords(await ergogen.process({
            points: {zones: {matrix: {columns: two_cols}}, mirror: [{ref: 'matrix_ring'}, {shift: [20, 0]}]}
        })).should.deep.equal(shifted_ring)
        coords(await ergogen.process({
            points: {zones: {matrix: {columns: two_cols, mirror: 'matrix_ring'}}}
        })).should.deep.equal(at_ring)
        coords(await ergogen.process({
            points: {zones: {matrix: {columns: two_cols, mirror: ['matrix_ring', {shift: [20, 0]}]}}}
        })).should.deep.equal(shifted_ring)

        // a point name wins over a variable or a number, unless written as a literal number or an expression
        const named = name => ({zones: {matrix: {columns: {pinky: {}, ring: {key: {name}}}}}})
        const axis = async mirror => coords(await ergogen.process({
            variables: {axis: 50},
            points: {...named('axis'), mirror}
        })).mirror_matrix_pinky
        const forty = async mirror => coords(await ergogen.process({
            points: {...named('40'), mirror}
        })).mirror_matrix_pinky
        const pinkies = await Promise.all([
            axis('axis'), axis({ref: 'axis'}), axis('+axis'), forty('40'), forty(40)
        ])
        // mirrored across x = 19 by the point, and across x = 50 or x = 40 by the number
        pinkies.should.deep.equal([[38, 0], [38, 0], [100, 0], [38, 0], [80, 0]])

        // unknown point references and non-anchor types fail with the mirror breadcrumb
        await Promise.all([
            ergogen.process({'points.zones.matrix': {}, 'points.mirror': 'toString'})
                .should.be.rejectedWith('Unknown point reference "toString" in anchor "points.mirror"!'),
            ergogen.process({'points.zones.matrix': {}, 'points.mirror': 'missing'})
                .should.be.rejectedWith('Unknown point reference "missing" in anchor "points.mirror"!'),
            ergogen.process({'points.zones.matrix': {mirror: 'missing'}})
                .should.be.rejectedWith('Unknown point reference "missing" in anchor "points.zones.matrix.mirror"!'),
            ergogen.process({'points.zones.matrix': {}, 'points.mirror': true})
                .should.be.rejectedWith('Field "points.mirror" should be of type object!'),
            ergogen.process({'points.zones.matrix': {}, 'points.mirror': null})
                .should.be.rejectedWith('Field "points.mirror" should be of type object!'),
            ergogen.process({'points.zones.matrix': {mirror: true}})
                .should.be.rejectedWith('Field "points.zones.matrix.mirror" should be of type object!'),
            ergogen.process({'points.zones.matrix': {mirror: null}})
                .should.be.rejectedWith('Field "points.zones.matrix.mirror" should be of type object!')
        ])
    })

    it('mirror overrides', async function() {
        const mirrored = {'points.mirror': 100, 'points.zones.matrix.columns.c': {}}
        const invalid = (config, field, _type) => ergogen.process({...mirrored, ...config}).should.be.rejectedWith(
            `Field "${field}" should be of type ${_type}!`
        )

        await Promise.all([
            // the override itself has to be an object (or one of the clearing forms)
            invalid({'points.key.mirror': 'oops'}, 'matrix_c.mirror', 'object'),
            invalid({'points.key.mirror': 5}, 'matrix_c.mirror', 'object'),
            invalid({'points.key.mirror': true}, 'matrix_c.mirror', 'object'),
            invalid({'points.key.mirror': [{width: 30}]}, 'matrix_c.mirror', 'object'),
            // checked on the merged key, so the breadcrumb names the affected key
            invalid({'points.zones.matrix.rows.r.mirror': 'oops'}, 'matrix_c_r.mirror', 'object'),
            // zone and column references can be relabeled, but not replaced
            invalid({'points.key.mirror.zone': 'z'}, 'matrix_c.mirror.zone', 'object'),
            invalid({'points.key.mirror.zone': '$unset'}, 'matrix_c.mirror.zone', 'object'),
            invalid({'points.key.mirror.zone.columns': '$unset'}, 'matrix_c.mirror.zone.columns', 'object'),
            invalid({'points.key.mirror.col': 'c'}, 'matrix_c.mirror.col', 'object'),
            // zone-level mirroring goes through the same checks
            ergogen.process({
                'points.zones.matrix': {mirror: 100, columns: {c: {}}},
                'points.key.mirror.zone': 'z'
            }).should.be.rejectedWith('Field "matrix_c.mirror.zone" should be of type object!')
        ])

        // without an active mirror, or for source-only keys, the override stays inert metadata
        const inert = (await ergogen.process({'points.zones.matrix': {}, 'points.key.mirror': 'oops'})).points
        inert.matrix.meta.mirror.should.equal('oops')
        const source = (await ergogen.process({
            ...mirrored, 'points.key': {asym: 'source', mirror: {zone: 'z'}}
        })).points
        Object.keys(source).should.deep.equal(['matrix_c'])

        // a later level can clear an invalid override before it's used
        const cleared = (await ergogen.process({
            ...mirrored,
            'points.key.mirror': {zone: 'z', col: 'c', width: 30},
            'points.zones.matrix.rows': {
                unset: {mirror: {zone: '$unset', col: '$unset'}},
                cleared: {mirror: false},
                replaced: {mirror: {zone: {name: 'thumb'}, col: {name: 'outer'}}}
            }
        })).points
        cleared.mirror_matrix_c_unset.meta.width.should.equal(30)
        cleared.mirror_matrix_c_unset.meta.zone.name.should.equal('matrix')
        cleared.mirror_matrix_c_unset.meta.col.name.should.equal('c')
        cleared.mirror_matrix_c_cleared.meta.width.should.equal(18)
        cleared.mirror_matrix_c_replaced.meta.zone.name.should.equal('thumb')
        cleared.mirror_matrix_c_replaced.meta.col.name.should.equal('outer')

        // valid relabels keep the rest of the shared structure, and nested metadata isn't inspected
        const relabeled = (await ergogen.process({
            ...mirrored,
            'points.zones.matrix.columns.d': {},
            'points.key.mirror': {
                zone: {name: 'thumb', label: 5},
                col: {name: 'outer'},
                row: 7,
                custom: 'anything',
                mirror: 'inert'
            }
        })).points
        const relabeled_meta = relabeled.mirror_matrix_c.meta
        relabeled_meta.zone.name.should.equal('thumb')
        relabeled_meta.zone.label.should.equal(5)
        Object.keys(relabeled_meta.zone.columns).should.deep.equal(['c', 'd'])
        relabeled_meta.col.name.should.equal('outer')
        relabeled_meta.row.should.equal(7)
        relabeled_meta.custom.should.equal('anything')
        // the source keys keep their own zone and column
        relabeled.matrix_c.meta.mirror.mirror.should.equal('inert')
        relabeled.matrix_c.meta.zone.name.should.equal('matrix')
        relabeled.matrix_c.meta.col.name.should.equal('c')

        // names that read as numbers or math constants stay plain names, with global or zone mirroring
        const numeric = (await ergogen.process({
            'points.mirror': 100,
            'points.zones': {
                1: {columns: {1: {}, e: {}}},
                e: {mirror: 50, columns: {pi: {}}}
            }
        })).points
        Object.keys(numeric).should.have.members(['1_1', '1_e', 'e_pi', 'mirror_e_pi', 'mirror_1_1', 'mirror_1_e'])
        numeric.mirror_1_1.meta.zone.name.should.equal('1')
        numeric.mirror_1_e.meta.col.name.should.equal('e')
        numeric.mirror_e_pi.meta.zone.name.should.equal('e')
        numeric.mirror_e_pi.meta.col.name.should.equal('pi')

        // and so do numeric relabels
        const renumbered = (await ergogen.process({
            ...mirrored, 'points.key.mirror': {zone: {name: 5}, col: {name: 7}}
        })).points
        renumbered.mirror_matrix_c.meta.zone.name.should.equal(5)
        renumbered.mirror_matrix_c.meta.col.name.should.equal(7)
    })

    it('engine', async function() {
        // pinned by test/helpers/version.js
        ergogen.version.should.equal('1.2.3')
        const engine = val => ergogen.process({'meta.engine': val})
        // no "points clause" means we're over the engine check, so it "succeeded"
        const accepted = val => engine(val).should.be.rejectedWith('points clause')
        const rejected = val => engine(val).should.be.rejectedWith('satisfy')
        const mistyped = val => engine(val).should.be.rejectedWith('Field "config.meta.engine" should be of type string!')
        return Promise.all([
            engine('invalid').should.be.rejectedWith('Invalid'),
            // same version, or an older minor or patch
            accepted('1.2.3'),
            accepted('v1.2.3-develop'),
            accepted('1.2.0'),
            accepted('1.1.9'),
            accepted('1'),
            accepted('1.2'),
            // unquoted yaml values that aren't strings
            mistyped(1.2),
            mistyped(1),
            mistyped(true),
            mistyped([1, 2]),
            mistyped({major: 1}),
            mistyped(0),
            mistyped(false),
            mistyped(NaN),
            // unset values skip the check
            accepted(null),
            accepted(''),
            // newer minor or patch
            rejected('1.2.4'),
            rejected('1.3.0'),
            // different major
            rejected('0.1.2'),
            rejected('2.0.0')
        ])
    })

    it('pcb nets', async function() {
        const net = params => ergogen.process({
            'points.zones.matrix': {},
            'pcbs.main.footprints': [{what: 'diode', where: true, params}]
        })
        const mistyped = val => net({from: val, to: 'row'})
            .should.be.rejectedWith('Field "pcbs.main.footprints.0.params.from" should be of type string!')
        await Promise.all([
            mistyped(1),
            mistyped(true),
            mistyped([1]),
            mistyped({}),
            mistyped(null),
            net({to: 'row'}).should.be.rejectedWith('Field "pcbs.main.footprints.0.params.from" should be of type string!')
        ])
        // math constants and Object.prototype names also register as ordinary nets
        const pcb = (await ergogen.process({
            'points.zones.matrix': {},
            'pcbs.main.footprints': [
                {what: 'diode', where: true, params: {from: 'e', to: 'pi'}},
                {what: 'diode', where: true, params: {from: 'toString', to: 'constructor'}},
                {what: 'diode', where: true, params: {from: 'hasOwnProperty', to: 'e'}}
            ]
        })).pcbs.main
        pcb.should.contain('(net 1 "e")')
        pcb.should.contain('(net 2 "pi")')
        pcb.should.contain('(net 3 "toString")')
        pcb.should.contain('(net 4 "constructor")')
        pcb.should.contain('(net 5 "hasOwnProperty")')
    })

    it('pcb param types', async function() {
        const footprint = (what, params, points={'points.zones.matrix': {}}) => ergogen.process({
            ...points,
            'pcbs.main.footprints': [{what, where: true, params}]
        })
        const mistyped = (what, params, param, type, points) => footprint(what, params, points)
            .should.be.rejectedWith(`Field "pcbs.main.footprints.0.params.${param}" should be of type ${type}!`)
        const pad = params => ({net: 'a', ...params})
        const mx = params => ({from: 'a', to: 'b', ...params})
        await Promise.all([
            // number params
            ...[true, false, null, [2, 3], {a: 1}].map(width => mistyped('pad', pad({width}), 'width', 'number')),
            // boolean params
            ...[null, [0], {}].map(reverse => mistyped('mx', mx({reverse}), 'reverse', 'boolean')),
            // string params
            ...[null, ['a'], {}].map(text => mistyped('pad', pad({text}), 'text', 'string')),
            // object and array params
            ...[[1], 5, null].map(start => mistyped('arrobj_test', {start}, 'start', 'object')),
            ...[{a: 1}, 5, null].map(end => mistyped('arrobj_test', {end}, 'end', 'array')),
            // mirror overrides
            mistyped('pad', pad({mirror: {width: true}}), 'width', 'number', {'points.zones.matrix': {}, 'points.mirror': 20})
        ])
        // matching values, numbers on boolean params, and scalars on string params still build
        ;(await footprint('pad', pad({width: 2, text: 5}))).pcbs.main.should.contain('(size 2 1)')
        for (const reverse of [1, 0, 2]) await footprint('mx', mx({reverse}))
        ;(await footprint('arrobj_test', {start: {x: 1, y: 2}, end: [[3, 4]]})).pcbs.main
            .should.contain('(fp_line (start 1 2) (end 3 4) (layer Dwgs.User) (width 0.05))')
        // defaults the config did not write are never checked
        ergogen.inject('footprint', 'unwritten_test', {
            params: {num: {type: 'number', value: undefined}},
            body: p => `(num ${p.num})`
        })
        ;(await footprint('unwritten_test', {})).pcbs.main.should.contain('(num undefined)')
    })

    it('pcb params with non-finite numbers', async function() {
        const pad = params => ergogen.process(`
            units.gap: 0
            points.zones.matrix:
            points.mirror: 20
            pcbs.main.footprints:
              - what: pad
                where: true
                params: {net: a, ${params}}
        `)
        const nonfinite = [
            // expressions, with or without units
            '1/0', '-1/0', '0/0', 'u/gap', 'gap/gap',
            // numbers written directly
            '.inf', '-.inf', '.nan'
        ]
        const rejected = params => pad(params).should.be.rejectedWith(
            'Field "pcbs.main.footprints.0.params.width" should be a finite number!'
        )
        await Promise.all(nonfinite.flatMap(val => [
            rejected(`width: ${val}`),
            rejected(`mirror: {width: ${val}}`)
        ]))
        // finite numbers still build, whether written directly or as an expression
        const pcb = (await pad('width: 1/4, height: 0, mirror: {width: -2.5, height: u/2}')).pcbs.main
        pcb.should.contain('(size 0.25 0)')
        pcb.should.contain('(size -2.5 9.5)')
    })

    it('pcb params with inherited names', async function() {
        // a custom footprint can name its params like Object.prototype members
        ergogen.inject('footprint', 'inherited_params_test', {
            params: {toString: 'text', valueOf: 3, constructor: {type: 'net', value: 'GND'}},
            body: p => `(toString ${p.toString}) (valueOf ${p.valueOf}) (constructor ${p.constructor.name})`
        })
        const pcb = async params => (await ergogen.process({
            'points.zones.matrix': {},
            'pcbs.main.footprints': [{what: 'inherited_params_test', where: true, params}]
        })).pcbs.main
        // omitted params get their defaults
        ;(await pcb()).should.contain('(toString text) (valueOf 3) (constructor GND)')
        // given params get the config values
        ;(await pcb({toString: 'given', valueOf: 5, constructor: 'VCC'}))
            .should.contain('(toString given) (valueOf 5) (constructor VCC)')
    })

    it('pcb params with assignments', async function() {
        ergogen.inject('footprint', 'assignment_test', {
            params: {num: 'n = n + 1', flag: false},
            body: p => `(num ${p.num}) (flag ${p.flag})`
        })
        const res = await ergogen.process({
            units: {n: 0},
            'points.zones.matrix.rows': {bottom: {}, top: {}},
            'pcbs.main.footprints': [
                {what: 'assignment_test', where: true, params: {flag: 'n = n + 1'}},
                {what: 'assignment_test', where: true, params: {num: 'pi', flag: 'pi = 4'}}
            ]
        }, {debug: true})
        // an assignment in a default or a boolean param gives the same value at every point,
        // and a constant it assigns keeps its value for the next placement
        res.pcbs.main.match(/\(num \S+\) \(flag \S+\)/g).should.deep.equal([
            '(num 1) (flag true)',
            '(num 1) (flag true)',
            `(num ${Math.PI}) (flag false)`,
            `(num ${Math.PI}) (flag false)`
        ])
        res.units.n.should.equal(0)
        res.units.should.not.have.property('pi')
    })

    it('strings as written', async function() {
        // names that would evaluate as math still name outlines and cases
        const named = await ergogen.process({
            'points.zones.matrix': {},
            'outlines.e': [{what: 'rectangle', where: true, size: 10}],
            'outlines.copy': ['e'],
            'cases.e': [{name: 'e', extrude: 1}],
            'pcbs.main.outlines.edge': {outline: 'e', layer: '1'}
        })
        named.outlines.copy.dxf.should.equal(named.outlines.e.dxf)
        named.cases.e.jscad.should.contain('let e__part_0 = e_extrude_1_outline_fn()')
        named.pcbs.main.should.contain('(layer 1)')

        // joint names win over units of the same name
        const joints = joints => ergogen.process({
            'units.round': 5,
            'points.zones.matrix': {},
            'outlines.box': [{what: 'rectangle', where: true, size: 10}],
            'outlines.grown': [{what: 'outline', name: 'box', expand: 2, joints}]
        })
        const named_joints = (await joints('round')).outlines.grown.dxf
        named_joints.should.equal((await joints(0)).outlines.grown.dxf)
        named_joints.should.not.equal((await joints(1)).outlines.grown.dxf)

        // footprint params written as math are evaluated for number and boolean params only
        ergogen.inject('footprint', 'as_written_test', {
            params: {num: 0, flag: false, on: false, text: '', end: {type: 'anchor', value: {}}},
            body: p => `(num ${typeof p.num} ${p.num}) (flag ${typeof p.flag} ${p.flag}) (on ${typeof p.on} ${p.on}) (text ${p.text}) (end ${p.end.x})`
        })
        const params = (await ergogen.process({
            units: {choc: true},
            'points.zones': {matrix: {}, 1: {anchor: {shift: [5, 0]}}},
            'pcbs.main.footprints': [{what: 'as_written_test', where: 'matrix', params: {num: '1+2', flag: '0', on: 'choc', text: '1+2', end: '1'}}]
        })).pcbs.main
        params.should.contain('(num number 3) (flag boolean false) (on boolean true) (text 1+2) (end 5)')
    })

    it('units validation', async function() {
        const reject = (yml, field) => ergogen.process(`${yml}\npoints.zones.matrix:\n`).should.be.rejectedWith(
            `Field "${field}" should be of type number or boolean!`
        )
        await Promise.all([
            reject('units:\n  to_edge: 5\n  northeast: [to_edge, to_edge]', 'units.northeast'),
            reject('units:\n  obj: {a: 1}', 'units.obj'),
            reject('units:\n  bad: 1 +', 'units.bad'),
            reject('units:\n  missing: nope', 'units.missing'),
            reject('units:\n  single: [10]', 'units.single'),
            reject('units:\n  empty_list: []', 'units.empty_list'),
            reject('units:\n  blank: ""', 'units.blank'),
            reject('units:\n  empty:', 'units.empty'),
            reject('units:\n  matrix: "[10, 20]"', 'units.matrix'),
            reject('variables:\n  to_edge: 5\n  northeast: [to_edge, to_edge]', 'variables.northeast'),
            reject('variables:\n  single: [10]', 'variables.single')
        ])
        // $extends with $unset resolves in preprocessing before units are validated
        const inherited = await ergogen.process({
            shared: {units: {a: 10, b: [1, 2]}},
            units: {$extends: 'shared.units', b: '$unset', c: 'a + 5'},
            'points.zones.matrix': {}
        }, {debug: true})
        inherited.units.a.should.equal(10)
        inherited.units.c.should.equal(15)
        should.not.exist(inherited.units.b)
        // a flag is not a number, so number fields only take it through math
        const shifted = shift => ergogen.process({
            units: {choc: true},
            'points.zones.matrix.anchor.shift': shift
        }, {debug: true})
        await shifted(['choc', 0]).should.be.rejectedWith('should contain numbers!')
        const doubled = await shifted(['choc * 2', 0])
        doubled.points.matrix.x.should.equal(2)
    })

    it('empty cases and outlines', async function() {
        const config = cases => ({
            'points.zones.matrix': {},
            outlines: {
                small: [{what: 'circle', radius: 1}],
                big: [{what: 'circle', radius: 2}],
                nothing: [],
                blank: {},
                hidden: [{what: 'circle', radius: 3, $skip: true}],
                open: [{what: 'path', segments: [{type: 'line', points: [{shift: [0, 0]}, {shift: [5, 0]}]}]}]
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

        // the stand-in follows each operation
        const operations = await run({
            add: ['small', 'big'],
            subtract: ['big', '-small'],
            intersect: ['big', '~small'],
            nested: ['subtract', '+add']
        })
        operations.should.deep.equal({
            add: '(r1 + r2)',
            subtract: '(r2 - r1)',
            intersect: '(r2 ~ r1)',
            nested: '((r2 - r1) + (r1 + r2))'
        })

        // no script without a solid
        const empty = await run(empties)
        empty.should.deep.equal({})
        // the remaining parts are kept
        const partial = await run({partial: [{name: 'small', $skip: true}, 'big']})
        partial.should.deep.equal({partial: 'r2'})

        // references to each empty case and outline
        const empty_parts = [
            ...Object.keys(empties).map(name => ({what: 'case', name})),
            ...['nothing', 'blank', 'hidden'].map(name => ({name}))
        ]
        for (const empty_part of empty_parts) {
            const part = {...empty_part, shift: [1, 2, 3], rotate: [10, 20, 30]}
            const referenced = await run({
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
                subtract_empty: ['+empty_list', {...part, operation: 'subtract'}],
                // adding to a result that became empty
                refill: ['big', {...part, operation: 'intersect'}, '-big', 'small'],
                combined: [part, '+empty_list', 'big']
            })
            referenced.should.deep.equal({
                add: 'r2',
                subtract: 'r2',
                add_first: '(r2 - r1)',
                refill: 'r1',
                combined: 'r2'
            })
        }

        // no leftover functions from the dropped parts
        const dropped = await ergogen.process(config({
            empty: [],
            other: ['small'],
            // intersecting with nothing drops what came before
            intersect: ['other', 'small', '~empty', 'big'],
            intersect_outline: ['other', 'small', '~nothing', 'big'],
            // subtracting from nothing has no effect
            subtract: ['empty', '-other', '-small', 'big'],
            subtract_outline: ['nothing', '-other', '-small', 'big'],
            nested: ['intersect', 'subtract', 'intersect_outline', 'subtract_outline']
        }))
        for (const name of ['intersect', 'intersect_outline', 'subtract', 'subtract_outline', 'nested']) {
            dropped.cases[name].jscad.should.include('function big_extrude_1_outline_fn')
            dropped.cases[name].jscad.should.not.include('small_extrude_1_outline_fn')
            dropped.cases[name].jscad.should.not.include('other_case_fn')
        }

        // references to empty cases are still validated
        const bad = extra => run({...empties, bad: [{what: 'case', name: 'empty_list', ...extra}]})
        await bad({extrude: 1}).should.be.rejectedWith('cases.bad.0.extrude')
        await bad({shift: 'nope'}).should.be.rejectedWith('cases.bad.0.shift')
        // and so are empty outlines, even where they change nothing
        const bad_outline = extra => run({bad: ['nothing', {name: 'nothing', operation: 'subtract', ...extra}]})
        await bad_outline({extrude: 0}).should.be.rejectedWith('cases.bad.1.extrude')
        await bad_outline({shift: 'nope'}).should.be.rejectedWith('cases.bad.1.shift')

        // an open outline has a shape, so it isn't skipped
        await run({bad: ['big', '-open']}).should.be.rejected
    })

    // every path as straight segments, with arcs split into chords that stay well within the skipped band
    const segments = model => {
        const res = []
        m.model.walk(model, {onPath: ({pathContext: path, offset}) => {
            if (path.type == 'line') {
                res.push([m.point.add(path.origin, offset), m.point.add(path.end, offset)])
                return
            }
            const center = m.point.add(path.origin, offset)
            const start = path.type == 'circle' ? 0 : path.startAngle
            const span = path.type == 'circle' ? 360 : m.angle.ofArcSpan(path)
            const steps = Math.ceil(span / 5)
            const points = [...Array(steps + 1).keys()].map(step => {
                const angle = (start + span * step / steps) * Math.PI / 180
                return [center[0] + path.radius * Math.cos(angle), center[1] + path.radius * Math.sin(angle)]
            })
            for (let step = 0; step < steps; step++) res.push([points[step], points[step + 1]])
        }})
        return res
    }
    // inside an odd number of contours, where a ray towards +x crosses an odd number of segments
    const inside = (p, segs) => {
        let res = false
        for (const [a, b] of segs) {
            if ((a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) res = !res
        }
        return res
    }
    // the lines between consecutive corners, the last one closing the loop
    const edges = corners => corners.map((p, i) => [corners[(i || corners.length) - 1], p])
    // distance to the nearest of those lines
    const distance_to = (p, lines) => Math.min(...lines.map(([a, b]) => {
        const d = m.point.subtract(b, a)
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)))
        return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1])
    }))
    // a shape encloses what a ray from a point crosses an odd number of times, where running back cancels out,
    // and the expansion keeps what it encloses farther than the expansion from every line, or adds what is nearer
    // (undefined when too close to a line to tell)
    const expected_inside = (p, shapes, expand) => {
        const distances = shapes.map(lines => distance_to(p, lines))
        if (distances.some(d => Math.abs(d - Math.abs(expand)) < 0.03)) return
        return shapes.some((lines, index) => {
            const within = inside(p, lines)
            return expand < 0 ? within && distances[index] > -expand : within || distances[index] <= expand
        })
    }
    // turned by 37 degrees around the point at [3, -2]
    const turn = ([x, y]) => {
        const [c, s] = [Math.cos(37 * Math.PI / 180), Math.sin(37 * Math.PI / 180)]
        return [3 + x * c - y * s, -2 + x * s + y * c]
    }
    // turned by -90 degrees and moved to [-7, 4]
    const move = ([x, y]) => [y - 7, 4 - x]
    // the shifts that draw a polygon through some corners
    const shifts = corners => corners.map((p, i) => ({shift: i ? m.point.subtract(p, corners[i - 1]) : p}))

    // what a bound shape covers on its key, as the lines around each part: the shape by the loops of its corners,
    // and from the key out to the box around the shape and the bind beyond it, the quarter around the key next to each side
    // with a bind (a mirrored key has its shape drawn mirrored, and its left and right binds swapped),
    // each with its extents, so that a point only looks at the parts around it
    const covered = (loops, {x, y, r, meta}) => {
        const shape = loops.map(loop => loop.map(([px, py]) => [meta.mirrored ? -px : px, py]))
        const [top, right, bottom, left] = meta.mirrored ? [0, 3, 2, 1].map(i => meta.bind[i]) : meta.bind
        const [low, high] = [Math.min, Math.max].map(f => [0, 1].map(axis => f(0, ...shape.flat().map(p => p[axis]))))
        const [lo, hi] = [[low[0] - left, low[1] - bottom], [high[0] + right, high[1] + top]]
        const quarter = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]
        const quarters = [
            [top || right, quarter(0, 0, hi[0], hi[1])], [right || bottom, quarter(0, lo[1], hi[0], 0)],
            [bottom || left, quarter(lo[0], lo[1], 0, 0)], [left || top, quarter(lo[0], 0, 0, hi[1])]
        ]
        const [c, s] = [Math.cos(r * Math.PI / 180), Math.sin(r * Math.PI / 180)]
        const place = ([px, py]) => [x + px * c - py * s, y + px * s + py * c]
        return [shape, ...quarters.filter(([bind]) => bind).map(([, loop]) => loop)]
            .map(loops => loops.flatMap(loop => edges(loop.map(place))))
            .map(lines => {
                const [low, high] = [Math.min, Math.max].map(f => [0, 1].map(axis => f(...lines.flat().map(p => p[axis]))))
                return {lines, low, high}
            })
    }

    // the corners of a rectangle by its center and size
    const box = ([x, y], [w, h]) => [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]]
    // a circle as a corner every 5 degrees, as the segments above have it
    const round = ([x, y], r) => [...Array(72).keys()].map(i => [x + r * Math.cos(i * Math.PI / 36), y + r * Math.sin(i * Math.PI / 36)])
    // built-in outlines as the loops they draw, where a side of one loop runs along part of a side of another
    const built_in = {
        jstph: [
            box([0, -2.45], [5.9, 7.6]), box([-1, -4.1], [0.8, 2.2]), box([1, -4.1], [0.8, 2.2]), box([0, 0.55], [4.5, 1.6]),
            round([-1, 0], 0.2), round([1, 0], 0.2)
        ],
        oled: [
            box([-15.8, -5.99], [38, 12]), box([-18.05, -5.99], [31, 12]), box([-15.05, -7], [22.38, 5.52]),
            ...[2.18, 4.72, 7.26, 9.8].map(y => round([1.6, -y], 0.5))
        ],
        trrs: [
            box([-2.3, -6.05], [6.1, 12.1]), box([-2.3, 1], [5.6, 2]), round([-4.6, -11.3], 0.45), round([0, -10.2], 0.45),
            round([0, -6.2], 0.45), round([0, -3.2], 0.45), round([-2.3, -8.6], 0.75), round([-2.3, -1.6], 0.75)
        ]
    }
    const operations = {add: (a, b) => a || b, subtract: (a, b) => a && !b, intersect: (a, b) => a && b}

    // where an outline isn't drawn as the lines around a region, checked every 0.5 along the lines it is made of and those
    // it draws: it has a line where the region is on one side only, and at most the stretches drawn there and back elsewhere
    const misdrawn = (model, lines, region, stretches) => {
        const drawn = segments(model)
        // (off the ends and the middle of each line, with the sides told 0.003 away from it)
        const along = list => list.flatMap(([a, b]) => {
            const [x, y] = m.point.subtract(b, a)
            const length = Math.hypot(x, y)
            const count = Math.ceil(length / 0.5)
            return [...Array(count).keys()].map(i => {
                const p = m.point.add(a, [x * (i + 0.37) / count, y * (i + 0.37) / count])
                const [left, right] = [0.003, -0.003].map(step => region(m.point.add(p, [-y * step / length, x * step / length])))
                return [p, left != right]
            })
        })
        const missing = along(lines).filter(([p, border]) => border && distance_to(p, drawn) > 0.002)
        const extra = along(drawn).filter(([p, border]) => !border && distance_to(p, stretches) > 0.002)
        return [...missing, ...extra].map(([p]) => p)
    }

    it('expanded stacks', async function() {
        // squares as their center, size and corner radius, the parts that draw them,
        // and whether the last part also expands in place
        const configs = {}
        const stacked = squares => squares.map(([shift, size, corner], i) => {
            return {what: 'rectangle', size, corner, adjust: {shift}, operation: i ? 'stack' : 'add'}
        })
        for (let s = -3; s <= 3; s++) {
            for (const [side, center] of Object.entries({right: [10, s], left: [-10, s], top: [s, 10], bottom: [s, -10]})) {
                const squares = [[[0, 0], 10, 2], [center, 10, 2]]
                configs[`pair_${side}_${s + 3}`] = {squares, parts: stacked(squares), inline: true}
            }
        }
        // the sharp 2x2 grid, stacked in every order
        const orders = list => list.length ? list.flatMap((item, i) => {
            return orders([...list.slice(0, i), ...list.slice(i + 1)]).map(rest => [item, ...rest])
        }) : [[]]
        for (const [i, centers] of orders([[0, 0], [10, 0], [0, 10], [10, 10]]).entries()) {
            const squares = centers.map(center => [center, 10, 0])
            configs[`grid_${i}`] = {squares, parts: stacked(squares), inline: true}
        }
        // stacks referenced next to other shapes at 24 positions on a ring of radius 25 around their middle,
        // where some rays from those shapes run along an edge that stacked squares share
        for (let angle = 0; angle < 360; angle += 15) {
            const ring = ([x, y]) => [x + 25 * Math.cos(angle * Math.PI / 180), y + 25 * Math.sin(angle * Math.PI / 180)]
            // a box added after or before the grid
            const box = {what: 'rectangle', size: 4, adjust: {shift: ring([5, 5])}}
            const squares = [...configs.grid_0.squares, [box.adjust.shift, 4, 0]]
            configs[`grid_box_after_${angle}`] = {squares, parts: [{name: 'grid_0'}, box]}
            configs[`grid_box_before_${angle}`] = {squares, parts: [box, {name: 'grid_0'}]}
            // the pair with its second square at [1, 10] placed again, wherever its extents (11 by 20) stay apart
            const shift = ring([0.5, 5])
            if (Math.abs(shift[0]) <= 11 && Math.abs(shift[1]) <= 20) continue
            const pair = configs.pair_top_4.squares
            configs[`pairs_${angle}`] = {
                squares: [...pair, ...pair.map(([center, ...rest]) => [m.point.add(center, shift), ...rest])],
                parts: [{name: 'pair_top_4'}, {name: 'pair_top_4', adjust: {shift}}]
            }
        }
        const expansions = {in: -1, out: 1}
        const outlines = {}
        for (const [name, {parts, inline}] of Object.entries(configs)) {
            outlines[name] = parts
            for (const [suffix, expand] of Object.entries(expansions)) {
                outlines[`${name}_${suffix}`] = [{name, expand}]
                if (inline) outlines[`${name}_inline_${suffix}`] = [...parts.slice(0, -1), {...parts[parts.length - 1], expand}]
            }
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        // signed distance to a square, negative inside
        const distance = (p, [center, size, r]) => {
            const q = [0, 1].map(i => Math.abs(p[i] - center[i]) - (size / 2 - r))
            return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0)) + Math.min(Math.max(q[0], q[1]), 0) - r
        }

        const mismatches = []
        let checked = 0
        for (const [name, {squares, inline}] of Object.entries(configs)) {
            const xs = squares.map(([c]) => c[0])
            const ys = squares.map(([c]) => c[1])
            for (const [suffix, expand] of Object.entries(expansions)) {
                const results_segments = [`${name}_${suffix}`, ...(inline ? [`${name}_inline_${suffix}`] : [])]
                    .map(result => [result, segments(results.outlines[result].yaml)])
                for (let i = Math.floor((Math.min(...xs) - 7) / 0.41); i * 0.41 <= Math.max(...xs) + 7; i++) {
                    for (let j = Math.floor((Math.min(...ys) - 7) / 0.41); j * 0.41 <= Math.max(...ys) + 7; j++) {
                        // off the whole and half coordinates of every corner, where rays would run through them
                        const p = [i * 0.41 + 0.007, j * 0.41 + 0.013]
                        const distances = squares.map(square => distance(p, square))
                        // too close to the boundary to tell
                        if (distances.some(d => Math.abs(d - expand) < 0.03)) continue
                        const expected = Math.min(...distances) <= expand
                        for (const [result, segs] of results_segments) {
                            checked++
                            if (inside(p, segs) != expected) mismatches.push(`${result} at ${p}`)
                        }
                    }
                }
            }
        }
        checked.should.be.above(500000)
        mismatches.should.deep.equal([])
    })

    it('expanded retraced polygons', async function() {
        // polygons by their corners, each running back over part of itself: a spike out of a corner, a closing line over
        // part of the first one, also 0.003 off it where that is steep or nearly level, a bridge to a hole, a spike into
        // a square, a spike out of a square with a jog of two 0.004 lines at another corner, a spike that comes back
        // 0.002 apart, and walls drawn there and back: from corner to corner of a square, from a corner to a side, in part
        // between two rooms, two that cut a ring into two cells, two that cross, two that end on sides, and one across
        // a hole that a bridge leads to, as well as a diamond whose corners lie on the sides of a square, next to a spike
        // out of another corner, a closing line that runs back nearly along the first one, and a spike that ends 0.0003
        // off another one
        const polygons = {
            spike: [[0, -4], [-5, 4], [-5, 3], [-5, 4], [-12, -1]],
            sliver: [[-3, 4], [2, 9], [5, 13], [11, 18]],
            steep: [[0, 0], [0.02, 20], [5, 15], [0.013, 10]],
            level: [[0, 0], [10, 0.02], [7, 5], [5, 0.013]],
            keyhole: [[0, 0], [6, 6], [6, 14], [14, 14], [14, 6], [6, 6], [0, 0], [20, 0], [20, 20], [0, 20]],
            notch: [[0, 0], [10, 0], [10, 10], [5, 10], [5, 4], [5, 10], [0, 10]],
            jog: [[0, 0.004], [0.004, 0.004], [0.004, 0], [10, 0], [10, 10], [12, 12], [10, 10], [0, 10]],
            junction: [[0, 0], [10, 0], [10, 10], [12, 12], [10.0014, 10.0014], [0, 10]],
            diagonal: [[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [0, 10]],
            slanted: [[0, 0], [10, 0], [10, 10], [0, 5], [10, 10], [0, 10]],
            rooms: [[0, 0], [10, 0], [10, 2], [20, 2], [20, 12], [10, 12], [10, 10], [10, 2], [10, 10], [0, 10]],
            cells: [[0, 0], [20, 0], [20, 20], [14, 14], [6, 14], [6, 6], [14, 6], [14, 14], [20, 20], [0, 20], [0, 0], [6, 6]],
            cross: [[0, 0], [10, 10], [0, 0], [10, 0], [0, 10], [10, 0], [10, 10], [0, 10]],
            plus: [[0, 0], [5, 0], [5, 10], [5, 0], [10, 0], [10, 5], [0, 5], [10, 5], [10, 10], [0, 10]],
            walled_hole: [[0, 0], [6, 6], [14, 6], [14, 14], [6, 6], [14, 14], [6, 14], [6, 6], [0, 0], [20, 0], [20, 20], [0, 20]],
            inscribed: [[0, 0], [5, 0], [10, 5], [5, 10], [0, 5], [5, 0], [10, 0], [10, 5], [10, 10], [12, 12], [10, 10], [5, 10], [0, 10], [0, 5]],
            collinear: [[0, 0], [3.333, 1.667], [5, 6], [5, 8], [5, 6], [6.667, 3.333]],
            spikes: [[0, 0], [10, 0], [10, 10], [12, 12], [10, 10], [11.0003, 11], [10, 10], [0, 10]]
        }
        // and polygons by the shifts that draw them, which add up to corners slightly apart where they come back
        // (as 0.1 + 0.2 - 0.3 is not 0): a spike out of the corner of a square, and a bridge to a hole
        const drifted = {
            square_drift: [[0, 0], [10, 0], [0, 10], [0.1, 0.3], [0.2, 0.6], [-0.3, -0.9], [-10, 0]],
            keyhole_drift: [[0, 0], [6, 6], [0, 8], [8.1, 0], [0.2, 0], [0, -8], [-8.3, 0], [-6, -6], [20, 0], [0, 20], [-20, 0]]
        }
        for (const [polygon, list] of Object.entries(drifted)) {
            // the corners, as the shifts add up one after the other
            polygons[polygon] = list.map((shift, i) => list.slice(0, i + 1).reduce((a, b) => [a[0] + b[0], a[1] + b[1]]))
        }
        // each expands by -1 and 1 and is checked every 0.25, except for the sliver, which encloses a triangle whose inradius
        // is about 0.35, so it is gone at -0.5 but not at -0.2, and is checked more finely, and the nearly collinear one,
        // whose triangle has an inradius of about 1.01, so it expands by -0.5 and 0.5
        const expansions = polygon => ({sliver: [-0.5, -0.2, 0.5], collinear: [-0.5, 0.5]})[polygon] || [-1, 1]
        const steps = polygon => polygon == 'sliver' ? 0.15 : 0.25
        const box = {what: 'rectangle', size: 4, adjust: {shift: [40, 0]}}
        const box_corners = [[38, -2], [42, -2], [42, 2], [38, 2]]
        const configs = {}
        const outlines = {}
        for (const [polygon, corners] of Object.entries(polygons)) {
            // as listed (by its own shifts, if it has them), reversed, and from the third corner, each where it is and turned
            const orders = {drawn: corners, reversed: [...corners].reverse(), third: [...corners.slice(2), ...corners.slice(0, 2)]}
            for (const [order, list] of Object.entries(orders)) {
                for (const [placement, adjust] of Object.entries({flat: {}, turned: {shift: [3, -2], rotate: 37}})) {
                    const name = `${polygon}_${order}_${placement}`
                    const points = order == 'drawn' && drifted[polygon] ? drifted[polygon].map(shift => ({shift})) : shifts(list)
                    const shape = {what: 'polygon', points, adjust}
                    outlines[name] = [shape]
                    // a reference to it, to refer to again
                    outlines[`${name}_copy`] = [{name}]
                    // next to a box that it does not touch
                    outlines[`${name}_box`] = [shape, box]
                    const place = loop => placement == 'turned' ? loop.map(turn) : loop
                    for (const [index, expand] of expansions(polygon).entries()) {
                        const config = {polygon, corners: place(list), expand}
                        const variants = {
                            inline: [[{...shape, expand}], config],
                            // a stack places the outline referred to as it is, while adding it goes through a boolean
                            placed: [[{name, operation: 'stack', expand}], config],
                            ref: [[{name, expand}], config],
                            // and so does a reference to the reference, turned and moved elsewhere
                            moved: [[{name: `${name}_copy`, adjust: {shift: [-7, 4], rotate: -90}, expand}], {...config, corners: place(list).map(move)}],
                            box_inline: [[shape, {...box, expand}], {...config, box: true}],
                            box_placed: [[{name: `${name}_box`, operation: 'stack', expand}], {...config, box: true}]
                        }
                        for (const [variant, [parts, variant_config]] of Object.entries(variants)) {
                            outlines[`${name}_${variant}_${index}`] = parts
                            configs[`${name}_${variant}_${index}`] = variant_config
                        }
                    }
                }
            }
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        const mismatches = []
        // the results which are expected to be empty, as no point lies inside them
        const empty = []
        let checked = 0
        for (const [name, {polygon, corners, expand, box}] of Object.entries(configs)) {
            const shapes = [edges(corners), ...(box ? [edges(box_corners)] : [])]
            const segs = segments(results.outlines[name].yaml)
            const xs = corners.map(p => p[0])
            const ys = corners.map(p => p[1])
            const step = steps(polygon)
            let found = false
            for (let i = Math.floor((Math.min(...xs) - 2) / step); i * step <= Math.max(...xs) + 2; i++) {
                for (let j = Math.floor((Math.min(...ys) - 2) / step); j * step <= Math.max(...ys) + 2; j++) {
                    // off the whole and half coordinates of every corner, where rays would run through them
                    const p = [i * step + 0.007, j * step + 0.013]
                    const answer = expected_inside(p, shapes, expand)
                    if (answer === undefined) continue
                    found = found || answer
                    checked++
                    if (inside(p, segs) != answer) mismatches.push(`${name} at ${p}`)
                }
            }
            if (!found) empty.push(name)
        }
        checked.should.be.above(2000000)
        mismatches.should.deep.equal([])
        // nothing is left only where the sliver shrinks by more than it encloses (the box lies beyond the points checked)
        empty.should.deep.equal(Object.keys(configs).filter(name => name.startsWith('sliver') && name.endsWith('_0')))
    })

    // how many points every step across the extents of some shapes and 2 beyond are checked, and those a result gets wrong
    // (off the whole and half coordinates of every corner, where rays would run through them)
    const mismatched = (configs, results, step) => {
        const res = []
        let checked = 0
        for (const [name, {shapes, expand}] of Object.entries(configs)) {
            const segs = segments(results.outlines[name].yaml)
            const corners = shapes.flat(2)
            const [xs, ys] = [0, 1].map(axis => corners.map(p => p[axis]))
            for (let j = Math.floor((Math.min(...ys) - 2) / step); j * step <= Math.max(...ys) + 2; j++) {
                const y = j * step + 0.013
                // only the segments across the row can cross a ray along it
                const across = segs.filter(([a, b]) => (a[1] > y) != (b[1] > y))
                for (let i = Math.floor((Math.min(...xs) - 2) / step); i * step <= Math.max(...xs) + 2; i++) {
                    const p = [i * step + 0.007, y]
                    const answer = expected_inside(p, shapes, expand)
                    if (answer === undefined) continue
                    checked++
                    if (inside(p, across) != answer) res.push(`${name} at ${p}`)
                }
            }
        }
        return [checked, res]
    }

    it('expanded shapes along each other', async function() {
        // two squares whose facing edges run along each other in part, 0, 0.000001 (where they are upright), 0.00002,
        // 0.002, 0.004 or 0.006 apart, in one outline with an open line or a spike out of a corner, flat and turned,
        // expanded in place and when a stack places the outline, by -1 and 1
        const a = [[0, 0], [10, 0], [10, 10], [0, 10]]
        const b = gap => [[10 + gap, 5], [20 + gap, 5], [20 + gap, 15], [10 + gap, 15]]
        // squares that touch enclose what they do together
        const both = [[0, 0], [10, 0], [10, 5], [20, 5], [20, 15], [10, 15], [10, 10], [0, 10]]
        const spike = [[40, -4], [35, 4], [35, 3], [35, 4], [28, -1]]
        const others = {
            open: [{what: 'path', segments: [{type: 'line', points: [{shift: [40, 0]}, {shift: [5, 0]}]}]}, [[40, 0], [45, 0]]],
            spiked: [{what: 'polygon', points: shifts(spike)}, spike]
        }
        const outlines = {}
        const configs = {}
        for (const [placement, adjust] of Object.entries({flat: {}, turned: {shift: [3, -2], rotate: 37}})) {
            const place = loop => placement == 'turned' ? loop.map(turn) : loop
            const gaps = placement == 'flat' ? [0, 0.000001, 0.00002, 0.002, 0.004, 0.006] : [0, 0.00002, 0.002, 0.004, 0.006]
            for (const gap of gaps) {
                for (const [other, [part, corners]] of Object.entries(others)) {
                    // in nanometers, as names cannot hold a dot
                    const name = `near_${placement}_${Math.round(gap * 1e6)}_${other}`
                    const squares = [a, b(gap)].map(corners => ({what: 'polygon', points: shifts(corners), adjust}))
                    outlines[name] = [...squares, {...part, adjust}]
                    const shapes = [...(gap ? [a, b(gap)] : [both]), corners].map(loop => edges(place(loop)))
                    for (const expand of [-1, 1]) {
                        outlines[`${name}_inline_${expand}`] = [...squares, {...part, adjust, expand}]
                        outlines[`${name}_placed_${expand}`] = [{name, operation: 'stack', expand}]
                        configs[`${name}_inline_${expand}`] = {shapes, expand}
                        configs[`${name}_placed_${expand}`] = {shapes, expand}
                    }
                }
            }
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        const [checked, mismatches] = mismatched(configs, results, 0.25)
        checked.should.be.above(1000000)
        mismatches.should.deep.equal([])
    })

    it('expanded rooms in a row', async function() {
        // rooms in a row, whose walls run from the floor, which bends where each wall meets it, up to the ceiling and back,
        // expanded by -1 and 1, which keeps what they enclose together, as the walls drawn there and back cancel out
        const row = count => [
            ...[...Array(count - 1).keys()].flatMap(i => [[10 * i + 5, -1], [10 * i + 10, 0], [10 * i + 10, 10], [10 * i + 10, 0]]),
            [10 * count - 5, -1], [10 * count, 0], [10 * count, 10], [0, 10], [0, 0]
        ]
        const placements = {flat: [{}, loop => loop], turned: [{shift: [3, -2], rotate: 37}, loop => loop.map(turn)]}
        // each row in place, and some also turned, or placed by a stack, as they are or turned again elsewhere
        // (only some, as expanding a long row takes a while)
        const variants = [
            [6, ['flat inline']], [7, ['flat inline', 'flat placed', 'turned inline', 'turned moved']],
            [8, ['flat inline']], [12, ['flat inline']], [20, ['flat inline', 'turned moved']]
        ]
        const outlines = {}
        const configs = {}
        for (const [count, list] of variants) {
            for (const [placement, variant] of list.map(each => each.split(' '))) {
                const [adjust, place] = placements[placement]
                const name = `rooms_${count}_${placement}`
                const shape = {what: 'polygon', points: shifts(row(count)), adjust}
                outlines[name] = [shape]
                const corners = place(row(count))
                for (const expand of [-1, 1]) {
                    outlines[`${name}_${variant}_${expand}`] = {
                        inline: [{...shape, expand}],
                        placed: [{name, operation: 'stack', expand}],
                        moved: [{name, operation: 'stack', adjust: {shift: [-7, 4], rotate: -90}, expand}]
                    }[variant]
                    configs[`${name}_${variant}_${expand}`] = {shapes: [edges(variant == 'moved' ? corners.map(move) : corners)], expand}
                }
            }
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        const [checked, mismatches] = mismatched(configs, results, 0.25)
        checked.should.be.above(500000)
        mismatches.should.deep.equal([])
    })

    // a grid of rooms, whose corners lie off the lines through the others, so that no two walls continue each other,
    // drawn as one polygon along the floor, up each wall to the ceiling and back, back along the ceiling,
    // and down the left side, across each wall to the right side and back, which encloses all of it
    const corner = (i, j) => [10 * i + ((i * 7 + j * 3) % 5 - 2) * 0.4, 10 * j + ((i * 3 + j * 5) % 5 - 2) * 0.4]
    const steps = count => [...Array(count + 1).keys()]
    const there_and_back = list => [...list, ...list.slice(0, -1).reverse()]
    const grid = count => [
        ...steps(count).slice(0, count).flatMap(i => i ? there_and_back(steps(count).map(j => [i, j])) : [[0, 0]]),
        ...steps(count).map(j => [count, j]), ...steps(count).slice(0, count).reverse().map(i => [i, count]),
        ...steps(count).slice(1, count).reverse().flatMap(j => there_and_back(steps(count).map(i => [i, j])))
    ].map(([i, j]) => corner(i, j))
    // a square with two walls from the middle of its top to the corners below
    const v_wall = [[0, 0], [5, 10], [10, 0], [5, 10], [0, 10], [0, 0], [10, 0], [10, 10], [5, 10]]
    // the same corners from each of them, and either way round
    const every = corners => [corners, [...corners].reverse()].flatMap(list => list.map((p, i) => [...list.slice(i), ...list.slice(0, i)]))

    it('expanded walled polygons', async function() {
        // the same three by three rooms, drawn once along the sides of the middle one, which is a hole then,
        // and there and back along the other walls
        const ring = [
            [0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [1, 2], [1, 1], [1, 0], [2, 0], [2, 1], [2, 0], [3, 0], [3, 1], [2, 1], [3, 1],
            [3, 2], [2, 2], [3, 2], [3, 3], [2, 3], [2, 2], [2, 3], [1, 3], [1, 2], [1, 3], [0, 3], [0, 2], [1, 2], [0, 2], [0, 1],
            [1, 1], [0, 1]
        ].map(([i, j]) => corner(i, j))
        // holes in a row, each hung from the ceiling by a wall and from one point of the floor by two
        const hung = count => [
            [0, 10], ...[...Array(count).keys()].flatMap(i => [
                [10 * i + 5, 10], [10 * i + 5, 7], [10 * i + 3, 7], [10 * i + 3, 3], [10 * i + 7, 3], [10 * i + 7, 7],
                [10 * i + 5, 7], [10 * i + 5, 10]
            ]), [10 * count, 10], [10 * count, 0],
            ...[...Array(count).keys()].reverse().flatMap(i => [[10 * i + 5, 0], [10 * i + 3, 3], [10 * i + 5, 0], [10 * i + 7, 3], [10 * i + 5, 0]]),
            [0, 0]
        ]
        // six corners with walls from one of them to two others
        const hexagon = [
            [22.51, 1.92], [7.15, 14.08], [-11.52, -16.83], [7.15, 14.08], [-21.31, -0.18], [7.15, 14.08], [-11.37, 18.67],
            [-21.31, -0.18], [-11.52, -16.83], [10.43, -17.79]
        ]

        const outlines = {}
        const configs = {}
        // each shape drawn in place, placed by a stack, added, and through a reference to a reference, turned and moved
        // elsewhere, expanded by -1 and 1, with the number of contours that each gives
        const expanded = (name, shape, corners, counts) => {
            outlines[name] = [shape]
            outlines[`${name}_copy`] = [{name}]
            for (const [index, expand] of [-1, 1].entries()) {
                const variants = {
                    inline: [{...shape, expand}],
                    placed: [{name, operation: 'stack', expand}],
                    ref: [{name, expand}],
                    moved: [{name: `${name}_copy`, adjust: {shift: [-7, 4], rotate: -90}, expand}]
                }
                for (const [variant, parts] of Object.entries(variants)) {
                    outlines[`${name}_${variant}_${expand}`] = parts
                    const shapes = [edges(variant == 'moved' ? corners.map(move) : corners)]
                    configs[`${name}_${variant}_${expand}`] = {shapes, expand, count: counts[index]}
                }
            }
        }
        const polygon = (corners, adjust={}) => ({what: 'polygon', points: shifts(corners), adjust})
        // the grid of rooms gives each room, and the ring each room but the hole, flat and turned
        for (const [placement, adjust, place] of [['flat', {}, loop => loop], ['turned', {shift: [3, -2], rotate: 37}, loop => loop.map(turn)]]) {
            expanded(`grid_${placement}`, polygon(grid(3), adjust), place(grid(3)), [9, 1])
            expanded(`ring_${placement}`, polygon(ring, adjust), place(ring), [8, 2])
        }
        // a row of seven hung holes and a grid of six by six rooms, turned
        expanded('hung', polygon(hung(7), {shift: [3, -2], rotate: 37}), hung(7).map(turn), [15, 8])
        expanded('grid_6', polygon(grid(6), {shift: [3, -2], rotate: 37}), grid(6).map(turn), [36, 1])
        for (const [index, corners] of every(v_wall).entries()) expanded(`v_wall_${index}`, polygon(corners), corners, [3, 1])
        for (const [index, corners] of every(hexagon).entries()) expanded(`hexagon_${index}`, polygon(corners), corners, [3, 1])
        // a path whose closing line runs back over its first stretch, and one whose wall spans two segments
        const line = points => ({type: 'line', points: points.map(shift => ({shift}))})
        const closing = {what: 'path', segments: [line([[0, 0], [10, 0], [0, 10], [-5, -10]])]}
        expanded('closing', closing, [[0, 0], [10, 0], [10, 10], [5, 0]], [1, 1])
        const spanning = {what: 'path', segments: [line([[0, 0], [10, 0], [0, 10], [-5, 0], [0, -10]]), line([[0, 10], [-5, 0]])]}
        expanded('spanning', spanning, [[0, 0], [10, 0], [10, 10], [5, 10], [5, 0], [5, 10], [0, 10]], [2, 1])
        // two walled squares stacked through references, one of them cut by a bar, which leaves two halves,
        // each divided by what is left of its wall
        outlines.walled = [polygon([[0, 0], [20, 0], [20, 20], [0, 0], [20, 20], [0, 20]])]
        outlines.walled_pair = [
            {name: 'walled', operation: 'stack'},
            {name: 'walled', operation: 'stack', adjust: {shift: [30, 0]}},
            {what: 'rectangle', size: [26, 4], adjust: {shift: [10, 10]}, operation: 'subtract'}
        ]
        const halves = [
            [[0, 0], [20, 0], [20, 8], [8, 8], [0, 0], [8, 8], [0, 8]],
            [[0, 12], [12, 12], [20, 20], [12, 12], [20, 12], [20, 20], [0, 20]],
            [[30, 0], [50, 0], [50, 20], [30, 0], [50, 20], [30, 20]]
        ].map(edges)
        for (const [index, expand] of [-1, 1].entries()) {
            outlines[`walled_pair_${expand}`] = [{name: 'walled_pair', expand}]
            configs[`walled_pair_${expand}`] = {shapes: halves, expand, count: [6, 3][index]}
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        // every 0.5, as the number of contours each result has also tells whether it has every one
        const [checked, mismatches] = mismatched(configs, results, 0.5)
        checked.should.be.above(1500000)
        mismatches.should.deep.equal([])
        // the contours that each result has
        const contours = name => m.model.findChains(results.outlines[name].yaml).filter(chain => chain.endless).length
        Object.keys(configs).filter(name => contours(name) != configs[name].count).should.deep.equal([])
    })

    // the pieces of some lines inside or outside a shape, cut where they cross its lines
    // (where they cross a line that it draws twice, the piece between the two cuts has no length and is left out)
    const clipped = (lines, shape, within) => lines.flatMap(([a, b]) => {
        const d = m.point.subtract(b, a)
        const cuts = shape.flatMap(([c, e]) => {
            const [f, g] = [m.point.subtract(e, c), m.point.subtract(c, a)]
            const den = d[0] * f[1] - d[1] * f[0]
            const [t, s] = [(g[0] * f[1] - g[1] * f[0]) / den, (g[0] * d[1] - g[1] * d[0]) / den]
            return t > 0 && t < 1 && s >= 0 && s <= 1 ? [t] : []
        }).sort((x, y) => x - y)
        const stops = [0, ...cuts, 1].map(t => [a[0] + t * d[0], a[1] + t * d[1]])
        return stops.slice(1).map((q, i) => [stops[i], q]).filter(([p, q]) => {
            return m.measure.pointDistance(p, q) > 1e-9 && inside([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], shape) == within
        })
    })

    it('cut walled polygons in stacks', async function() {
        // walled polygons stacked with a square apart from them and cut by a bar, which joins what is left of each into
        // a single layer, also where more than two of its lines meet: the square with walls, from every corner and either
        // way round, minus the bar, plus the bar, and cutting the bar, and the grid of rooms the same way minus the bar,
        // expanded by a reference both ways
        const rectangle = ([x, y], [w, h]) => {
            return edges([[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]])
        }
        const cases = [
            ['v_wall', v_wall, [[5, 5], [14, 2]], [30, 5], 0.5, ['subtract', 'add', 'cut']],
            ['grid', grid(3), [[15, 13.7], [40, 3]], [50, 15], 1, ['subtract']]
        ]
        const outlines = {}
        const configs = {}
        for (const [shape, drawn, [center, size], apart, distance, operations] of cases) {
            const bar = {what: 'rectangle', size, adjust: {shift: center}}
            const square = {what: 'rectangle', size: 10, adjust: {shift: apart}, operation: 'stack'}
            const [bar_lines, square_lines] = [rectangle(center, size), rectangle(apart, [10, 10])]
            for (const [index, corners] of every(drawn).entries()) {
                const polygon = {what: 'polygon', points: shifts(corners)}
                const lines = edges(corners)
                // the parts, and the lines left: makerjs keeps the lines of each side outside the other, but those of
                // the side it subtracts inside the other, so the walls inside the bar stay where the polygon cuts it
                const variants = {
                    subtract: [
                        [polygon, square, {...bar, operation: 'subtract'}],
                        [...clipped(lines, bar_lines, false), ...clipped(bar_lines, lines, true)]
                    ],
                    add: [
                        [polygon, square, {...bar, operation: 'add'}],
                        [...clipped(lines, bar_lines, false), ...clipped(bar_lines, lines, false)]
                    ],
                    cut: [
                        [bar, square, {...polygon, operation: 'subtract'}],
                        [...clipped(bar_lines, lines, false), ...clipped(lines, bar_lines, true)]
                    ]
                }
                for (const operation of operations) {
                    const [parts, left] = variants[operation]
                    const name = `${shape}_${index}_${operation}`
                    outlines[name] = parts
                    for (const [suffix, expand] of Object.entries({in: -distance, out: distance})) {
                        outlines[`${name}_${suffix}`] = [{name, expand}]
                        configs[`${name}_${suffix}`] = {shapes: [left, square_lines], expand}
                    }
                }
            }
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        const [checked, mismatches] = mismatched(configs, results, 0.5)
        checked.should.be.above(1000000)
        mismatches.should.deep.equal([])
    })

    it('expanded fine curves', async function() {
        // a fine curve, whose pieces are mostly shorter than 0.005, closed by lines, as drawn and with a spike out of
        // a corner, drawn there and back
        const curve = spike => ({what: 'path', segments: [
            {type: 'line', points: [{shift: [0, 0]}, {shift: [5, 0]}, ...(spike ? [{shift: [0, -2]}, {shift: [0, 2]}] : [])]},
            {type: 'bezier', accuracy: 0.01, points: [{shift: [3, 5]}, {shift: [7, 8]}, {shift: [-10, 10]}]}
        ]})
        const outlines = {curve: [curve(false)], spiked: [curve(true)]}
        for (const [name, spike] of Object.entries({curve: false, spiked: true})) {
            outlines[`${name}_inline`] = [{...curve(spike), expand: -0.5}]
            outlines[`${name}_ref`] = [{name, expand: -0.5}]
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        // the spike lies outside the curve, so each shrinks as the closed curve does by itself
        const names = ['curve_ref', 'spiked_inline', 'spiked_ref']
        const expected = segments(results.outlines.curve_inline.yaml)
        const segs = names.map(name => segments(results.outlines[name].yaml))
        const mismatches = []
        let found = 0
        for (let i = -10; i <= 120; i++) {
            for (let j = -30; j <= 240; j++) {
                const p = [i * 0.1 + 0.007, j * 0.1 + 0.013]
                const answer = inside(p, expected)
                if (answer) found++
                for (const [index, name] of names.entries()) {
                    if (inside(p, segs[index]) != answer) mismatches.push(`${name} at ${p}`)
                }
            }
        }
        found.should.be.above(10000)
        mismatches.should.deep.equal([])
    })

    it('combined retraced shapes', async function() {
        // shapes that draw a stretch there and back, as the part that draws each, the loops of its corners, and the angle
        // of that stretch: a square with a tab out of a side, a keyhole, a spike out of a corner, a spike into a square,
        // a square with a wall from corner to corner, and the jstph and trrs outlines
        const shapes = {}
        const polygons = {
            tab: [[[0, 0], [10, 0], [10, 5], [14, 5], [10, 5], [10, 10], [0, 10]], 0],
            keyhole: [[[0, 0], [6, 6], [6, 14], [14, 14], [14, 6], [6, 6], [0, 0], [20, 0], [20, 20], [0, 20]], 45],
            spike: [[[0, -4], [-5, 4], [-5, 3], [-5, 4], [-12, -1]], 90],
            notch: [[[0, 0], [10, 0], [10, 10], [5, 10], [5, 4], [5, 10], [0, 10]], 90],
            wall: [[[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [0, 10]], 45]
        }
        for (const [name, [corners, angle]] of Object.entries(polygons)) {
            shapes[name] = [{what: 'polygon', points: shifts(corners)}, [corners], angle]
        }
        for (const name of ['jstph', 'trrs']) shapes[name] = [{what: name}, built_in[name], 0]

        const outlines = {}
        const pairs = []
        for (const [shape, [part, loops, angle]] of Object.entries(shapes)) {
            outlines[shape] = [part]
            // rectangles of three sizes at nine places across the shape, off the lines through its corners,
            // as well as the two that a reference to the tab and to the keyhole lost their sides to
            const corners = loops.flat()
            const [low, high] = [Math.min, Math.max].map(f => [0, 1].map(axis => f(...corners.map(p => p[axis]))))
            const [w, h] = [high[0] - low[0], high[1] - low[1]]
            const rectangles = [[0.9, 0.2], [0.4, 0.4], [0.2, 0.8]].flatMap(([fw, fh]) => [0.15, 0.5, 0.85].flatMap(fx => {
                return [0.15, 0.5, 0.85].map(fy => [[low[0] + fx * w + 0.13, low[1] + fy * h + 0.07], [fw * w, fh * h]])
            }))
            if (shape == 'tab') rectangles.push([[0, 0], [14, 3]])
            if (shape == 'keyhole') rectangles.push([[-2, -2], [6, 6]])
            for (const [index, [center, size]] of rectangles.entries()) {
                const rectangle = {what: 'rectangle', size, adjust: {shift: center}}
                const names = []
                for (const operation of Object.keys(operations)) {
                    // drawn in place and by reference, after the rectangle or before it
                    const variants = {
                        inline: [part, {...rectangle, operation}],
                        ref: [{name: shape}, {...rectangle, operation}],
                        first: [rectangle, {...part, operation}],
                        first_ref: [rectangle, {name: shape, operation}]
                    }
                    for (const [variant, parts] of Object.entries(variants)) {
                        const name = `${shape}_${index}_${operation}_${variant}`
                        outlines[name] = parts
                        names.push([name, operation, variant.startsWith('first')])
                    }
                }
                // the outlines with small loops are checked more finely
                const step = loops.length > 1 ? 0.15 : 0.25
                pairs.push({angle, step, shape: loops.flatMap(edges), rectangle: edges(box(center, size)), names})
            }
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})

        // the drawing has the stretch, where it is left, as a single line, so each point is checked by a ray along it,
        // which no line in that direction crosses, every step in rows along it across the shape and the rectangle and 1 beyond
        // (with rows and points off the corners, where rays would run through them, and 0.03 off every line)
        const mismatches = []
        let checked = 0
        let found = 0
        for (const {angle, step, shape, rectangle, names} of pairs) {
            const [c, s] = [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)]
            // turned back by the angle of the stretch, where the rays run towards +x, and forth again
            const back = ([x, y]) => [x * c + y * s, y * c - x * s]
            const forth = ([x, y]) => [x * c - y * s, x * s + y * c]
            const segs = names.map(([name]) => segments(results.outlines[name].yaml).map(seg => seg.map(back)))
            const lines = [...shape, ...rectangle]
            const [xs, ys] = [0, 1].map(axis => lines.flat().map(p => back(p)[axis]))
            for (let j = Math.floor((Math.min(...ys) - 1) / step); j * step <= Math.max(...ys) + 1; j++) {
                const y = j * step + 0.013
                // only the segments across the row can cross a ray along it
                const across = segs.map(list => list.filter(([a, b]) => (a[1] > y) != (b[1] > y)))
                for (let i = Math.floor((Math.min(...xs) - 1) / step); i * step <= Math.max(...xs) + 1; i++) {
                    const q = [i * step + 0.007, y]
                    const p = forth(q)
                    if (distance_to(p, lines) < 0.03) continue
                    const [in_shape, in_rectangle] = [inside(p, shape), inside(p, rectangle)]
                    for (const [index, [name, operation, first]] of names.entries()) {
                        const answer = first ? operations[operation](in_rectangle, in_shape) : operations[operation](in_shape, in_rectangle)
                        checked++
                        if (answer) found++
                        if (inside(q, across[index]) != answer) mismatches.push(`${name} at ${p}`)
                    }
                }
            }
        }
        checked.should.be.above(1000000)
        found.should.be.above(100000)
        mismatches.should.deep.equal([])
    })

    // a square with a wall across its middle, from the key at its corner
    const walled = [[0, 0], [10, 0], [10, 5], [0, 5], [10, 5], [10, 10], [0, 10]]

    it('bound retraced shapes', async function() {
        // the walled square and the built-in outlines have a side along the binding, where the stretch they draw
        // there and back ends or runs (as the part, its loops, and those stretches), flat, turned or mirrored
        const shapes = {
            walled: [{what: 'polygon', points: shifts(walled)}, [walled], [[[0, 5], [10, 5]]]],
            jstph: [{what: 'jstph'}, built_in.jstph, [[[-2.25, 1.35], [2.25, 1.35]]]],
            oled: [{what: 'oled'}, built_in.oled, [-11.99, 0.01].map(y => [[-33.55, y], [-2.55, y]])],
            // (the binding covers this one, which leaves a clean outline)
            trrs: [{what: 'trrs'}, built_in.trrs, []]
        }
        const outlines = Object.fromEntries(Object.entries(shapes).map(([name, [part]]) => [name, [{...part, where: true, bound: true}]]))
        const wrong = []
        let checked = 0
        for (const bind of [5, [10, 10, 0, 0], [0, 5, 0, 5], [0, 0, 7, 7]]) {
            for (const [columns, rows] of [[1, 1], [2, 1], [1, 2], [2, 2]]) {
                for (const [rotate, mirrored] of [[0, false], [20, false], ...(columns == 1 ? [[20, true]] : [])]) {
                    const zone = {
                        anchor: {rotate},
                        columns: Object.fromEntries([...Array(columns).keys()].map(i => [`c${i + 1}`, {}])),
                        rows: Object.fromEntries([...Array(rows).keys()].map(i => [`r${i + 1}`, {}])),
                        key: {bind}
                    }
                    const mirror = mirrored ? {mirror: {ref: 'matrix_c1_r1', distance: 60}} : {}
                    const results = await ergogen.process({points: {zones: {matrix: zone}, ...mirror}, outlines}, {debug: true})
                    const points = Object.values(results.points)
                    points.length.should.equal(columns * rows * (mirrored ? 2 : 1))
                    for (const [name, [, loops, stretches]] of Object.entries(shapes)) {
                        const parts = points.flatMap(point => covered(loops, point))
                        const doubled = points.flatMap(({x, y, r, meta}) => stretches.map(ends => ends.map(([px, py]) => {
                            return m.point.add([x, y], m.point.rotate([meta.mirrored ? -px : px, py], r))
                        })))
                        const region = p => parts.some(({lines, low, high}) => {
                            return low[0] <= p[0] && p[0] <= high[0] && low[1] <= p[1] && p[1] <= high[1] && inside(p, lines)
                        })
                        const places = misdrawn(results.outlines[name].yaml, parts.flatMap(({lines}) => lines), region, doubled)
                        if (places.length) wrong.push(`${name} ${bind} ${columns}x${rows} ${rotate} ${mirrored} at ${places[0]}`)
                        checked++
                    }
                }
            }
        }
        checked.should.equal(160)
        wrong.should.deep.equal([])
    })

    it('combined flush shapes', async function() {
        // shapes that draw a stretch there and back, with rectangles that have a side along one of theirs:
        // the walled square, also with a square stacked next to it, a square with a spike that starts at its top side
        // and runs out of the bottom one, and the jstph and trrs outlines
        const spiked = [[0, 0], [10, 0], [10, 10], [5, 10], [5, -3], [5, 10], [0, 10]]
        const polygon = corners => ({what: 'polygon', points: shifts(corners)})
        const neighbor = box([15, 8], [10, 10])
        // each as its parts, the loops of each of them, and the stretches
        const shapes = {
            walled: [[polygon(walled)], [[walled]], [[[0, 5], [10, 5]]]],
            stacked: [
                [polygon(walled), {...polygon(neighbor), operation: 'stack'}], [[walled], [neighbor]],
                [[[0, 5], [10, 5]], [[10, 3], [10, 10]]]
            ],
            spiked: [[polygon(spiked)], [[spiked]], [[[5, -3], [5, 10]]]],
            jstph: [[{what: 'jstph'}], [built_in.jstph], [[[-2.25, 1.35], [2.25, 1.35]]]],
            trrs: [[{what: 'trrs'}], [built_in.trrs], [[[-5.1, 0], [0.5, 0]]]]
        }
        const outlines = {}
        const checks = []
        for (const [shape, [parts, layers, stretches]] of Object.entries(shapes)) {
            outlines[shape] = parts
            // on either side of each side of the shape, across all of it, part of it, or up to its other sides
            const corners = layers.flat().filter(loop => loop.length < 72).flat()
            const [xs, ys] = [0, 1].map(axis => [...new Set(corners.map(p => p[axis]))].sort((a, b) => a - b))
            const spans = list => [[list[0] - 2, list.at(-1) + 2], [list[0], list.at(-1)], [list[0] + 1.3, list.at(-1) - 2.6]]
            const across = (list, other) => list.flatMap(at => [-20, 20].flatMap(size => {
                return spans(other).map(([from, to]) => [[at + size / 2, (from + to) / 2], [Math.abs(size), to - from]])
            }))
            const rectangles = [...across(xs, ys), ...across(ys, xs).map(([center, size]) => [[...center].reverse(), [...size].reverse()])]
            // the walled square as half of a plate
            if (shape == 'walled') rectangles.push([[10, 5], [20, 10]])
            for (const [index, [center, size]] of rectangles.entries()) {
                const rectangle = {what: 'rectangle', size, adjust: {shift: center}}
                const lines = [...layers.map(loops => loops.flatMap(edges)), edges(box(center, size))]
                const in_shape = p => lines.slice(0, -1).some(layer => inside(p, layer))
                const in_rectangle = p => inside(p, lines.at(-1))
                for (const [operation, answer] of Object.entries(operations)) {
                    const after = p => answer(in_shape(p), in_rectangle(p))
                    const before = p => answer(in_rectangle(p), in_shape(p))
                    const variants = {
                        ref: [[{name: shape}, {...rectangle, operation}], after],
                        first_ref: [[rectangle, {name: shape, operation}], before]
                    }
                    if (parts[0].what == 'polygon' && parts.length == 1) {
                        variants.inline = [[...parts, {...rectangle, operation}], after]
                        variants.first = [[rectangle, {...parts[0], operation}], before]
                    }
                    for (const [variant, [list, region]] of Object.entries(variants)) {
                        const name = `${shape}_${index}_${operation}_${variant}`
                        outlines[name] = list
                        checks.push([name, lines.flat(), region, stretches])
                    }
                }
            }
        }
        // a circle across a side of the walled square, which has no ends to cut its lines at
        const [square, circle] = [edges(walled), edges(round([10, 7.5], 2))]
        outlines.circle = [{what: 'circle', radius: 2, adjust: {shift: [10, 7.5]}}, polygon(walled)]
        checks.push(['circle', [...square, ...circle], p => inside(p, square) || inside(p, circle), shapes.walled[2]])
        // a rectangle 0.002 away from a side of the walled square doesn't run along it, so both keep their own lines
        const near = {what: 'rectangle', size: [6, 14], adjust: {shift: [13.002, 5]}}
        for (const operation of ['add', 'intersect']) outlines[`near_${operation}`] = [{name: 'walled'}, {...near, operation}]
        // one inside the walled square, along the side it shares with the square stacked next to it, only shortens the wall
        outlines.shared = [{name: 'stacked'}, {what: 'rectangle', size: [4, 5], adjust: {shift: [8, 4.5]}}]
        const shortened = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 5], [6, 5], [0, 5]]
        const expanded = {}
        for (const [name, expand] of Object.entries({shared_in: -1, shared_out: 1})) {
            outlines[name] = [{name: 'shared', expand}]
            expanded[name] = {shapes: [edges(shortened), edges(neighbor)], expand}
        }
        const results = await ergogen.process({'points.zones.matrix': {}, outlines}, {debug: true})
        m.model.findChains(results.outlines.near_add.yaml).filter(chain => chain.endless).length.should.equal(2)
        segments(results.outlines.near_intersect.yaml).should.deep.equal([])
        const wrong = []
        for (const [name, lines, region, stretches] of checks) {
            const places = misdrawn(results.outlines[name].yaml, lines, region, stretches)
            if (places.length) wrong.push(`${name} at ${places[0]}`)
        }
        checks.length.should.be.above(1000)
        wrong.should.deep.equal([])
        mismatched(expanded, results, 0.25)[1].should.deep.equal([])
    })

    it('expanded walled squares on keys', async function() {
        // a square with a wall from corner to corner on each key of two zones, one of them turned and splayed,
        // added in place and by reference, expanded by -1 and 1, which gives two triangles or a single contour for each
        const wall = [[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [0, 10]]
        const points = {zones: {
            matrix: {columns: {a: {}, b: {}, c: {}}, rows: {bottom: {}, home: {}, top: {}}},
            thumb: {anchor: {shift: [70, -30], rotate: 37}, columns: {a: {}, b: {key: {splay: -20}}, c: {}}}
        }}
        const square = {what: 'polygon', points: shifts(wall), where: true}
        const outlines = {walls: [square]}
        for (const expand of [-1, 1]) {
            outlines[`walls_inline_${expand}`] = [{...square, expand}]
            outlines[`walls_ref_${expand}`] = [{name: 'walls', expand}]
        }
        const results = await ergogen.process({points, outlines}, {debug: true})

        // each square as its key places it
        const squares = Object.values(results.points).map(({x, y, r}) => {
            const [c, s] = [Math.cos(r * Math.PI / 180), Math.sin(r * Math.PI / 180)]
            return edges(wall.map(([px, py]) => [x + px * c - py * s, y + px * s + py * c]))
        })
        squares.length.should.equal(12)
        const configs = {}
        for (const name of Object.keys(outlines).filter(name => name != 'walls')) {
            configs[name] = {shapes: squares, expand: name.endsWith('-1') ? -1 : 1}
        }
        const [checked, mismatches] = mismatched(configs, results, 0.25)
        checked.should.be.above(400000)
        mismatches.should.deep.equal([])
        const contours = name => m.model.findChains(results.outlines[name].yaml).filter(chain => chain.endless).length
        Object.keys(configs).map(contours).should.deep.equal([24, 24, 12, 12])
    })

    it('bound shapes off their keys', async function() {
        // squares drawn from each corner of their key, which leave the binding no width or height on the sides they end
        // at the key on, as well as squares around their key, on 1 to 4 columns by 1 to 3 rows, mirrored or not,
        // and a path shaped like a D that starts at its key, all bound with the binds autobind gives them
        const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]]
        // (also running past the middle of the key on the other sides, by an overhang)
        const square = (size, [sx, sy], overhang=0) => [
            [-sx * overhang, -sy * overhang], [sx * size, -sy * overhang], [sx * size, sy * size], [-sx * overhang, sy * size]
        ]
        const d_path = {what: 'path', where: true, bound: true, segments: [
            {type: 'line', points: [{shift: [0, 0]}, {shift: [19.5, 0]}]},
            {type: 'arc', points: [{shift: [7.5, 7.5]}, {shift: [-7.5, 7.5]}]},
            {type: 'line', points: [{shift: [-19.5, 0]}]}
        ]}
        // the D as its corners, with the arc split every degree
        const d_shape = [[0, 0], [19.5, 0], ...[...Array(179).keys()].map(i => {
            const angle = (i - 89) * Math.PI / 180
            return [19.5 + 7.5 * Math.cos(angle), 7.5 + 7.5 * Math.sin(angle)]
        }), [19.5, 15], [0, 15]]
        const zone = (columns, rows, key={}) => ({
            columns: Object.fromEntries([...Array(columns).keys()].map(i => [`c${i + 1}`, {}])),
            rows: Object.fromEntries([...Array(rows).keys()].map(i => [`r${i + 1}`, {}])),
            key
        })
        // mirrored with the last columns of the two halves 8 apart
        const mirror = columns => ({ref: 'matrix_c1_r1', distance: 38 * (columns - 1) + 8})
        const bound = loop => ({what: 'polygon', points: shifts(loop), where: true, bound: true})
        // each set of points, with its outlines as the part that draws each and the corners of that shape on its key
        const setups = []
        for (let columns = 1; columns <= 4; columns++) {
            for (let rows = 1; rows <= 3; rows++) {
                for (const mirrored of [false, true]) {
                    const around = square(10, [1, 1]).map(([x, y]) => [x - 5, y - 5])
                    const shapes = {d: [d_path, d_shape], around: [bound(around), around]}
                    for (const size of [10, 14]) {
                        for (const [index, corner] of corners.entries()) {
                            shapes[`corner_${index}_${size}`] = [bound(square(size, corner)), square(size, corner)]
                        }
                    }
                    const points = {zones: {matrix: zone(columns, rows)}, ...(mirrored ? {mirror: mirror(columns)} : {})}
                    setups.push([`grid_${columns}_${rows}_${mirrored}`, points, shapes])
                }
            }
        }
        // a bind on one side only, of a little less than 0.005, exactly that, a little more, and 0.01,
        // which leaves the squares that end at the key on that side a binding only as wide as the bind,
        // and squares that run past the middle of their key by a little less or more than 0.005,
        // which leaves them a binding only that wide on the sides without a bind
        const squares = overhang => Object.fromEntries(corners.map((corner, index) => {
            return [`corner_${index}`, [bound(square(10, corner, overhang)), square(10, corner, overhang)]]
        }))
        for (const bind of [0.004999, 0.005, 0.005001, 0.01]) {
            const sides = {top: [bind, 0, 0, 0], right: [0, bind, 0, 0], bottom: [0, 0, bind, 0], left: [0, 0, 0, bind]}
            for (const [side, list] of Object.entries(sides)) {
                setups.push([`narrow_${side}_${bind}`, {zones: {matrix: zone(2, 2, {bind: list})}, mirror: mirror(2)}, squares(0)])
            }
        }
        for (const overhang of [0.001, 0.004999, 0.005001, 0.01]) {
            for (const [columns, rows] of [[1, 2], [2, 1], [2, 2]]) {
                setups.push([`overhang_${columns}_${rows}_${overhang}`, {zones: {matrix: zone(columns, rows)}, mirror: mirror(columns)}, squares(overhang)])
            }
        }

        const mismatches = []
        const open = []
        const off = []
        let checked = 0
        for (const [setup, points, shapes] of setups) {
            const outlines = Object.fromEntries(Object.entries(shapes).map(([name, [part]]) => [name, [part]]))
            const results = await ergogen.process({points, outlines}, {debug: true})
            for (const [name, [, loop]] of Object.entries(shapes)) {
                const model = results.outlines[name].yaml
                if (!m.model.findChains(model).every(chain => chain.endless)) open.push(`${setup} ${name}`)
                const parts = Object.values(results.points).flatMap(point => covered([loop], point))
                const [low, high] = [Math.min, Math.max].map(f => [0, 1].map(axis => f(...parts.map(part => f(part.low[axis], part.high[axis])))))
                // the drawing reaches as far as what the shapes cover, give or take a binding no wider than 0.005
                // (and what rounding adds to that)
                const extents = m.measure.modelExtents(model)
                if ([...extents.low, ...extents.high].some((v, i) => Math.abs(v - [...low, ...high][i]) > 0.005 + 1e-9)) off.push(`${setup} ${name}`)
                const segs = segments(model)
                // every 1 across and 2 beyond, off the whole and half coordinates of every corner, and 0.03 off every line
                for (let j = Math.floor(low[1] - 2); j <= high[1] + 2; j++) {
                    const y = j + 0.013
                    const across = segs.filter(([a, b]) => (a[1] > y) != (b[1] > y))
                    const row = parts.filter(part => part.low[1] - 0.03 <= y && y <= part.high[1] + 0.03)
                    for (let i = Math.floor(low[0] - 2); i <= high[0] + 2; i++) {
                        const p = [i + 0.007, y]
                        const near = row.filter(part => part.low[0] - 0.03 <= p[0] && p[0] <= part.high[0] + 0.03)
                        if (near.some(part => distance_to(p, part.lines) < 0.03)) continue
                        checked++
                        if (inside(p, across) != near.some(part => inside(p, part.lines))) mismatches.push(`${setup} ${name} at ${p}`)
                    }
                }
            }
        }
        checked.should.be.above(500000)
        open.should.deep.equal([])
        off.should.deep.equal([])
        mismatches.should.deep.equal([])
    })

    it('svg', async function() {
        const result_svg = await ergogen.process(medium, {svg: true})
        result_svg.should.have.nested.property('outlines.export.svg')
        const result_no_svg = await ergogen.process(medium, {svg: false})
        result_no_svg.should.not.have.nested.property('outlines.export.svg')
    })
})