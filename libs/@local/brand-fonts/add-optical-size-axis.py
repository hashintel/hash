# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools[woff]==4.69.1"]
# ///
"""Adds an optical size (`opsz`) axis to a variable font that has only a weight axis.

A font's strokes are a fixed fraction of the font size, so one weight looks
heavier as text gets larger. A browser sets `opsz` to the font size in CSS
pixels, and this axis thins the strokes as that size grows.

The font is the same up to `--text-size`. From there to `--display-size` each
weight moves towards a lighter one, and stays there above it. The lighter weight
is the one whose stem is thinner by `--strength` times the share Inter removes
from a stem of that thickness between its text and display sizes. SF Pro removes
nothing, so 0 behaves like SF Pro and 1 like Inter. Spacing follows the lighter
weight and gets no other change: HASH Sans is already spaced like the display
sizes of both, and HASH Mono has one advance width.

Each weight master gains a display-size master, which is the input font at the
lighter weight, moved by at most half a unit so that the change is in whole
units. The lightest master is the same at every size.

- Outlines (`CFF2`) are rebuilt from instances of the input font.
- Advance widths (`HVAR`), kerning and anchors (the `GDEF` variation store)
  keep their values and gain the change each display-size master makes.
- `fvar`, `STAT` and `name` gain the axis, and so does `avar` where the font
  has one.

Every other table is written back as it was read.

The axis starts at `--smallest-size`, below the text size. With the default at
the axis minimum, Firefox on macOS rounds an advance that falls on an exact half
unit the other way, at every size.

Usage: uv run add-optical-size-axis.py <input> <output> [--strength 0.75]
"""

import argparse
from functools import partial
from io import BytesIO
from unittest import mock

from fontTools import varLib
from fontTools.designspaceLib import AxisDescriptor, DesignSpaceDocument, SourceDescriptor
from fontTools.misc.fixedTools import floatToFixedToFloat
from fontTools.misc.roundTools import noRound, otRound
from fontTools.pens.basePen import BasePen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables
from fontTools.ttLib.tables._f_v_a_r import Axis
from fontTools.varLib import instancer
from fontTools.varLib.models import VariationModel, normalizeValue, supportScalar

# Stem of `n` per 1000 units of em, and the share of it Inter 4 removes
# between `opsz` 14 and 32.
INTER_THINNING = [
    (66.1, 0.050),
    (87.9, 0.056),
    (107.4, 0.039),
    (126.9, 0.028),
    (146.4, 0.018),
    (196.3, 0.005),
]

SKIPPED_BY_REBUILD = ["STAT", "avar", "BASE", "MVAR", "HVAR", "GDEF", "GPOS", "GSUB"]
WINDOWS_ENGLISH = (3, 1, 0x409)
ELIDABLE = 2


class CrossingPen(BasePen):
    """Collects where an outline crosses a horizontal line, with its direction."""

    def __init__(self, glyph_set, height):
        super().__init__(glyph_set)
        self.height = height
        self.crossings = []
        self.start = self.current = None

    def _moveTo(self, point):
        self.start = self.current = point

    def _lineTo(self, point):
        (x0, y0), (x1, y1) = self.current, point
        if (y0 <= self.height < y1) or (y1 <= self.height < y0):
            share = (self.height - y0) / (y1 - y0)
            self.crossings.append((x0 + share * (x1 - x0), 1 if y1 > y0 else -1))
        self.current = point

    def _curveToOne(self, control1, control2, end):
        start = self.current
        for step in range(1, 33):
            t = step / 32
            self._lineTo(
                tuple(
                    (1 - t) ** 3 * start[i]
                    + 3 * (1 - t) ** 2 * t * control1[i]
                    + 3 * (1 - t) * t**2 * control2[i]
                    + t**3 * end[i]
                    for i in (0, 1)
                )
            )

    def _closePath(self):
        self._lineTo(self.start)

    _endPath = _closePath


def stem_width(font, weight):
    """Thickness of the left stem of `n`, per 1000 units of em."""
    glyph_set = font.getGlyphSet(location={"wght": weight})
    pen = CrossingPen(glyph_set, font["OS/2"].sxHeight / 4)
    glyph_set[font.getBestCmap()[ord("n")]].draw(pen)
    winding = 0
    start = None
    for position, direction in sorted(pen.crossings):
        if winding == 0:
            start = position
        winding += direction
        if winding == 0:
            return (position - start) * 1000 / font["head"].unitsPerEm
    raise ValueError("`n` should have a stem at a quarter of the x-height")


def inter_thinning(stem):
    points = INTER_THINNING
    if stem <= points[0][0]:
        return points[0][1]
    for (stem0, share0), (stem1, share1) in zip(points, points[1:]):
        if stem <= stem1:
            return share0 + (share1 - share0) * (stem - stem0) / (stem1 - stem0)
    return points[-1][1]


def lighter_weight(font, weight, lightest, strength):
    """The weight whose stem is the display-size stem of `weight`."""
    stem = stem_width(font, weight)
    target = stem * (1 - strength * inter_thinning(stem))
    if stem_width(font, lightest) >= target:
        return lightest
    low, high = lightest, weight
    for _ in range(40):
        middle = (low + high) / 2
        if stem_width(font, middle) < target:
            low = middle
        else:
            high = middle
    return (low + high) / 2


def master_weights(font):
    axis = font["fvar"].axes[0]
    weights = {axis.defaultValue}
    for region in font["CFF2"].cff.topDictIndex[0].VarStore.otVarStore.VarRegionList.Region:
        peak = region.VarRegionAxis[0].PeakCoord
        span = axis.maxValue - axis.defaultValue if peak > 0 else axis.defaultValue - axis.minValue
        weights.add(round(axis.defaultValue + peak * span))
    return sorted(weights)


def normalized(axis, weight):
    position = normalizeValue(weight, (axis.minValue, axis.defaultValue, axis.maxValue))
    return floatToFixedToFloat(position, 14)


def static_instance(font, weight):
    # Left as it is, the instancer rounds each master's outlines and simplifies
    # them on their own, and the masters stop matching point for point.
    exact_outlines = partial(instancer.instantiateCFF2, specialize=False, round=noRound)
    with mock.patch.object(instancer, "instantiateCFF2", exact_outlines):
        return instancer.instantiateVariableFont(font, {"wght": weight})


def recorded_outline(font, glyph_name):
    pen = RecordingPen()
    font.getGlyphSet()[glyph_name].draw(pen)
    return pen.value


def display_masters(font, text_masters, lighter):
    """The input font at each lighter weight, moved so the change is in whole units.

    Rounding the masters themselves leaves half units in the variation data,
    which take five bytes a number in place of one. Rounding the deltas the
    variation model stores keeps every number whole, and the outline they add
    up to is within half a unit of the lighter weight.
    """
    weight_axis = font["fvar"].axes[0]
    weights = list(lighter)
    masters = {weight: static_instance(font, lighter[weight]) for weight in weights}
    locations = [
        {} if weight == weight_axis.defaultValue else {"wght": normalized(weight_axis, weight)}
        for weight in weights
    ]
    model = VariationModel(locations)
    scalars = [model.getScalars(location) for location in locations]

    def moved(text_values, lighter_values):
        changes = [lighter - text for text, lighter in zip(text_values, lighter_values)]
        deltas = model.getDeltas(changes, round=otRound)
        return [
            text + model.interpolateFromDeltasAndScalars(deltas, master_scalars)
            for text, master_scalars in zip(text_values, scalars)
        ]

    for glyph_name in font.getGlyphOrder():
        text_outlines = [recorded_outline(text_masters[weight], glyph_name) for weight in weights]
        lighter_outlines = [recorded_outline(masters[weight], glyph_name) for weight in weights]
        if text_outlines == lighter_outlines:
            continue
        pens = [T2CharStringPen(None, None, roundTolerance=0, CFF2=True) for _ in weights]
        for segments in zip(*text_outlines, *lighter_outlines, strict=True):
            operator = segments[0][0]
            if any(other != operator for other, _ in segments):
                raise ValueError(f"{glyph_name} should have the same segments in every master")
            text_points = [points for _, points in segments[: len(weights)]]
            lighter_points = [points for _, points in segments[len(weights) :]]
            master_points = [[] for _ in weights]
            for point_index in range(len(text_points[0])):
                x_values, y_values = (
                    moved(
                        [points[point_index][axis_index] for points in text_points],
                        [points[point_index][axis_index] for points in lighter_points],
                    )
                    for axis_index in (0, 1)
                )
                for points, x, y in zip(master_points, x_values, y_values):
                    points.append((x, y))
            for pen, points in zip(pens, master_points):
                getattr(pen, operator)(*points)
        for weight, pen in zip(weights, pens):
            charstrings = masters[weight]["CFF2"].cff.topDictIndex[0].CharStrings
            previous = charstrings[glyph_name]
            charstrings[glyph_name] = pen.getCharString(
                private=previous.private, globalSubrs=previous.globalSubrs, optimize=False
            )
    return masters


def rebuilt_outlines(font, lighter, smallest_size, text_size, display_size):
    """The `CFF2` table of a font with a text and a display master per weight."""
    weight_axis = font["fvar"].axes[0]
    designspace = DesignSpaceDocument()
    for name, tag, minimum, default, maximum in (
        ("Weight", "wght", weight_axis.minValue, weight_axis.defaultValue, weight_axis.maxValue),
        ("Optical Size", "opsz", smallest_size, text_size, display_size),
    ):
        axis = AxisDescriptor()
        axis.name, axis.tag = name, tag
        axis.minimum, axis.default, axis.maximum = minimum, default, maximum
        designspace.addAxis(axis)

    text_masters = {weight: static_instance(font, weight) for weight in lighter}
    masters = display_masters(font, text_masters, lighter)
    for weight in lighter:
        for size, instance in ((text_size, text_masters[weight]), (display_size, masters[weight])):
            source = SourceDescriptor()
            source.name = f"{weight} at {size}"
            source.location = {"Weight": weight, "Optical Size": size}
            source.font = instance
            designspace.addSource(source)

    rebuilt, _, _ = varLib.build(designspace, exclude=SKIPPED_BY_REBUILD)
    # Only the outlines are taken from this font, so its bounds can stay stale.
    rebuilt.recalcBBoxes = False
    buffer = BytesIO()
    rebuilt.save(buffer)
    buffer.seek(0)
    return TTFont(buffer, lazy=False)["CFF2"]


def region_axis(start, peak, end):
    axis = otTables.VarRegionAxis()
    axis.StartCoord, axis.PeakCoord, axis.EndCoord = start, peak, end
    return axis


def extend_variation_store(store, weight_axis, lighter):
    """Gives every value in the store the change its display-size masters make."""
    regions = store.VarRegionList.Region
    weight_supports = [
        {
            "wght": (
                region.VarRegionAxis[0].StartCoord,
                region.VarRegionAxis[0].PeakCoord,
                region.VarRegionAxis[0].EndCoord,
            )
        }
        for region in regions
    ]
    for region in regions:
        region.VarRegionAxis.append(region_axis(0, 0, 0))
    store.VarRegionList.RegionAxisCount = 2

    default = weight_axis.defaultValue
    positions = {weight: normalized(weight_axis, weight) for weight in lighter}
    others = [weight for weight in lighter if weight != default]

    def value_at(data, row, position):
        return otRound(
            sum(
                delta * supportScalar({"wght": position}, weight_supports[region_index])
                for delta, region_index in zip(row, data.VarRegionIndex)
            )
        )

    def changes(data, row):
        change = {
            weight: value_at(data, row, normalized(weight_axis, source_weight))
            - value_at(data, row, positions[weight])
            for weight, source_weight in lighter.items()
        }
        return [change[default], *(change[weight] - change[default] for weight in others)]

    new_columns = [[changes(data, row) for row in data.Item] for data in store.VarData]
    if not any(value for rows in new_columns for row in rows for value in row):
        return

    first_new_region = len(regions)
    for weight in [default, *others]:
        region = otTables.VarRegion()
        if weight == default:
            tent = (0, 0, 0)
        else:
            same_side = sorted(
                position for position in positions.values() if position * positions[weight] >= 0
            )
            index = same_side.index(positions[weight])
            before = same_side[index - 1] if index > 0 else positions[weight]
            after = same_side[index + 1] if index + 1 < len(same_side) else positions[weight]
            tent = (before, positions[weight], after)
        region.VarRegionAxis = [region_axis(*tent), region_axis(0, 1, 1)]
        regions.append(region)
    store.VarRegionList.RegionCount = len(regions)

    for data, rows in zip(store.VarData, new_columns):
        for row, new_values in zip(data.Item, rows):
            row.extend(new_values)
        data.VarRegionIndex.extend(range(first_new_region, len(regions)))
        data.VarRegionCount = len(data.VarRegionIndex)
        data.calculateNumShorts()


def add_axis_records(font, smallest_size, text_size, display_size):
    name = font["name"]
    axis_name, text_name, display_name = (
        name.addName(label, platforms=(WINDOWS_ENGLISH,), minNameID=255)
        for label in ("Optical Size", "Text", "Display")
    )

    axis = Axis()
    axis.axisTag = "opsz"
    axis.minValue, axis.defaultValue, axis.maxValue = smallest_size, text_size, display_size
    axis.axisNameID = axis_name
    fvar = font["fvar"]
    fvar.axes.append(axis)
    for instance in fvar.instances:
        instance.coordinates["opsz"] = text_size
    if "avar" in font:
        font["avar"].segments["opsz"] = {-1.0: -1.0, 0.0: 0.0, 1.0: 1.0}

    stat = font["STAT"].table
    for record in stat.DesignAxisRecord.Axis:
        record.AxisOrdering += 1
    record = otTables.AxisRecord()
    record.AxisTag, record.AxisNameID, record.AxisOrdering = "opsz", axis_name, 0
    stat.DesignAxisRecord.Axis.append(record)
    stat.DesignAxisCount = len(stat.DesignAxisRecord.Axis)
    for size, name_id, flags in ((text_size, text_name, ELIDABLE), (display_size, display_name, 0)):
        value = otTables.AxisValue()
        value.Format = 1
        value.AxisIndex = stat.DesignAxisCount - 1
        value.Flags, value.ValueNameID, value.Value = flags, name_id, size
        stat.AxisValueArray.AxisValue.append(value)
    stat.AxisValueCount = len(stat.AxisValueArray.AxisValue)

    description = name.getName(10, *WINDOWS_ENGLISH)
    weight_axis = fvar.axes[0]
    weight_sentence = (
        f"Weight axis {weight_axis.minValue:g}-{weight_axis.maxValue:g},"
        f" default {weight_axis.defaultValue:g}."
    )
    if description is not None and weight_sentence in description.toUnicode():
        size_sentence = (
            f"Optical size axis {smallest_size:g}-{display_size:g}, default {text_size:g}."
        )
        name.setName(
            description.toUnicode().replace(weight_sentence, f"{weight_sentence} {size_sentence}"),
            10,
            *WINDOWS_ENGLISH,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("input")
    parser.add_argument("output")
    parser.add_argument("--strength", type=float, default=0.75)
    parser.add_argument("--smallest-size", type=float, default=8)
    parser.add_argument("--text-size", type=float, default=15.5)
    parser.add_argument("--display-size", type=float, default=30)
    arguments = parser.parse_args()

    source = TTFont(arguments.input)
    axes = [axis.axisTag for axis in source["fvar"].axes]
    if axes != ["wght"]:
        parser.error(f"expected a font with only a weight axis, found {axes}")
    weight_map = source["avar"].segments["wght"] if "avar" in source else {}
    if any(position != mapped for position, mapped in weight_map.items()):
        parser.error("expected an `avar` table that maps every weight to itself")
    weight_axis = source["fvar"].axes[0]
    lighter = {
        weight: lighter_weight(source, weight, weight_axis.minValue, arguments.strength)
        for weight in master_weights(source)
    }
    for weight, source_weight in lighter.items():
        print(
            f"{weight:g} at {arguments.display_size:g}px and above is {source_weight:.1f}:"
            f" stem {stem_width(source, weight):.1f} to {stem_width(source, source_weight):.1f}"
        )

    # A second copy, so the tables this leaves alone are written as they were read.
    font = TTFont(arguments.input)
    sizes = (arguments.smallest_size, arguments.text_size, arguments.display_size)
    font["CFF2"] = rebuilt_outlines(source, lighter, *sizes)
    for tag in ("HVAR", "GDEF"):
        extend_variation_store(font[tag].table.VarStore, weight_axis, lighter)
    add_axis_records(font, *sizes)
    font.save(arguments.output)


if __name__ == "__main__":
    main()
