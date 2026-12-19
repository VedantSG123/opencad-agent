from __future__ import annotations

import linecache
import sys
import traceback
from collections.abc import Callable, Iterator, Sequence
from contextlib import ExitStack, contextmanager
from functools import wraps
from pathlib import Path
from types import FrameType
from typing import ParamSpec, TypeVar
from unittest.mock import patch

from build123d.topology import Shape, Solid
from build123d.topology.history import ShapeHistory
from build123d.topology.three_d import Mixin3D
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_ShapeEnum
from OCP.TopExp import TopExp
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Shape
from ocp_tessellate.cad_objects import OcpGroup, OcpObject
from ocp_tessellate.ocp_utils import TopTools_IndexedMapOfShape
from ocp_tessellate.types import Instance

from pipeline_types import (
    EntityFacts,
    EntitySource,
    InstanceFacts,
    PartProvenance,
    SourceLocation,
)

SOURCE_TEXT_LIMIT = 200

_P = ParamSpec('_P')
_R = TypeVar('_R')

_METHODS = (
    (Shape, '_bool_op'),
    (Shape, 'clean'),
    (Mixin3D, 'fillet'),
    (Mixin3D, 'chamfer'),
    (Mixin3D, 'hollow'),
    (Mixin3D, 'offset_3d'),
    (Solid, 'draft'),
)
_SOLID_MAKERS = (
    'make_box',
    'make_cylinder',
    'make_cone',
    'make_sphere',
    'make_torus',
    'make_wedge',
    'extrude',
    'extrude_taper',
    'extrude_until',
    'extrude_linear_with_rotation',
    'revolve',
    'sweep',
    'sweep_multi',
    'make_loft',
    'thicken',
)


def _unplaced(shape: TopoDS_Shape) -> TopoDS_Shape:
    # The shape map compares locations, and placing a shape changes only its location.
    return shape.Located(TopLoc_Location())


def _sub_shapes(
    shape: TopoDS_Shape, kind: TopAbs_ShapeEnum
) -> list[TopoDS_Shape]:
    indexed = TopTools_IndexedMapOfShape()
    TopExp.MapShapes_s(shape, kind, indexed)
    return [
        indexed.FindKey(ordinal) for ordinal in range(1, indexed.Extent() + 1)
    ]


def _entity_source(
    made_by: SourceLocation, changed_by: SourceLocation
) -> EntitySource:
    same_file = made_by['file'] == changed_by['file']
    if same_file and made_by['line'] == changed_by['line']:
        return {'madeBy': made_by}
    return {'madeBy': made_by, 'changedBy': changed_by}


class Provenance:
    def __init__(self, project: Path) -> None:
        self._project = project.resolve()
        self._project_files: dict[str, str | None] = {}
        self._shape_index = TopTools_IndexedMapOfShape()
        self._sources: dict[int, EntitySource] = {}
        self._failed = False
        self._depth = 0

    def _fail(self) -> None:
        self._failed = True
        self._sources.clear()
        # execute() redirects sys.stderr into the script's own logs.
        stderr = sys.__stderr__
        if stderr is not None:
            stderr.write(
                'Source tracing stopped; this build has no source lines.\n'
                + traceback.format_exc()
            )

    def _project_file(self, filename: str) -> str | None:
        if filename in self._project_files:
            return self._project_files[filename]

        path = Path(filename)
        relative = None
        if path.is_absolute():
            try:
                relative = path.resolve().relative_to(self._project).as_posix()
            except (OSError, RuntimeError, ValueError):
                pass
        if relative is not None and (
            relative == '.'
            or any(character in relative for character in '\\:\r\n\0')
        ):
            relative = None
        self._project_files[filename] = relative
        return relative

    def _caller_source(self, frame: FrameType | None) -> SourceLocation | None:
        while frame is not None:
            module = frame.f_globals.get('__name__')
            if isinstance(module, str) and (
                module == 'build123d' or module.startswith('build123d.')
            ):
                frame = frame.f_back
                continue

            code = frame.f_code
            file = self._project_file(code.co_filename)
            if file is None:
                return None
            location: SourceLocation = {'file': file, 'line': frame.f_lineno}
            if code.co_qualname != '<module>':
                location['function'] = code.co_qualname.replace('.<locals>', '')
            # The runner puts the source it compiled, unsaved edits included, into linecache.
            text = linecache.getline(code.co_filename, frame.f_lineno).strip()
            if text:
                location['text'] = text[:SOURCE_TEXT_LIMIT]
            return location
        return None

    def _index(self, shape: TopoDS_Shape) -> int:
        return self._shape_index.Add(_unplaced(shape))

    def _set_shape_source(
        self, shape: TopoDS_Shape, source: EntitySource
    ) -> None:
        self._sources[self._index(shape)] = source

    def _find_shape_source(self, shape: TopoDS_Shape) -> EntitySource | None:
        return self._sources.get(self._shape_index.FindIndex(_unplaced(shape)))

    def _origins(
        self, history: ShapeHistory, inputs: Sequence[TopoDS_Shape]
    ) -> dict[int, SourceLocation]:
        origins: dict[int, SourceLocation] = {}
        for kind in (TopAbs_FACE, TopAbs_EDGE):
            for entity in (
                e for item in inputs for e in _sub_shapes(item, kind)
            ):
                recorded = self._find_shape_source(entity)
                if recorded is None:
                    continue
                for output in history.modified(entity):
                    origins.setdefault(self._index(output), recorded['madeBy'])
        return origins

    def _record_shape_sources(
        self, shape: Shape, source: SourceLocation
    ) -> None:
        if shape.is_null:
            return

        for body in [shape, *shape.solids()]:
            self._sources.setdefault(
                self._index(body.wrapped), {'madeBy': source}
            )

        entities = [
            *_sub_shapes(shape.wrapped, TopAbs_FACE),
            *_sub_shapes(shape.wrapped, TopAbs_EDGE),
        ]
        history = ShapeHistory.of(shape)
        if history is None:
            for handle in entities:
                if self._find_shape_source(handle) is None:
                    self._set_shape_source(handle, {'madeBy': source})
            return

        inputs = [*history.before, *history.brought]
        trace = history.trace(inputs)
        origins = self._origins(history, inputs)
        for handle in entities:
            has_source = self._find_shape_source(handle) is not None
            if trace.is_generated(handle) or trace.is_modified(handle):
                made_by = origins.get(self._index(handle), source)
                self._set_shape_source(handle, _entity_source(made_by, source))
            elif not has_source and not trace.is_untouched(handle):
                # OCCT's history leaves out some of what an operation makes, such as a fillet's boundary edges.
                self._set_shape_source(
                    handle, {'madeBy': {**source, 'inferred': True}}
                )

    def _record(self, result: object, caller: FrameType) -> None:
        if not isinstance(result, Shape):
            return
        try:
            source = self._caller_source(caller)
            if source is not None:
                self._record_shape_sources(result, source)
        except Exception:
            self._fail()

    def _wrap(self, original: Callable[_P, _R]) -> Callable[_P, _R]:
        @wraps(original)
        def wrapped(*args: _P.args, **kwargs: _P.kwargs) -> _R:
            # A call made inside another wrapped call belongs to that call, which records the final result.
            if self._failed or self._depth:
                return original(*args, **kwargs)
            caller = sys._getframe(1)
            self._depth += 1
            try:
                result = original(*args, **kwargs)
            finally:
                self._depth -= 1
            self._record(result, caller)
            return result

        return wrapped

    @contextmanager
    def track(self) -> Iterator[None]:
        with ExitStack() as patches:
            for owner, name in _METHODS:
                wrapped = self._wrap(getattr(owner, name))
                patches.enter_context(patch.object(owner, name, wrapped))
            for name in _SOLID_MAKERS:
                maker = self._wrap(vars(Solid)[name].__func__)
                patches.enter_context(
                    patch.object(Solid, name, classmethod(maker))
                )
            yield

    def _entity_sources(
        self,
        shape: TopoDS_Shape,
        kind: TopAbs_ShapeEnum,
        facts: Sequence[EntityFacts],
    ) -> list[EntitySource | None]:
        entities = _sub_shapes(shape, kind)
        if any(fact['ordinal'] > len(entities) for fact in facts):
            return []
        return [
            self._find_shape_source(entities[fact['ordinal'] - 1])
            for fact in facts
        ]

    def _part_sources(
        self, shape: TopoDS_Shape, facts: InstanceFacts | None
    ) -> PartProvenance:
        result: PartProvenance = {}
        body = self._find_shape_source(shape)
        if body is not None:
            result['part'] = body['madeBy']
        if facts is None:
            return result

        face_sources = self._entity_sources(shape, TopAbs_FACE, facts['faces'])
        edge_sources = self._entity_sources(shape, TopAbs_EDGE, facts['edges'])
        if any(face_sources):
            result['faces'] = face_sources
        if any(edge_sources):
            result['edges'] = edge_sources
        return result

    def attach(
        self,
        shapes: dict[str, object],
        group: OcpGroup,
        instances: Sequence[Instance],
        facts: Sequence[InstanceFacts | None],
    ) -> None:
        if not self._sources:
            return
        placed_parts: dict[str, TopoDS_Shape] = {}
        found: list[tuple[dict[str, object], PartProvenance]] = []

        def collect_placed_parts(node: OcpGroup | OcpObject) -> None:
            if isinstance(node, OcpGroup):
                for child in node.objects:
                    collect_placed_parts(child)
            elif node.id is not None and node.ref is not None:
                placed_parts[node.id] = instances[node.ref]['obj']

        def attach_to_preview_node(node: dict[str, object]) -> None:
            children = node.get('parts')
            if isinstance(children, list):
                for child in children:
                    if isinstance(child, dict):
                        attach_to_preview_node(child)
                return

            part_id = node.get('id')
            shape = node.get('shape')
            if not isinstance(part_id, str) or not isinstance(shape, dict):
                return

            mesh_index = shape.get('ref')
            if part_id not in placed_parts or not isinstance(mesh_index, int):
                return
            provenance = self._part_sources(
                placed_parts[part_id], facts[mesh_index]
            )
            if provenance:
                found.append((node, provenance))

        try:
            collect_placed_parts(group)
            attach_to_preview_node(shapes)
        except Exception:
            self._fail()
            return
        for node, provenance in found:
            node['provenance'] = provenance
