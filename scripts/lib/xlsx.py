"""Reads the tabs of an .xlsx file (a published Google Sheet) with the
standard library only: no openpyxl on the workflow runners.

read_workbook(data) -> {"Tab name": [[cell, ...], ...]}, where each cell is
a str, a float (numbers, and dates/times, which Sheets stores as day
numbers), a bool, or None for an empty cell. Turning day numbers back into
dates is up to the caller, which knows which columns hold dates
(see excel_date / excel_time).
"""

import io
import re
import zipfile
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape as _escape
from datetime import date, timedelta

from lib import ScriptError

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}
REF_RE = re.compile(r"^([A-Z]+)(\d+)$")
EXCEL_EPOCH = date(1899, 12, 30)


def _column_index(letters):
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def _text(node):
    """All the text in a shared/inline string (plain or rich-text runs)."""
    return "".join(t.text or "" for t in node.iter(f"{{{NS['m']}}}t"))


def _shared_strings(zf):
    try:
        root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    except KeyError:
        return []
    return [_text(si) for si in root.findall("m:si", NS)]


def _sheet_paths(zf):
    """[(tab name, path inside the zip)] in tab order."""
    workbook = ET.fromstring(zf.read("xl/workbook.xml"))
    rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
    targets = {r.get("Id"): r.get("Target") for r in rels.findall("rel:Relationship", NS)}
    sheets = []
    for sheet in workbook.findall("m:sheets/m:sheet", NS):
        target = targets[sheet.get(f"{{{NS['r']}}}id")].lstrip("/")
        sheets.append((sheet.get("name"), target if target.startswith("xl/") else f"xl/{target}"))
    return sheets


def _cell_value(cell, shared):
    kind = cell.get("t", "n")
    if kind == "inlineStr":
        node = cell.find("m:is", NS)
        return _text(node) if node is not None else ""
    value = cell.find("m:v", NS)
    if value is None or value.text is None:
        return None
    raw = value.text
    if kind == "s":
        return shared[int(raw)]
    if kind in ("str", "e"):
        return raw
    if kind == "b":
        return raw == "1"
    try:
        return float(raw)
    except ValueError:
        return raw


def _read_sheet(zf, path, shared):
    root = ET.fromstring(zf.read(path))
    rows = []
    for row in root.findall("m:sheetData/m:row", NS):
        cells = {}
        for i, cell in enumerate(row.findall("m:c", NS)):
            match = REF_RE.match(cell.get("r", ""))
            col = _column_index(match.group(1)) if match else i
            cells[col] = _cell_value(cell, shared)
        row_number = int(row.get("r", len(rows) + 1))
        while len(rows) < row_number - 1:
            rows.append([])  # keep row numbers lined up for error messages
        width = max(cells) + 1 if cells else 0
        rows.append([cells.get(c) for c in range(width)])
    return rows


def read_workbook(data):
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ScriptError(
            "The workbook link didn't return an .xlsx file. Publish the whole document "
            "as Microsoft Excel (.xlsx) and use that link."
        )
    with zf:
        shared = _shared_strings(zf)
        return {name: _read_sheet(zf, path, shared) for name, path in _sheet_paths(zf)}


def excel_date(value):
    """A date cell as "YYYY-MM-DD": Sheets day numbers are converted, text
    is returned trimmed for the caller to validate."""
    if isinstance(value, float):
        return (EXCEL_EPOCH + timedelta(days=int(value))).isoformat()
    return "" if value is None else str(value).strip()


def excel_time(value):
    """A time cell as "HH:MM" (a fraction of a day in Sheets)."""
    if isinstance(value, float) and 0 <= value < 1:
        minutes = round(value * 24 * 60)
        return f"{minutes // 60:02d}:{minutes % 60:02d}"
    return "" if value is None else str(value).strip()


def excel_datetime(value):
    """A timestamp cell as "M/D/YYYY HH:MM:SS" (the Sheets CSV style that
    lib.sheets.parse_timestamp reads), or its text."""
    if isinstance(value, float):
        whole = int(value)
        d = EXCEL_EPOCH + timedelta(days=whole)
        seconds = round((value - whole) * 86400)
        return f"{d.month}/{d.day}/{d.year} {seconds // 3600:02d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"
    return "" if value is None else str(value).strip()


def excel_text(value):
    """Any other cell as text; whole numbers lose the ".0" (room 106)."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else str(value)
    return str(value).strip()


# ------------------------------------------------------------------ writing
#
# Just enough to write a workbook Google Sheets and Excel open: text and
# numbers, one sheet per tab, a bold header row and readable column widths.
# Used to make the building workbook template and to turn a building's
# backup in data/buildings/<id>/ back into a workbook.

_CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/xl/workbook.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    '<Override PartName="/xl/styles.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    "{sheets}</Types>"
)
_SHEET_TYPE = (
    '<Override PartName="/xl/worksheets/sheet{n}.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
)
_ROOT_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
    'officeDocument" Target="xl/workbook.xml"/></Relationships>'
)
# Style 0: normal. Style 1: bold (header rows). Style 2: wrapped text.
_STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    '<fonts count="2"><font><sz val="11"/><name val="Arial"/></font>'
    '<font><b/><sz val="11"/><name val="Arial"/></font></fonts>'
    '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>'
    '<borders count="1"><border/></borders>'
    '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
    '<cellXfs count="3"><xf fontId="0"/><xf fontId="1" applyFont="1"/>'
    '<xf fontId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>'
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    "</styleSheet>"
)


def _column_letters(index):
    letters = ""
    index += 1
    while index:
        index, rem = divmod(index - 1, 26)
        letters = chr(65 + rem) + letters
    return letters


def _sheet_xml(rows, widths):
    cols = "".join(
        f'<col min="{i + 1}" max="{i + 1}" width="{w}" customWidth="1"/>' for i, w in enumerate(widths)
    )
    out = []
    for r, row in enumerate(rows, start=1):
        cells = []
        for c, value in enumerate(row):
            if value is None or value == "":
                continue
            ref = f"{_column_letters(c)}{r}"
            style = 1 if r == 1 else (2 if isinstance(value, str) and len(value) > 60 else 0)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                cells.append(f'<c r="{ref}" s="{style}"><v>{value}</v></c>')
            else:
                cells.append(f'<c r="{ref}" s="{style}" t="inlineStr"><is><t xml:space="preserve">'
                             f"{_escape(str(value))}</t></is></c>")
        out.append(f'<row r="{r}">{"".join(cells)}</row>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'{f"<cols>{cols}</cols>" if cols else ""}<sheetData>{"".join(out)}</sheetData></worksheet>'
    )


def write_workbook(tabs, widths=None):
    """tabs: {"Tab name": [[cell, ...], ...]} in tab order (row 1 = header,
    shown bold). widths: {"Tab name": [column widths]}. Returns .xlsx bytes."""
    widths = widths or {}
    names = list(tabs)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES.format(
            sheets="".join(_SHEET_TYPE.format(n=i + 1) for i in range(len(names)))))
        zf.writestr("_rels/.rels", _ROOT_RELS)
        zf.writestr("xl/workbook.xml", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<workbook xmlns="{NS["m"]}" xmlns:r="{NS["r"]}"><sheets>'
            + "".join(f'<sheet name="{_escape(n)}" sheetId="{i + 1}" r:id="rId{i + 1}"/>' for i, n in enumerate(names))
            + "</sheets></workbook>"))
        zf.writestr("xl/_rels/workbook.xml.rels", (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<Relationships xmlns="{NS["rel"]}">'
            + "".join(
                f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/'
                f'relationships/worksheet" Target="worksheets/sheet{i + 1}.xml"/>' for i in range(len(names)))
            + f'<Relationship Id="rId{len(names) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/'
            '2006/relationships/styles" Target="styles.xml"/></Relationships>'))
        zf.writestr("xl/styles.xml", _STYLES)
        for i, name in enumerate(names):
            zf.writestr(f"xl/worksheets/sheet{i + 1}.xml", _sheet_xml(tabs[name], widths.get(name, [])))
    return buf.getvalue()
