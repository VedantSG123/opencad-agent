import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

RUNNER_DIRECTORY = Path(__file__).resolve().parents[2] / 'python'
DRIVER = """
import json
import sys
sys.path.insert(0, sys.argv[1])
from script_runner import execute, read_request
payload = execute(read_request(), lambda shown: {"ok": True, "objects": [entry["object"] for entry in shown]})
print(json.dumps(payload))
"""


class ScriptRunnerTests(unittest.TestCase):
    def test_rejects_malformed_request_fields(self):
        self.write('main.py', 'show(1)\n')
        for fields in (
            {'script': 123},
            {'cwd': None},
            {'sysPath': 'not a list'},
            {'sysPath': [123]},
            {'overridesPath': 123},
            {'geometrySummary': 'true'},
            {'format': 'step'},
            {'output': 'model.step'},
        ):
            with self.subTest(fields=fields):
                result = subprocess.run(
                    [sys.executable, '-c', DRIVER, str(RUNNER_DIRECTORY)],
                    input=json.dumps({**self.request(), **fields}),
                    capture_output=True,
                    text=True,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, '')
                self.assertIn('ValueError', result.stderr)

    def run_entry(self, entry, request):
        return subprocess.run(
            [sys.executable, str(RUNNER_DIRECTORY / entry)],
            input=json.dumps(request),
            env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'},
            capture_output=True,
            text=True,
            check=True,
        )

    def request(self, main='main.py', overrides_path=None):
        return {
            'script': str(self.project / main),
            'cwd': str(self.project),
            'sysPath': [str(self.project)],
            'overridesPath': overrides_path,
        }

    def test_exporter_rejects_an_unsupported_format_with_a_complete_payload(
        self,
    ):
        result = self.run_entry(
            'exporter.py',
            {**self.request(), 'format': 'unsupported', 'output': 'model.out'},
        )
        self.assertEqual(
            json.loads(result.stdout),
            {
                'ok': False,
                'error': 'Unsupported export format: unsupported',
                'logs': '',
                'duration': 0,
            },
        )

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_runner_builds_the_requested_script_from_another_directory(self):
        self.write('main.py', 'from build123d import Box\nshow(Box(1, 2, 3))\n')
        payload = json.loads(self.run_entry('runner.py', self.request()).stdout)
        self.assertTrue(payload['ok'], payload.get('error'))
        self.assertEqual(len(payload['instances']), 1)
        self.assertEqual(payload['instances'][0]['triangles']['shape'], [36])

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_runner_reports_sources_in_pick_order_from_the_built_snapshot(self):
        self.write(
            'main.py',
            'from parts.plate import make_plate\nshow(make_plate())\n',
        )
        helper = self.write(
            'parts/plate.py', 'raise RuntimeError("saved code")\n'
        )
        manifest = Path(self.temporary.name) / 'overrides.json'
        manifest.write_text(
            json.dumps(
                {
                    str(helper): (
                        'from build123d import Axis, Box, Cylinder, fillet\n'
                        'def make_plate():\n'
                        '    plate = Box(40, 30, 8)\n'
                        '    drill = Cylinder(3, 20)\n'
                        '    bored = plate - drill\n'
                        '    corner = min(bored.edges().filter_by(Axis.Z),'
                        ' key=lambda e: (e.center().X, e.center().Y))\n'
                        '    return fillet(corner, 1)\n'
                    )
                }
            ),
            encoding='utf-8',
        )
        result = self.run_entry(
            'runner.py', self.request(overrides_path=str(manifest))
        )
        payload = json.loads(result.stdout)
        self.assertTrue(payload['ok'], payload.get('error'))
        node = payload['shapes']['parts'][0]
        source = node['provenance']
        facts = payload['instances'][node['shape']['ref']]['facts']

        def unsaved(line, text):
            return {
                'file': 'parts/plate.py',
                'line': line,
                'function': 'make_plate',
                'text': text,
            }

        plate = unsaved(3, 'plate = Box(40, 30, 8)')
        drill = unsaved(4, 'drill = Cylinder(3, 20)')
        bored = unsaved(5, 'bored = plate - drill')
        rounded = unsaved(7, 'return fillet(corner, 1)')
        self.assertEqual(source['part'], rounded)
        for kind in ('faces', 'edges'):
            self.assertEqual(len(source[kind]), len(facts[kind]))
            self.assertIn({'madeBy': plate}, source[kind])
            for entity, location in zip(facts[kind], source[kind]):
                radius = next(
                    (
                        fact['value']
                        for fact in entity['facts']
                        if fact['name'] == 'radius'
                    ),
                    None,
                )
                if radius == 3 and kind == 'faces':
                    self.assertEqual(
                        location, {'madeBy': drill, 'changedBy': bored}
                    )
                if radius == 3 and kind == 'edges':
                    self.assertEqual(location, {'madeBy': bored})
                if radius == 1 and kind == 'faces':
                    self.assertEqual(location, {'madeBy': rounded})
                if radius == 1 and kind == 'edges':
                    self.assertEqual(
                        location, {'madeBy': {**rounded, 'inferred': True}}
                    )
        self.assertEqual(
            sum(
                location['madeBy'].get('inferred', False)
                for location in source['edges']
            ),
            4,
        )

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_runner_keeps_sources_separate_for_identical_meshes(self):
        self.write(
            'main.py',
            'from build123d import Box, Solid\n'
            'from OCP.BRepPrimAPI import BRepPrimAPI_MakeSphere\n'
            'first = Box(1, 2, 3)\n'
            'second = Box(1, 2, 3)\n'
            'show(first, second, Solid(BRepPrimAPI_MakeSphere(4).Shape()))\n',
        )
        payload = json.loads(self.run_entry('runner.py', self.request()).stdout)
        self.assertTrue(payload['ok'], payload.get('error'))
        first, second, sphere = payload['shapes']['parts']
        for node, line, name in ((first, 3, 'first'), (second, 4, 'second')):
            source = node['provenance']
            expected = {
                'file': 'main.py',
                'line': line,
                'text': f'{name} = Box(1, 2, 3)',
            }
            self.assertEqual(source['part'], expected)
            self.assertEqual(source['faces'], [{'madeBy': expected}] * 6)
            self.assertEqual(source['edges'], [{'madeBy': expected}] * 12)
        self.assertNotIn('provenance', sphere)
        self.assertTrue(payload['instances'][sphere['shape']['ref']]['facts'])

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_source_locations_name_the_function_and_a_bounded_line(self):
        statement = 'return Box(1, 2, 3)  # ' + 'x' * 300
        self.write(
            'main.py',
            'from build123d import Box\n'
            'class Bracket:\n'
            '    def body(self):\n'
            '        def plate():\n'
            f'            {statement}\n'
            '        return plate()\n'
            'show(Bracket().body())\n',
        )
        payload = json.loads(self.run_entry('runner.py', self.request()).stdout)
        self.assertTrue(payload['ok'], payload.get('error'))
        [node] = payload['shapes']['parts']
        self.assertEqual(
            node['provenance']['faces'][0]['madeBy'],
            {
                'file': 'main.py',
                'line': 5,
                'function': 'Bracket.body.plate',
                'text': statement[:200],
            },
        )

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_runner_keeps_sources_of_placed_shapes(self):
        self.write(
            'main.py',
            'from build123d import Box, BuildPart, Cylinder, Locations, Pos\n'
            'moved = Pos(20, 0, 0) * Box(10, 10, 10)\n'
            'with BuildPart() as placed:\n'
            '    with Locations((0, 40, 0)):\n'
            '        Box(10, 10, 10)\n'
            'plate = Pos(0, -40, 0) * Box(10, 10, 10)\n'
            'bored = plate - Pos(0, -40, 0) * Cylinder(2, 20)\n'
            'show(moved, placed.part, bored)\n',
        )
        payload = json.loads(self.run_entry('runner.py', self.request()).stdout)
        self.assertTrue(payload['ok'], payload.get('error'))

        def lines(node, kind):
            return Counter(
                source and source['madeBy']['line']
                for source in node.get('provenance', {}).get(kind, [])
            )

        moved, placed, bored = payload['shapes']['parts']
        self.assertEqual(lines(moved, 'faces'), {2: 6}, 'Pos * Box faces')
        self.assertEqual(lines(moved, 'edges'), {2: 12}, 'Pos * Box edges')
        self.assertEqual(lines(placed, 'faces'), {5: 6}, 'Locations faces')
        self.assertEqual(lines(placed, 'edges'), {5: 12}, 'Locations edges')
        self.assertEqual(
            lines(bored, 'faces'), {6: 6, 7: 1}, 'placed box and cylinder'
        )
        self.assertEqual(lines(bored, 'edges'), {6: 12, 7: 3})

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_runner_traces_each_modelling_style(self):
        self.write(
            'main.py',
            'from build123d import *\n'
            'base = Box(10, 10, 10)\n'
            'fused = base + Cylinder(2, 20)\n'
            'plate = Box(10, 10, 10)\n'
            'rounded = plate.fillet(1, plate.edges().group_by(Axis.Z)[-1])\n'
            'chamfered = chamfer(plate.edges().group_by(Axis.Z)[-1], 1)\n'
            'extruded = extrude(Rectangle(10, 10), 5)\n'
            'with BuildPart() as built:\n'
            '    Box(10, 10, 10)\n'
            '    Hole(2)\n'
            '    fillet(built.edges().group_by(Axis.Z)[-1]'
            '.filter_by(GeomType.LINE), 1)\n'
            'ball = Sphere(4)\n'
            'show(fused, rounded, chamfered, extruded, built.part, ball)\n',
        )
        payload = json.loads(self.run_entry('runner.py', self.request()).stdout)
        self.assertTrue(payload['ok'], payload.get('error'))

        def faces(node):
            facts = payload['instances'][node['shape']['ref']]['facts']
            sources = node.get('provenance', {}).get('faces', [])
            return Counter(
                (
                    fact['type'],
                    source and source['madeBy']['line'],
                    source and source.get('changedBy', {}).get('line'),
                )
                for fact, source in zip(facts['faces'], sources, strict=True)
            )

        fused, rounded, chamfered, extruded, built, ball = payload['shapes'][
            'parts'
        ]
        expected = {
            'box + cylinder': (
                fused,
                {
                    ('PLANE', 2, None): 4,
                    ('PLANE', 2, 3): 2,
                    ('PLANE', 3, None): 2,
                    ('CYLINDER', 3, None): 2,
                },
            ),
            'fillet method': (
                rounded,
                {
                    ('PLANE', 4, None): 1,
                    ('PLANE', 4, 5): 5,
                    ('CYLINDER', 5, None): 4,
                },
            ),
            'chamfer function': (
                chamfered,
                {
                    ('PLANE', 4, None): 1,
                    ('PLANE', 4, 6): 5,
                    ('PLANE', 6, None): 4,
                },
            ),
            'extruded sketch': (extruded, {('PLANE', 7, None): 6}),
            'builder': (
                built,
                {
                    ('PLANE', 9, 10): 1,
                    ('PLANE', 9, 11): 5,
                    ('CYLINDER', 10, None): 1,
                    ('CYLINDER', 11, None): 4,
                },
            ),
            'sphere with degenerate pole edges': (
                ball,
                {('SPHERE', 12, None): 1},
            ),
        }
        for name, (node, counts) in expected.items():
            with self.subTest(name):
                self.assertEqual(faces(node), counts)
                self.assertNotIn(None, node['provenance']['edges'])

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_a_tracing_failure_drops_sources_but_keeps_the_build(self):
        self.write(
            'main.py',
            'from build123d import Box, Cylinder\n'
            'from build123d.topology.history import ShapeHistory\n'
            'def broken(cls, shape):\n'
            '    raise RuntimeError("history unavailable")\n'
            'ShapeHistory.of = classmethod(broken)\n'
            'plate = Box(10, 10, 10)\n'
            'print("built")\n'
            'show(plate - Cylinder(2, 20))\n',
        )
        result = self.run_entry('runner.py', self.request())
        payload = json.loads(result.stdout)
        self.assertTrue(payload['ok'], payload.get('error'))
        self.assertEqual(payload['logs'], 'built\n', 'script logs stay clean')
        [node] = payload['shapes']['parts']
        self.assertNotIn('provenance', node, 'no partial sources')
        self.assertEqual(
            len(payload['instances'][node['shape']['ref']]['facts']['faces']),
            7,
        )
        self.assertEqual(result.stderr.count('Source tracing stopped'), 1)
        self.assertIn('RuntimeError: history unavailable', result.stderr)

    @unittest.skipUnless(
        importlib.util.find_spec('build123d'), 'needs the build123d environment'
    )
    def test_runner_waiting_for_a_request_exits_when_its_parent_closes_stdin(
        self,
    ):
        result = subprocess.run(
            [sys.executable, str(RUNNER_DIRECTORY / 'runner.py')],
            input='',
            env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'},
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, '')

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.project = Path(self.temporary.name) / 'project'
        self.project.mkdir()

    def write(self, relative, content):
        path = self.project / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
        return path

    def run_script(self, main='main.py', overrides=None):
        manifest = Path(self.temporary.name) / 'overrides.json'
        manifest.write_text(
            json.dumps(
                {
                    str(self.project / path): source
                    for path, source in (overrides or {}).items()
                }
            ),
            encoding='utf-8',
        )
        result = subprocess.run(
            [sys.executable, '-c', DRIVER, str(RUNNER_DIRECTORY)],
            input=json.dumps(self.request(main, str(manifest))),
            cwd=self.temporary.name,
            env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'},
            text=True,
            capture_output=True,
            check=True,
        )
        return json.loads(result.stdout)

    def assert_objects(self, payload, objects):
        self.assertTrue(payload['ok'], payload.get('error'))
        self.assertEqual(payload['objects'], objects)

    def test_unsaved_package_module_keeps_saved_initializer_and_sibling(self):
        self.write('pkg/__init__.py', 'from .constants import offset\n')
        self.write('pkg/constants.py', 'offset = 3\n')
        module = self.write('pkg/part.py', 'value = 1\n')
        self.write(
            'main.py',
            'from pkg import offset\nfrom pkg.part import value\nshow(offset + value)\n',
        )
        self.assert_objects(
            self.run_script(overrides={'pkg/part.py': 'value = 7\n'}), [10]
        )
        self.assertEqual(module.read_text(), 'value = 1\n')

    def test_unsaved_initializer_keeps_saved_siblings_and_relative_imports(
        self,
    ):
        self.write('pkg/__init__.py', 'offset = 1\n')
        self.write('pkg/part.py', 'value = 4\n')
        self.write('main.py', 'from pkg import value\nshow(value)\n')
        self.assert_objects(
            self.run_script(
                overrides={'pkg/__init__.py': 'from .part import value\n'}
            ),
            [4],
        )

    def test_new_unsaved_module_in_saved_package(self):
        self.write('pkg/__init__.py', '')
        self.write('main.py', 'from pkg.part import value\nshow(value)\n')
        self.assert_objects(
            self.run_script(overrides={'pkg/part.py': 'value = 11\n'}), [11]
        )
        self.assertFalse((self.project / 'pkg/part.py').exists())

    def test_new_unsaved_package_and_namespace_package(self):
        self.write(
            'main.py',
            'from regular.part import a\nfrom namespace.part import b\nshow(a + b)\n',
        )
        self.assert_objects(
            self.run_script(
                overrides={
                    'regular/__init__.py': '',
                    'regular/part.py': 'a = 5\n',
                    'namespace/part.py': 'b = 8\n',
                }
            ),
            [13],
        )

    def test_nested_main_and_modules_keep_original_file_and_asset_paths(self):
        self.write('main.py', "show('unused')\n")
        self.write('nested/main.py', "show('saved')\n")
        self.write('nested/part.py', "value = 'saved'\n")
        self.write('nested/beside.txt', 'beside')
        self.write('root.txt', 'root')
        self.assert_objects(
            self.run_script(
                main='nested/main.py',
                overrides={
                    'nested/main.py': "from pathlib import Path\nimport part\nshow(Path(__file__).name, Path(__file__).with_name('beside.txt').read_text(), Path('root.txt').read_text(), part.value)\n",
                    'nested/part.py': "from pathlib import Path\nvalue = Path(__file__).with_name('beside.txt').read_text()\n",
                },
            ),
            ['main.py', 'beside', 'root', 'beside'],
        )

    def test_new_unsaved_main_runs_at_original_path(self):
        self.assert_objects(
            self.run_script(overrides={'main.py': 'show(__file__)\n'}),
            [str(self.project / 'main.py')],
        )
        self.assertFalse((self.project / 'main.py').exists())

    def test_nested_script_sibling_precedes_project_root_override(self):
        self.write('nested/main.py', 'from part import value\nshow(value)\n')
        self.write('nested/part.py', "value = 'sibling'\n")
        self.write('part.py', "value = 'root'\n")
        self.assert_objects(
            self.run_script(
                main='nested/main.py',
                overrides={
                    'part.py': "value = 'unsaved root'\n",
                },
            ),
            ['sibling'],
        )

    def test_unsaved_traceback_names_original_file_and_source(self):
        self.write('main.py', "show('saved')\n")
        result = self.run_script(
            overrides={'main.py': "raise ValueError('unsaved failure')\n"}
        )
        self.assertFalse(result['ok'])
        self.assertIn(str(self.project / 'main.py'), result['error'])
        self.assertIn("raise ValueError('unsaved failure')", result['error'])

    def test_runtime_and_syntax_errors_identify_the_original_main_file(self):
        for source, line in [
            ("print('before')\nraise ValueError('bad')\n", 2),
            ('def broken(:\n    pass\n', 1),
        ]:
            with self.subTest(source=source):
                result = self.run_script(overrides={'main.py': source})
                self.assertFalse(result['ok'])
                self.assertEqual(
                    result['location']['file'], str(self.project / 'main.py')
                )
                self.assertEqual(result['location']['line'], line)

    def test_imported_exception_does_not_claim_a_main_file_location(self):
        self.write('main.py', 'import sibling\n')
        self.write('sibling.py', "raise ValueError('from sibling')\n")
        result = self.run_script()
        self.assertFalse(result['ok'])
        self.assertNotIn('location', result)
        self.assertIn(str(self.project / 'sibling.py'), result['error'])

    def test_saved_modules_do_not_reuse_stale_bytecode(self):
        self.write('main.py', 'import part\nshow(part.value)\n')
        module = self.write('part.py', 'value = 1\n')
        subprocess.run(
            [sys.executable, '-m', 'py_compile', str(module)], check=True
        )
        stamp = module.stat().st_mtime
        module.write_text('value = 2\n', encoding='utf-8')
        os.utime(module, (stamp, stamp))
        self.assert_objects(self.run_script(), [2])


if __name__ == '__main__':
    unittest.main()
