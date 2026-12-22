"""Build a build123d script and emit its tessellated geometry as JSON.

Invoked as `python runner.py` with one request on stdin. Running the script is
`script_runner.execute`; what is left here is turning what it showed into the
buffers the viewer draws.

Everything is imported before the request is read, so a process started ahead
of the build is already past the ~1.1 s that importing build123d costs.
"""

from __future__ import annotations

import base64
import json
import sys
from collections.abc import Sequence
from pathlib import Path

import build123d  # noqa: F401
import numpy as np
from numpy.typing import NDArray
from ocp_tessellate.convert import tessellate_group, to_ocpgroup
from ocp_tessellate.types import Tessellation

from entity_facts import entity_facts
from pipeline_types import EncodedBuffer, ShownObject
from provenance import Provenance
from script_runner import execute, exit_without_finalizing, read_request


def encode_buffer(
    array: NDArray[np.float32] | NDArray[np.uint32],
) -> EncodedBuffer:
    contiguous = array if array.flags['C_CONTIGUOUS'] else array.copy()
    return {
        'shape': list(contiguous.shape),
        'dtype': str(contiguous.dtype),
        'buffer': base64.b64encode(contiguous.tobytes()).decode('ascii'),
        'codec': 'b64',
    }


# The dtype each buffer is cast to before encoding, so that the consumer can
# read it without inspecting anything. ocp_tessellate happens to emit float32
# and int32 today, but nothing in its contract says so, and a buffer that
# arrived as float64 would be read as garbage rather than rejected.
#
# `uvs` is only present when a material asked for it, so every field is looked
# up rather than required.
FLOAT_BUFFERS = ('vertices', 'normals', 'edges', 'obj_vertices', 'uvs')
INDEX_BUFFERS = (
    'triangles',
    'face_types',
    'edge_types',
    'triangles_per_face',
    'segments_per_edge',
)


def encode_instance(instance: Tessellation) -> dict[str, EncodedBuffer]:
    encoded: dict[str, EncodedBuffer] = {}
    for field in FLOAT_BUFFERS:
        value = instance.get(field)
        if value is not None:
            encoded[field] = encode_buffer(np.asarray(value, dtype=np.float32))
    for field in INDEX_BUFFERS:
        value = instance.get(field)
        if value is not None:
            encoded[field] = encode_buffer(np.asarray(value, dtype=np.uint32))
    return encoded


def encode_inline_buffers(node: dict[str, object]) -> None:
    """Encode the buffers an edge- or vertex-only shape carries on its node.

    A Line or a Wire tessellates to no triangles, so it never reaches the
    instance list; ocp_tessellate puts its buffers straight on the tree node
    instead. Left alone they would serialise as plain JSON number lists while
    every other buffer travels base64, and the consumer would need two readers
    for the same field.
    """
    parts = node.get('parts')
    if parts is not None:
        if not isinstance(parts, list):
            raise TypeError('Assembly parts must be a list.')
        for part in parts:
            if not isinstance(part, dict):
                raise TypeError('Assembly parts must be objects.')
            encode_inline_buffers(part)

    shape = node.get('shape')
    if not isinstance(shape, dict) or 'ref' in shape:
        return

    for field in FLOAT_BUFFERS:
        value = shape.get(field)
        if value is not None:
            if not isinstance(value, np.ndarray):
                raise TypeError(f'{field} must be a NumPy array.')
            shape[field] = encode_buffer(np.asarray(value, dtype=np.float32))
    for field in INDEX_BUFFERS:
        value = shape.get(field)
        if value is not None:
            if not isinstance(value, np.ndarray):
                raise TypeError(f'{field} must be a NumPy array.')
            shape[field] = encode_buffer(np.asarray(value, dtype=np.uint32))


def json_default(obj: object) -> object:
    """numpy scalars reach the tree through the bounding box and locations."""
    if isinstance(obj, np.generic):
        return obj.item()
    if isinstance(obj, np.ndarray):
        return obj.tolist()
    raise TypeError(f'{type(obj)} is not JSON serializable')


def tessellate(
    shown: Sequence[ShownObject],
    geometry_summary: bool = False,
    provenance: Provenance | None = None,
) -> dict[str, object]:
    group, instances = to_ocpgroup(
        *[entry['object'] for entry in shown],
        names=[entry['name'] for entry in shown],
        colors=[entry['color'] for entry in shown],
        alphas=[entry['alpha'] for entry in shown],
    )
    geometry = None
    if geometry_summary:
        from geometry_summary import summarize_geometry

        geometry = summarize_geometry(group, instances)
    meshed: list[Tessellation]
    shapes: dict[str, object]
    meshed, shapes, _mapping = tessellate_group(group, instances, {})
    encode_inline_buffers(shapes)
    facts = entity_facts(instances, meshed)
    if provenance is not None:
        provenance.attach(shapes, group, instances, facts)

    return {
        'ok': True,
        'instances': [
            {**encode_instance(instance), **({'facts': found} if found else {})}
            for instance, found in zip(meshed, facts)
        ],
        'shapes': shapes,
        **({'geometry': geometry} if geometry_summary else {}),
    }


def main() -> int:
    request = read_request()
    provenance = Provenance(Path(request['cwd']))
    with provenance.track():
        payload = execute(
            request,
            lambda shown: tessellate(
                shown, request.get('geometrySummary', False), provenance
            ),
        )
    json.dump(payload, sys.stdout, default=json_default)
    sys.stdout.flush()
    return 0


if __name__ == '__main__':
    exit_without_finalizing(main())
