"""Structured Markdown math normalization and dependency-free DOCX formula rendering.

This replaces two former flat modules so the backend keeps a single-directory
budget of at most ten Python files. Formula source storage is never rewritten.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Iterable, Literal
from xml.sax.saxutils import escape


SegmentKind = Literal["text", "block"]


@dataclass(frozen=True)
class Segment:
    kind: SegmentKind
    text: str = ""
    content: str = ""


@dataclass(frozen=True)
class ContainerPrefix:
    line_prefix: str
    continuation_prefix: str
    body: str


_FENCE_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_FENCE_CLOSE_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$")
_CONTAINER_RE = re.compile(
    r"^([ ]{0,3})((?:>[ \t]?)*)((?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?)|(?:\d+[.)][ \t]+))?"
)


def _split_keep_eol(markdown: str) -> list[tuple[str, str]]:
    """内部辅助：拆分keepeol。"""
    parts: list[tuple[str, str]] = []
    start = 0
    index = 0
    while index < len(markdown):
        char = markdown[index]
        if char not in "\r\n":
            index += 1
            continue
        eol = "\r\n" if char == "\r" and index + 1 < len(markdown) and markdown[index + 1] == "\n" else char
        parts.append((markdown[start:index], eol))
        index += len(eol)
        start = index
    if start <= len(markdown):
        parts.append((markdown[start:], ""))
    return parts


def _parse_fence_open(line: str) -> tuple[str, int] | None:
    """内部辅助：解析fence打开。"""
    match = _FENCE_RE.match(line)
    if not match:
        return None
    fence = match.group(1)
    return fence[0], len(fence)


def _is_fence_close(line: str, fence: tuple[str, int]) -> bool:
    """内部辅助：判断是否fence关闭。"""
    match = _FENCE_CLOSE_RE.match(line)
    if not match:
        return False
    marker = match.group(1)
    return marker[0] == fence[0] and len(marker) >= fence[1]


def parse_container_prefix(raw: str) -> ContainerPrefix:
    """解析containerprefix。"""
    match = _CONTAINER_RE.match(raw)
    if not match:
        return ContainerPrefix("", "", raw)
    spaces = match.group(1) or ""
    quotes = match.group(2) or ""
    list_marker = match.group(3) or ""
    line_prefix = spaces + quotes + list_marker
    if not line_prefix:
        return ContainerPrefix("", "", raw)
    continuation = spaces
    if quotes:
        continuation += "> " * quotes.count(">")
    if list_marker:
        continuation += " " * len(list_marker)
    return ContainerPrefix(line_prefix, continuation, raw[len(line_prefix) :])


def _find_inline_code_end(body: str, start: int) -> int:
    """内部辅助：查找inline验证码end。"""
    run_length = 1
    while start + run_length < len(body) and body[start + run_length] == "`":
        run_length += 1
    closing = body.find("`" * run_length, start + run_length)
    return closing + run_length if closing >= 0 else -1


def _find_closing_double(body: str, start: int) -> int:
    """内部辅助：查找closingdouble。"""
    index = start
    while index < len(body):
        if body[index] == "\\" and index + 1 < len(body) and body[index + 1] == "$":
            index += 2
            continue
        if body.startswith("$$", index):
            return index
        index += 1
    return -1


def iter_segments(body: str) -> list[Segment]:
    """处理iter语音分段列表。"""
    segments: list[Segment] = []
    text: list[str] = []
    index = 0
    while index < len(body):
        char = body[index]
        if char == "`":
            end = _find_inline_code_end(body, index)
            if end >= 0:
                text.append(body[index:end])
                index = end
                continue
            text.append(char)
            index += 1
            continue
        if char == "\\" and index + 1 < len(body) and body[index + 1] == "$":
            text.append("\\$")
            index += 2
            continue
        if body.startswith("$$", index):
            closing = _find_closing_double(body, index + 2)
            if closing >= 0:
                content = body[index + 2 : closing]
                if content.strip():
                    if text:
                        segments.append(Segment("text", "".join(text)))
                        text = []
                    segments.append(Segment("block", content=content))
                    index = closing + 2
                    continue
                text.append(r"\$\$" + body[index + 2 : closing] + r"\$\$")
                index = closing + 2
                continue
            text.append(r"\$\$")
            index += 2
            continue
        text.append(char)
        index += 1
    if text:
        segments.append(Segment("text", "".join(text)))
    return segments


def _trim_right(value: str) -> str:
    """内部辅助：裁剪right。"""
    return value.rstrip(" \t")


def _rewrite_line(raw: str, eol: str) -> str:
    """内部辅助：重写line。"""
    prefix = parse_container_prefix(raw)
    segments = iter_segments(prefix.body)
    if not any(segment.kind == "block" for segment in segments):
        reconstructed = "".join(segment.text for segment in segments)
        if reconstructed == prefix.body:
            return raw + eol
        return prefix.line_prefix + reconstructed + eol

    output: list[str] = []
    pending = ""
    saw_block = False

    def flush_text(continuation: str) -> None:
        """刷盘同步文本。"""
        nonlocal pending
        value = _trim_right(pending)
        if not value.strip():
            pending = ""
            return
        output.append(continuation + value.lstrip(" \t"))
        pending = ""

    for segment in segments:
        if segment.kind == "text":
            pending += segment.text
            continue
        formula = segment.content.strip()
        if pending.strip():
            open_prefix = prefix.continuation_prefix
        elif saw_block:
            open_prefix = prefix.continuation_prefix
        else:
            open_prefix = prefix.line_prefix
        flush_text(prefix.continuation_prefix if saw_block else prefix.line_prefix)
        output.append(f"{open_prefix}$$")
        for line in re.split(r"\r?\n", formula):
            output.append(prefix.continuation_prefix + line.strip())
        output.append(f"{prefix.continuation_prefix}$$")
        saw_block = True
    flush_text(prefix.continuation_prefix if saw_block else prefix.line_prefix)

    if not output:
        return raw + eol
    separator = eol or "\n"
    return separator.join(output) + eol


def _is_standalone_delimiter(content: str) -> bool:
    """内部辅助：判断是否standalonedelimiter。"""
    return parse_container_prefix(content).body.strip() == "$$"


def _has_later_delimiter(parts: list[tuple[str, str]], start: int) -> bool:
    """内部辅助：判断是否包含laterdelimiter。"""
    return any(_is_standalone_delimiter(parts[index][0]) for index in range(start + 1, len(parts)))


def normalize_block_math(markdown: str, *, streaming: bool = False) -> str:
    """规范化要点块数学公式（Return Markdown with same-line block formulas on their own lines.）。"""

    if not isinstance(markdown, str):
        return ""
    try:
        parts = _split_keep_eol(markdown)
        fence: tuple[str, int] | None = None
        block_open = False
        output: list[str] = []
        for index, (content, eol) in enumerate(parts):
            if fence is not None:
                output.append(content + eol)
                if _is_fence_close(content, fence):
                    fence = None
                continue
            opening = _parse_fence_open(content)
            if opening is not None:
                fence = opening
                output.append(content + eol)
                continue
            if block_open:
                output.append(content + eol)
                if _is_standalone_delimiter(content):
                    block_open = False
                continue
            if _is_standalone_delimiter(content):
                if _has_later_delimiter(parts, index):
                    block_open = True
                    output.append(content + eol)
                else:
                    output.append(parse_container_prefix(content).line_prefix + r"\$\$" + eol)
                continue
            output.append(_rewrite_line(content, eol))
        return "".join(output)
    except Exception:
        return markdown


def block_math_contents(markdown: str) -> list[str]:
    """处理要点块数学公式contents（Return block formulas after normalization, in document order.）。"""

    normalized = normalize_block_math(markdown)
    contents: list[str] = []
    lines = normalized.splitlines()
    index = 0
    while index < len(lines):
        if lines[index].strip() == "$$":
            index += 1
            body: list[str] = []
            while index < len(lines) and lines[index].strip() != "$$":
                body.append(lines[index])
                index += 1
            if index < len(lines):
                contents.append("\n".join(body).strip())
        index += 1
    return contents

# ---------------------------------------------------------------------------
# DOCX formula rendering
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ExportFonts:
    latin: str = "Times New Roman"
    east_asia: str = "Microsoft YaHei"
    mono: str = "Consolas"
    math: str = "Cambria Math"
    body_size: float = 10.5


FONTS = ExportFonts()

GREEK = {
    "alpha": "α",
    "beta": "β",
    "gamma": "γ",
    "delta": "δ",
    "epsilon": "ε",
    "varepsilon": "ε",
    "zeta": "ζ",
    "eta": "η",
    "theta": "θ",
    "vartheta": "ϑ",
    "iota": "ι",
    "kappa": "κ",
    "lambda": "λ",
    "mu": "μ",
    "nu": "ν",
    "xi": "ξ",
    "omicron": "ο",
    "pi": "π",
    "rho": "ρ",
    "sigma": "σ",
    "tau": "τ",
    "upsilon": "υ",
    "phi": "φ",
    "varphi": "φ",
    "chi": "χ",
    "psi": "ψ",
    "omega": "ω",
    "Gamma": "Γ",
    "Delta": "Δ",
    "Theta": "Θ",
    "Lambda": "Λ",
    "Xi": "Ξ",
    "Pi": "Π",
    "Sigma": "Σ",
    "Upsilon": "Υ",
    "Phi": "Φ",
    "Psi": "Ψ",
    "Omega": "Ω",
}

OPERATORS = {
    "nabla": "∇",
    "partial": "∂",
    "cdot": "·",
    "times": "×",
    "div": "÷",
    "pm": "±",
    "mp": "∓",
    "leq": "≤",
    "le": "≤",
    "geq": "≥",
    "ge": "≥",
    "neq": "≠",
    "ne": "≠",
    "approx": "≈",
    "equiv": "≡",
    "infty": "∞",
    "rightarrow": "→",
    "to": "→",
    "leftarrow": "←",
    "Rightarrow": "⇒",
    "Leftarrow": "⇐",
    "leftrightarrow": "↔",
    "cdots": "⋯",
    "ldots": "…",
    "dots": "…",
    "propto": "∝",
    "in": "∈",
    "notin": "∉",
    "subset": "⊂",
    "supset": "⊃",
    "cup": "∪",
    "cap": "∩",
    "forall": "∀",
    "exists": "∃",
    "angle": "∠",
    "degree": "°",
    "prime": "′",
}

FUNCTIONS = {
    "sin",
    "cos",
    "tan",
    "cot",
    "sec",
    "csc",
    "arcsin",
    "arccos",
    "arctan",
    "sinh",
    "cosh",
    "tanh",
    "log",
    "ln",
    "exp",
    "max",
    "min",
    "sup",
    "inf",
    "det",
}

NARY = {
    "sum": "∑",
    "prod": "∏",
    "coprod": "∐",
    "int": "∫",
    "iint": "∬",
    "iiint": "∭",
    "oint": "∮",
    "lim": "lim",
}

MATRIX_ENVS = {"matrix", "bmatrix", "pmatrix", "vmatrix", "Vmatrix", "cases"}


class UnsupportedLatex(Exception):
    pass


def _m_run(text: str, style: str = "p") -> str:
    """内部辅助：处理m执行。"""
    if not text:
        return ""
    return (
        f'<m:r><m:rPr><m:sty m:val="{style}"/></m:rPr>'
        f'<w:rPr><w:rFonts w:ascii="{FONTS.math}" w:hAnsi="{FONTS.math}" '
        f'w:eastAsia="{FONTS.east_asia}"/></w:rPr>'
        f'<m:t xml:space="preserve">{escape(text)}</m:t></m:r>'
    )


def _m_fraction(numerator: str, denominator: str) -> str:
    """内部辅助：处理mfraction。"""
    return (
        "<m:f><m:fPr><m:type m:val=\"bar\"/></m:fPr>"
        f"<m:num>{numerator}</m:num><m:den>{denominator}</m:den></m:f>"
    )


def _m_delimited(begin: str, end: str, inner: str) -> str:
    """内部辅助：处理mdelimited。"""
    quote_map = {'"': "&quot;"}
    beg_esc = escape(begin, quote_map)
    end_esc = escape(end, quote_map)
    return (
        "<m:d><m:dPr>"
        f'<m:begChr m:val="{beg_esc}"/>'
        f'<m:endChr m:val="{end_esc}"/>'
        "</m:dPr>"
        f"<m:e>{inner}</m:e></m:d>"
    )


def _m_matrix(rows: list[list[str]]) -> str:
    """内部辅助：处理mmatrix。"""
    columns = max((len(row) for row in rows), default=1)
    row_xml = "".join(
        "<m:mr>" + "".join(f"<m:e>{cell}</m:e>" for cell in row) + "</m:mr>" for row in rows
    )
    return (
        "<m:m><m:mPr><m:mcs><m:mc><m:mcPr>"
        f'<m:count m:val="{columns}"/><m:mcJc m:val="center"/>'
        "</m:mcPr></m:mc></m:mcs></m:mPr>"
        f"{row_xml}</m:m>"
    )


def _m_nary(char: str, sub: str, sup: str, operand: str) -> str:
    """内部辅助：处理mnary。"""
    properties = [f'<m:chr m:val="{char}"/>', '<m:limLoc m:val="undOvr"/>']
    if not sub:
        properties.append('<m:subHide m:val="1"/>')
    if not sup:
        properties.append('<m:supHide m:val="1"/>')
    return (
        f"<m:nary><m:naryPr>{''.join(properties)}</m:naryPr>"
        f"<m:sub>{sub}</m:sub><m:sup>{sup}</m:sup><m:e>{operand}</m:e></m:nary>"
    )


class LatexParser:
    def __init__(self, latex: str):
        """初始化实例状态与内部属性。"""
        self.source = latex
        self.index = 0

    def parse(self) -> str:
        """解析parse。"""
        return self._parse_sequence()

    def _parse_sequence(self, stops: set[str] | None = None) -> str:
        """内部辅助：解析sequence。"""
        stops = stops or set()
        parts: list[str] = []
        while self.index < len(self.source):
            if self._at_stop(stops):
                break
            atom = self._parse_atom()
            parts.append(atom)
        return "".join(parts)

    def _at_stop(self, stops: set[str]) -> bool:
        """内部辅助：处理停止。"""
        if not stops:
            return False
        char = self.source[self.index]
        if char in stops:
            return True
        command = self._peek_command()
        return command in stops

    def _peek_command(self) -> str | None:
        """内部辅助：处理peekcommand。"""
        if not self.source.startswith("\\", self.index):
            return None
        if self.source.startswith("\\\\", self.index):
            return "\\\\"
        index = self.index + 1
        if index < len(self.source) and self.source[index].isalpha():
            while index < len(self.source) and self.source[index].isalpha():
                index += 1
            return self.source[self.index + 1 : index]
        return self.source[self.index : index + 1]

    def _read_command(self) -> str:
        """内部辅助：读取command。"""
        command = self._peek_command()
        if command is None:
            raise UnsupportedLatex("not a command")
        if command == "\\\\":
            self.index += 2
        elif len(command) == 1:
            self.index += 2
        else:
            self.index += 1 + len(command)
        return command

    def _consume_command(self, expected: str) -> None:
        """内部辅助：核销消费command。"""
        command = self._read_command()
        if command != expected:
            raise UnsupportedLatex(f"expected {expected}")

    def _skip_spaces(self) -> None:
        """内部辅助：处理skipspaces。"""
        while self.index < len(self.source) and self.source[self.index].isspace():
            self.index += 1

    def _read_group_raw(self) -> str:
        """内部辅助：读取groupraw。"""
        self._skip_spaces()
        if self.index >= len(self.source) or self.source[self.index] != "{":
            raise UnsupportedLatex("expected group")
        depth = 0
        start = self.index + 1
        index = start
        while index < len(self.source):
            char = self.source[index]
            if char == "\\":
                index += 2
                continue
            if char == "{":
                depth += 1
            elif char == "}":
                if depth == 0:
                    self.index = index + 1
                    return self.source[start:index]
                depth -= 1
            index += 1
        raise UnsupportedLatex("unclosed group")

    def _parse_group(self) -> str:
        """内部辅助：解析group。"""
        self._skip_spaces()
        if self.index >= len(self.source) or self.source[self.index] != "{":
            return self._parse_atom()
        self.index += 1
        content = self._parse_sequence({"}"})
        if self.index >= len(self.source) or self.source[self.index] != "}":
            raise UnsupportedLatex("unclosed math group")
        self.index += 1
        return content

    def _parse_argument(self) -> str:
        """内部辅助：解析argument。"""
        self._skip_spaces()
        if self.index >= len(self.source):
            return ""
        return self._parse_group()

    def _parse_script(self) -> str:
        """内部辅助：解析script。"""
        self._skip_spaces()
        return self._parse_group()

    def _parse_atom(self) -> str:
        """内部辅助：解析atom。"""
        self._skip_spaces()
        if self.index >= len(self.source):
            return ""
        char = self.source[self.index]
        if char == "{":
            base = self._parse_group()
        elif char == "\\":
            base = self._parse_command_atom()
        elif char == "$":
            self.index += 1
            return _m_run("$", "p")
        elif char.isdigit():
            start = self.index
            while self.index < len(self.source) and (
                self.source[self.index].isdigit()
                or (
                    self.source[self.index] == "."
                    and self.index + 1 < len(self.source)
                    and self.source[self.index + 1].isdigit()
                )
            ):
                self.index += 1
            base = _m_run(self.source[start : self.index], "p")
        elif char.isalpha():
            self.index += 1
            base = _m_run(char, "i")
        else:
            self.index += 1
            if char.isspace():
                return ""
            base = _m_run(char, "p")

        sub = ""
        sup = ""
        while self.index < len(self.source):
            self._skip_spaces()
            if self.index >= len(self.source):
                break
            marker = self.source[self.index]
            if marker not in "^_":
                break
            self.index += 1
            script = self._parse_script()
            if marker == "^":
                sup = script
            else:
                sub = script
        if sub and sup:
            return f"<m:sSubSup><m:e>{base}</m:e><m:sub>{sub}</m:sub><m:sup>{sup}</m:sup></m:sSubSup>"
        if sub:
            return f"<m:sSub><m:e>{base}</m:e><m:sub>{sub}</m:sub></m:sSub>"
        if sup:
            return f"<m:sSup><m:e>{base}</m:e><m:sup>{sup}</m:sup></m:sSup>"
        return base

    def _parse_command_atom(self) -> str:
        """内部辅助：解析commandatom。"""
        command = self._read_command()
        if command in ("frac", "dfrac", "tfrac"):
            numerator = self._parse_group()
            denominator = self._parse_group()
            return _m_fraction(numerator, denominator)
        if command == "sqrt":
            self._skip_spaces()
            degree = ""
            if self.index < len(self.source) and self.source[self.index] == "[":
                end = self.source.find("]", self.index + 1)
                if end < 0:
                    raise UnsupportedLatex("unclosed root degree")
                degree = self.source[self.index + 1 : end]
                self.index = end + 1
            argument = self._parse_group()
            if degree:
                return (
                    "<m:rad><m:radPr><m:degHide m:val=\"0\"/></m:radPr>"
                    f"<m:deg>{_m_run(degree, 'p')}</m:deg><m:e>{argument}</m:e></m:rad>"
                )
            return (
                "<m:rad><m:radPr><m:degHide m:val=\"1\"/></m:radPr>"
                f"<m:deg/><m:e>{argument}</m:e></m:rad>"
            )
        if command in ("text", "mathrm", "operatorname"):
            raw = self._read_group_raw()
            return _m_run(raw, "p")
        if command == "mathbf":
            raw = self._read_group_raw()
            return _m_run(raw, "b")
        if command == "mathit":
            raw = self._read_group_raw()
            return _m_run(raw, "i")
        if command in ("vec", "hat", "bar"):
            argument = self._parse_group()
            accent = {"vec": "⃗", "hat": "̂", "bar": "¯"}[command]
            return (
                f"<m:acc><m:accPr><m:chr m:val=\"{accent}\"/></m:accPr>"
                f"<m:e>{argument}</m:e></m:acc>"
            )
        if command == "left":
            begin = self._read_delimiter()
            inner = self._parse_sequence({"right"})
            self._consume_command("right")
            end = self._read_delimiter()
            return _m_delimited(begin, end, inner)
        if command == "begin":
            environment = self._read_group_raw()
            return self._parse_environment(environment)
        if command in NARY:
            sub = ""
            sup = ""
            self._skip_spaces()
            if self.index < len(self.source) and self.source[self.index] == "_":
                self.index += 1
                sub = self._parse_script()
            self._skip_spaces()
            if self.index < len(self.source) and self.source[self.index] == "^":
                self.index += 1
                sup = self._parse_script()
            operand = self._parse_argument() if self.index < len(self.source) else ""
            return _m_nary(NARY[command], sub, sup, operand)
        if command in FUNCTIONS:
            return _m_run(command, "p") + _m_run(" ", "p")
        if command in GREEK:
            return _m_run(GREEK[command], "p" if command[0].isupper() else "i")
        if command in OPERATORS:
            return _m_run(OPERATORS[command], "p")
        if command in ("quad", "qquad"):
            return _m_run("  ", "p")
        if command in (" ", ",", ";", ":", "!"):
            return _m_run(" ", "p")
        if command in ("%", "_", "#", "&", "{", "}", "$"):
            return _m_run(command, "p")
        if command == "\\":
            return _m_run(" ", "p")
        raise UnsupportedLatex(f"unsupported command {command}")

    def _read_delimiter(self) -> str:
        """内部辅助：读取delimiter。"""
        self._skip_spaces()
        if self.index >= len(self.source):
            raise UnsupportedLatex("missing delimiter")
        if self.source[self.index] == "\\":
            command = self._read_command()
            mapping = {"{": "{", "}": "}", "langle": "⟨", "rangle": "⟩", "|": "‖", "vert": "|"}
            if command not in mapping:
                raise UnsupportedLatex(f"unsupported delimiter {command}")
            return mapping[command]
        char = self.source[self.index]
        self.index += 1
        return "" if char == "." else char

    def _parse_environment(self, environment: str) -> str:
        """内部辅助：解析environment。"""
        if environment not in MATRIX_ENVS:
            raise UnsupportedLatex(f"unsupported environment {environment}")
        rows: list[list[str]] = []
        cells: list[str] = []
        while self.index < len(self.source):
            cell = self._parse_sequence({"&", "\\\\", "end"})
            cells.append(cell)
            if self.index < len(self.source) and self.source[self.index] == "&":
                self.index += 1
                continue
            if self.index < len(self.source) and self.source.startswith("\\\\", self.index):
                self.index += 2
                rows.append(cells)
                cells = []
                continue
            if self._peek_command() == "end":
                self._consume_command("end")
                closing = self._read_group_raw()
                if closing != environment:
                    raise UnsupportedLatex("mismatched environment")
                break
            break
        if cells:
            rows.append(cells)

        matrix = _m_matrix(rows)
        if environment == "bmatrix":
            return _m_delimited("[", "]", matrix)
        if environment == "pmatrix":
            return _m_delimited("(", ")", matrix)
        if environment == "vmatrix":
            return _m_delimited("|", "|", matrix)
        if environment == "Vmatrix":
            return _m_delimited("‖", "‖", matrix)
        if environment == "cases":
            return _m_delimited("{", "", matrix)
        return matrix


def _latex_inner(latex: str) -> str | None:
    """内部辅助：处理LaTeX公式inner。"""
    try:
        inner = LatexParser(latex).parse()
    except (UnsupportedLatex, ValueError, IndexError):
        return None
    return inner or None


def latex_to_omml(latex: str):
    """处理LaTeX公式omml（Return an ``m:oMath`` element for supported LaTeX, else ``None``.）。"""

    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls

    inner = _latex_inner(latex)
    if not inner:
        return None
    try:
        return parse_xml(f"<m:oMath {nsdecls('m', 'w')}>{inner}</m:oMath>")
    except Exception:
        return None


def _set_run_fonts(run, *, mono: bool = False, math: bool = False) -> None:
    """内部辅助：设置执行fonts。"""
    from docx.oxml.ns import qn
    from docx.shared import Pt

    latin = FONTS.mono if mono else (FONTS.math if math else FONTS.latin)
    run.font.name = latin
    run.font.size = Pt(FONTS.body_size)
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    rfonts.set(qn("w:ascii"), latin)
    rfonts.set(qn("w:hAnsi"), latin)
    rfonts.set(qn("w:eastAsia"), FONTS.east_asia)


def _add_math_text(paragraph, latex: str) -> None:
    """内部辅助：新增数学公式文本。"""
    run = paragraph.add_run(latex.replace("$$", ""))
    _set_run_fonts(run, math=True)


def add_inline_math_run(paragraph, latex: str) -> None:
    """新增inline数学公式执行。"""
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls

    inner = _latex_inner(latex)
    if not inner:
        _add_math_text(paragraph, latex)
        return
    try:
        paragraph._p.append(parse_xml(f"<m:oMath {nsdecls('m', 'w')}>{inner}</m:oMath>"))
    except Exception:
        _add_math_text(paragraph, latex)


def add_block_math_paragraph(document, latex: str) -> None:
    """新增要点块数学公式paragraph。"""
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import parse_xml
    from docx.oxml.ns import nsdecls

    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    inner = _latex_inner(latex)
    if not inner:
        _add_math_text(paragraph, latex)
        return
    try:
        paragraph._p.append(
            parse_xml(
                f"<m:oMathPara {nsdecls('m', 'w')}><m:oMath>{inner}</m:oMath></m:oMathPara>"
            )
        )
    except Exception:
        _add_math_text(paragraph, latex)


def _inline_segments(text: str) -> list[tuple[str, str]]:
    """内部辅助：处理inline语音分段列表。"""
    segments: list[tuple[str, str]] = []
    buffer: list[str] = []
    index = 0
    while index < len(text):
        char = text[index]
        if char == "`":
            closing = text.find("`", index + 1)
            if closing >= 0:
                buffer.append(text[index : closing + 1])
                index = closing + 1
                continue
        if char == "\\" and index + 1 < len(text) and text[index + 1] == "$":
            buffer.append("\\$")
            index += 2
            continue
        if char == "$" and not text.startswith("$$", index):
            closing = index + 1
            while closing < len(text):
                if text[closing] == "\\" and closing + 1 < len(text) and text[closing + 1] == "$":
                    closing += 2
                    continue
                if text[closing] == "$" and not text.startswith("$$", closing):
                    break
                closing += 1
            if closing < len(text):
                if buffer:
                    segments.append(("text", "".join(buffer)))
                    buffer = []
                segments.append(("math", text[index + 1 : closing]))
                index = closing + 1
                continue
        buffer.append(char)
        index += 1
    if buffer:
        segments.append(("text", "".join(buffer)))
    return segments


def _add_inline_content(paragraph, text: str) -> None:
    """内部辅助：新增inlinecontent。"""
    for kind, value in _inline_segments(text):
        if kind == "math":
            add_inline_math_run(paragraph, value)
        else:
            if value:
                run = paragraph.add_run(value.replace(r"\$", "$"))
                _set_run_fonts(run)


@dataclass
class MarkdownNode:
    kind: str
    text: str = ""
    level: int = 0
    latex: str = ""


@dataclass
class _LineState:
    fence: str | None = None
    buffer: list[str] = field(default_factory=list)


def split_markdown_nodes(markdown: str) -> list[MarkdownNode]:
    """拆分Markdown文档知识节点列表。"""
    normalized = normalize_block_math(markdown)
    lines = normalized.splitlines()
    nodes: list[MarkdownNode] = []
    buffer: list[str] = []
    index = 0

    def flush() -> None:
        """刷盘同步flush。"""
        nonlocal buffer
        if not buffer:
            return
        text = " ".join(part.strip() for part in buffer if part.strip())
        buffer = []
        if text:
            nodes.append(MarkdownNode("paragraph", text=text))

    while index < len(lines):
        raw = lines[index]
        stripped = raw.strip()

        fence_match = re.match(r"^[ \t]{0,3}(`{3,}|~{3,})", raw)
        if fence_match:
            flush()
            marker = fence_match.group(1)[0] * 3
            code: list[str] = []
            index += 1
            while index < len(lines):
                if lines[index].strip().startswith(marker):
                    index += 1
                    break
                code.append(lines[index])
                index += 1
            nodes.append(MarkdownNode("code", text="\n".join(code)))
            continue

        if stripped == "$$":
            flush()
            formula: list[str] = []
            index += 1
            while index < len(lines) and lines[index].strip() != "$$":
                formula.append(lines[index].strip())
                index += 1
            if index < len(lines):
                index += 1
                nodes.append(MarkdownNode("blockMath", latex="\n".join(formula)))
            else:
                nodes.append(MarkdownNode("paragraph", text=" ".join(formula).replace("$$", "")))
            continue

        heading = re.match(r"^[ \t]{0,3}(#{1,6})[ \t]+(.+)$", raw)
        if heading:
            flush()
            nodes.append(
                MarkdownNode("heading", text=heading.group(2).strip(), level=len(heading.group(1)))
            )
            index += 1
            continue

        if not stripped:
            flush()
            index += 1
            continue

        quote = re.match(r"^[ \t]{0,3}>\s?(.*)$", raw)
        if quote:
            flush()
            nodes.append(MarkdownNode("quote", text=quote.group(1)))
            index += 1
            continue

        list_match = re.match(r"^[ \t]{0,3}(?:[-*+]|\d+[.)])[ \t]+(.*)$", raw)
        if list_match:
            flush()
            nodes.append(MarkdownNode("list", text=list_match.group(1)))
            index += 1
            continue

        buffer.append(raw)
        index += 1

    flush()
    return nodes


def configure_document(document) -> None:
    """处理configuredocument。"""
    from docx.oxml.ns import qn
    from docx.shared import Pt

    normal = document.styles["Normal"]
    normal.font.name = FONTS.latin
    normal.font.size = Pt(FONTS.body_size)
    rpr = normal.element.get_or_add_rPr()
    rfonts = rpr.get_or_add_rFonts()
    rfonts.set(qn("w:ascii"), FONTS.latin)
    rfonts.set(qn("w:hAnsi"), FONTS.latin)
    rfonts.set(qn("w:eastAsia"), FONTS.east_asia)

    for style_name in ("Title", "Heading 1", "Heading 2", "Heading 3", "List Bullet", "Quote"):
        try:
            style = document.styles[style_name]
        except KeyError:
            continue
        style.font.name = FONTS.latin
        style_rpr = style.element.get_or_add_rPr()
        style_fonts = style_rpr.get_or_add_rFonts()
        style_fonts.set(qn("w:ascii"), FONTS.latin)
        style_fonts.set(qn("w:hAnsi"), FONTS.latin)
        style_fonts.set(qn("w:eastAsia"), FONTS.east_asia)


def append_markdown(document, markdown: str) -> None:
    """处理appendMarkdown文档。"""
    from docx.shared import Pt

    for node in split_markdown_nodes(markdown):
        if node.kind == "blockMath":
            add_block_math_paragraph(document, node.latex)
            continue
        if node.kind == "heading":
            paragraph = document.add_heading(node.text, level=min(6, max(1, node.level)))
            for run in paragraph.runs:
                _set_run_fonts(run)
            continue
        if node.kind == "code":
            paragraph = document.add_paragraph()
            run = paragraph.add_run(node.text)
            _set_run_fonts(run, mono=True)
            continue

        style = None
        if node.kind == "list":
            style = "List Bullet"
        elif node.kind == "quote":
            style = "Quote"
        try:
            paragraph = document.add_paragraph(style=style) if style else document.add_paragraph()
        except KeyError:
            paragraph = document.add_paragraph()
        _add_inline_content(paragraph, node.text.replace("$$", ""))
        if node.kind == "quote":
            paragraph.paragraph_format.left_indent = Pt(18)