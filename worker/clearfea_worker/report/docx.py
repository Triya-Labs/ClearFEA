# SPDX-License-Identifier: AGPL-3.0-or-later
"""Lays a ReportDocument out as a Word file (M7.3, ADR-077).

A4 portrait in one column, so the PDF of M7.4 can follow it page for page: a cover with the logo,
company name, title and title block (or, for a report that opens on its key results, the title
block at the head of the first page; M25.9, ADR-356); then numbered sections with numbered tables
and figures; the title, document number and revision in every page header after the cover and
"Page n of N" in every footer, with the run's id and the start of its content hash under it
(M21.12). Only python-docx's own default template is used, with Arial text.

The look is the approved drawing's (M25.9 follow-up, ADR-356): the title block and the key results
on soft fills without rules, each section's number on a pale badge, tables without a grid (a rule
under the column names and light rules between rows, figures set to the right), figures the
text's full width with their captions under them at the left, and the opening statement of such
a report as one line of small type. Only the look changed: every word and number is as before.
"""

import re
from datetime import datetime
from pathlib import Path
from typing import Any

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor
from docx.table import Table as DocxTable
from docx.text.paragraph import Paragraph as DocxParagraph

from .content import Figure, FigureRow, Heading, Paragraph, ReportDocument, Section, Table, Tiles

#: Page and print sizes.
PAGE_WIDTH, PAGE_HEIGHT = Mm(210), Mm(297)
MARGIN = Mm(20)
TEXT_WIDTH_MM = 170
FIGURE_WIDTH_MM = 170
#: Tallest a figure may print: a picture of the viewer's shape (16 by 10) prints 141 mm wide, so
#: two and their captions share a page with room for a table (M25.9 follow-up).
FIGURE_MAX_HEIGHT_MM = 88
LOGO_HEIGHT_MM = 18
#: The logo's height over a title block that heads the first page (M25.9).
LOGO_IN_LINE_MM = 12
#: How many of the title block's lines, and of the key results, stand side by side.
TITLE_BLOCK_ACROSS = 4
TILES_ACROSS = 4
#: The size of a key result's number.
TILE_PT = 18
LOGO_MAX_WIDTH_MM = 70

#: Tables of up to this many rows are kept on one page.
KEEP_TOGETHER_ROWS = 25

FONT = "Arial"
BODY_PT = 9
TABLE_PT = 8.5
#: Small type: a table's column names, a tile's or title block line's name, the pages' header and
#: footer, and the opening statement's line.
SMALL_PT = 7.5

#: The fill of the title block and of the key results' tiles; the first tile's, a soft violet.
SOFT_FILL = "F2F4F7"
FIRST_TILE_FILL = "ECEDFC"
#: A section number's badge: a pale blue ground under blue figures.
BADGE_FILL = "E4ECFB"
BADGE_TEXT = RGBColor(0x2F, 0x5B, 0xD3)
#: The rule under a table's column names, and the lighter one between its rows.
HEAD_RULE = "C4C9D1"
ROW_RULE = "E3E6EA"
#: The rules under the page header and over the footer.
PAGE_RULE = "DADEE4"
#: The cover page's title block, which keeps its ruled table (options saved before M25.9).
HEADER_FILL = "E8ECF2"
DARK = RGBColor(0x11, 0x18, 0x27)
MUTED = RGBColor(0x6B, 0x72, 0x80)


def write_docx(document: ReportDocument, files: Path, path: Path, generated_at: str) -> int:
    """Writes the report to `path`, reading figures and the logo from `files`. Returns how many
    figures it placed."""
    doc = Document()
    _styles(doc)
    _page(doc)
    _properties(doc, document, generated_at)
    if document.cover_in_line:
        # A report that opens on its key results (M25.9, ADR-356): the title block heads the
        # first page, which carries the header and footer like every other.
        _header_footer(doc.sections[0], document)
        _title_block(doc, document, files)
    else:
        _cover(doc, document, files)
        body = doc.add_section(WD_SECTION.NEW_PAGE)
        body.different_first_page_header_footer = False
        _header_footer(body, document)
    tables = figures = number = 0
    for section in document.sections:
        if section.statement and document.cover_in_line:
            # The opening statement as the drawing's one line of small type, unnumbered, its
            # title leading its words as written.
            _statement(doc, section)
            continue
        number += 1
        _section_heading(doc, number, section.title)
        for block in section.blocks:
            if isinstance(block, Heading):
                doc.add_heading(block.text, level=2)
            elif isinstance(block, Paragraph):
                _paragraph(doc, block)
            elif isinstance(block, Table):
                tables += 1
                _table(doc, block, tables)
            elif isinstance(block, Figure):
                figures += 1
                _figure(doc, block, figures, files)
            elif isinstance(block, FigureRow):
                _figure_row(doc, block, figures + 1, files)
                figures += len(block.figures)
            elif isinstance(block, Tiles):
                _tiles(doc, block)
    doc.save(str(path))
    return figures


def _styles(doc: Document) -> None:  # type: ignore[valid-type]
    styles = doc.styles
    normal = styles["Normal"]
    normal.font.name = FONT
    normal.font.size = Pt(BODY_PT)
    normal.font.color.rgb = DARK
    _east_asian(normal.element, FONT)
    normal.paragraph_format.space_after = Pt(3)
    normal.paragraph_format.line_spacing = 1.12
    for name, size, before in (("Heading 1", 13, 12), ("Heading 2", 10, 8), ("Title", 24, 0)):
        style = styles[name]
        style.font.name = FONT
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = DARK
        _east_asian(style.element, FONT)
        style.paragraph_format.space_before = Pt(before)
        style.paragraph_format.space_after = Pt(6 if name == "Heading 1" else 4)
        style.paragraph_format.keep_with_next = True
    # The default template's Title style draws a rule under the title; the drawing's has none.
    title_ppr = styles["Title"].element.find(qn("w:pPr"))
    if title_ppr is not None:
        for rule in title_ppr.findall(qn("w:pBdr")):
            title_ppr.remove(rule)
    caption = styles["Caption"]
    caption.font.name = FONT
    caption.font.size = Pt(8)
    caption.font.bold = False
    caption.font.italic = False
    caption.font.color.rgb = MUTED
    caption.paragraph_format.space_after = Pt(8)


def _east_asian(element, font: str) -> None:
    """Sets the font for every script, so Word does not swap in another for symbols like σ."""
    rpr = element.get_or_add_rPr()
    fonts = rpr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.append(fonts)
    for attr in ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs"):
        fonts.set(qn(attr), font)
    for attr in ("w:asciiTheme", "w:hAnsiTheme", "w:eastAsiaTheme", "w:cstheme"):
        fonts.attrib.pop(qn(attr), None)


def _page(doc: Document) -> None:  # type: ignore[valid-type]
    section = doc.sections[0]
    section.page_width, section.page_height = PAGE_WIDTH, PAGE_HEIGHT
    for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
        setattr(section, side, MARGIN)
    section.header_distance = section.footer_distance = Mm(10)


def _properties(doc: Document, document: ReportDocument, generated_at: str) -> None:  # type: ignore[valid-type]
    props = doc.core_properties
    moment = datetime.fromisoformat(generated_at.replace("Z", "+00:00")).replace(tzinfo=None)
    props.title = document.title
    props.subject = "Finite element analysis report"
    props.author = document.company or "ClearFEA"
    props.last_modified_by = "ClearFEA"
    props.comments = "Made by ClearFEA from a solved run."
    props.keywords = ""
    props.category = ""
    props.revision = 1
    props.created = props.modified = moment
    props.last_printed = moment


def _cover(doc: Document, document: ReportDocument, files: Path) -> None:  # type: ignore[valid-type]
    if document.logo is not None and document.logo_size is not None:
        width, height = document.logo_size
        logo_height = min(LOGO_HEIGHT_MM, LOGO_MAX_WIDTH_MM * height / width)
        doc.add_paragraph().add_run().add_picture(
            str(files / document.logo), height=Mm(logo_height)
        )
    if document.company:
        company = doc.add_paragraph()
        run = company.add_run(document.company)
        run.font.size = Pt(12)
        run.bold = True
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_before = Pt(90)
    doc.add_paragraph(document.title, style="Title")
    subtitle = doc.add_paragraph()
    subtitle.add_run("Finite element analysis report").font.size = Pt(13)
    subtitle.paragraph_format.space_after = Pt(30)
    table = doc.add_table(rows=0, cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    table.style = doc.styles["Table Grid"]
    for line in document.cover:
        cells = table.add_row().cells
        _cell(cells[0], line.label, bold=True, fill=HEADER_FILL)
        _cell(cells[1], line.value)
    _widths(table, [1, 2], 120)


def _title_block(doc: Document, document: ReportDocument, files: Path) -> None:  # type: ignore[valid-type]
    """The title block at the head of the first page (M25.9): the logo and company, the title with
    the kind of report and the analysis under it, and the other lines on one soft block of up to
    four across, each name in small type over its value."""
    if document.logo is not None and document.logo_size is not None:
        width, height = document.logo_size
        logo_height = min(LOGO_IN_LINE_MM, LOGO_MAX_WIDTH_MM * height / width)
        doc.add_paragraph().add_run().add_picture(
            str(files / document.logo), height=Mm(logo_height)
        )
    if document.company:
        company = doc.add_paragraph()
        run = company.add_run(document.company)
        run.font.size = Pt(11)
        run.bold = True
    title = doc.add_paragraph(document.title, style="Title")
    title.paragraph_format.space_before = Pt(8)
    title.paragraph_format.space_after = Pt(2)
    analysis = next((line.value for line in document.cover if line.label == "Analysis"), "")
    subtitle = doc.add_paragraph()
    words = "Finite element analysis report" + (f" · {analysis}" if analysis else "")
    run = subtitle.add_run(words)
    run.font.size = Pt(11)
    run.font.color.rgb = MUTED
    subtitle.paragraph_format.space_after = Pt(10)
    lines = [line for line in document.cover if line.label != "Analysis"]
    rows = [lines[i : i + TITLE_BLOCK_ACROSS] for i in range(0, len(lines), TITLE_BLOCK_ACROSS)]
    if not rows:
        return
    table = doc.add_table(rows=len(rows), cols=TITLE_BLOCK_ACROSS)
    table.alignment = WD_TABLE_ALIGNMENT.LEFT
    _borders(table, {})
    _padding(table, top=100, bottom=100, side=160)
    _inset(table, 160)
    for cells, row in zip(table.rows, rows, strict=True):
        for index, cell in enumerate(cells.cells):
            _fill(cell, SOFT_FILL)
            if index < len(row):
                _named_value(cell, row[index].label, row[index].value)
    _widths(table, [1] * TITLE_BLOCK_ACROSS, TEXT_WIDTH_MM)
    _gap(doc, 4)


def _tiles(doc: Document, block: Tiles) -> None:  # type: ignore[valid-type]
    """The key results (M25.9): rows of up to four soft tiles, each its name in small type, its
    value large with the unit beside it, and a few words under it. Wide white rules between the
    cells stand the tiles apart."""
    white = {"val": "single", "sz": "48", "color": "FFFFFF"}
    for start in range(0, len(block.tiles), TILES_ACROSS):
        row = block.tiles[start : start + TILES_ACROSS]
        table = doc.add_table(rows=1, cols=len(row))
        table.alignment = WD_TABLE_ALIGNMENT.LEFT
        _borders(table, {side: white for side in ("top", "bottom", "insideV")})
        _padding(table, top=110, bottom=110, side=150)
        _inset(table, 150)
        for index, (cell, tile) in enumerate(zip(table.rows[0].cells, row, strict=True)):
            _fill(cell, FIRST_TILE_FILL if start == 0 and index == 0 else SOFT_FILL)
            label = cell.paragraphs[0]
            _tight(label, after=3)
            _small(label.add_run(tile.label))
            value = cell.add_paragraph()
            _tight(value, after=0)
            number = value.add_run(tile.value)
            number.font.size = Pt(TILE_PT)
            number.bold = True
            number.font.color.rgb = DARK
            if tile.unit:
                unit = value.add_run(f" {tile.unit}")
                unit.font.size = Pt(TABLE_PT)
                unit.font.color.rgb = MUTED
            if tile.note:
                note = cell.add_paragraph()
                _tight(note, after=0)
                _small(note.add_run(tile.note))
        _widths(table, [1] * len(row), TEXT_WIDTH_MM * len(row) / TILES_ACROSS)
    _gap(doc, 4)


def _figure_row(doc: Document, block: FigureRow, first: int, files: Path) -> None:  # type: ignore[valid-type]
    """Figures side by side in a table without rules, each with its own number and caption."""
    count = len(block.figures)
    table = doc.add_table(rows=2, cols=count)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    _padding(table, top=0, bottom=0, side=60)
    width = TEXT_WIDTH_MM / count
    for index, figure in enumerate(block.figures):
        picture = table.rows[0].cells[index].paragraphs[0]
        picture.paragraph_format.keep_with_next = True
        _tight(picture, after=3)
        picture.add_run().add_picture(str(files / figure.file), width=Mm(width - 3))
        caption = table.rows[1].cells[index].paragraphs[0]
        caption.style = doc.styles["Caption"]
        caption.paragraph_format.line_spacing = 1.1
        caption.add_run(f"Figure {first + index}. {figure.caption}")
    _widths(table, [1] * count, TEXT_WIDTH_MM)


def _header_footer(section, document: ReportDocument) -> None:
    section.header.is_linked_to_previous = False
    section.footer.is_linked_to_previous = False
    header = section.header.paragraphs[0]
    header.text = ""
    _small(header.add_run(document.header))
    _rule(header, "bottom")
    footer = section.footer.paragraphs[0]
    footer.text = ""
    # The Footer style's own centre stop would catch the tab before the right one.
    for stop in (Mm(82.55), Mm(165.1)):
        footer.paragraph_format.tab_stops.add_tab_stop(stop, WD_TAB_ALIGNMENT.CLEAR)
    footer.paragraph_format.tab_stops.add_tab_stop(Mm(TEXT_WIDTH_MM), WD_TAB_ALIGNMENT.RIGHT)
    left = document.company + "  ·  " if document.company else ""
    _small(footer.add_run(f"{left}Made with ClearFEA\tPage "))
    _field(footer, "PAGE")
    _small(footer.add_run(" of "))
    _field(footer, "NUMPAGES")
    _rule(footer, "top")
    if document.footer:
        # The run's id and the start of its content hash on every page (SPEC 12.4; M21.12,
        # ADR-305), so a printed page can be matched to the stored run.
        run_line = section.footer.add_paragraph()
        run_line.paragraph_format.space_before = Pt(2)
        stamp = run_line.add_run(document.footer)
        stamp.font.size = Pt(7)
        stamp.font.color.rgb = MUTED


#: Characters an XML 1.0 document, and so a Word file, cannot hold (python-docx refuses them): the
#: control characters but tab, line feed and carriage return, U+FFFE, U+FFFF and lone surrogates.
_NOT_IN_XML = re.compile("[\x00-\x08\x0e-\x1f\ufffe\uffff\ud800-\udfff]")


def printable(value: Any) -> Any:
    """`value` (the report job's parameters as JSON) with every text a Word file can hold: a
    vertical tab or form feed becomes a line break, as a word processor means it, and every other
    character XML cannot hold is left out (M21.12 second read)."""
    if isinstance(value, str):
        return _NOT_IN_XML.sub("", value.replace("\v", "\n").replace("\f", "\n"))
    if isinstance(value, list):
        return [printable(item) for item in value]
    if isinstance(value, dict):
        return {key: printable(item) for key, item in value.items()}
    return value


def _field(paragraph: DocxParagraph, code: str) -> None:
    """A Word field such as PAGE, with a placeholder value until Word or LibreOffice updates it."""

    def part(kind: str, text: str | None = None) -> None:
        run = paragraph.add_run()
        _small(run)
        if kind in ("begin", "separate", "end"):
            char = OxmlElement("w:fldChar")
            char.set(qn("w:fldCharType"), kind)
            run._r.append(char)
        else:
            element = OxmlElement(kind)
            element.set(qn("xml:space"), "preserve")
            element.text = text
            run._r.append(element)

    part("begin")
    part("w:instrText", f" {code} ")
    part("separate")
    part("w:t", "1")
    part("end")


def _rule(paragraph: DocxParagraph, side: str) -> None:
    ppr = paragraph._p.get_or_add_pPr()
    borders = OxmlElement("w:pBdr")
    line = OxmlElement(f"w:{side}")
    for key, value in (
        ("w:val", "single"),
        ("w:sz", "4"),
        ("w:space", "6"),
        ("w:color", PAGE_RULE),
    ):
        line.set(qn(key), value)
    borders.append(line)
    ppr.append(borders)


def _paragraph(doc: Document, block: Paragraph) -> None:  # type: ignore[valid-type]
    paragraph = doc.add_paragraph(block.text)
    if block.style == "note":
        # A statement or note set apart from the body: in the muted colour behind a light rule
        # at its left, rather than on a grey ground.
        for run in paragraph.runs:
            run.font.size = Pt(8)
            run.font.color.rgb = MUTED
        _left_rule(paragraph)
        paragraph.paragraph_format.space_after = Pt(5)


def _left_rule(paragraph: DocxParagraph) -> None:
    ppr = paragraph._p.get_or_add_pPr()
    borders = OxmlElement("w:pBdr")
    line = OxmlElement("w:left")
    for key, value in (
        ("w:val", "single"),
        ("w:sz", "12"),
        ("w:space", "6"),
        ("w:color", ROW_RULE),
    ):
        line.set(qn(key), value)
    borders.append(line)
    ppr.append(borders)
    paragraph.paragraph_format.left_indent = Mm(2.5)


def _statement(doc: Document, section: Section) -> None:  # type: ignore[valid-type]
    """The opening statement in small type, its title leading its words, unnumbered."""
    for block in section.blocks:
        text = block.text if isinstance(block, Paragraph) else ""
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.space_before = Pt(4)
        paragraph.paragraph_format.space_after = Pt(6)
        lead = paragraph.add_run(f"{section.title}. ")
        _small(lead)
        lead.bold = True
        _small(paragraph.add_run(text))


def _section_heading(doc: Document, number: int, title: str) -> None:  # type: ignore[valid-type]
    """A numbered section's heading: its number on a pale badge, then its title. Its text is still
    "1  Title", which the PDF's bookmarks are written from."""
    heading = doc.add_heading(level=1)
    badge = heading.add_run(str(number))
    badge.font.size = Pt(9)
    badge.font.color.rgb = BADGE_TEXT
    rpr = badge._r.get_or_add_rPr()
    # A border of the ground's own colour pads the badge on every side.
    border = OxmlElement("w:bdr")
    for key, value in (
        ("w:val", "single"),
        ("w:sz", "4"),
        ("w:space", "3"),
        ("w:color", BADGE_FILL),
    ):
        border.set(qn(key), value)
    rpr.append(border)
    shading = OxmlElement("w:shd")
    for key, value in (("w:val", "clear"), ("w:color", "auto"), ("w:fill", BADGE_FILL)):
        shading.set(qn(key), value)
    rpr.append(shading)
    heading.add_run("  " + title)


#: A cell that holds a number alone (a sign, digits, a decimal point, an exponent, a percent): its
#: column is set to the right, as figures are read.
_NUMBER = re.compile(r"^[−\-+]?\d[\d ,]*(\.\d+)?([eE][−\-+]?\d+)?( ?%)?$")


def _table(doc: Document, block: Table, number: int) -> None:  # type: ignore[valid-type]
    caption = doc.add_paragraph(f"Table {number}. {block.caption}", style="Caption")
    caption.paragraph_format.keep_with_next = True
    caption.paragraph_format.space_before = Pt(6)
    caption.paragraph_format.space_after = Pt(3)
    table = doc.add_table(rows=1, cols=len(block.columns))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    # No grid: a rule under the column names, a lighter one between rows and under the last.
    light = {"val": "single", "sz": "4", "color": ROW_RULE}
    _borders(table, {"insideH": light, "bottom": light})
    _padding(table, top=35, bottom=35, side=100)
    numeric = [
        any(row[i] for row in block.rows)
        and all(not row[i] or _NUMBER.match(row[i]) for row in block.rows)
        for i in range(len(block.columns))
    ]
    for index, (cell, text) in enumerate(zip(table.rows[0].cells, block.columns, strict=True)):
        _cell(cell, text, muted=True, right=numeric[index])
        _cell_rule(cell, "bottom", HEAD_RULE, "6")
    _repeat_header(table)
    for row in block.rows:
        cells = table.add_row().cells
        for index, (cell, text) in enumerate(zip(cells, row, strict=True)):
            _cell(cell, text, right=numeric[index])
    if len(block.rows) <= KEEP_TOGETHER_ROWS:
        # Each row kept with the next keeps a short table on one page.
        for row in table.rows[:-1]:
            for cell in row.cells:
                for paragraph in cell.paragraphs:
                    paragraph.paragraph_format.keep_with_next = True
    _widths(table, block.widths or [1] * len(block.columns), TEXT_WIDTH_MM)
    _gap(doc, 6)


def _cell(
    cell,
    text: str,
    bold: bool = False,
    fill: str | None = None,
    muted: bool = False,
    right: bool = False,
) -> None:
    paragraph = cell.paragraphs[0]
    _tight(paragraph, after=1)
    if right:
        paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = paragraph.add_run(text)
    run.font.size = Pt(TABLE_PT)
    run.bold = bold
    if muted:
        run.font.color.rgb = MUTED
    if fill is not None:
        _fill(cell, fill)


def _fill(cell, fill: str) -> None:
    shading = OxmlElement("w:shd")
    for key, value in (("w:val", "clear"), ("w:color", "auto"), ("w:fill", fill)):
        shading.set(qn(key), value)
    cell._tc.get_or_add_tcPr().append(shading)


def _cell_rule(cell, side: str, color: str, size: str) -> None:
    borders = OxmlElement("w:tcBorders")
    line = OxmlElement(f"w:{side}")
    for key, value in (("w:val", "single"), ("w:sz", size), ("w:space", "0"), ("w:color", color)):
        line.set(qn(key), value)
    borders.append(line)
    cell._tc.get_or_add_tcPr().append(borders)


def _borders(table: DocxTable, lines: dict[str, dict[str, str]]) -> None:
    """The table's own rules: those named in `lines`, none on the other sides."""
    tblpr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        line = OxmlElement(f"w:{side}")
        attrs = lines.get(side, {"val": "nil"})
        for key, value in attrs.items():
            line.set(qn(f"w:{key}"), value)
        if "sz" in attrs:
            line.set(qn("w:space"), "0")
        borders.append(line)
    tblpr.append(borders)


def _inset(table: DocxTable, side: int) -> None:
    """Moves a filled table right by its cells' side padding, so its fill starts at the text's
    margin, as the drawing's soft blocks do, rather than in the margin with its text at it."""
    indent = OxmlElement("w:tblInd")
    indent.set(qn("w:w"), str(side))
    indent.set(qn("w:type"), "dxa")
    table._tbl.tblPr.append(indent)


def _padding(table: DocxTable, top: int, bottom: int, side: int) -> None:
    """Every cell's padding, in twentieths of a point."""
    margins = OxmlElement("w:tblCellMar")
    for name, value in (("top", top), ("left", side), ("bottom", bottom), ("right", side)):
        edge = OxmlElement(f"w:{name}")
        edge.set(qn("w:w"), str(value))
        edge.set(qn("w:type"), "dxa")
        margins.append(edge)
    table._tbl.tblPr.append(margins)


def _tight(paragraph: DocxParagraph, after: float) -> None:
    paragraph.paragraph_format.space_before = Pt(0)
    paragraph.paragraph_format.space_after = Pt(after)
    paragraph.paragraph_format.line_spacing = 1.0


def _small(run) -> None:
    run.font.size = Pt(SMALL_PT)
    run.font.color.rgb = MUTED


def _named_value(cell, name: str, value: str) -> None:
    """A title block line: its name in small type over its value."""
    label = cell.paragraphs[0]
    _tight(label, after=2)
    _small(label.add_run(name))
    line = cell.add_paragraph()
    _tight(line, after=0)
    line.add_run(value).font.size = Pt(BODY_PT)


def _gap(doc: Document, points: float) -> None:  # type: ignore[valid-type]
    """A short empty paragraph after a table, so the next table does not join it."""
    gap = doc.add_paragraph()
    gap.paragraph_format.space_before = Pt(0)
    gap.paragraph_format.space_after = Pt(0)
    gap.paragraph_format.line_spacing = Pt(points)


def _repeat_header(table: DocxTable) -> None:
    trpr = table.rows[0]._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    trpr.append(header)


def _widths(table: DocxTable, weights: list[float], total_mm: float) -> None:
    """Fixed column widths in proportion to `weights`, set on every cell as Word expects."""
    table.autofit = False
    total = sum(weights)
    widths = [Mm(total_mm * w / total) for w in weights]
    for row in table.rows:
        for cell, width in zip(row.cells, widths, strict=True):
            cell.width = width
    for column, width in zip(table.columns, widths, strict=True):
        column.width = width


def _figure(doc: Document, block: Figure, number: int, files: Path) -> None:  # type: ignore[valid-type]
    width = float(FIGURE_WIDTH_MM)
    if width * block.height / block.width > FIGURE_MAX_HEIGHT_MM:
        width = FIGURE_MAX_HEIGHT_MM * block.width / block.height
    picture = doc.add_paragraph()
    picture.alignment = WD_ALIGN_PARAGRAPH.CENTER
    picture.paragraph_format.keep_with_next = True
    picture.paragraph_format.space_before = Pt(6)
    picture.paragraph_format.space_after = Pt(3)
    picture.add_run().add_picture(str(files / block.file), width=Mm(width))
    doc.add_paragraph(f"Figure {number}. {block.caption}", style="Caption")
