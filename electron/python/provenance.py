from __future__ import annotations

import sys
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


class Provenance:
    def __init__(self, project: Path) -> None:
        self._project = project.resolve()
        self._files: dict[str, str | None] = {}
        self._shapes = TopTools_IndexedMapOfShape()
        self._sources: dict[int, SourceLocation] = {}

    def _project_file(self, filename: str) -> str | None:
        if filename not in self._files:
            path = Path(filename)
            relative = None
            if path.is_absolute():
                try:
                    relative = (
                        path.resolve().relative_to(self._project).as_posix()
                    )
                    if relative == '.' or any(
                        character in relative for character in '\\:\r\n\0'
                    ):
                        relative = None
                except (OSError, RuntimeError, ValueError):
                    pass
            self._files[filename] = relative
        return self._files[filename]

    def _source(self, frame: FrameType | None) -> SourceLocation | None:
        while frame is not None:
            module = frame.f_globals.get('__name__')
            if not isinstance(module, str) or not (
                module == 'build123d' or module.startswith('build123d.')
            ):
                file = self._project_file(frame.f_code.co_filename)
                return {'file': file, 'line': frame.f_lineno} if file else None
            frame = frame.f_back
        return None

    def _mark(self, shape: TopoDS_Shape, source: SourceLocation) -> None:
        self._sources[self._shapes.Add(shape)] = source

    def _at(self, shape: TopoDS_Shape) -> SourceLocation | None:
        return self._sources.get(self._shapes.FindIndex(shape))

    def _record(
        self, shape: Shape, source: SourceLocation, operation: _Operation
    ) -> None:
        if shape.is_null:
            return
        for body in [shape, *shape.solids()]:
            self._sources.setdefault(self._shapes.Add(body.wrapped), source)
        faces = shape.faces()
        edges = shape.edges()
        if operation == 'primitive':
            for entity in [*faces, *edges]:
                self._mark(entity.wrapped, source)
            return

        history = ShapeHistory.of(shape)
        if history is None:
            return
        trace = history.trace([*history.before, *history.brought])
        for entity in [*faces, *edges]:
            handle = entity.wrapped
            if trace.is_generated(handle) or trace.is_modified(handle):
                self._mark(handle, source)
        if operation == 'fillet':
            # OCCT can report the generated fillet face without its new boundary edges.
            for face in faces:
                if trace.is_generated(face.wrapped):
                    for edge in face.edges():
                        handle = edge.wrapped
                        if self._at(handle) is None and not trace.is_untouched(
                            handle
                        ):
                            self._mark(handle, {**source, 'inferred': True})

    def _constructor(
        self, original: Callable[Concatenate[_Shape, _P], None]
    ) -> Callable[Concatenate[_Shape, _P], None]:
        @wraps(original)
        def wrapped(
            shape: _Shape, /, *args: _P.args, **kwargs: _P.kwargs
        ) -> None:
            source = self._source(sys._getframe(1))
            original(shape, *args, **kwargs)
            if source is not None:
                self._record(shape, source, 'primitive')

        return wrapped

    def _operation(
        self,
        original: Callable[_P, _Shape],
        operation: Literal['cut', 'fillet'],
    ) -> Callable[_P, _Shape]:
        @wraps(original)
        def wrapped(*args: _P.args, **kwargs: _P.kwargs) -> _Shape:
            source = self._source(sys._getframe(1))
            result = original(*args, **kwargs)
            if source is not None:
                self._record(result, source, operation)
            return result

        return wrapped

    @contextmanager
    def track(self) -> Iterator[None]:
        fillet = self._operation(bd.fillet, 'fillet')
        with (
            patch.object(
                bd.Box, '__init__', self._constructor(bd.Box.__init__)
            ),
            patch.object(
                bd.Cylinder, '__init__', self._constructor(bd.Cylinder.__init__)
            ),
            patch.object(Shape, 'cut', self._operation(Shape.cut, 'cut')),
            patch.object(bd, 'fillet', fillet),
            patch.object(operations_generic, 'fillet', fillet),
        ):
            yield

    def _entities(
        self,
        shape: TopoDS_Shape,
        location: TopLoc_Location,
        kind: TopAbs_ShapeEnum,
        facts: Sequence[EntityFacts],
    ) -> list[SourceLocation | None]:
        indexed = TopTools_IndexedMapOfShape()
        TopExp.MapShapes_s(shape, kind, indexed)
        if any(fact['ordinal'] > indexed.Extent() for fact in facts):
            return []
        return [
            self._at(indexed.FindKey(fact['ordinal']).Moved(location))
            for fact in facts
        ]

    def _part(
        self,
        shape: TopoDS_Shape,
        location: TopLoc_Location,
        facts: InstanceFacts | None,
    ) -> PartProvenance:
        result: PartProvenance = {}
        source = self._at(shape.Moved(location))
        if source is not None:
            result['part'] = source
        if facts is not None:
            faces = self._entities(shape, location, TopAbs_FACE, facts['faces'])
            edges = self._entities(shape, location, TopAbs_EDGE, facts['edges'])
            if any(faces):
                result['faces'] = faces
            if any(edges):
                result['edges'] = edges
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
        placed: dict[str, tuple[TopoDS_Shape, TopLoc_Location]] = {}

        def collect(
            node: OcpGroup | OcpObject, parent: TopLoc_Location
        ) -> None:
            location = parent * node.loc if node.loc is not None else parent
            if isinstance(node, OcpGroup):
                for child in node.objects:
                    collect(child, location)
            elif node.id is not None and node.ref is not None:
                placed[node.id] = instances[node.ref]['obj'], location

        def attach(node: dict[str, object]) -> None:
            children = node.get('parts')
            if isinstance(children, list):
                for child in children:
                    if isinstance(child, dict):
                        attach(child)
                return
            name = node.get('id')
            shape = node.get('shape')
            if not isinstance(name, str) or not isinstance(shape, dict):
                return
            ref = shape.get('ref')
            if name not in placed or not isinstance(ref, int):
                return
            native, location = placed[name]
            provenance = self._part(native, location, facts[ref])
            if provenance:
                node['provenance'] = provenance

        collect(group, TopLoc_Location())
        attach(shapes)
