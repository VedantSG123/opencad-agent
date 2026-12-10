from __future__ import annotations

import sys
import traceback
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from functools import wraps
from pathlib import Path
from types import FrameType
from typing import Concatenate, Literal, ParamSpec, TypeVar
from unittest.mock import patch

import build123d as bd
from build123d import operations_generic
from build123d.topology import Shape
from build123d.topology.history import ShapeHistory
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_ShapeEnum
from OCP.TopExp import TopExp
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Shape
from ocp_tessellate.cad_objects import OcpGroup, OcpObject
from ocp_tessellate.ocp_utils import TopTools_IndexedMapOfShape
from ocp_tessellate.types import Instance

from pipeline_types import (
    EntityFacts,
    InstanceFacts,
    PartProvenance,
    SourceLocation,
)

_P = ParamSpec('_P')
_Shape = TypeVar('_Shape', bound=Shape)
_Operation = Literal['primitive', 'cut', 'fillet']


def _unplaced(shape: TopoDS_Shape) -> TopoDS_Shape:
    # The shape map compares locations, and placing a shape changes only its location.
    return shape.Located(TopLoc_Location())


class Provenance:
    def __init__(self, project: Path) -> None:
        self._project = project.resolve()
        self._project_files: dict[str, str | None] = {}
        self._shape_index = TopTools_IndexedMapOfShape()
        self._sources: dict[int, SourceLocation] = {}
        self._failed = False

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

            file = self._project_file(frame.f_code.co_filename)
            if file is None:
                return None
            return {'file': file, 'line': frame.f_lineno}
        return None

    def _index(self, shape: TopoDS_Shape) -> int:
        return self._shape_index.Add(_unplaced(shape))

    def _set_shape_source(
        self, shape: TopoDS_Shape, source: SourceLocation
    ) -> None:
        self._sources[self._index(shape)] = source

    def _find_shape_source(self, shape: TopoDS_Shape) -> SourceLocation | None:
        return self._sources.get(self._shape_index.FindIndex(_unplaced(shape)))

    def _record_shape_sources(
        self, shape: Shape, source: SourceLocation, operation: _Operation
    ) -> None:
        if shape.is_null:
            return

        for body in [shape, *shape.solids()]:
            self._sources.setdefault(self._index(body.wrapped), source)

        faces = shape.faces()
        edges = shape.edges()
        if operation == 'primitive':
            for entity in [*faces, *edges]:
                self._set_shape_source(entity.wrapped, source)
            return

        history = ShapeHistory.of(shape)
        if history is None:
            return
        trace = history.trace([*history.before, *history.brought])
        for entity in [*faces, *edges]:
            handle = entity.wrapped
            if trace.is_generated(handle) or trace.is_modified(handle):
                self._set_shape_source(handle, source)

        if operation != 'fillet':
            return

        # OCCT can report the generated fillet face without its new boundary edges.
        for face in faces:
            if not trace.is_generated(face.wrapped):
                continue
            for edge in face.edges():
                handle = edge.wrapped
                has_source = self._find_shape_source(handle) is not None
                if not has_source and not trace.is_untouched(handle):
                    self._set_shape_source(handle, {**source, 'inferred': True})

    def _record(
        self, shape: Shape, caller: FrameType, operation: _Operation
    ) -> None:
        if self._failed:
            return
        try:
            source = self._caller_source(caller)
            if source is not None:
                self._record_shape_sources(shape, source, operation)
        except Exception:
            self._fail()

    def _wrap_constructor(
        self, original: Callable[Concatenate[_Shape, _P], None]
    ) -> Callable[Concatenate[_Shape, _P], None]:
        @wraps(original)
        def wrapped(
            shape: _Shape, /, *args: _P.args, **kwargs: _P.kwargs
        ) -> None:
            caller = sys._getframe(1)
            original(shape, *args, **kwargs)
            self._record(shape, caller, 'primitive')

        return wrapped

    def _wrap_operation(
        self,
        original: Callable[_P, _Shape],
        operation: Literal['cut', 'fillet'],
    ) -> Callable[_P, _Shape]:
        @wraps(original)
        def wrapped(*args: _P.args, **kwargs: _P.kwargs) -> _Shape:
            caller = sys._getframe(1)
            result = original(*args, **kwargs)
            self._record(result, caller, operation)
            return result

        return wrapped

    @contextmanager
    def track(self) -> Iterator[None]:
        box_init_wrapper = self._wrap_constructor(bd.Box.__init__)
        cylinder_init_wrapper = self._wrap_constructor(bd.Cylinder.__init__)
        cut_wrapper = self._wrap_operation(Shape.cut, 'cut')
        fillet_wrapper = self._wrap_operation(bd.fillet, 'fillet')

        with (
            patch.object(bd.Box, '__init__', box_init_wrapper),
            patch.object(bd.Cylinder, '__init__', cylinder_init_wrapper),
            patch.object(Shape, 'cut', cut_wrapper),
            patch.object(bd, 'fillet', fillet_wrapper),
            patch.object(operations_generic, 'fillet', fillet_wrapper),
        ):
            yield

    def _entity_sources(
        self,
        shape: TopoDS_Shape,
        kind: TopAbs_ShapeEnum,
        facts: Sequence[EntityFacts],
    ) -> list[SourceLocation | None]:
        indexed = TopTools_IndexedMapOfShape()
        TopExp.MapShapes_s(shape, kind, indexed)
        last_ordinal = indexed.Extent()
        if any(fact['ordinal'] > last_ordinal for fact in facts):
            return []

        sources: list[SourceLocation | None] = []
        for fact in facts:
            entity = indexed.FindKey(fact['ordinal'])
            sources.append(self._find_shape_source(entity))
        return sources

    def _part_sources(
        self, shape: TopoDS_Shape, facts: InstanceFacts | None
    ) -> PartProvenance:
        result: PartProvenance = {}
        source = self._find_shape_source(shape)
        if source is not None:
            result['part'] = source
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
